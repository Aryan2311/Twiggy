# Twiggy architecture

```mermaid
flowchart TD
  Web[Genie browser] -->|chat and profile| API[Express]
  API --> Planner[Genie LangGraph workflow]
  Planner --> Client[Official MCP client]
  Planner <-->|Optional typed function calls| Model[Chat Completions endpoint]
  Client -->|Linked SDK transports| MCP[User-scoped MCP server]
  External[External MCP client] -->|Streamable HTTP POST /mcp with bearer token| MCP
  MCP --> Commerce[Validated commerce operations]
  API -->|REST actions| Commerce
  Commerce --> Seed[Restaurant and dish maps]
  Commerce --> DB[(Neon PostgreSQL or local SQLite)]
  DB --> Sim[Elapsed time simulator]
  Sim -->|SSE| Web
```

## Conversation flow

Start at [the chat route](src/routes/chat.js), which binds a user-scoped MCP client to a turn. [The graph](src/agent/genie.js) delegates interpretation to [intent.js](src/agent/intent.js). Commands, filters, multi-item requests and model-assisted searches have separate handlers. Only the graph's checkout node calls `place_order` on behalf of Genie.

Both [the MCP server](src/mcp/server.js) and REST handlers use [the commerce executor](src/commerce/service.js). It sends reads to a snapshot and writes to [the database transaction](src/storage/database.js). [The dispatcher](src/commerce/operations.js) validates arguments against [the shared schemas](src/commerce/schemas.js). [Cart validation](src/commerce/cart.js) runs on edits and again during [checkout](src/commerce/orders.js).

```mermaid
flowchart LR
  Interpret -->|Recommendation| Search --> Select
  Select -->|Match| UpdateCart --> Preview --> Stop
  Select -->|No match| Alternative --> Stop
  Select -->|Need detail| Stop
  Interpret -->|Edit or accept alternative| UpdateCart
  Interpret -->|Review| Preview
  Interpret -->|Explicit approval with current ID| Checkout --> Stop
  Interpret -->|Clarify, refuse, clear, track or cancel| Stop
```

Each request runs a bounded LangGraph.js workflow. A preview always ends the turn. No edge connects preview directly to checkout. A second confirmation also ends its turn. The next message reads durable commerce state again. This avoids keeping a worker open while the customer decides. There is no second graph checkpoint store containing competing versions of the cart. The model can propose search filters and choose from returned IDs. It cannot route a request to checkout.

## State and trust boundaries

The static catalogue loads from supplied JSON at startup. Restaurants have a stable ID and city, coordinates, rating, cuisine and availability. Each dish references one restaurant. An allowlist strips restaurant descriptions before search, presentation or tool output. Restaurant names are displayed as text. Neither restaurant data nor chat text executes code.

PostgreSQL twiggy_users rows contain a UUID, optional unique email, salted scrypt password verifier and JSONB state. The twiggy_sessions rows map a SHA-256 digest of a random 256-bit token to a user ID and expiry. Guest and eval users have no password. Identity comes from the bearer header. Tools accept no user ID. Users own one profile, cart lines, optional alternative, active confirmation and order snapshots. Orders keep original line prices, address, timestamp and status. The browser keeps its token in session storage.

## Decisions and invariants

1. Genie recognises explicit approvals, edits, tracking and cancellations first. A vague request or an edit without a target produces a question. For a concrete request the parser derives quantities and filters. Search ranks by dish rating, ETA and price. A suggested alternative requires acceptance before preview.
2. Commerce intersects the profile with additional filters. Jain requires vegetarian and jain_friendly. Eggetarian permits veg and egg. Nonveg permits all dietary categories. Missing profile budgets are uncapped. The server computes each price and checks the whole cart against the profile cap. One kitchen per cart keeps delivery rules simple.
3. ETA is the maximum preparation time plus Haversine travel at 25 km/h rounded up to whole minutes. Parallel preparation, a fixed speed and a city-centre fallback are approximations. is_open is authoritative.
4. A preview stores a random ID, exact lines, total and five-minute deadline inside the user's state. Changes clear it. Checkout revalidates the snapshot under SELECT FOR UPDATE on that user’s row in PostgreSQL or BEGIN IMMEDIATE in SQLite. Above ₹2,000 the first approval rotates the ID without creating an order. Final placement creates the order and clears the cart and confirmation in one commit. A replay, stale ID or another user cannot use it. The server enforces sequencing. External clients must collect human consent, since possession of an ID alone cannot prove it.
5. The simulator derives PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from elapsed time. Cancellation persists before the 30-second preparation boundary. SSE polls active orders every two seconds and idle sessions every twelve. The browser reconnects after bounded streams close.

## Time-based suggestions

The browser and agent share the IST windows in `public/meals.js`. The browser refreshes its shortcut every minute. The server calculates meal time independently when handling the request. For time-based lists, it ranks up to 100 filtered MCP results by dish-name patterns for the requested meal, then past orders, then the original commerce ranking. The patterns are heuristics because the dataset lacks serving schedules. Named dishes and cuisines bypass time ranking. If no pattern matches, the eligible alternatives remain available without a meal label.

## Shared cart

The host creates a 30-minute invitation through authenticated `POST /api/group`. The link keeps the user ID and random 256-bit secret in the URL fragment. The host tab keeps a copy in session storage. The database stores only the secret digest and expiry alongside the host's cart. Anyone with the link can read the shared items and add dishes through `POST /api/group/guest`. The guest page sends the invitation in a JSON body. It receives a limited menu and cart summary without the delivery address, account, approval or order history.

Guest writes recheck the invitation inside the host's transaction and use the same commerce validation as `add_to_cart`. Successful additions invalidate pending approvals and advance the revision. Host and guest pages poll while visible. Replacing or emptying the cart, changing profile, ending sharing or placing the order invalidates the link. Guests have no individual identity, so only the host removes items and checks out.

## Trade-offs

A single process hosts HTTP, MCP and Genie. External clients authenticate over Streamable HTTP. Genie connects an official SDK client to the same server factory through linked in-memory transports, using the authenticated chat identity. This removes a localhost port dependency. Read operations skip writes. Each mutation increments the user state revision inside a database transaction. Genie checks that revision before each write, so a slow recommendation cannot overwrite a concurrent edit from another MCP client.

Neon PostgreSQL stores each user’s commerce state as one JSONB snapshot. Row locks serialize concurrent writes for the same user across instances. Transactions only cover synchronous decisions and the state write. Model requests never hold row locks. Structural equality checks compare preview items without relying on JSON key order. The trade-off is rewriting order history on every mutation. Split historical orders into a separate table as usage grows. The local SQLite adapter uses the same domain logic. Vercel serves public assets and invokes the exported Express application. Each instance uses a bounded pool against Neon and requires DATABASE_URL.

The offline planner gives reproducible traces but has a narrow vocabulary. When configured, planner.js asks the model for a typed search or clarification. Genie combines explicit constraints and model suggestions, unions allergen exclusions and executes the search through MCP. A second call can clarify or select a dish ID from a request-specific enum. Only validated results reach cart mutation. Each model call has a ten-second timeout. Network outages, rate limits and provider server failures can return a read-only shortlist. An invalid function call stops the recommendation. A clear single-meal request can use one serving and the saved spending cap. Unresolved restrictions still require clarification. Edits, checkout and order management stay deterministic. Before production, add account recovery, rate limits, provider spending limits, session cleanup, per-device offer state and a trusted approval channel for external clients.

## Guardrail checks

The profile accepts canonical allergen IDs and common synonyms. Generic nuts exclude both peanuts and tree nuts. The chat parser also recognises lists with supported separators. Unknown profile values fail validation. Free-text parsing cannot detect every possible restriction.

Add and set mutations combine exclusions and retain the stricter price, diet and delivery limits. A clear or replacement starts a new cart subject to the authenticated profile. Before committing an order, commerce rechecks the basket, restaurant, address, amount, deadline and single-use confirmation inside the same transaction. A higher-value approval rotates the ID. Search, menu and cart decisions read the supplied catalogue without restaurant descriptions.
