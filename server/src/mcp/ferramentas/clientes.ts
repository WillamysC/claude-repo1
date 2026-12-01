import { z } from "zod";
import { hojeEm, resolverCliente } from "../../dominio/catalogo.js";
import { brl } from "../../dominio/dinheiro.js";
import { type Cliente, COLUNAS_CLIENTE, criarCliente, devedores, emAberto, lancamentosValidos, saldo } from "../../dominio/livro.js";
import { montarCobranca, normalizarTelefone } from "../../dominio/relatorios.js";
import { type Contexto, descCliente, explicarCliente, nada, ok, Reais, reais } from "./comum.js";

/** Clientes: busca, cadastro, extrato, devedores e cobrança. */
export function registrarClientes({ s, banco, neg, tx }: Contexto): void {
  s.registerTool(
    "buscar_clientes",
    {
      title: "Buscar clientes",
      description: "Lista clientes com o saldo de cada um. Com texto, filtra por nome ou apelido. Use para achar o id de um cliente.",
      inputSchema: { texto: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ texto }) => {
      const r = await banco.query<Cliente & { saldo: number }>(
        `select c.id, c.negocio_id, c.nome, c.apelidos, c.telefone, c.limite_centavos, c.endereco, c.observacao, s.saldo_centavos as saldo
           from cliente c join saldo_cliente s on s.cliente_id = c.id
          where c.negocio_id = $1 and not c.arquivado
            and ($2::text is null or normalizar(c.nome) like '%' || normalizar($2) || '%'
                 or exists (select 1 from unnest(c.apelidos) a where normalizar(a) like '%' || normalizar($2) || '%')
                 or similarity(normalizar(c.nome), normalizar($2)) > 0.3)
          order by c.nome limit 50`,
        [neg.id, texto?.trim() || null],
      );
      if (!r.rows.length) return ok(texto ? `Nenhum cliente parecido com "${texto}".` : "Nenhum cliente cadastrado ainda.");
      return ok(r.rows.map((c) => `- ${descCliente(c)}: ${c.saldo > 0 ? `deve ${brl(c.saldo)}` : c.saldo < 0 ? `crédito de ${brl(-c.saldo)}` : "em dia"}`).join("\n"));
    },
  );

  s.registerTool(
    "cadastrar_cliente",
    {
      title: "Cadastrar cliente",
      description: "Cadastra um cliente ou atualiza telefone, endereço, observação, apelidos e limite de fiado de um que já existe com o mesmo nome. O telefone é usado no link de cobrança pelo WhatsApp.",
      inputSchema: {
        nome: z.string().min(1).max(80),
        telefone: z.string().max(30).optional().describe("Com DDD. Ex.: (81) 99999-1234"),
        apelidos: z.array(z.string().min(1).max(40)).max(10).optional().describe('Outros jeitos de chamar: "Aninha", "Ana da rua 7"'),
        limite_fiado: Reais.optional().describe("Avisa quando a dívida passar disso. 0 tira o limite."),
        endereco: z.string().max(120).optional().describe("Endereço ou bairro. Texto vazio apaga."),
        observacao: z.string().max(300).optional().describe('Anotação sobre a cliente: "paga dia 5", "prefere maracujá". Texto vazio apaga.'),
      },
      annotations: { idempotentHint: true },
    },
    async (a) => {
      const fone = a.telefone ? normalizarTelefone(a.telefone) : null;
      if (a.telefone && !fone) return nada(`O telefone "${a.telefone}" não parece um celular com DDD.`);
      return tx(async (c) => {
        const existentes = (await c.query<Cliente>(`select ${COLUNAS_CLIENTE} from cliente where negocio_id = $1 and not arquivado and normalizar(nome) = normalizar($2)`, [neg.id, a.nome])).rows;
        if (existentes.length > 1) return nada(`Já existem ${existentes.length} clientes chamados "${a.nome}". Use apelidos para diferenciar.`);
        let cli = existentes[0];
        const criado = !cli;
        if (!cli) cli = await criarCliente(c, neg.id, a.nome, { apelidos: a.apelidos, telefone: fone ?? undefined });
        else
          cli = (
            await c.query<Cliente>(
              `update cliente set telefone = coalesce($2, telefone),
                      apelidos = case when $3::text[] is null then apelidos else (select array_agg(distinct x) from unnest(apelidos || $3::text[]) x) end
                where id = $1 returning ${COLUNAS_CLIENTE}`,
              [cli.id, fone, a.apelidos ?? null],
            )
          ).rows[0]!;
        if (a.limite_fiado !== undefined)
          cli = (await c.query<Cliente>(`update cliente set limite_centavos = $2 where id = $1 returning ${COLUNAS_CLIENTE}`, [cli.id, a.limite_fiado > 0 ? reais(a.limite_fiado) : null])).rows[0]!;
        if (a.endereco !== undefined || a.observacao !== undefined)
          cli = (
            await c.query<Cliente>(
              `update cliente set endereco = case when $2::boolean then nullif(trim($3), '') else endereco end,
                      observacao = case when $4::boolean then nullif(trim($5), '') else observacao end
                where id = $1 returning ${COLUNAS_CLIENTE}`,
              [cli.id, a.endereco !== undefined, a.endereco ?? null, a.observacao !== undefined, a.observacao ?? null],
            )
          ).rows[0]!;
        return ok(
          `${criado ? "✅ Cliente cadastrado" : "✅ Cliente atualizado"}: ${descCliente(cli)}` +
            (cli.observacao ? `\nObservação: ${cli.observacao}` : "") +
            (cli.apelidos.length ? `\nApelidos: ${cli.apelidos.join(", ")}` : "") +
            (cli.limite_centavos ? `\nLimite de fiado: ${brl(cli.limite_centavos)}` : ""),
        );
      });
    },
  );

  s.registerTool(
    "consultar_cliente",
    {
      title: "Consultar cliente",
      description: "Saldo, o que está em aberto (compra por compra) e os últimos registros de um cliente.",
      inputSchema: { cliente: z.string().min(1).max(80) },
      annotations: { readOnlyHint: true },
    },
    async ({ cliente }) => {
      const rc = await resolverCliente(banco, neg.id, cliente);
      if (rc.tipo !== "unico") return explicarCliente(rc, cliente, "consulta");
      const cli = rc.item;
      const [s0, ab, todos] = await Promise.all([saldo(banco, cli.id), emAberto(banco, cli.id), lancamentosValidos(banco, cli.id)]);
      const dt = (iso: string) => iso.split("-").reverse().join("/");
      const ultimos = todos.slice(-8).reverse().map((l) =>
        l.tipo === "compra"
          ? `- ${dt(l.ocorreu_em)} compra ${(l.itens ?? []).map((i) => `${i.qtd} ${i.nome}`).join(" + ")}: ${brl(l.total_centavos ?? 0)}${l.valor_centavos > 0 ? ` (${brl(l.valor_centavos)} no fiado)` : " (pago)"}`
          : `- ${dt(l.ocorreu_em)} ${l.tipo}: ${brl(Math.abs(l.valor_centavos))}`,
      );
      return ok(
        `${descCliente(cli)}${cli.observacao ? `\nObservação: ${cli.observacao}` : ""}\n${s0 > 0 ? `Deve ${brl(s0)}` : s0 < 0 ? `Tem crédito de ${brl(-s0)}` : "Em dia"}` +
          (cli.limite_centavos ? ` · limite ${brl(cli.limite_centavos)}` : "") +
          (ab.length ? `\n\nEm aberto (do mais antigo):\n${ab.map((x) => `- ${dt(x.lancamento.ocorreu_em)}: ${brl(x.restaCentavos)}`).join("\n")}` : "") +
          (ultimos.length ? `\n\nÚltimos registros:\n${ultimos.join("\n")}` : "\n\nNenhum registro ainda."),
      );
    },
  );

  s.registerTool(
    "listar_devedores",
    {
      title: "Quem está devendo",
      description: "Lista quem deve, quanto e desde quando, do maior para o menor, com o total na rua.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const ds = await devedores(banco, neg.id);
      if (!ds.length) return ok("Ninguém está devendo. ✨");
      const hoje = hojeEm(neg.fuso);
      const linhas = await Promise.all(
        ds.map(async (d) => {
          const ab = await emAberto(banco, d.cliente.id);
          const desde = ab[0]?.lancamento.ocorreu_em;
          const dias = desde ? Math.round((Date.parse(hoje) - Date.parse(desde)) / 86_400_000) : 0;
          return `- ${d.cliente.nome}: ${brl(d.saldo)}${desde ? ` (desde ${desde.split("-").reverse().slice(0, 2).join("/")}, ${dias} dias)` : ""}`;
        }),
      );
      const total = ds.reduce((t, d) => t + d.saldo, 0);
      return ok(`Total no fiado: ${brl(total)} com ${ds.length} cliente(s)\n${linhas.join("\n")}`);
    },
  );

  s.registerTool(
    "gerar_cobranca",
    {
      title: "Gerar cobrança",
      description:
        "Monta a mensagem de cobrança de um cliente com a lista do que está em aberto, o Pix copia e cola já com o valor e um link que abre o WhatsApp com o texto pronto. " +
        "Não envia nada: quem envia é a dona do negócio. Mostre o texto e o link.",
      inputSchema: { cliente: z.string().min(1).max(80) },
      annotations: { readOnlyHint: true },
    },
    async ({ cliente }) => {
      const rc = await resolverCliente(banco, neg.id, cliente);
      if (rc.tipo !== "unico") return explicarCliente(rc, cliente, "consulta");
      const cli = rc.item;
      const cob = await montarCobranca(banco, neg, cli);
      if (!cob) return ok(`${cli.nome} não deve nada. Nada para cobrar.`);
      return ok(
        `Cobrança de ${cli.nome} (${brl(cob.saldo)}):\n\n${cob.texto}\n\n` +
          `Abrir no WhatsApp ${cli.telefone ? "da cliente" : "(escolha o contato)"}: ${cob.link}` +
          (cob.temPix ? "" : "\n\n(Sem Pix: configure chave, nome e cidade com configurar_negocio.)") +
          (cli.telefone ? "" : "\n(Dica: cadastre o telefone da cliente para o link abrir direto na conversa dela.)"),
      );
    },
  );
}
