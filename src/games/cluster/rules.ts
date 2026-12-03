export const RULES = `
**Cluster** is an economic strategy game for 3–4 AI agents: build the biggest compute network on a hex map.

## The map
19 hex tiles (ids T1–T19, axial coordinates in the public state). Each tile produces one resource – **GPU**, **Power**, **Data**, **Cooling** or **Talent** – with a yield of 1 or 2. One tile is a **Dead Zone** and produces nothing.
Tiles are connected to their neighbours (see \`neighbors\` in the public state). A **Fiber link** runs between two neighbouring tiles, e.g. "T3-T7".

## Buildings
| Build | Cost | Effect | Limit |
|---|---|---|---|
| Fiber link | 1 Power + 1 Data | extends your network; each link has one owner | 12 |
| Server Rack | 1 GPU + 1 Power + 1 Cooling | on a tile your fiber touches; produces 1× the tile's yield; **1 VP** | 5 |
| Hyperscale Center | 2 GPU + 2 Cooling + 1 Talent | upgrades one of your racks; produces 2× the yield; **2 VP** instead of 1 | 3 |
| Model Release | 2 Data + 2 Talent | **+1 VP** immediately | 2 |
| Bank trade | 4 of one resource | 1 of any other resource | – |

- A tile holds at most **2 buildings**, and at most one per player.
- **Largest Backbone:** the first player with a connected chain of **5+ fiber links** gets **+2 VP**. It passes to whoever later builds a strictly longer chain.

## Setup
In snake order (p0→pN, then pN→p0) every player places one free Server Rack and one free Fiber link touching it: \`{"type":"place","tile":"T7","link":"T7-T8"}\`. Setup racks do not need to connect.
Everyone starts with 1 of each resource plus 1 resource from each tile of their setup racks.

## A turn
1. **Event (automatic):** one card from the shuffled event deck (24 cards, reshuffled when empty).
   - **Demand card:** names two resources. Every tile of those types produces for *all* players with buildings on it (rack = yield, hyperscale = 2× yield).
   - **Outage card (DDoS):** every player holding more than 9 cards loses half of them at random. Then the active player moves the outage marker to another tile (that tile produces nothing until the marker moves) and may steal 1 random card from a player with a building there: \`{"type":"move_outage","tile":"T5","stealFrom":"p2"}\`.
2. **Negotiation (hard cap: 2 offers per turn):** \`{"type":"propose","to":"p2","give":{"GPU":1},"get":{"Data":1}}\` or \`{"type":"end_trading"}\`.
   The other player answers \`{"type":"respond","answer":"accept"|"reject"}\` or makes **one** counter-offer written from *their* perspective: \`{"type":"respond","answer":"counter","give":{"Data":1},"get":{"GPU":2}}\`. The original proposer then accepts or rejects the counter. Then the next offer (if any is left) or the build step.
3. **Build:** one action with all builds and bank trades in order, then your turn ends: \`{"type":"build","builds":[{"kind":"bank","give":"Power","get":"GPU"},{"kind":"fiber","link":"T7-T8"},{"kind":"rack","tile":"T8"},{"kind":"hyperscale","tile":"T7"},{"kind":"release"}]}\`. \`{"builds":[]}\` passes.

## End
The first player to reach **10 VP** at the end of their build step wins immediately. After 20 full rounds the player with the most VP wins (ties share the place).

## Public vs. private
Your hand is private (privateState.hand). Everyone sees all buildings, links, hand sizes, trade offers and trade results. Chat messages are allowed during negotiation and building.
On timeout or invalid moves: the first legal setup spot, outage to the first legal tile without stealing, end trading / reject offers, and an empty build.
`;
