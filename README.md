# Claude usage

A band above the Claude Code prompt and an **All usage** pane: tokens, estimated cost, model, time and limits by chat, day, limit week and month. For macOS and Windows. It never calls Claude, so it uses no tokens. Your data stays on your computer.

*[Português abaixo](#português)*

> The Windows version is new and still being tested on real machines. If something looks wrong, open an issue.

## Install

**Desktop app:** in the Code tab, click **+** next to the prompt box, then **Plugins** → **Add marketplace**, type `hpellegrini/claude-usage`, and add **uso-claude**.

**Terminal**, at the Claude Code prompt:

```
/plugin install uso-claude --marketplace hpellegrini/claude-usage
```

The band fills in after Claude's next answer.

## Good to know

- **Context, 5h and week** come from Claude and match your account. **Cost** is an estimate at API prices, not what your plan charges.
- Cost, tokens, time and chats cover only this computer.
- `reread` is the cost of Claude reading the conversation again on each answer. `Heavy chat` appears from 300k tokens of context: starting a new chat is cheaper.
- Data is in `.claude/uso-claude/` in your user folder. Uninstalling keeps it; delete the folder to erase it.

## Earlier usage (optional)

The band measures from the day you install it. To rebuild earlier days from your saved chats you need Python 3.9 or later. Get one answer from Claude with the band on, then ask Claude: *"run scripts/import.py from the uso-claude plugin, starting at 2026-12-01"*. It can be repeated without counting twice.

---

## Português

Uma faixa acima do prompt do Claude Code e um painel **All usage**: tokens, custo estimado, modelo, tempo e limites por conversa, dia, semana de limite e mês. Para Mac e Windows. Não chama o Claude, então não gasta tokens. Seus dados ficam no seu computador.

> A versão para Windows é nova e ainda está sendo testada em computadores reais. Se algo parecer errado, avise.

### Instalar

**App do Claude:** na aba Code, clique no **+** ao lado da caixa de mensagem, depois em **Plugins** → **Add marketplace**, digite `hpellegrini/claude-usage` e adicione o **uso-claude**.

**Terminal**, no prompt do Claude Code:

```
/plugin install uso-claude --marketplace hpellegrini/claude-usage
```

A faixa se preenche depois da próxima resposta do Claude.

### Bom saber

- **Context, 5h e week** vêm do Claude e valem para a conta toda. O **custo** é uma estimativa pelo preço da API, não o que o plano cobra.
- Custo, tokens, tempo e conversas contam só este computador.
- `reread` é o custo de o Claude reler a conversa a cada resposta. `Heavy chat` aparece a partir de 300 mil tokens de contexto: começar outra conversa sai mais barato.
- Os dados ficam em `.claude/uso-claude/`, na sua pasta de usuário. Desinstalar não apaga; para apagar, exclua essa pasta.

### Uso anterior (opcional)

A faixa mede a partir da instalação. Para reconstruir os dias anteriores pelas conversas salvas, é preciso ter Python 3.9 ou mais novo. Receba uma resposta do Claude com a faixa ligada e peça a ele: *"rode o scripts/import.py do plugin uso-claude a partir de 2026-12-01"*. Pode repetir, não conta em dobro.

---

## Development

`hooks/register.tsx` captures and draws, `hooks/usage.ts` does the math. Check with `claude plugin validate .` and `claude plugin test .`.
