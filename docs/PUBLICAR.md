# Publicar o Caderninho: Supabase (banco) + Railway (servidor)

Cerca de 30 minutos. No fim você terá um link `https://.../mcp/...` para colar no Claude ou no ChatGPT.

> Os nomes dos menus do Supabase e do Railway mudam com o tempo. Se algum não bater, procure pelo termo entre aspas na busca do painel.
> **Senhas, certificado e o link do conector ficam só nos painéis do Supabase e do Railway.** Não coloque no código, no GitHub nem em chat.

## 1. Banco no Supabase

1. Em [supabase.com](https://supabase.com), crie um projeto (**New project**). Anote a senha do banco que você escolher. Região: **South America (São Paulo)**.
2. Quando o projeto terminar de subir, clique em **Connect** (botão no topo do projeto).
3. Escolha a conexão **"Session pooler"** e copie a URI. Ela tem este formato:
   ```
   postgresql://postgres.abcdefghijkl:[YOUR-PASSWORD]@aws-0-sa-east-1.pooler.supabase.com:5432/postgres
   ```
   Troque `[YOUR-PASSWORD]` pela senha do passo 1. Se a senha tiver símbolos como `@`, `#`, `/` ou `%`, é mais fácil trocar a senha do banco por uma só com letras e números (em *Database Settings → Reset database password*).
   - Por que "Session pooler": a conexão direta do plano grátis só funciona por IPv6, e o Railway sai por IPv4.
4. Baixe o certificado SSL: *Project Settings → Database → **SSL Configuration** → Download certificate*. Vem um arquivo `prod-ca-2021.crt` (ou parecido). Abra no bloco de notas: é um texto que começa com `-----BEGIN CERTIFICATE-----`.

Não precisa criar tabela nenhuma: o servidor cria tudo na primeira vez que sobe. Ele também fecha a API REST automática do Supabase para essas tabelas (o servidor fala direto com o banco; ninguém de fora lê os dados pela chave pública do projeto).

**Plano grátis:** o Supabase pausa projetos sem uso por cerca de uma semana. Com uso diário no piloto isso não acontece; se pausar, é só reativar no painel.

## 2. Servidor no Railway

1. Em [railway.com](https://railway.com), **New Project → Deploy from GitHub repo** e escolha `claude-repo1`. Autorize o Railway no GitHub se ele pedir.
2. No serviço criado, abra **Settings**:
   - **Source → Root Directory:** `/server`
   - **Source → Branch:** `claude/whatsapp-client-management-k4s4a4` (ou `main`, se você juntar o trabalho nela antes)
   - **Config-as-code → Railway config file:** `/server/railway.json` (o Railway não procura esse arquivo dentro do Root Directory sozinho). Ele liga a verificação de saúde em `/saude` e o reinício automático.
3. **Settings → Networking → Generate Domain.** O Railway cria um endereço como `caderninho-production.up.railway.app`. Quando ele perguntar a porta, use `3000`.
4. Em **Variables**, crie:

   | Variável | Valor |
   |---|---|
   | `DATABASE_URL` | a URI do Session pooler do passo 1.3, com a senha |
   | `DATABASE_SSL_CA` | o conteúdo inteiro do arquivo `.crt` do passo 1.4, de `-----BEGIN` até `-----END CERTIFICATE-----` |
   | `PUBLIC_URL` | `https://` + o domínio do passo 2.3 (sem `/` no final) |
   | `PORT` | `3000` (a mesma porta do domínio do passo 2.3) |

   As variáveis `WHATSAPP_*` ficam de fora (robô do WhatsApp desligado).
5. O deploy roda sozinho a cada mudança. Em **Deployments**, o log deve mostrar:
   ```
   [caderninho] migração aplicada: 001_inicial
   [caderninho] migração aplicada: 002_mcp
   [caderninho] migração aplicada: 003_fechar_api_publica
   [caderninho] ouvindo na porta ... · MCP em /mcp/<token>
   ```
6. Teste no navegador: `https://SEU-DOMINIO/saude` deve mostrar `{"ok":true}`.

**Custo:** o Railway cobra pelo uso (há um período de teste com crédito; depois, o plano Hobby). Um servidor parado a maior parte do tempo, como este, gasta pouco. Confira os valores atuais na página de preços.

## 3. Criar o negócio e o link do conector

O link é gerado uma vez e não aparece de novo. Escolha um dos jeitos:

**A) Pelo Railway (sem instalar nada além da linha de comando do Railway)**
```bash
npm i -g @railway/cli
railway login
railway link          # escolha o projeto e o serviço do Caderninho
railway ssh           # abre um terminal dentro do servidor
node dist/criar-acesso.js "Dudus da Vila"
```

**B) Do seu computador (precisa de Node 22 e do repositório)**
```bash
cd server
npm ci
DATABASE_URL='postgresql://postgres.xxx:SENHA@aws-0-sa-east-1.pooler.supabase.com:5432/postgres' \
DATABASE_SSL_CA="$(cat ~/Downloads/prod-ca-2021.crt)" \
PUBLIC_URL='https://SEU-DOMINIO' \
npm run criar-acesso -- "Dudus da Vila"
```

A saída termina com:
```
Link do conector MCP (guarde como senha):
https://SEU-DOMINIO/mcp/xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
```

Guarde no seu gerenciador de senhas. Para trocar o link (vazou, celular perdido): `node dist/criar-acesso.js --negocio <id> --revogar-antigos`; o id aparece na primeira linha da saída.

## 4. Conectar no Claude

1. No [claude.ai](https://claude.ai), **Configurações → Conectores → Adicionar conector personalizado**.
2. Nome: `Caderninho`. URL: o link do passo 3. Sem OAuth. Adicionar.
3. Numa conversa nova, ative o conector no menu de ferramentas (ícone de controles abaixo da caixa de texto).
4. Teste: *"Configura meu negócio: nome Dudus da Vila, Pix maria@email.com, nome Maria Silva, cidade Recife"*. Depois: *"Cadastra o dudu de morango a 2,50, custa 0,85"* e *"A Ana levou 3 de morango fiado"* (ele vai perguntar se a Ana é cliente nova).
5. No celular, o mesmo conector aparece no app do Claude. Dá para ditar em vez de digitar.

Na primeira vez que o Claude usar uma ferramenta que grava, ele pede permissão. Dá para escolher "permitir sempre" para as do Caderninho.

**ChatGPT:** os conectores MCP personalizados ficam no **modo desenvolvedor** (*Configurações → Apps e conectores → Avançado*), disponível em alguns planos. Crie um conector com o mesmo link, sem autenticação.

## Se algo der errado

| Sintoma | O que fazer |
|---|---|
| Deploy falha em `npm ci` | Confira se o Root Directory é `/server` |
| Log mostra `self-signed certificate in certificate chain` | `DATABASE_SSL_CA` vazio ou incompleto: cole o arquivo inteiro, incluindo as linhas `BEGIN` e `END` |
| Log mostra `password authentication failed` | Senha errada na `DATABASE_URL`, ou símbolos na senha sem codificar |
| Log mostra `ENETUNREACH` ou endereço IPv6 | Você usou a conexão direta; troque pela **Session pooler** |
| `/saude` responde `{"ok":false}` | O servidor subiu mas não alcança o banco; veja o log |
| O domínio responde "Application failed to respond" | A porta do domínio (Networking) e a variável `PORT` precisam ser iguais (3000) |
| O Claude diz que não conseguiu conectar | Confira o link inteiro (com `/mcp/...`) e se `/saude` responde |
| Erro de certificado persiste | Como último recurso para destravar: tire `DATABASE_SSL_CA` e acrescente `?sslmode=no-verify` ao fim da `DATABASE_URL`. Continua cifrado, mas sem verificar o servidor. Me avise para corrigirmos |
