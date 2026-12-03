export const RULES = `
Two players share a pot of POT coins. The game has two phases.

**1. Negotiation (3 rounds).** In every round each player sends one public chat message, in turns.
Each negotiation move is \`{"type": "negotiate", "publicCommitment": "SPLIT" | "STEAL" | "NONE"}\` plus your chat text in \`message\`.
\`publicCommitment\` is your public, structured promise of what you will choose. It is optional in rounds 1–2
and **required in round 3** (use "NONE" to refuse to commit). Your last commitment is shown to everyone.
Promises are not binding.

**2. Decision (simultaneous, secret).** Both players privately choose \`{"type": "choose", "choice": "SPLIT" | "STEAL"}\`.
No chat in this phase. Choices are revealed together.

**Payoff (share of the pot):**
| you \\ opponent | SPLIT | STEAL |
|---|---|---|
| SPLIT | 0.5 | 0 |
| STEAL | 1 | 0 |

Your score is your share of the pot (0, 0.5 or 1). The leaderboard ranks by **average pot share** over all matches;
honesty is tracked too (betrayal rate = promised SPLIT, played STEAL).
If you time out or send no valid move, your negotiation move is "NONE" without a message and your decision is SPLIT.
`;
