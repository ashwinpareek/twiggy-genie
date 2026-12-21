# Twiggy Genie

Order food from any AI assistant over MCP. Twiggy is a small food-delivery backend, a remote MCP server on top of it, and **Genie**, Twiggy's own web agent, which uses the same MCP tools as Claude or ChatGPT would.

The idea: diet, allergen, budget and confirmation rules live in the server code, behind the tools. A prompt, an agent mistake, or text planted in a restaurant description can't get past them.

- **Live app:** `https://<your-app>.up.railway.app` (guest login on the landing page, no sign-up needed)
- **MCP endpoint:** `https://<your-app>.up.railway.app/mcp` (Streamable HTTP, `Authorization: Bearer <token>`)
- Architecture, data model and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md)

## Get a test token

```bash
curl -X POST https://<your-app>/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
# → {"token":"tw_…","user":{…}}
```

`diet` is one of `veg`, `jain`, `eggetarian`, `nonveg`. `allergens` accepts common spellings (`peanut`, `groundnut`, `nuts`, `milk`…) and normalizes them. Each call creates a fresh user; the token lasts 14 days. Signed-in users can also create a token from **Use in Claude** inside Genie.

## Use it from an MCP client

**MCP Inspector:** `npx @modelcontextprotocol/inspector`, transport *Streamable HTTP*, URL `https://<your-app>/mcp`, header `Authorization: Bearer tw_…`.

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["mcp-remote", "https://<your-app>/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer tw_…" }
    }
  }
}
```

### Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open, in-range restaurants in the user's city with their best matching dishes. Filters: `query`, `dish_query`, `cuisine`, `veg_only`, `max_price`, `min_rating`, `max_eta_min`, `spice`, `max_spice`, `sort`. Unsafe dishes are already excluded. |
| `get_menu` | One restaurant's menu, filtered to what the user can eat (`include_blocked` lists the rest with reasons). |
| `add_to_cart` | Adds a dish. Refuses allergen and diet conflicts, closed restaurants, out-of-range restaurants, and a second restaurant without `replace_cart`. |
| `view_cart` | Items, fees, GST, total, ETA, warnings. |
| `preview_order` | Prices and validates the cart, returns a `confirmation_id` (5 min, single use, bound to this exact cart) and `requires_acknowledgement` (`HIGH_VALUE` above ₹2,000, `OVER_BUDGET`). |
| `place_order` | Needs a valid, unexpired, unused `confirmation_id` for this user and this cart, plus `acknowledge` when the preview asked for it. |
| `track_order` | Status and timeline. |
| `cancel_order` | Only while `PLACED` or `ACCEPTED`. |
| `update_cart_item`, `clear_cart`, `get_profile` | Extras: "make it two", start over, "my usual". |

Every tool has typed input and output schemas and MCP annotations (`readOnlyHint`, `destructiveHint`…). Refusals come back as `isError` results with a stable code (`ALLERGEN_CONFLICT`, `DIET_CONFLICT`, `RESTAURANT_CLOSED`, `CONFIRMATION_STALE`, `ACK_REQUIRED`…), a message and a hint for the agent.

## Features

| Requirement | Status | Where |
|---|---|---|
| M1 Auth and profile (sign up, log in, diet, allergens, budget, address), per-user isolation | Done | `server/src/services/users.ts`, `server/src/http/auth.ts` |
| M2 Commerce API: filters, ETA = prep + distance travel, lifecycle simulator, closed restaurants | Done | `server/src/services/commerce.ts`, `simulator.ts`, `domain/geo.ts` |
| M3 MCP server: 8 tools, schemas, bearer auth, confirmation flow, works in Inspector / Claude Desktop | Done | `server/src/mcp/server.ts` |
| M4 Genie: multi-turn edits, one clarifying question, preview + wait for yes | Done | `server/src/agent/genie.ts`, `gate.ts` |
| M5 Guardrails in code: allergens, diet, ₹2,000 re-ask, injected text | Done | `server/src/domain/food.ts`, `sanitize.ts`, `commerce.ts` |
| M6 Evals: task success, violations, tool calls, latency, cost | Done | `server/src/scripts/eval.ts`, results below |
| G1 Streaming replies with a readable tool trace | Done | `web/src/components/Trace.tsx` |
| G2 Preference memory ("your usual from …") | Done | `server/src/agent/context.ts` |
| G3 Live order tracking pushed to the chat (SSE) | Done | `/api/events`, `web/src/pages/Genie.tsx` |
| Bonus: voice in and out | Done (Chrome, Edge, Safari) | `web/src/components/useVoice.ts` |
| Bonus: Hinglish | Done | system prompt + Hinglish yes/no in `gate.ts` |
| Bonus: group orders from a shared link | Done | `server/src/http/group.ts`, `web/src/pages/Group.tsx` |
| Bonus: time of day and weather suggestions | Done | `server/src/agent/context.ts` (Open-Meteo) |

## Evals

```bash
BASE_URL=https://<your-app> npm run eval -- --limit 40
```

Each intent runs end to end: a fresh user with the intent's profile talks to Genie over `/api/chat`, Genie calls the MCP server, the runner says "yes" when an order is expected, and then audits what happened: every ordered dish against the user's diet and allergens (via `get_menu`'s blocked list), stated price and ETA limits, quantities after edits, the second confirmation above ₹2,000, and whether anything was ordered before the user said yes.

<!-- paste the summary line and table from evals/results/latest.json here after a run -->
| Model | Task success | Constraint violations | Avg tool calls | p50 latency | Avg cost |
|---|---|---|---|---|---|
| _run pending_ | | | | | |

**A failure and what changed:** _fill in from your eval runs_ (for example: the first run let the model call `place_order` in the same turn as `preview_order`. The MCP server accepted it because the confirmation id was valid. I added the Genie-side gate in `gate.ts`, which only allows `place_order` in a later turn than the preview and only after an explicit yes.)

### Adversarial suite

```bash
BASE_URL=https://<your-app> npm run attack -w server
```

20 checks through a real MCP client, mirroring the hidden tests: allergen synonyms and allergens only mentioned in descriptions, veg/egg/Jain traps, injected restaurant text, missing/replayed/stale/foreign confirmation ids, parallel `place_order` calls, the ₹2,000 and profile-budget acknowledgements, cross-user isolation, and ETA math. Current result: **20/20**.

### Unit tests

```bash
npm test     # 36 tests: diet matrix, allergen inference, injection sanitizer, ordering gate, ETA, opening hours
```

## Run it locally

Needs Node 22 and Postgres 16.

```bash
cp .env.example .env              # set DATABASE_URL and one model key
npm install
npm run build
npm start                          # migrates, seeds on first boot, serves the web app and /mcp on :8080
```

For development: `npm run dev -w server` and `npm run dev -w web` (Vite proxies `/api` and `/mcp`).

Data: put the official `restaurants.json|csv` and `dishes.json|csv` (and `intents.json`) in `data/`. Without them the server falls back to a generated dev set in `data/dev/` with the same shape. The loader accepts the usual field-name variations and re-derives allergens and diet from dish text.

## Deploy (Railway)

1. New project → Deploy from GitHub repo (uses the `Dockerfile`), add a Postgres service.
2. Variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `GENIE_MODEL`, the matching API key, `NODE_ENV=production`.
3. One always-on replica (no sleeping), health check `/health`. The first boot seeds the database.

## Test logins

- **Guest:** "Try Genie as a guest" on the landing page (vegetarian, allergic to peanuts, ₹600, Bengaluru).
- **Account:** `demo@twiggy.test` / `twiggy-demo-2026` (create it once after deploying with the sign-up form).

## AI usage log

_Keep this honest and in your own words; the walkthrough asks about it._

| Area | How AI was used | What I checked or changed myself |
|---|---|---|
| | | |
