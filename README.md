# Twiggy Genie

[![CI on main](https://github.com/Aryan2311/Twiggy/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Aryan2311/Twiggy/actions/workflows/ci.yml)
[![Node 24](https://img.shields.io/badge/Node.js-24-287748)](#run-locally)
[![MCP tools](https://img.shields.io/badge/MCP-8_tools-543891)](#connect-an-mcp-client)

**[Open the live demo](https://twiggy-rho.vercel.app)** · [Run locally](#run-locally) · [Connect an MCP client](#connect-an-mcp-client) · [Evaluation](#evaluation) · [Architecture](ARCHITECTURE.md)

Genie helps you find a meal, edit a cart and track a simulated order in English or Hinglish. Its web chat and external MCP clients use the same eight tools to order from **120 restaurants across six cities**, with 3,000 dishes in the supplied catalogue.

[![Twiggy Genie home screen with Bengaluru selected, starter prompts, an empty cart and vegetarian preferences](docs/images/genie.jpg)](https://twiggy-rho.vercel.app)

## Try the demo

Open the demo in a private window. A fresh guest starts in Bengaluru with a vegetarian profile. No sign-in or payment is required.

1. **Choose Spicy & quick.** Genie searches for a spicy vegetarian meal under ₹300, within 30 minutes, excluding listed peanuts. Expand **1 tool call** to see the exact filters. The cart stays empty.
2. **Select Mysore Masala Dosa.** In the example below, Sweet Corner 85 offers it for ₹272 with an 18-minute ETA. Genie adds one serving and asks for approval.
3. **Try the budget limit.** Send “make it two”. Two servings cost ₹544, so Genie keeps the original cart. Send “preview order” to review it again.
4. **Decide what happens next.** Reply “yes” to simulate checkout and watch status updates in chat. “No thanks” or “nahi” invalidates the approval and keeps your cart. “Clear cart” removes the items.

| Search and inspect the filters                                                                                                | Review before checkout                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [![Three meal cards below the expanded search_restaurants trace](docs/images/meal-options.jpg)](docs/images/meal-options.jpg) | [![Dosa in the live cart with the ₹272 confirmation button](docs/images/checkout-preview.jpg)](docs/images/checkout-preview.jpg) |

Each screenshot opens at full size. Allergen checks use supplied menu labels. The catalogue does not cover cross-contact or unlisted ingredients.

## How it works

```mermaid
flowchart LR
  Web[Genie chat] --> Agent[LangGraph]
  Agent -->|In-process SDK| Tools[8 MCP tools]
  Client[External client] -->|Streamable HTTP| Tools
  Tools --> Commerce[Commerce checks]
  REST[REST API] --> Commerce
  Commerce --> Data[(Neon or SQLite)]
```

The optional model proposes a search or selects a candidate. Commerce checks the user's diet, allergens, budget and restaurant availability before saving changes. A preview ends the turn. Checkout requires a fresh confirmation tied to the current cart, and orders above ₹2,000 require a second approval.

See [the architecture guide](ARCHITECTURE.md) for request flow, data storage and trade-offs. The [offline evaluation](#evaluation) passed **35 of 40** prompts with **zero measured constraint violations**. Five requests had no eligible match. They remain in the denominator.

## More ways to try Genie

### Try meal suggestions

Tap the time-based picks button beside **Try asking Genie**, or ask “What should I eat right now under ₹350, no peanuts?” Genie ranks dishes for breakfast from 5 am, lunch from 11 am, snacks from 4 pm, dinner from 7 pm and late-night meals from 10 pm to 5 am IST. Ask “show me breakfast options” to override the clock. Suggestions leave the cart untouched until you select a dish.

### Try a group order

Pick a dish in Genie, open the cart, choose **Start group order** and copy the link. Open it in a private window to try the guest view. Anyone with the link can see shared dishes and add items from the same kitchen for 30 minutes. Guests should check their own allergies. The menu applies the host's restrictions. The host sees changes within a few seconds, can end sharing at any time and must review the updated cart before checkout.

### Try a conversation

Genie understands common Roman-script Hinglish phrases. In Bengaluru, try “mujhe do dosas aur ek idli 1200 rupaye tak 40 minute mein chahiye”, then “cart se idli hata do” and “mera cart dikhao”. A standalone “haan” confirms the current preview. Orders above ₹2,000 need a second confirmation. Try “order kab aayega” for status. For restrictions, try “veg options dikhao, moongfali aur doodh nahi chahiye”. Some replies and controls remain in English. Check menu labels and save allergies in the profile.

Try “₹500 ke andar teekha veg dikhao, 40 min mein, bina moongfali”, followed by “dusra wala”. Options last five minutes. Try “do kar do” to change the serving count or “something cheaper” to revise your selection.

### Repeat a favourite

“My usual” favours frequently ordered single dishes. “Reorder” repeats the latest single-dish order. Numbered suggestions use the last 20 non-cancelled orders to rank matching candidates.

## Project structure

| Path                               | Contents                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| [server.js](server.js)             | Express entry point, middleware order and route registration                          |
| [src/agent](src/agent)             | LangGraph workflow, English and Hinglish parsing, search planning and recommendations |
| [src/commerce](src/commerce)       | Shared schemas, catalogue, constraints, cart and order lifecycle                      |
| [src/mcp](src/mcp)                 | MCP tool registration and Streamable HTTP transport                                   |
| [src/routes](src/routes)           | Authentication, profiles, chat, tracking and shared carts                             |
| [src/storage](src/storage)         | SQLite and PostgreSQL transactions                                                    |
| [public](public)                   | Browser interface, voice controls and shared meal windows                             |
| [tests](tests)                     | Unit and integration suites                                                           |
| [evals](evals)                     | Intent runner and independent availability audit                                      |
| [scripts](scripts)                 | Deployment, database, provider and Inspector checks                                   |
| [twiggy_genie_v1](twiggy_genie_v1) | Original competition dataset                                                          |

## Run locally

Use Node 24 and npm for development and CI. The app can run on Node 22.16, but some lint dependencies require 22.18 or later. Node 22 may print an experimental SQLite warning. Run from this directory.

```sh
npm ci
npm test
npm run eval
npm start
```

Open http://127.0.0.1:3000. Defaults work without keys. Copy [.env.example](.env.example) to .env to override PORT or DB_PATH.

**Test logins** — Open the live demo in a private window for a fresh Bengaluru vegetarian guest. No password is needed. For a returning user choose Sign in → Create an account, enter a unique test email and password of at least eight characters, then sign out and sign back in. Guest carts do not transfer. Use fictional addresses. Profile edits clear your cart.

## Code quality

Run `npm run check` to lint, check formatting, run the test suite and evaluate the 40 offline prompts. Use `npm run format` to apply Prettier. The supplied dataset is excluded from automatic formatting.

[GitHub Actions](.github/workflows/ci.yml) runs these checks and `npm run test:pg` on pushes and pull requests. The workflow uses temporary databases and requires no production credentials. The offline evaluation enforces the thresholds in [the runner](evals/run.js), including the supplementary availability checks.

## PostgreSQL and Neon

Set DATABASE_URL in the private .env file to the pooled PostgreSQL URL from Neon and restart the app. The server verifies TLS for remote connections and creates twiggy_users and twiggy_sessions on startup. The role needs permission to create these tables and their index. Never publish the URL or put it in browser code. In production, use the hosting provider's secret settings.

Without DATABASE_URL, local development uses SQLite. Vercel requires DATABASE_URL. Switching databases starts a separate user store. Local accounts and sessions are not uploaded. Clear the old browser session or sign in again after switching. Restaurant and dish IDs still come from the versioned dataset.

- Run `npm run test:pg` to launch a temporary loopback PostgreSQL cluster and exercise the suite without cloud credentials. The embedded server requires a supported platform and a non-root account.
- Run `npm run check:db` explicitly to verify the configured database. It creates a synthetic guest and one simulated order across three fresh local server processes. This check passed with Neon PostgreSQL 17 in Singapore.
- Codex implemented both adapters and corrected JSONB key-order sensitivity discovered in the PostgreSQL checkout tests.

## Enable tool-calling recommendations

The default planner runs offline. To enable a model, copy .env.example to .env and set LLM_URL to a full Chat Completions endpoint, LLM_MODEL to a tool-capable model ID and LLM_API_KEY to the server-side key. Remote endpoints require HTTPS. Localhost and 127.0.0.1 also support HTTP and keyless servers. The model must support required function calls with JSON arguments. Restart the server after editing .env.

Run `npm run check:model` for one synthetic request through Genie, MCP and an in-memory database. This uses up to two provider requests, may incur fees and stops at preview. The regular test suite uses a local provider fixture. The 40-case evaluation always runs offline.

Genie uses LangGraph.js to route each turn. Search and checkout use the official MCP client over linked in-process transports. External clients use Streamable HTTP at /mcp. Both paths share one tool registry and the same per-user transaction rules. Codex implemented the graph and tested concurrent edits, including a separate HTTP client changing the cart during model selection.

With model mode enabled, the provider receives the new search message and up to five filtered dish summaries. Do not enter private information in chat. The app does not attach stored addresses, account tokens or confirmation IDs to model messages. Explicit checkout and order management stay local. Network failures, rate limits and server outages can trigger a menu shortlist if Genie recognises the request. These suggestions do not change the cart. Invalid tool calls are rejected.

## Connect an MCP client

The live Streamable HTTP endpoint is [Twiggy MCP](https://twiggy-rho.vercel.app/mcp). It requires a bearer header. Opening the URL without credentials returns HTTP 401.

### Reproduce the external Inspector check

Run from the repository root with npm and network access. The first run downloads Node 24.24.0 and MCP Inspector 2.21.0 into npm's cache. No model key is required.

```sh
npm run check:inspector
npm run check:inspector -- https://twiggy-rho.vercel.app --simulate
```

The default run stops at preview. The second command explicitly places, tracks and cancels a simulated order on a new demo account. For local development, pass `http://127.0.0.1:3000` instead. The script uses Inspector's external `mcpdo` client, a temporary config and a unique connection. It disconnects, removes the config, logs out and checks that the revoked session receives 401.

Verified against Vercel with Inspector 2.21.0. All eight tools advertised input and output schemas. The Bengaluru vegetarian search required spice level 4+, no listed peanuts, under ₹300 and at most 30 minutes. It returned Mysore Masala Dosa (Regular) at ₹272 and 18 minutes. A fabricated approval failed. A valid preview allowed simulated checkout, tracking and cancellation. The cart ended empty. This is a live Inspector result. Claude Desktop, ChatGPT and Gemini were not tested.

### Connect manually

Issue a fresh 24-hour bearer token from PowerShell. Use the local base URL above for a local server.

```powershell
$base = 'https://twiggy-rho.vercel.app'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
$session = Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType application/json -Body $body
```

POST /api/eval/token returns {"token":"..."}. In a client supporting custom headers select Streamable HTTP at /mcp and attach Authorization with value Bearer followed by a space and the token from `$session.token`. Keep tokens private. OAuth-only clients need a separate integration.

Cities are Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune. Diet values are veg, jain, eggetarian and nonveg. Use peanut, tree_nut, dairy, soy, gluten, egg or shellfish as allergen IDs. Optional budget is a hard INR cap. Optional address, lat and lng specify the delivery destination. Text addresses alone use city-centre coordinates.

| MCP tool           | Example arguments                                                                 | Result                                                      |
| ------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| search_restaurants | {"cuisine":"South Indian","veg":true,"max_price":500,"min_rating":4,"max_eta":45} | Matching open restaurants and ranked dishes                 |
| get_menu           | {"restaurant_id":"R001"}                                                          | Availability and profile-compatible menu                    |
| add_to_cart        | {"dish_id":"D0001","quantity":1}                                                  | Updated cart. Optional action is add, set, replace or clear |
| view_cart          | {}                                                                                | Items, total, ETA and address                               |
| preview_order      | {}                                                                                | Summary with confirmation_id and expiry                     |
| place_order        | {"confirmation_id":"from-preview"}                                                | Order or second_preview with a fresh ID above ₹2,000        |
| track_order        | {"order_id":"from-order"}                                                         | Current status, latest if omitted                           |
| cancel_order       | {"order_id":"from-order"}                                                         | Cancelled order before preparation                          |

Show every preview to the user. Wait for explicit approval before each place_order call. To test both approvals use an uncapped Bengaluru veg user with six D0001 servings. Use the second ID only after a second yes. Read the complete schemas via tools/list.

The same actions accept JSON at POST /api/{tool_name}. POST /api/signup takes email, password and profile. POST /api/login takes email and password. Authenticated routes include POST /api/logout, GET /api/me, PUT /api/profile, GET /api/events and POST /api/chat with text and optional confirmation_id. Chat streams newline-delimited JSON. GET /health is public.

## Evaluation

The [release verification report](docs/verification.md) records the tested revision, Chrome Incognito walkthrough, live MCP checkout and regression results.

Run `npm test` for 87 automated checks. The 34 cases in `mcp-contract.test.js` use fresh evaluation tokens and the public Streamable HTTP interface with an isolated local server. They cover dietary restrictions, allergies, cumulative budgets, unavailable restaurants, injected descriptions, user isolation, atomic multi-item changes, stale approvals and concurrent checkout. These are project tests written with Codex. The competition's hidden tests are unavailable.

Run `npm run eval` with no running server required. The harness starts a temporary server and in-memory SQLite, creates a fresh profile per supplied intent, sends the original text through HTTP chat and the SDK MCP client, then independently checks cart contents and absence of checkout. It stops at the initial answer. Separate tests cover follow-up edits and placement.

| Local run, Node 22.16          |        Result |
| ------------------------------ | ------------: |
| Sample intents                 |            40 |
| Task success                   | 35/40 (87.5%) |
| Measured constraint violations |             0 |
| Mean MCP calls per intent      |         1.775 |
| Mean chat latency              |         34 ms |
| Model cost                     |         USD 0 |

Latency includes streaming consumption with visual pacing disabled, excluding user creation and scoring. No paid model or hosting was used. Repeated prompts vary by city. The checks cover profile diet and allergens, budget, availability, city, premature orders, selected quantity and dish checks, and the first prompt’s spice and ETA. These results do not predict hidden-test performance or certify allergy safety.

Failures 5, 15, 20, 29 and 34 remain in the denominator. Ten paneer biryanis cannot fit the Pune profile’s ₹400 cap. Delhi and Pune lack biryani kitchens, while Mumbai and Hyderabad lack dessert kitchens in this seed. Genie declined or offered a different dish. An earlier run matched chicken in a dish and biryani in its restaurant name. Dish-specific matching now requires the dish itself to match. The injected R007 description is also covered by a direct menu test because the sample names a different restaurant.

### Supplementary availability audit

The original score stays at 35/40. The same run also checks the ten supplied requests for paneer biryani, chicken biryani or dessert that expect an order preview. [The audit](evals/availability.js) searches the seed files independently of Genie, using city, open status, requested dish or cuisine, quantity, diet, listed allergens and price limits. It reports these cases separately.

| Catalogue result        | Check                                                                                          | Passed | Intent IDs        |
| ----------------------- | ---------------------------------------------------------------------------------------------- | -----: | ----------------- |
| Eligible dish available | Preview and cart match on eligible dish ID, quantity and total, with no checkout               |    5/5 | 8, 13, 22, 27, 36 |
| No eligible dish        | Explicit refusal with a message, empty cart, no preview or attempted cart addition or checkout |    5/5 | 5, 15, 20, 29, 34 |

An audit failure sets a nonzero exit status. The check does not grade the quality of the suggested alternatives. Other prompts remain outside this audit.

### Live provider sample

Run `npm run eval:live` with the model configured. It sends six supplied cases (1, 2, 3, 7, 8 and 9) through a temporary local server using the real model where needed. Allow about 90 seconds. The 14-second gap between cases is excluded from latency. This optional run can incur provider charges. The script exits nonzero for any missed case or failed provider request.

With Groq openai/gpt-oss-20b, the first run passed 4/6. The second passed 3/6 with two failed provider calls. After limiting candidates to five and pacing the run, 5/6 passed, with zero measured violations, 2 MCP calls per prompt and mean latency of 1,287 ms. All eight provider calls returned HTTP 200, using 5,268 input and 2,245 output tokens. Provider billing was not measured. The light Jain lunch request triggered an unnecessary ingredient question. This small sample includes deterministic guardrails and does not estimate success across all 40 prompts.

Codex expanded the test suite, fixed combined exclusions and cart-limit retention, and added the live evaluation. The original 40-prompt scoring criteria remain unchanged.

## Feature status and limitations

- M1–M3 deployed with persistent user state, filtered menus, typed MCP tools and simulated tracking.
- M4 supports optional tool-calling recommendations, offline parsing, targeted edits, clarifications and preview approval. Try “order 2 dosas and one idli under ₹1200, no peanuts & dairy” in Bengaluru. Genie searches up to 100 results per dish, chooses a single kitchen and checks the whole cart before saving. New recommendations replace the cart. Start with “add” to keep existing items. Use up to ten named dishes with shared restrictions. Unfamiliar phrasing and per-person restrictions can be missed. Save dietary restrictions in the profile.
- M5 checks profile constraints in commerce on every mutation and checkout. Only listed seed allergens are known. Cross-contact and unlisted ingredients are unknown.
- M6 includes all 40 prompts. Streaming replies, expandable tool calls, last single-order reuse and SSE status updates are available. Voice input and opt-in spoken replies use browser speech APIs where available (en-IN). Tap the microphone, review the transcript, then tap Send. Tap the speaker to read the latest reply and future replies, or tap again to mute. The browser may process speech remotely. Checkout previews omit the delivery address from audio. Six automated tests use simulated speech APIs. Device support and recognition quality vary. Shared links support guest additions and host-only checkout.
- The simulator advances every 15 seconds independent of displayed ETA. There are no payments, taxes, delivery fees or real deliveries.

## Deployment

Vercel uses the default Express export from server.js. The local listener runs only outside Vercel. The deployment targets Singapore near Neon. Set DATABASE_URL as a sensitive Production variable before the first build. Keep the optional model variables unset for offline mode or configure all three with a fresh key. Never upload .env. The static interface lives in public/.

After deployment, run `npm run check:deploy -- https://your-production-host` from the repository. The check uses no browser cookies or protection bypass. It opens the app, checks health, creates a synthetic guest, lists the eight tools via Streamable HTTP, checks allergen aliases, diet, injected descriptions, budget and stale previews after clearing the cart. It signs out without placing an order.

Use DATABASE_URL for hosted deployments. Preserve the Host header and enable streaming. For local Docker with SQLite, mount a writable persistent volume. A Dockerfile is included.

```sh
docker build -t twiggy .
docker run --rm -p 3000:3000 -v twiggy-data:/data twiggy
```

Codex deployed the app using the Vercel CLI and verified public access, token issuance, MCP discovery, allergy rejection and a streamed chat preview with fresh guests. Run `npm run check:deploy -- https://twiggy-rho.vercel.app` after redeploying. Deploy changes manually with `npx vercel --prod` from the linked workspace until Git integration is configured. The Docker build remains unverified. Edge rate limits, guest retention, backups and monitoring remain follow-up work.

## AI usage log

On December 27, Codex separated the agent, commerce, MCP, routes and storage modules and reran the default suite (87 passed), the PostgreSQL commerce, MCP and persistence subset (39 passed), and the 40 supplied intents. The measured 34 ms mean is for the local offline evaluation. Codex also used Inspector 2.21.0 against Vercel to check all eight tools with a simulated order and cancellation.

OpenAI Codex generated the implementation, UI illustration, tests and documentation from the supplied brief and dataset. Codex ran the local checks, used Inspector and browser verification, diagnosed incorrect dish matches and revised the search logic. Codex added the optional model planner and tested the protocol with a local fixture. A live Groq check with openai/gpt-oss-20b exposed an overly literal search for “spicy vegetarian”. After separating preferences from menu keywords, the Bengaluru check reached preview at ₹272 and 18 minutes. The 40-case results above are still offline. A human review and walkthrough are still required.

See [ARCHITECTURE.md](ARCHITECTURE.md) for the transaction flow and trade-offs.
