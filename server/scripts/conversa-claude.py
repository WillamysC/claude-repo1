import json, subprocess, sys
"""
Conversa de teste com o Claude de verdade (Claude Code em modo não interativo) ligado ao conector.

Uso:
  1. Suba o servidor e crie um negócio de teste:  npm run criar-acesso -- "Teste"
  2. Grave o link num arquivo de configuração MCP (fora do repositório, é um segredo):
       {"mcpServers": {"caderninho": {"type": "http", "url": "http://localhost:3000/mcp/CODIGO"}}}
  3. python3 scripts/conversa-claude.py /caminho/da/pasta-com-o-mcp.json

Cada turno custa centavos de dólar na conta do Claude Code. Mostra as ferramentas chamadas,
o que o servidor respondeu e o que o Claude disse.
"""
S = sys.argv[1]  # pasta onde está o mcp.json
turnos = [
  "Oi! Configura meu negócio: nome Dudus da Vila, Pix dudus@exemplo.com, nome Maria Silva, cidade Recife.",
  "Cadastra meus dudus: morango 2,50 (custa 0,85 pra fazer), leite ninho 3,00 (custa 1,10) e maracujá 2,50 (custa 0,80).",
  "a ana levou 3 de morango, fiado",
  "sim, é cliente nova. O nome dela é Ana Paula",
  "a bia pegou 2 ninho e 1 maracujá, pagou 3 no pix e o resto fica pra depois",
  "o josué pagou 10",
  "a Ana pagou 5 reais em dinheiro",
  "ops, errei, não era a Ana, desfaz isso",
  "quem tá devendo?",
  "cobra a ana",
  "a luz do freezer dá uns 90 por mês e o celular 50. Como tá o mês, tô tendo lucro?",
]
sessao = None
for i, t in enumerate(turnos, 1):
    cmd = ["claude", "-p", t, "--output-format", "stream-json", "--verbose", "--mcp-config", f"{S}/mcp.json", "--strict-mcp-config",
           "--allowedTools", "mcp__caderninho", "--disallowedTools", "Bash,Read,Write,Edit,Glob,Grep,WebFetch,WebSearch,Task,TodoWrite,NotebookEdit",
           "--append-system-prompt", "Quem conversa com você é a dona de um pequeno negócio, pelo celular. Responda em português, curto. Use as ferramentas do Caderninho."]
    if sessao: cmd += ["--resume", sessao]
    out = subprocess.run(cmd, capture_output=True, text=True, timeout=300, cwd=S).stdout
    print(f"\n===== {i}. ELA: {t}")
    for linha in out.splitlines():
        try: ev = json.loads(linha)
        except Exception: continue
        if ev.get("type") == "system" and ev.get("subtype") == "init":
            sessao = ev["session_id"]
            mcp = [s for s in ev.get("mcp_servers", []) if s.get("name") == "caderninho"]
            if i == 1: print("   [conector:", mcp, "]")
        if ev.get("type") == "assistant":
            for b in ev["message"]["content"]:
                if b.get("type") == "tool_use":
                    print(f"   → {b['name'].replace('mcp__caderninho__','')}({json.dumps(b['input'], ensure_ascii=False)})")
        if ev.get("type") == "user":
            for b in ev["message"]["content"]:
                if isinstance(b, dict) and b.get("type") == "tool_result":
                    c = b.get("content"); txt = c if isinstance(c, str) else " ".join(x.get("text","") for x in c if isinstance(x, dict))
                    print("     ⇠ " + txt.replace("\n", " | ")[:300])
        if ev.get("type") == "result":
            print("   CLAUDE: " + (ev.get("result") or "").replace("\n", "\n           "))
            print(f"   (US$ {ev.get('total_cost_usd', 0):.3f})")
