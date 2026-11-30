# Robô do WhatsApp (adiado)

> Desligado desde 30/11/2026: a entrada de dados passou a ser o conector MCP no chat de IA (ver `docs/ARQUITETURA.md`). O código continua em `server/src/whatsapp/`, `server/src/fila.ts` e `server/src/processar.ts`, com testes. Ele liga sozinho quando as quatro variáveis `WHATSAPP_*` são preenchidas.

## Ligar ao WhatsApp (passo a passo na Meta)

A Meta muda os nomes das telas com frequência; se algo estiver diferente, a documentação oficial da Cloud API tem o guia "Get Started".

1. **Criar o app.** Em [developers.facebook.com](https://developers.facebook.com), crie um app do tipo **Empresa** e adicione o produto **WhatsApp**. A Meta cria uma conta de WhatsApp Business de teste com um **número de teste gratuito**.
2. **Cadastrar quem vai testar.** Em *WhatsApp → Configuração da API*, adicione o número da sua amiga (e o seu) como destinatários. O número de teste aceita até 5. Cada um recebe um código para confirmar.
3. **Copiar os dados para o `.env`:**
   - *ID do número de telefone* → `WHATSAPP_PHONE_NUMBER_ID`
   - *Token de acesso* → `WHATSAPP_TOKEN`. O token temporário vence em 24 h; para o piloto, gere um **token permanente** com um *usuário do sistema* no Gerenciador de Negócios, com as permissões `whatsapp_business_messaging` e `whatsapp_business_management`.
   - *Configurações do app → Básico → Chave secreta do app* → `WHATSAPP_APP_SECRET`
   - Os mesmos números do passo 2 → `NUMEROS_PERMITIDOS` (com 55 e DDD)
4. **Publicar o servidor** numa URL com HTTPS (veja abaixo). Para testar do seu computador, um túnel como `cloudflared tunnel --url http://localhost:3000` ou `ngrok http 3000` serve.
5. **Configurar o webhook.** Em *WhatsApp → Configuração*, coloque a URL `https://SEU-ENDERECO/webhook` e, em *Verificar token*, o mesmo texto de `WHATSAPP_VERIFY_TOKEN`. Clique em verificar. Depois, em *Campos do webhook*, assine **messages**.
6. **Testar.** Do celular cadastrado, mande "oi" para o número de teste. A resposta deve ser a boas-vindas do Caderninho.

