# Caderninho

Gestão de clientes, vendas e fiado para quem vende e atende pelo WhatsApp: a vendedora de dudu, o técnico de refrigeração, a manicure, o marmiteiro.

O atendimento continua no WhatsApp. O Caderninho guarda quem é cliente, o que comprou, quanto deve e quando precisa voltar, e abre a conversa no WhatsApp com a mensagem pronta (comprovante, cobrança, confirmação de horário, lembrete de manutenção). As vendas podem ser anotadas pelo app ou conversando com o Claude ou o ChatGPT, conectados ao Caderninho por MCP.

- **Protótipo:** [`docs/prototipo/index.html`](docs/prototipo/index.html). Abra no navegador do celular ou do computador; não precisa instalar nada. Vem com dados de exemplo.
- **Vídeo de demonstração (chat e painel):** [`docs/video/caderninho-demo.mp4`](docs/video/caderninho-demo.mp4), feito com HyperFrames ([como editar](docs/video/README.md)).
- **Ideia, funcionamento do fiado e próximos passos:** [`docs/PRODUTO.md`](docs/PRODUTO.md)
- **Conector MCP para Claude e ChatGPT (TypeScript):** [`server/`](server/README.md). A vendedora anota as vendas no chat de IA; a cobrança aos clientes sai pelo WhatsApp dela.
- **Plano e system design:** [`docs/ARQUITETURA.md`](docs/ARQUITETURA.md) (a seção 0 explica a mudança de escopo).
- **Piloto (roteiro, métricas e backup):** [`docs/PILOTO.md`](docs/PILOTO.md)
