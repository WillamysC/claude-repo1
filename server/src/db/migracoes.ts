/**
 * Migrações em ordem. Cada uma roda uma vez, dentro de uma transação.
 * Nunca edite uma migração que já rodou em produção: crie a próxima.
 */
export interface Migracao {
  nome: string;
  sql: string;
}

export const MIGRACOES: Migracao[] = [
  {
    nome: "001_inicial",
    sql: /* sql */ `
create extension if not exists pg_trgm;
create extension if not exists unaccent;

create table negocio (
  id                   uuid primary key default gen_random_uuid(),
  wa_id_dono           text not null unique,          -- telefone de quem conversa com o robô (só dígitos)
  nome                 text,
  pix_chave            text,
  pix_nome             text,
  pix_cidade           text,
  fuso                 text not null default 'America/Recife',
  meta_lucro_centavos  bigint check (meta_lucro_centavos >= 0),
  criado_em            timestamptz not null default now()
);

create table cliente (
  id               uuid primary key default gen_random_uuid(),
  negocio_id       uuid not null references negocio(id) on delete cascade,
  nome             text not null,
  apelidos         text[] not null default '{}',
  telefone         text,
  limite_centavos  bigint check (limite_centavos >= 0),
  arquivado        boolean not null default false,
  criado_em        timestamptz not null default now()
);
create index cliente_negocio_idx on cliente (negocio_id);
create index cliente_nome_trgm on cliente using gin (nome gin_trgm_ops);

create table produto (
  id              uuid primary key default gen_random_uuid(),
  negocio_id      uuid not null references negocio(id) on delete cascade,
  nome            text not null,
  apelidos        text[] not null default '{}',
  preco_centavos  bigint not null check (preco_centavos >= 0),
  custo_centavos  bigint check (custo_centavos >= 0),   -- null = não informado
  ativo           boolean not null default true,
  criado_em       timestamptz not null default now()
);
create index produto_negocio_idx on produto (negocio_id);

create table custo_fixo (
  id              uuid primary key default gen_random_uuid(),
  negocio_id      uuid not null references negocio(id) on delete cascade,
  nome            text not null,
  valor_centavos  bigint not null check (valor_centavos >= 0),
  vigente_desde   date not null default current_date,
  vigente_ate     date
);

create table mensagem (
  id              uuid primary key default gen_random_uuid(),
  negocio_id      uuid references negocio(id) on delete cascade,
  wa_message_id   text unique,                          -- idempotência: a Meta reenvia webhooks
  wa_de           text not null,                        -- quem mandou (entrada) ou para quem (saída)
  direcao         text not null check (direcao in ('entrada', 'saida')),
  tipo            text not null,                        -- texto | audio | botao | outro
  conteudo        text,
  midia_id        text,
  transcricao     text,
  interpretacao   jsonb,
  status          text not null default 'pendente'
                  check (status in ('pendente', 'processando', 'feita', 'erro', 'ignorada')),
  tentativas      int not null default 0,
  tentar_depois   timestamptz,                          -- espera antes de tentar de novo depois de erro
  erro            text,
  recebida_em     timestamptz not null,                 -- horário do WhatsApp
  criado_em       timestamptz not null default now(),
  processada_em   timestamptz
);
create index mensagem_fila_idx on mensagem (status, criado_em) where status in ('pendente', 'processando');

create type tipo_lancamento as enum ('compra', 'pagamento', 'estorno', 'ajuste');

-- Livro-razão: só INSERT. Nunca UPDATE ou DELETE (ver gatilho abaixo).
create table lancamento (
  id                     uuid primary key default gen_random_uuid(),
  negocio_id             uuid not null references negocio(id) on delete cascade,
  cliente_id             uuid not null references cliente(id) on delete cascade,
  tipo                   tipo_lancamento not null,
  valor_centavos         bigint not null,   -- efeito no saldo: + aumenta a dívida, − diminui
  total_centavos         bigint,            -- compra: valor total da compra (pago + fiado)
  pago_na_hora_centavos  bigint not null default 0 check (pago_na_hora_centavos >= 0),
  itens                  jsonb,             -- [{produto_id, nome, qtd, preco_centavos, custo_centavos}]
  forma                  text check (forma in ('pix', 'dinheiro', 'cartao')),
  ocorreu_em             date not null,
  estorna_id             uuid unique references lancamento(id),
  mensagem_id            uuid references mensagem(id) on delete cascade, -- mensagens só somem junto com o negócio
  origem                 text not null default 'whatsapp' check (origem in ('whatsapp', 'painel')),
  criado_em              timestamptz not null default now()
);
create index lancamento_cliente_idx on lancamento (negocio_id, cliente_id, ocorreu_em);

create function lancamento_imutavel() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and pg_trigger_depth() > 1 then
    return old; -- permitido só em cascata (exclusão da conta inteira)
  end if;
  raise exception 'lancamento é só de acréscimo: use um estorno';
end $$;
create trigger lancamento_sem_update before update on lancamento
  for each row execute function lancamento_imutavel();
create trigger lancamento_sem_delete before delete on lancamento
  for each row execute function lancamento_imutavel();

create view saldo_cliente as
  select c.negocio_id, c.id as cliente_id, coalesce(sum(l.valor_centavos), 0)::bigint as saldo_centavos
  from cliente c left join lancamento l on l.cliente_id = c.id
  group by c.negocio_id, c.id;

create table pergunta_pendente (
  negocio_id  uuid primary key references negocio(id) on delete cascade,
  operacao    jsonb not null,
  opcoes      jsonb not null,
  expira_em   timestamptz not null
);
`,
  },
  {
    // Entrada pelo chat de IA (MCP): o negócio não precisa mais de um número de WhatsApp.
    nome: "002_mcp",
    sql: /* sql */ `
alter table negocio alter column wa_id_dono drop not null;

-- Cada link de conexão é um segredo. Guardamos só o hash; o link aparece uma vez, na criação.
create table acesso (
  id             uuid primary key default gen_random_uuid(),
  negocio_id     uuid not null references negocio(id) on delete cascade,
  token_hash     text not null unique,
  descricao      text,
  criado_em      timestamptz not null default now(),
  ultimo_uso_em  timestamptz,
  revogado_em    timestamptz
);

alter table lancamento drop constraint lancamento_origem_check;
alter table lancamento add constraint lancamento_origem_check check (origem in ('whatsapp', 'painel', 'mcp'));

-- unaccent() não é IMMUTABLE e por isso não entra em índice; esta versão fixa o dicionário e pode.
-- O schema da extensão varia (no Supabase costuma ser "extensions"), então é descoberto aqui.
do $$
declare esq text;
begin
  select n.nspname into esq from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'unaccent';
  execute format(
    'create function public.normalizar(t text) returns text language sql immutable parallel safe strict
       as $f$ select lower(%1$I.unaccent(%2$L::regdictionary, t)) $f$',
    esq, esq || '.unaccent');
end $$;

create unique index produto_nome_unico on produto (negocio_id, normalizar(nome)) where ativo;
create index cliente_nome_norm_idx on cliente (negocio_id, normalizar(nome));
create index lancamento_recente_idx on lancamento (negocio_id, criado_em desc);
`,
  },
  {
    // O Supabase publica o schema public numa API REST (chave "anon"). Nada aqui deve passar por ela:
    // liga RLS sem políticas (nega tudo a anon/authenticated) e tira as permissões desses papéis.
    // O servidor conecta como dono das tabelas, que não é afetado pelo RLS.
    nome: "003_fechar_api_publica",
    sql: /* sql */ `
do $$
declare t text;
begin
  foreach t in array array['negocio','cliente','produto','custo_fixo','mensagem','lancamento','pergunta_pendente','acesso','_migracao'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all tables in schema public from anon, authenticated;
    revoke all on all sequences in schema public from anon, authenticated;
    revoke execute on all functions in schema public from anon, authenticated;
    alter default privileges in schema public revoke all on tables from anon, authenticated;
    alter default privileges in schema public revoke all on sequences from anon, authenticated;
    alter default privileges in schema public revoke execute on functions from anon, authenticated;
  end if;
end $$;
`,
  },
  {
    // Painel: links próprios, só de leitura e com validade. Os links do conector continuam sem validade.
    nome: "004_link_painel",
    sql: /* sql */ `
alter table acesso add column escopo text not null default 'mcp' check (escopo in ('mcp', 'painel'));
alter table acesso add column expira_em timestamptz;
`,
  },
  {
    // Informações da cliente, como no app: endereço/bairro e observação ("paga dia 5", "prefere maracujá").
    nome: "005_cliente_endereco_observacao",
    sql: /* sql */ `
alter table cliente add column endereco text check (char_length(endereco) <= 120);
alter table cliente add column observacao text check (char_length(observacao) <= 300);
`,
  },
  {
    // Medir o piloto sem guardar conteúdo: só qual ação, por qual canal, se deu certo e quando.
    nome: "006_registro_de_uso",
    sql: /* sql */ `
create table uso (
  id          bigint generated always as identity primary key,
  negocio_id  uuid not null references negocio(id) on delete cascade,
  canal       text not null check (canal in ('mcp', 'painel')),
  acao        text not null,
  resultado   text not null check (resultado in ('ok', 'recusado', 'erro')),
  criado_em   timestamptz not null default now()
);
create index uso_negocio_idx on uso (negocio_id, criado_em);
alter table uso enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on uso from anon, authenticated;
  end if;
end $$;
`,
  },
  {
    // Fase 6a: pessoas e papéis. O link passa a ser de uma pessoa (usuario), que é dona ou membro de um negócio.
    // Cada negócio que já existe ganha uma dona, e os links atuais passam a ser dela: nada muda para quem usa.
    nome: "007_usuarios_e_papeis",
    sql: /* sql */ `
create table usuario (
  id             uuid primary key default gen_random_uuid(),
  nome           text check (char_length(nome) <= 80),
  email          text check (char_length(email) <= 254),
  telefone       text check (telefone ~ '^[0-9]{10,15}$'),
  eh_admin       boolean not null default false,          -- admin da plataforma (equipe Caderninho)
  criado_em      timestamptz not null default now(),
  desativado_em  timestamptz
);
create unique index usuario_email_unico on usuario (lower(email)) where email is not null;

create table membro (
  id             uuid primary key default gen_random_uuid(),
  negocio_id     uuid not null references negocio(id) on delete cascade,
  usuario_id     uuid not null references usuario(id) on delete cascade,
  papel          text not null check (papel in ('dono', 'membro')),
  convidado_por  uuid references usuario(id) on delete set null,
  criado_em      timestamptz not null default now(),
  removido_em    timestamptz
);
create unique index membro_ativo_unico on membro (negocio_id, usuario_id) where removido_em is null;
create index membro_usuario_idx on membro (usuario_id) where removido_em is null;

-- Todo negócio precisa de alguém que gerencie a equipe: a última dona ativa não sai nem vira membro.
create function membro_mantem_dono() returns trigger language plpgsql as $$
begin
  if pg_trigger_depth() > 1 then
    return coalesce(new, old); -- cascata (exclusão do negócio ou da pessoa)
  end if;
  if old.papel <> 'dono' or old.removido_em is not null then
    return coalesce(new, old);
  end if;
  if tg_op = 'UPDATE' and new.papel = 'dono' and new.removido_em is null then
    return new;
  end if;
  if not exists (select 1 from membro m where m.negocio_id = old.negocio_id and m.id <> old.id
                   and m.papel = 'dono' and m.removido_em is null) then
    raise exception 'o negócio % ficaria sem dono: promova outra pessoa antes', old.negocio_id;
  end if;
  return coalesce(new, old);
end $$;
create trigger membro_mantem_dono before update or delete on membro
  for each row execute function membro_mantem_dono();

alter table negocio add column situacao text not null default 'ativo' check (situacao in ('ativo', 'suspenso', 'encerrado'));
alter table acesso add column usuario_id uuid references usuario(id) on delete cascade;
alter table lancamento add column autor_id uuid references usuario(id);

-- Uma dona para cada negócio que já existe, com os links dele.
do $$
declare n record; u uuid;
begin
  for n in select id from negocio loop
    insert into usuario default values returning id into u;
    insert into membro (negocio_id, usuario_id, papel) values (n.id, u, 'dono');
    update acesso set usuario_id = u where negocio_id = n.id;
  end loop;
end $$;
alter table acesso alter column usuario_id set not null;

alter table usuario enable row level security;
alter table membro enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on usuario, membro from anon, authenticated;
  end if;
end $$;
`,
  },
  {
    // Fase 6b: console do admin. O link de admin é de uma pessoa (usuario.eh_admin) e não de um negócio.
    // Toda ação do admin fica registrada em auditoria_admin (quem, o quê, em qual negócio, quando).
    nome: "008_admin",
    sql: /* sql */ `
alter table acesso alter column negocio_id drop not null;
alter table acesso drop constraint acesso_escopo_check;
alter table acesso add constraint acesso_escopo_check check (escopo in ('mcp', 'painel', 'admin'));
alter table acesso add constraint acesso_admin_sem_negocio check ((escopo = 'admin') = (negocio_id is null));

create table auditoria_admin (
  id          bigint generated always as identity primary key,
  usuario_id  uuid not null references usuario(id) on delete cascade,
  acao        text not null,
  negocio_id  uuid references negocio(id) on delete set null,
  detalhe     text check (char_length(detalhe) <= 200),  -- nunca segredo (link, token) nem dado de cliente
  criado_em   timestamptz not null default now()
);
create index auditoria_admin_recente_idx on auditoria_admin (criado_em desc);
alter table auditoria_admin enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on auditoria_admin from anon, authenticated;
  end if;
end $$;
`,
  },
  {
    // Fase 6c: a tela Equipe do painel é liberada negócio a negócio pelo admin,
    // para nada mudar no meio do piloto de quem não pediu (docs/ARQUITETURA.md, seção 0.1).
    nome: "009_equipe_liberada",
    sql: /* sql */ `
alter table negocio add column equipe_liberada boolean not null default false;
`,
  },
  {
    // Fase 6d: login por código no e-mail (sessao_login, no navegador) e OAuth no conector.
    // Os tokens do OAuth moram em acesso, como os links: "Links novos" e sair da equipe derrubam os dois.
    nome: "010_login_e_oauth",
    sql: /* sql */ `
create table codigo_login (
  id           uuid primary key,
  email        text not null check (char_length(email) <= 254),
  codigo_hash  text not null,
  finalidade   text not null check (finalidade in ('entrar', 'cadastrar')),
  usuario_id   uuid references usuario(id) on delete cascade,  -- quem está cadastrando o e-mail; null para entrar
  tentativas   int not null default 0,
  criado_em    timestamptz not null default now(),
  expira_em    timestamptz not null,
  usado_em     timestamptz
);
create index codigo_login_email_idx on codigo_login (email, criado_em);

create table sessao_login (
  id            uuid primary key default gen_random_uuid(),
  usuario_id    uuid not null references usuario(id) on delete cascade,
  token_hash    text not null unique,
  criado_em     timestamptz not null default now(),
  expira_em     timestamptz not null,
  encerrada_em  timestamptz
);
alter table membro add column ultimo_uso_em timestamptz;  -- uso pelo login, que não passa por um link (acesso)

create table cliente_oauth (
  id             uuid primary key default gen_random_uuid(),
  nome           text not null check (char_length(nome) <= 80),
  redirect_uris  text[] not null,
  criado_em      timestamptz not null default now()
);
create table codigo_oauth (
  id            uuid primary key default gen_random_uuid(),  -- vira a familia dos tokens
  codigo_hash   text not null unique,
  cliente_id    uuid not null references cliente_oauth(id) on delete cascade,
  usuario_id    uuid not null references usuario(id) on delete cascade,
  negocio_id    uuid not null references negocio(id) on delete cascade,
  redirect_uri  text not null,
  desafio       text not null,                               -- PKCE S256
  expira_em     timestamptz not null,
  usado_em      timestamptz
);

alter table acesso add column cliente_id uuid references cliente_oauth(id) on delete cascade;
alter table acesso add column familia uuid;               -- tokens nascidos da mesma autorização
alter table acesso add column substituido_em timestamptz; -- token de renovação já trocado por outro
create index acesso_familia_idx on acesso (familia) where familia is not null;
alter table acesso drop constraint acesso_escopo_check;
alter table acesso add constraint acesso_escopo_check check (escopo in ('mcp', 'painel', 'admin', 'oauth', 'renovacao'));
alter table acesso add constraint acesso_oauth_com_cliente
  check ((escopo in ('oauth', 'renovacao')) = (cliente_id is not null and familia is not null));

alter table codigo_login enable row level security;
alter table sessao_login enable row level security;
alter table cliente_oauth enable row level security;
alter table codigo_oauth enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on codigo_login, sessao_login, cliente_oauth, codigo_oauth from anon, authenticated;
  end if;
end $$;
`,
  },
  {
    // Tela Ajustes do painel: prazo para entrar em "Pra cobrar" e texto da cobrança. Os padrões mantêm o que já valia.
    nome: "011_ajustes_do_painel",
    sql: /* sql */ `
alter table negocio add column dias_cobrar int not null default 7 check (dias_cobrar between 1 and 365);
alter table negocio add column modelo_cobranca text check (char_length(modelo_cobranca) <= 1000);
`,
  },
  {
    // Logomarca do negócio. Tabela própria, e não coluna em negocio: cada pedido lê o negócio inteiro (select n.*)
    // e carregaria a imagem junto.
    nome: "012_logomarca",
    sql: /* sql */ `
create table logomarca (
  negocio_id  uuid primary key references negocio(id) on delete cascade,
  tipo        text not null check (tipo in ('image/png', 'image/jpeg', 'image/webp')),
  imagem      bytea not null check (octet_length(imagem) <= 300000),
  versao      uuid not null default gen_random_uuid()  -- muda a cada troca; vai no endereço da imagem
);
alter table logomarca enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on logomarca from anon, authenticated;
  end if;
end $$;
`,
  },
  {
    // Ramo do negócio (palavras da tela e do chat) e venda sem cliente: só a paga na hora, que não mexe em saldo nenhum.
    // O número 013 é do comprovante (PR #16), que foi escrito antes e não depende desta.
    nome: "014_ramo_e_venda_sem_cliente",
    sql: /* sql */ `
alter table negocio add column ramo text not null default 'produtos' check (ramo in ('produtos', 'servicos'));
alter table lancamento alter column cliente_id drop not null;
alter table lancamento add constraint lancamento_sem_cliente_pago
  check (cliente_id is not null or (tipo in ('compra', 'estorno') and valor_centavos = 0));
`,
  },
];
