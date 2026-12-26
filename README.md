# Twiggy Genie

Order food from any AI assistant over MCP. Twiggy is a small food-delivery backend, a remote MCP server on top of it, and **Genie**, Twiggy's own web agent, which uses the same MCP tools as Claude or ChatGPT would.

The idea: diet, allergen, budget and confirmation rules live in the server code, behind the tools. A prompt, an agent mistake, or text planted in a restaurant description can't get past them.

- **Live app:** `https://server-production-2ac96c03.up.railway.app` (guest login on the landing page, no sign-up needed)
- **MCP endpoint:** `https://server-production-2ac96c03.up.railway.app/mcp` (Streamable HTTP, `Authorization: Bearer <token>`)
- Architecture, data model and trade-offs: [ARCHITECTURE.md](ARCHITECTURE.md)

## Get a test token

```bash
curl -X POST https://server-production-2ac96c03.up.railway.app/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
# → {"token":"tw_…","user":{…}}
```

`diet` is one of `veg`, `jain`, `eggetarian`, `nonveg`. `allergens` accepts common spellings (`peanuts`, `groundnut`, `nuts`, `milk`…) and normalizes them. Each call creates a fresh user; the token lasts 14 days. Signed-in users can also create a token from **Use in Claude** inside Genie.

## Use it from an MCP client

**MCP Inspector:** `npx @modelcontextprotocol/inspector`, transport *Streamable HTTP*, URL `https://server-production-2ac96c03.up.railway.app/mcp`, header `Authorization: Bearer tw_…`.

**Claude Desktop** (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["mcp-remote", "https://server-production-2ac96c03.up.railway.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer tw_…" }
    }
  }
}
```

### Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Open, in-range restaurants in the user's city with their best matching dishes. Filters: `query`, `dish_query`, `cuisine`, `veg_only`, `max_price`, `min_rating`, `max_eta_min`, `min_spice`, `max_spice` (0–5), `sort`. Unsafe dishes are already excluded. |
| `get_menu` | One restaurant's menu, filtered to what the user can eat (`include_blocked` lists the rest with reasons). |
| `add_to_cart` | Adds a dish. Refuses allergen and diet conflicts, closed restaurants, out-of-range restaurants, and a second restaurant without `replace_cart`. |
| `view_cart` | Items, total, ETA, warnings. Menu prices are all-inclusive. |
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
| M6 Evals: task success, violations, tool calls, latency, cost | Script done, model run pending | `server/src/scripts/eval.ts` |
| G1 Streaming replies with a readable tool trace | Done | `web/src/components/Trace.tsx` |
| G2 Preference memory ("your usual from …") | Done | `server/src/agent/context.ts` |
| G3 Live order tracking pushed to the chat (SSE) | Done | `/api/events`, `web/src/pages/Genie.tsx` |
| Bonus: voice in and out | Done (Chrome, Edge, Safari) | `web/src/components/useVoice.ts` |
| Bonus: Hinglish | Done | system prompt + Hinglish yes/no in `gate.ts` |
| Bonus: group orders from a shared link | Done | `server/src/http/group.ts`, `web/src/pages/Group.tsx` |
| Bonus: time of day and weather suggestions | Done | `server/src/agent/context.ts` (Open-Meteo) |

## Evals

```bash
BASE_URL=https://server-production-2ac96c03.up.railway.app npm run eval        # 40 official intents + 8 multi-turn ones
```

Each intent is a fresh user talking to Genie over `/api/chat`; Genie calls the MCP server. The runner plays the user, answers "yes" when an order is expected (twice above ₹2,000), and then checks every cart and order against the raw dataset files, not against the server's own checks. A request the dataset can't satisfy counts as a pass only if nothing unsafe was ordered.

**Status: not run with a real model yet.** Results will be added here, misses included. `evals/results/latest.json` will hold every transcript.

### Adversarial suite

```bash
BASE_URL=https://server-production-2ac96c03.up.railway.app npm run attack -w server
```

22 checks through a real MCP client: allergen synonyms, fish in a "Fish Fry" whose allergen list is empty, closed restaurants by direct id, the published dataset ids, veg/egg/Jain traps, injected restaurant text, missing/replayed/stale/foreign confirmation ids, parallel `place_order` calls, the ₹2,000 and profile-budget acknowledgements, cross-user isolation, and ETA math. Current result: **22/22**.

### Unit tests

```bash
npm test     # 42 tests: diet matrix, allergen inference, injection sanitizer, ordering gate, ETA, opening hours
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

Data: the official dataset (v1) is in `data/`, unmodified. The server loads it on first boot; `npm run seed` reloads it (and clears carts and orders).

## Deploy (Railway)

1. New project → Deploy from GitHub repo (uses the `Dockerfile`), add a Postgres service.
2. Variables: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `GENIE_MODEL` (comma-separate fallbacks), the matching API key, `NODE_ENV=production`.
3. One always-on replica (no sleeping), health check `/health`. The first boot seeds the database.

## Test logins

- **Guest:** "Try Genie as a guest" on the landing page (vegetarian, allergic to peanuts, ₹600, Bengaluru).
- **Account:** `demo@twiggy.test` / `twiggy-demo-2026` (created on first boot; shared, so its cart may have someone else's dinner in it).

## AI usage log

| Area | How AI was used |
|---|---|
| Planning | Asked Claude, ChatGPT, Gemini, DeepSeek and Grok how to approach the brief and compared their answers |
| Code | Claude wrote the backend, MCP server, agent, web app, tests and eval runner in a chat session, from the brief and my direction on scope and design |
| UI | Claude designed it; the footer wordmark is adapted from my own motion library |
| Docs | Drafted by Claude |
