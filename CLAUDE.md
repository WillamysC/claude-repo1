# Caderninho: regras para quem mexe no código (pessoas e agentes)

Adaptado de [Clean Code para agentes de IA](https://akitaonrails.com/2026/04/20/clean-code-para-agentes-de-ia/).
O código está em `server/` (TypeScript, Node 22). Antes de cada commit, rode dentro de `server/`:

```bash
npm run check   # tipos (src e test) + ESLint + Prettier + todos os testes
```

Os testes precisam de um Postgres (`TEST_DATABASE_URL`, padrão `postgres://caderninho:caderninho@localhost:5432/caderninho`).
O próprio teste cria e apaga o banco `caderninho_teste`.

## Estilo de código

- Funções de 4 a 20 linhas. Passou disso, divida. (O ESLint avisa acima de 25.)
- Arquivos com menos de 500 linhas. Divida por responsabilidade. (O ESLint barra acima de 500.)
- Uma coisa por função, uma responsabilidade por módulo.
- Nomes específicos e únicos. Evite `data`, `handler`, `Manager`, `ok`, `Deps`. Prefira nomes que deem menos de 5 resultados num grep.
- Tipos explícitos. Sem `any`, sem dicionário solto (`Record<string, unknown>` só quando o formato é de fato livre), sem função sem tipo de retorno. O ESLint barra os dois primeiros casos.
- Sem código duplicado. Extraia a lógica comum para uma função ou um módulo. Exemplos que já existem: `NAO_ESTORNADO`, `somaItens`, `semRodape`, `dataBR`, `ehUuid`.
- Retorno antecipado em vez de `if` aninhado. No máximo 2 níveis de bloco (o ESLint barra acima disso).
- Mensagem de erro com o valor recebido e o formato esperado: `Quantidade inválida para dudu (recebi 0; esperado > 0)`. Exceção: segredo (token, senha) nunca entra na mensagem; cite só o nome da variável.

## Comentários

- Mantenha os comentários que já existem ao refatorar. Eles explicam a intenção e a origem do código.
- Escreva o PORQUÊ, não o QUÊ.
- Funções exportadas têm docstring com a intenção e um exemplo de uso.
- Quando uma linha existe por causa de um bug ou de uma limitação externa, cite o motivo (issue, commit, documentação da Meta etc.).

## Testes

- Comando único: `npm test` (ou `npm run check` para tudo).
- Toda função nova ganha teste. Toda correção de bug ganha um teste de regressão que falha sem a correção.
- I/O externo (WhatsApp, Graph API, saída de log) é simulado com classes falsas nomeadas em `test/apoio/falsos.ts`, não com stubs escritos dentro do teste.
- O banco é real (Postgres de teste) porque as regras do livro-razão vivem em SQL e em gatilhos. Use `test/apoio/banco-de-teste.ts`.
- Objetos de exemplo para testes de unidade ficam em `test/apoio/exemplos.ts`.
- Testes F.I.R.S.T.: rápidos, independentes (`limparBanco` antes de cada um), repetíveis, com verificação automática, escritos junto com o código.

## Dependências

- Injete as dependências por parâmetro ou construtor, não por variável global ou import. `index.ts` é o único lugar que lê `process.env` e cria as dependências de verdade. Os scripts de linha de comando (`criar-acesso.ts`, `criar-admin.ts`, `db/migrar.ts`) também leem o ambiente, porque eles mesmos são pontos de entrada.
- Bibliotecas de terceiros ficam atrás de uma interface fina, do projeto:
  - Postgres: `src/db/banco.ts` (`Conexao`, `Banco`). Só esse arquivo importa `pg`.
  - E-mail (Resend): `src/correio/correio.ts` (`Correio`).
  - WhatsApp Cloud API: `src/whatsapp/mensageiro.ts` (`Mensageiro`).
  - Hono, zod e o SDK do MCP são o framework do servidor e são usados diretamente.

## Estrutura

- `src/dominio/`: regras do negócio, sem HTTP. Conector e painel chamam `operacoes.ts` (escrita) e `relatorios.ts` (leitura) para mostrarem os mesmos números.
- `src/mcp/ferramentas/`: um arquivo por assunto. Os textos longos ficam fora do registro das ferramentas (ex.: `textos-clientes.ts`).
- `src/admin/`: console do admin da plataforma (rotas finas; regras em `dominio/plataforma.ts`, números em `dominio/metricas.ts`). Só contagens: o admin não lê fiado nem clientes.
- `src/painel/`: rotas finas. O JSON das telas é montado em `resumo.ts`; as validações ficam em `escrita/validacao.ts`.
- Prefira módulos pequenos e focados a arquivos que fazem tudo.
- `src/login/` e `src/oauth/`: entrada por e-mail e OAuth do conector. Segredo (código, cookie, token) só vai ao banco como hash.
- `docs/prototipo/index.html` é o protótipo de um arquivo só (abre no navegador sem instalar nada) e fica fora destas regras.

## Formatação

- Prettier (`npm run format`), com `printWidth` 140. Não se discute estilo além disso.

## Logs

- O servidor registra em JSON estruturado, uma linha por evento (`src/log.ts`), com campos explícitos (`CamposLog`).
- Saída para pessoas na linha de comando (`criar-acesso`, `criar-admin`, `migrate`) é texto simples.
- Link de acesso nunca aparece inteiro no log (`mascararCaminho`).
