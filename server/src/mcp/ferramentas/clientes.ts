import { z } from "zod";
import {
  atualizarCliente,
  buscarClientesComSaldo,
  clientesComNome,
  criarCliente,
  normalizarTelefone,
  resolverCliente,
  type Cliente,
  type DadosCliente,
} from "../../dominio/clientes.js";
import type { Conexao } from "../../db/banco.js";
import { hojeEm } from "../../dominio/datas.js";
import { brl, centavosDeReais } from "../../dominio/dinheiro.js";
import { devedores, emAberto, lancamentosValidos, saldo } from "../../dominio/livro.js";
import { montarCobranca } from "../../dominio/relatorios.js";
import { type Contexto, descCliente, explicarCliente, naoAnotado, Reais, type Resposta, responderTexto } from "./comum.js";
import { detalhesCliente, linhaDevedor, textoBuscaClientes, textoCobranca, textoConsultaCliente } from "./textos-clientes.js";

/** Clientes: busca, cadastro, extrato, devedores e cobrança. */
export function registrarClientes(ctx: Contexto): void {
  registrarBuscarClientes(ctx);
  registrarCadastrarCliente(ctx);
  registrarConsultarCliente(ctx);
  registrarListarDevedores(ctx);
  registrarGerarCobranca(ctx);
}

function registrarBuscarClientes({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "buscar_clientes",
    {
      title: "Buscar clientes",
      description: "Lista clientes com o saldo de cada um. Com texto, filtra por nome ou apelido. Use para achar o id de um cliente.",
      inputSchema: { texto: z.string().max(80).optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ texto }): Promise<Resposta> => {
      const clientes = await buscarClientesComSaldo(banco, neg.id, texto);
      if (!clientes.length) return responderTexto(texto ? `Nenhum cliente parecido com "${texto}".` : "Nenhum cliente cadastrado ainda.");
      return responderTexto(textoBuscaClientes(clientes));
    },
  );
}

const EntradaCadastrarCliente = {
  nome: z.string().min(1).max(80),
  telefone: z.string().max(30).optional().describe("Com DDD. Ex.: (81) 99999-1234"),
  apelidos: z.array(z.string().min(1).max(40)).max(10).optional().describe('Outros jeitos de chamar: "Aninha", "Ana da rua 7"'),
  limite_fiado: Reais.optional().describe("Avisa quando a dívida passar disso. 0 tira o limite."),
  endereco: z.string().max(120).optional().describe("Endereço ou bairro. Texto vazio apaga."),
  observacao: z.string().max(300).optional().describe('Anotação sobre a cliente: "paga dia 5", "prefere maracujá". Texto vazio apaga.'),
};
type PedidoCadastro = z.infer<z.ZodObject<typeof EntradaCadastrarCliente>>;

/** Pedido do chat → campos do domínio. Telefone vazio ou ausente não apaga o que já existe. */
function dadosDoCadastro(a: PedidoCadastro, fone: string | null): DadosCliente {
  return {
    telefone: fone ?? undefined,
    apelidosNovos: a.apelidos,
    limiteCentavos: a.limite_fiado === undefined ? undefined : centavosDeReais(a.limite_fiado),
    endereco: a.endereco,
    observacao: a.observacao,
  };
}

/** Cria a cliente ou atualiza a única com o mesmo nome. Recusa quando o nome já é de duas ou mais. */
async function cadastrarOuAtualizar(c: Conexao, negocioId: string, a: PedidoCadastro, fone: string | null): Promise<Resposta> {
  const existentes = await clientesComNome(c, negocioId, a.nome);
  if (existentes.length > 1)
    return naoAnotado(`Já existem ${existentes.length} clientes chamados "${a.nome}". Use apelidos para diferenciar.`);
  const atual: Cliente | undefined = existentes[0];
  const dados = dadosDoCadastro(a, fone);
  const cli = atual ? await atualizarCliente(c, atual.id, dados) : await criarCliente(c, negocioId, a.nome, dados);
  return responderTexto(`${atual ? "✅ Cliente atualizado" : "✅ Cliente cadastrado"}: ${descCliente(cli)}${detalhesCliente(cli)}`);
}

function registrarCadastrarCliente({ s, neg, tx }: Contexto): void {
  s.registerTool(
    "cadastrar_cliente",
    {
      title: "Cadastrar cliente",
      description:
        "Cadastra um cliente ou atualiza telefone, endereço, observação, apelidos e limite de fiado de um que já existe com o mesmo nome. O telefone é usado no link de cobrança pelo WhatsApp.",
      inputSchema: EntradaCadastrarCliente,
      annotations: { idempotentHint: true },
    },
    async (a): Promise<Resposta> => {
      const fone = a.telefone ? normalizarTelefone(a.telefone) : null;
      if (a.telefone && !fone) return naoAnotado(`O telefone "${a.telefone}" não parece um celular com DDD.`);
      return tx((c) => cadastrarOuAtualizar(c, neg.id, a, fone));
    },
  );
}

function registrarConsultarCliente({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "consultar_cliente",
    {
      title: "Consultar cliente",
      description: "Saldo, o que está em aberto (compra por compra) e os últimos registros de um cliente.",
      inputSchema: { cliente: z.string().min(1).max(80) },
      annotations: { readOnlyHint: true },
    },
    async ({ cliente }): Promise<Resposta> => {
      const rc = await resolverCliente(banco, neg.id, cliente);
      if (rc.tipo !== "unico") return explicarCliente(rc, cliente, "consulta");
      const cli = rc.item;
      const [s0, abertos, historico] = await Promise.all([
        saldo(banco, cli.id),
        emAberto(banco, cli.id),
        lancamentosValidos(banco, cli.id),
      ]);
      return responderTexto(textoConsultaCliente(cli, s0, abertos, historico));
    },
  );
}

function registrarListarDevedores({ s, banco, neg }: Contexto): void {
  s.registerTool(
    "listar_devedores",
    {
      title: "Quem está devendo",
      description: "Lista quem deve, quanto e desde quando, do maior para o menor, com o total na rua.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async (): Promise<Resposta> => {
      const ds = await devedores(banco, neg.id);
      if (!ds.length) return responderTexto("Ninguém está devendo. ✨");
      const hoje = hojeEm(neg.fuso);
      const linhas = await Promise.all(
        ds.map(async (d) => linhaDevedor(d.cliente.nome, d.saldo, (await emAberto(banco, d.cliente.id))[0]?.lancamento.ocorreu_em, hoje)),
      );
      const total = ds.reduce((t, d) => t + d.saldo, 0);
      return responderTexto(`Total no fiado: ${brl(total)} com ${ds.length} cliente(s)\n${linhas.join("\n")}`);
    },
  );
}

function registrarGerarCobranca({ s, banco, neg }: Contexto): void {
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
    async ({ cliente }): Promise<Resposta> => {
      const rc = await resolverCliente(banco, neg.id, cliente);
      if (rc.tipo !== "unico") return explicarCliente(rc, cliente, "consulta");
      const cli = rc.item;
      const cob = await montarCobranca(banco, neg, cli);
      if (!cob) return responderTexto(`${cli.nome} não deve nada. Nada para cobrar.`);
      return responderTexto(textoCobranca(cli, cob));
    },
  );
}
