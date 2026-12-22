# uso-claude

> Por enquanto, só para macOS. A versão para Windows está a caminho.

Faixa acima do prompt do Claude Code e janela **All usage** com o uso do Claude por conversa, dia, semana de limite e mês: tokens, custo estimado, modelo, tempo, % do limite e peso do contexto. Não chama o Claude: não gasta tokens.

- `hooks/register.tsx`: captura (fim de cada resposta) e desenho. `hooks/usage.ts`: as contas. Testes: `claude plugin test .`
- Dados: `~/.claude/uso-claude/AAAA-MM.jsonl` (medido) e `AAAA-MM.import.jsonl` (reconstruído).
- Reconstruir o que ficou sem medir: `python3 scripts/import.py AAAA-MM-DD`. Pode repetir; não conta em dobro.
- Ativo em todas as conversas por `CLAUDE_CODE_PLUGIN_DIRS` no `~/.claude/settings.json`. Salvar aqui atualiza as conversas abertas: testar antes numa cópia.
