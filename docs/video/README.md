# Vídeo de demonstração

[`caderninho-demo.mp4`](caderninho-demo.mp4): 51 s, 1920×1080, com efeitos sonoros (ainda sem música). Mostra o uso no chat (Claude ou ChatGPT com o conector) e no painel.

Feito com [HyperFrames](https://hyperframes.heygen.com) (HTML + GSAP renderizado em MP4). Não faz parte do servidor e fica fora das regras do `CLAUDE.md` da raiz, como o protótipo.

| Cena | Tempo | Arquivo |
| --- | --- | --- |
| Abertura | 0–4,5 s | `compositions/intro.html` |
| Chat: anotar venda, fiado, quem deve, pedir o painel | 4,5–27 s | `compositions/chat.html` |
| Painel: início, fiado, extrato, cobrança no WhatsApp | 27–46 s | `compositions/painel.html` |
| Encerramento | 46–51 s | `compositions/outro.html` |

## De onde vêm os dados

Nada foi inventado à mão: as respostas do chat e o texto da cobrança são o que as ferramentas MCP devolveram (`registrar_venda`, `listar_devedores`, `gerar_cobranca`, `link_painel`) num caderno de demonstração ("Dudus da Vila"), e `assets/painel/*.png` são capturas do painel de verdade (390×844, tema claro). O link do painel aparece mascarado.

Para regravar as capturas depois de mudar o painel: suba o servidor com um banco local, crie o negócio de teste com `npm run criar-acesso`, anote as vendas pelo conector e capture `#inicio`, `#fiado` e o extrato da Ana com o Playwright. As coordenadas dos destaques em `painel.html` saem das caixas medidas nessas telas.

## Som

Os efeitos ficam em `assets/sfx/` (Pixabay, licença em `assets/sfx/CREDITS.md`) e são as tags `<audio>` no fim de `index.html`: digitação, envio, ferramenta chamada, toques no painel, trocas de tela e um impacto no encerramento. Cada um começa de modo que o pico do som caia um quadro depois da ação na tela.

Para pôr música: salve o MP3 em `assets/musica/` e acrescente em `index.html` um `<audio id="musica" class="clip" src="assets/musica/ARQUIVO.mp3" data-start="0" data-duration="51" data-volume="0.35" data-fade-in="1" data-fade-out="2" data-track-index="3">`.

## Comandos

Precisa de Node 22.19+ e FFmpeg.

```bash
cd docs/video
npx --yes hyperframes@0.10.7 preview      # editar vendo o resultado
npx --yes hyperframes@0.10.7 check        # lint, layout, contraste e movimento
npx --yes hyperframes@0.10.7 render -o caderninho-demo.mp4
```
