# Publicar o Caderninho: Neon (banco) + Render (servidor), os dois no plano grátis

Cerca de 30 minutos. No fim você terá um link `https://.../mcp/...` para colar no Claude ou no ChatGPT.

> Os nomes dos menus do Neon e do Render mudam com o tempo. Se algum não bater, procure pelo termo entre aspas na busca do painel. Confira também os limites atuais dos planos grátis nas páginas de preço deles.
> **A URL do banco (tem a senha) e o link do conector ficam só nos painéis.** Não coloque no código, no GitHub nem em chat.

## Como o plano grátis se comporta

- **Render grátis:** o servidor "dorme" depois de uns 15 minutos sem uso, e a primeira chamada depois disso demora até cerca de 1 minuto para acordar. O Claude pode desistir dessa primeira chamada; tentando de novo, funciona. Para evitar, o passo 4 deixa um serviço gratuito chamando `/ping` a cada 10 minutos (cabe nas horas grátis mensais de um serviço).
- **Neon grátis:** o banco adormece depois de alguns minutos parado e acorda sozinho em menos de um segundo. O `/ping` não toca no banco, de propósito, para ele poder dormir e não gastar as horas de processamento grátis.

## 1. Banco no Neon

1. Em [neon.tech](https://neon.tech), crie um projeto (**New Project**).
   - **Região:** a mesma do servidor no Render. Sugestão: **AWS US East 1 (N. Virginia)** no Neon e **Virginia (US East)** no Render. O servidor faz várias consultas por pedido, então banco e servidor perto um do outro fazem mais diferença do que estar perto do Brasil.
   - Versão do Postgres: a padrão serve.
2. No painel do projeto, clique em **Connect**. Deixe o **Connection pooling desligado** (conexão direta) e copie a string de conexão. Formato:
   ```
   postgresql://neondb_owner:SENHA@ep-nome-123456.us-east-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require
   ```
3. Troque `sslmode=require` por **`sslmode=verify-full`** (verifica o certificado do Neon; com `require` funciona igual, mas o log mostra um aviso). O `channel_binding=require` pode ficar ou sair: o driver ignora.

Não precisa criar tabelas: o servidor cria tudo na primeira vez que sobe. Não precisa de certificado extra (`DATABASE_SSL_CA` fica vazia): o certificado do Neon é de uma autoridade pública que o Node já conhece.

## 2. Servidor no Render

1. Em [render.com](https://render.com), **New → Web Service** e conecte o GitHub. Escolha o repositório `claude-repo1`.
2. Configuração:

   | Campo | Valor |
   |---|---|
   | Branch | `claude/whatsapp-client-management-k4s4a4` (ou `main`, se você juntar o trabalho nela antes) |
   | Root Directory | `server` |
   | Language / Runtime | **Docker** (o Render acha o `Dockerfile` dentro de `server`) |
   | Region | **Virginia (US East)** (a mesma do Neon) |
   | Instance Type | **Free** |

3. Em **Environment Variables**:

   | Variável | Valor |
   |---|---|
   | `DATABASE_URL` | a string do Neon do passo 1, com `sslmode=verify-full` |
   | `PUBLIC_URL` | deixe para depois do primeiro deploy (passo 2.5) |

   O Render define `PORT` sozinho; o servidor usa a que ele mandar. As variáveis `WHATSAPP_*` ficam de fora (robô do WhatsApp desligado).
4. Em **Advanced → Health Check Path**, coloque **`/ping`** (não `/saude`, que consulta o banco e o manteria sempre acordado).
5. **Create Web Service.** Quando terminar, o Render mostra o endereço, algo como `https://caderninho.onrender.com`. Volte em **Environment**, crie `PUBLIC_URL` com esse endereço (sem `/` no final) e salve; ele refaz o deploy.
6. Confira no **Logs**:
   ```
   [caderninho] migração aplicada: 001_inicial
   [caderninho] migração aplicada: 002_mcp
   [caderninho] migração aplicada: 003_fechar_api_publica
   [caderninho] ouvindo na porta ... · MCP em /mcp/<token>
   ```
   E no navegador: `https://SEU-ENDERECO/saude` deve mostrar `{"ok":true}`.

A cada mudança enviada para a branch escolhida, o Render publica de novo sozinho.

## 3. Criar o negócio e o link do conector

Os negócios são criados pelo **console do admin** (`https://SEU-ENDERECO/admin/<código>`), que mostra os links da dona e monta o convite pelo WhatsApp. O console também suspende e reativa negócios e troca os links da dona quando um vaza.

**Primeiro, o seu link de admin.** O plano grátis do Render não tem terminal, então use o **SQL Editor do Neon** (menu lateral do projeto). Cole, troque o e-mail e o nome e clique em **Run**:

```sql
with u as (insert into usuario (email, nome, eh_admin) values ('voce@exemplo.com', 'Seu nome', true) returning id),
     t as (select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as token),
     a as (insert into acesso (usuario_id, token_hash, descricao, escopo, expira_em)
           select u.id, encode(sha256(convert_to(t.token, 'UTF8')), 'hex'), 'criado no SQL Editor', 'admin', now() + interval '30 days' from u, t)
select token from t;
```

O resultado é um código de 64 letras e números. O link do console é:

```
https://SEU-ENDERECO/admin/CODIGO
```

Ele vale 30 dias. O banco guarda só uma impressão digital (hash) do código, não o código em si. Por isso ele aparece só agora: guarde o link no seu gerenciador de senhas. O histórico do SQL Editor pode guardar o resultado; se quiser, apague a consulta do histórico depois.

**Renovar o link de admin** (venceu ou vazou): rode a mesma consulta trocando a primeira linha por
`with u as (select id from usuario where lower(email) = lower('voce@exemplo.com') and eh_admin),`.
Para derrubar os links antigos antes, rode `update acesso set revogado_em = now() where escopo = 'admin' and revogado_em is null;`.

**Depois, no console:** preencha o nome do negócio, o nome e o celular da dona e toque em **Criar e gerar links**. Os links aparecem uma vez só; o botão **Enviar convite pelo WhatsApp** abre a conversa com a dona e a mensagem pronta. Para trocar os links da dona, use **Novos links da dona** no cartão do negócio.

*Alternativa, se você tiver Node 22 e o repositório no computador:*
```bash
cd server && npm ci
DATABASE_URL='postgresql://...sslmode=verify-full' PUBLIC_URL='https://SEU-ENDERECO' npm run criar-admin -- --email voce@exemplo.com --nome "Seu nome"
DATABASE_URL='postgresql://...sslmode=verify-full' PUBLIC_URL='https://SEU-ENDERECO' npm run criar-acesso -- "Dudus da Vila"   # sem o console
```

## 4. Manter o servidor acordado (opcional, recomendado)

Num serviço gratuito de monitoramento, como o [UptimeRobot](https://uptimerobot.com) ou o [cron-job.org](https://cron-job.org), crie um monitor HTTP para `https://SEU-ENDERECO/ping` a cada 10 minutos. Use `/ping`, nunca o link do conector (ele é secreto) nem `/saude`.

## 5. Conectar no Claude

1. No [claude.ai](https://claude.ai), **Configurações → Conectores → Adicionar conector personalizado**.
2. Nome: `Caderninho`. URL: o link do passo 3, sem OAuth. Com o login da seção 6, use `https://SEU-ENDERECO/mcp` e entre com o e-mail quando o Claude abrir a página.
3. Numa conversa nova, ative o conector no menu de ferramentas (ícone abaixo da caixa de texto).
4. Teste: *"Configura meu negócio: nome Dudus da Vila, Pix maria@email.com, nome Maria Silva, cidade Recife"*. Depois: *"Cadastra o dudu de morango a 2,50, custa 0,85"* e *"A Ana levou 3 de morango fiado"* (ele vai perguntar se a Ana é cliente nova).
5. No celular, o mesmo conector aparece no app do Claude. Dá para ditar em vez de digitar.

Na primeira vez que o Claude usar uma ferramenta que grava, ele pede permissão. Dá para escolher "permitir sempre" para as do Caderninho.

**ChatGPT:** os conectores MCP personalizados ficam no **modo desenvolvedor** (*Configurações → Apps e conectores → Avançado*), disponível em alguns planos. Crie um conector com o mesmo link, sem autenticação.

## 6. Login por e-mail e OAuth (Resend)

Sem este passo, tudo funciona só com os links secretos.

1. Em [resend.com](https://resend.com), **Domains → Add Domain**: cadastre um domínio seu e crie no DNS os registros que ele mostrar. Espere ficar **Verified**. Sem domínio verificado, o Resend só envia para o e-mail da sua própria conta.
2. **API Keys → Create API Key**, com permissão só de envio (*Sending access*).
3. No Render, em **Environment**, crie as duas variáveis e salve (`PUBLIC_URL` já precisa existir):

   | Variável | Valor |
   |---|---|
   | `RESEND_API_KEY` | a chave do passo 2 (segredo: só no Render) |
   | `EMAIL_REMETENTE` | `Caderninho <entrar@SEUDOMINIO>` |

   Com só uma delas preenchida o servidor não sobe, e o log diz qual falta.
4. Teste: abra um painel pelo link atual, toque em **Meu acesso**, cadastre o seu e-mail e confirme o código.
5. No Claude ou no ChatGPT, adicione um conector com `https://SEU-ENDERECO/mcp` (sem código no final) e entre com o mesmo e-mail. Depois, remova o conector antigo.

Quem já usa: cada pessoa cadastra o próprio e-mail em **Meu acesso**. Quem entra agora: preencha o e-mail ao criar o negócio (admin) ou ao adicionar a pessoa (Equipe), e o convite já sai sem link secreto.

## 7. Domínio próprio no endereço do site

Faça antes de as pessoas conectarem o Claude e o ChatGPT pelo login: depois, trocar o endereço exige conectar de novo.

1. No Render, **Settings → Custom Domains → Add Custom Domain**, com o seu domínio. Crie no DNS os registros que ele mostrar e espere ficar verificado e com certificado.
2. Abra `https://SEUDOMINIO/saude`. Só siga se responder `{"ok":true}`.
3. Troque a `PUBLIC_URL` para `https://SEUDOMINIO`. Nunca antes do passo 2: com o login ligado, as páginas do endereço antigo passam a levar ao novo.

Deixe o endereço `.onrender.com` ativo: os conectores antigos (`/mcp/<código>`) apontam para ele.

## Se algo der errado

| Sintoma | O que fazer |
|---|---|
| Deploy falha em `npm ci` ou "Dockerfile not found" | Confira se o Root Directory é `server` e o runtime é Docker |
| Log mostra `password authentication failed` | A `DATABASE_URL` está incompleta ou com a senha errada; copie de novo do Neon |
| Log mostra `getaddrinfo ENOTFOUND` | Endereço do banco digitado errado na `DATABASE_URL` |
| `/saude` responde `{"ok":false}` | O servidor subiu mas não alcança o banco; veja o log |
| SQL Editor: `relation "negocio" does not exist` | O servidor ainda não subiu nenhuma vez com sucesso (é ele que cria as tabelas). Confira o passo 2.6 |
| O Claude diz que não conseguiu conectar ou demorou demais | O servidor estava dormindo. Abra `https://SEU-ENDERECO/ping` no navegador, espere responder e tente de novo. Configure o passo 4 |
| O código não chega | Procure no spam. Depois, veja no log "o código por e-mail não saiu" (403: domínio não verificado no Resend). Sem essa linha, o e-mail digitado provavelmente não está cadastrado: a tela não avisa, de propósito |
| O Claude diz que o link é inválido | Confira o link inteiro, com `/mcp/` e o código de 64 caracteres |

## Outras opções de hospedagem do servidor

| Opção | Grátis? | Observação |
|---|---|---|
| **Render** (este guia) | Sim | Dorme sem uso; o passo 4 resolve |
| Google Cloud Run | Tem cota grátis mensal generosa | Acorda em 1 a 2 segundos, sem precisar de "mantenha acordado". Pede cartão de crédito para criar a conta |
| Railway | Não (teste com crédito, depois pago) | Mais simples, com terminal e banco no mesmo lugar |
| Cloudflare Workers | Sim, sem dormir | Exigiria adaptar o código (outro driver de banco e outro ponto de entrada) |
