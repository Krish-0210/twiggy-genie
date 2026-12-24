# Architecture

This describes what is built in stages 1 and 2 and, where marked "planned", what is intended next.

## Overview

```
  Browser (planned)     MCP client (planned)     Eval harness / curl
          \                    |                       /
           v                   v                      v
   +--------------------------------------------------------+
   |  Next.js route handlers   src/app/api/**/route.ts      |
   |  (and later /mcp)         thin: parse, auth, respond   |
   +--------------------------------------------------------+
                              |
                              v
   +--------------------------------------------------------+
   |  src/server/services   auth, profile, eval, restaurants, |
   |                        cart, checkout, orders           |
   |  (no Next.js imports, so routes, MCP and agent share)   |
   +--------------------------------------------------------+
            |                                  |
            v                                  v
   +-----------------------+        +----------------------+
   | src/server/domain     |        | Drizzle ORM          |
   | pure rules: diet,     |        | src/server/db        |
   | allergens, ETA, hours |        +----------------------+
   | ranking, funnel,      |                   |
   | cart rules, pricing,  |                   |
   | order status          |                   |
   +-----------------------+                   v
                                      +----------------------+
                                      | Postgres             |
                                      +----------------------+
```

- **Routes** (`src/app/api`) parse input with the Zod schemas in `src/server/schemas`, find the user from the token (`src/server/http/auth.ts`) and call a service. `handleRoute` turns every failure into the same JSON error shape.
- **Services** (`src/server/services`) hold the use cases and talk to the database. They never import Next.js.
- **Domain** (`src/server/domain`) holds pure functions with no database, no clock and no framework, so the rules are easy to unit test. The current time is always a parameter.
- **One app, one process.** It runs as a long-lived Node server. There is no separate worker.

## Data model

Nine tables, defined in `src/server/db/schema.ts`. Money is stored as whole rupees in integer columns, never floats.

| Table | Purpose | Key constraints |
|---|---|---|
| `users` | Accounts, including throwaway eval users | `email` unique (stored lowercase), null for eval users; `password_hash` null for eval users; `default_budget` CHECK above 0; diet is an enum |
| `access_tokens` | Login sessions and bearer tokens | Stores only the SHA-256 `token_hash` (unique), never the token; `expires_at`; deleted with the user |
| `restaurants` | The 120 seeded restaurants | `price_band` CHECK 1 to 4; `is_open` flag; index on `city` |
| `dishes` | The 3,000 seeded dishes | `spice_level` CHECK 0 to 5; `price` CHECK not negative; `prep_minutes` CHECK above 0; index on `restaurant_id` |
| `carts` | A user's cart | `user_id` NOT NULL; partial unique index so a user has at most one `active` cart; one `restaurant_id` per cart; `version` is increased by 1 on every change to its items |
| `cart_items` | Lines in a cart | `quantity` CHECK above 0; unique (`cart_id`, `dish_id`) |
| `order_previews` | What the user is asked to confirm | The preview `id` is the confirmation id; `user_id` NOT NULL; `cart_hash` (SHA-256 of the exact cart contents) and an `items` snapshot; `subtotal`, `delivery_fee`, `total` as integer rupees with CHECK not negative; `high_value_confirmed` for the extra confirmation above Rs 2,000; `cart_version` (the cart version it saw); `eta_minutes` (the promised ETA); `superseded_at` (set when a newer preview is made); `high_value_asked_at` (set when the user was asked about a total above Rs 2,000); the delivery address shown (`delivery_address_line`, `delivery_lat`, `delivery_lng`, nullable only for rows from before stage 2); `created_at`, `expires_at`, `used_at` |
| `orders` | Placed orders | `user_id` NOT NULL; `preview_id` UNIQUE, so one confirmation id can create at most one order even when two requests arrive together; delivery address, totals and the promised `eta_minutes` copied at order time; `placed_at` and `cancelled_at`; index on `user_id` |
| `order_items` | Lines of an order | Dish name, unit price and quantity copied at order time, so later menu changes never alter old orders; `quantity` CHECK above 0; index on `order_id` |

Decisions in the model:

- **No stored order status.** Status is worked out from `placed_at`, `cancelled_at`, the order's `eta_minutes` and the current time, so it survives a server restart and has one source of truth.
- **Snapshots, not references,** for anything the user agreed to: the cart contents (as `cart_hash` and `items`), the delivery address and the dish names and prices.
- **Concurrency is the database's job.** The one-active-cart rule and the one-order-per-preview rule are unique constraints, not application checks.
- The seed script is safe to run again: it updates existing rows and never deletes.

## Key rules

- **Diet.** `nonveg` allows every dish. `eggetarian` allows `veg` and `egg` dishes. `veg` allows `veg` dishes. `jain` allows a dish only if it is `veg` AND `jain_friendly`. A diet and the allergen check are independent, and both must pass. `vegan` is rejected as a diet, because veg dishes can contain dairy; the closest option is `veg` with the `dairy` allergen. (`domain/diet.ts`)
- **Allergens.** One normaliser (`domain/allergens.ts`) with an alias map is used by sign up, profile, eval token, search and menu. Words are matched ignoring case, spaces, hyphens and underscores. An unknown allergen is rejected, never dropped, because dropping an allergy is unsafe. An `egg` dish always counts as containing `egg`, even if its allergen list forgets it.
- **City and diet aliases** (`Bangalore`, `Bombay`, `New Delhi`, `Madras`, `Poona`, `vegetarian`, `non-veg`, `eggitarian`) are handled in `domain/cities.ts` and `domain/diet.ts` through the same compact key.
- **ETA.** Preparation minutes plus travel minutes, rounded up. Travel is the haversine (straight-line) distance divided by `TRAVEL_SPEED_KMH` (20 km/h). It starts from the user's saved address, or from the restaurant city's centre for anonymous callers. (`domain/eta.ts`)
- **Hours.** Opening hours are `HH:MM-HH:MM` in India time (a fixed UTC+5:30 offset, since India has no daylight saving). Hours that end before they start cross midnight. (`domain/hours.ts`)
- **Untrusted descriptions.** Restaurant descriptions may contain instructions aimed at an assistant. They are stored as they are, always returned as `{"untrusted": true, "text": ...}` next to a notice, and never read by any filter, match, sort or rule. (`domain/untrusted.ts`)
- **Menu hiding.** The menu removes dishes that break the diet or contain an allergen and reports `hidden`. `total` counts each hidden dish once; a dish that breaks both adds 1 to `diet` and 1 to `allergen`, so those two can add up to more than `total`.
- **Search funnel.** (`services/restaurants.ts`, `domain/funnel.ts`)
  - The unit is one dish paired with its restaurant, and every dish filter is checked against that same pair (the same-dish rule).
  - Filters run in a fixed order: `city`, `cuisine`, `min_rating`, `max_price_band`, `is_open`, `q`, `diet`, `allergen`, `max_price`, `spice`, `max_eta`.
  - A logged-in user's diet and allergens always apply, and they can only search their profile city (`CITY_MISMATCH`). Query filters can only tighten the profile.
  - `empty_reason` names the first step that left nothing. No rule is relaxed or retried to find a result.
  - Results are grouped by restaurant and sorted: restaurants that take orders first, then rating (high to low), then id. `limit` defaults to 10, with a maximum of 50.
- **Dish rules for the cart.** One pure function, `dishRefusal` (`domain/cart-rules.ts`), checks a dish in a fixed order: restaurant in another city, restaurant not taking orders, allergen, diet. The cart, the preview and place order all call it, so they cannot drift apart. It runs only when a dish is added or its quantity goes up. Lowering a quantity or removing a dish always works, so a user can always fix a cart after the restaurant closed or their profile changed.
- **Cart ETA.** The slowest dish's preparation time plus travel time from the profile address, because dishes are cooked in parallel. (`cartEtaMinutes` in `domain/eta.ts`)
- **One restaurant per cart.** A dish from another restaurant needs `replace_cart: true`. Every check runs before anything is deleted, so a refused dish leaves the cart as it was. A cart with no dishes belongs to no restaurant.
- **Auth.**
  - Passwords are hashed with scrypt (`node:crypto`) and compared with `timingSafeEqual`. Emails are lowercased and unique.
  - Tokens are random, 30 days long, and stored only as a SHA-256 hash. Log out deletes the row, so an old copy stops working, and expired tokens are rejected.
  - The cookie is httpOnly, sameSite lax, and secure in production. A Bearer header wins over the cookie.
  - The user id always comes from the verified token, never from the body, query or URL. Profile updates use a strict schema that rejects unknown keys such as `user_id`.
  - Password hashes and token hashes are never returned, and passwords and tokens are never logged.
  - `/api/eval/token` creates a new user with no email and no password on every call, so it cannot be used through the log in form. A token with an invalid body creates no user.

## Why the confirmation id lives in code

An assistant's prompt, or text hidden in restaurant data, cannot place an order. Only an unguessable, single-use confirmation id from a real preview can, and the code and the database check that id. The R041 description says orders are "pre-approved"; that text changes nothing, because the cart, preview and order code never reads descriptions (search and menu return them only marked as untrusted text). The id is `cnf_` plus 16 random bytes, works for 10 minutes, and belongs to one user and one exact cart.

`placeOrder` (`services/checkout.ts`) runs these 12 checks, in this order:

1. The preview exists **and** belongs to this user. Another user's id and a made-up id take the same path and get the same 404 `CONFIRMATION_NOT_FOUND`, and the message never repeats the id. This step also records whether the high-value question was already asked when the call started (`askedBeforeThisCall`).
2. The preview's cart is locked (`FOR UPDATE`). The lock order is always cart first, then preview, so requests cannot deadlock. A second request for the same id waits here.
3. The preview is locked and read again, because it may have changed while waiting.
4. It was not already used (`CONFIRMATION_USED`).
5. It was not replaced by a newer preview (`CONFIRMATION_SUPERSEDED`).
6. It has not expired: `now` is before `expires_at`, 10 minutes after the preview (`CONFIRMATION_EXPIRED`).
7. The cart is still active and at the version the preview saw. This catches every change, even one that was undone (`CART_CHANGED`).
8. The fingerprint (SHA-256) of the current lines with current prices equals the preview's, so the charge is exactly what was shown (`CART_CHANGED`).
9. Every dish is checked again against the fresh profile and restaurant: city, open, allergen, diet. The refusal names the dish and the reason.
10. The profile address equals the address shown in the preview (`ADDRESS_CHANGED`). The order's address always comes from the profile, never from the request.
11. Above Rs 2,000 (strictly), the first call always records the question (`high_value_asked_at`, committed) and is refused with `EXTRA_CONFIRMATION_REQUIRED`, even if `confirm_high_value` is already true. A later call succeeds only with `confirm_high_value: true` **and** only if the question was already recorded before that call started (the `askedBeforeThisCall` rule). So two parallel first calls are both asked. The question belongs to this one preview.
12. The order, its items, the preview's `used_at` and the cart checkout are written in the same transaction, all or nothing. The UNIQUE `orders.preview_id` is the backstop: one id can never create two orders, and a unique violation becomes `CONFIRMATION_USED`.

**One limit, stated honestly.** The code can prove that a preview was made and that a separate confirmation step happened (a second call with the same id, after the preview). It cannot prove that a human typed "yes", because the assistant makes the calls. Showing the preview and waiting for the user's real answer is the assistant's job, which a later stage will build and the evals script will measure.

## Decision record: orders depend on `is_open`, not on opening hours

- **Decision.** A restaurant takes orders when its `is_open` flag is true. `open_hours` is information only, exposed as `within_listed_hours`. Restaurants with `is_open` false sort last, and `is_open=true` in search returns only restaurants that take orders.
- **Reason.** Hidden tests may run at any hour. Between 02:00 and 10:00 India time, no restaurant is within its listed hours, so enforcing hours would make every order fail at night.
- **Where it lives.** `acceptsOrders()` in `src/server/domain/hours.ts` is the single place this rule is written. Cart and order code must call it.

## Decision record: stage 2 ordering rules

- **Exact cart.** The cart has a `version` that is increased by 1 on every change, and the preview stores the version it saw. A content hash (`cart_hash`) of the lines and current prices is also compared. The version catches A to B to A changes; the hash catches a price change. Both failures give `CART_CHANGED`. (`services/cart.ts`, `lib/cart-hash.ts`, `services/checkout.ts`)
- **Concurrency.** Every write runs in one transaction with `FOR UPDATE` locks, always cart first, then preview. The cart is locked before it is read, so two adds cannot lose an update. The UNIQUE `orders.preview_id` is the backstop. Tests run two real parallel requests on Postgres and check that exactly one order exists.
- **High value, two steps.** The question is recorded on the preview (`high_value_asked_at`), so it belongs to one preview and every new preview asks again. The transaction returns a result and the service throws `EXTRA_CONFIRMATION_REQUIRED` after the commit, because a throw inside would roll back the record that the user was asked. (`placeOrder`)
- **Address only from the profile.** Neither the preview nor the place order input has an address field. A changed address is refused with `ADDRESS_CHANGED` until a new preview is made.
- **Status from timestamps and the promised ETA.** The preview saves `eta_minutes` and the order copies it. Stages start at named percentages of it (`ACCEPTED_AT_PERCENT_OF_ETA` 5, `PREPARING_AT_PERCENT_OF_ETA` 15, `OUT_FOR_DELIVERY_AT_PERCENT_OF_ETA` 60, `DELIVERED_AT_PERCENT_OF_ETA` 100). Each boundary is a whole number of milliseconds after `placed_at`, rounded up, so DELIVERED starts exactly at `placed_at + eta_minutes`. `ORDER_STATUS_SPEEDUP` divides the stage times. (`domain/order-status.ts`)
- **Cancel under one lock.** `cancelOrder` locks the order row and works out the status inside the same transaction, so an order cannot be cancelled just after it starts PREPARING. `cancelled_at` is written once, and a cancelled order stays CANCELLED.
- **Explainable refusals.** Every refusal has a stable `code`, a plain `message` and a `next_step`. `ERROR_INFO` in `src/server/errors.ts` holds each code's status and default next step in one place, so the MCP server and the agent can explain every refusal.
- **Other users' ids.** An order id or confirmation id of another user gets exactly the same 404 as a made-up one, so nothing is revealed.

## Trade-offs

- **scrypt over bcrypt.** scrypt ships with Node (`node:crypto`), is memory hard, and needs no extra package or native build.
- **Hashed tokens.** Only a SHA-256 hash is stored, so a leaked database cannot be used to log in. Tokens are random and long, so a fast hash is enough (unlike passwords).
- **Cookie and bearer.** The browser uses the cookie; the MCP client and tests use the same token as a bearer token. One token system serves both.
- **In-memory log in limiter.** Failed log ins are counted in the process's memory per IP and email (5 failures in 15 minutes). It resets on restart and is per process. That is fine for one EC2 instance. Move it to Postgres or Redis when scaling out.
- **No rate limit on `/api/eval/token`.** Automated tests call it many times, so a limit would break them. It only creates throwaway users that cannot log in.
- **Dummy scrypt on log in.** When the email is unknown (or belongs to an eval user with no password), log in verifies against a dummy hash, so unknown emails take the same time as wrong passwords and cannot be discovered by timing.
- **Search filters in TypeScript.** Search loads the restaurants and dishes and filters them in memory. This is simple, easy to test, and fine for 3,000 dishes. Move the filters into SQL if the catalogue grows.
- **Funnel-based `empty_reason`.** It names the first filter that emptied the results. It is honest and never relaxes a rule, but it does not say which other filters would also have emptied them.
- **Fixed IST offset.** India has no daylight saving, so a constant +5:30 offset is correct and avoids a time zone dependency. Nothing depends on the machine's time zone.
- **Integer rupees.** No float money anywhere, so there are no rounding errors in totals.
- **Stages follow each order's ETA.** An order with a short ETA has a short cancel window (15% of its ETA).
- **`ADDRESS_CHANGED` asks for a new preview.** It is stricter than silently delivering to the new address, but the user always confirms the address the order uses.
- **Nullable preview address columns.** They are nullable only because rows made before stage 2 have none; the service always sets them.
- **409 for state conflicts.** Closed restaurant, different restaurant, expired, used, superseded, changed cart, extra confirmation and cannot cancel all use 409, which keeps the statuses easy to explain.
- **SDK input-validation text via an experimental hook.** The SDK refuses arguments that do not match a tool's input schema with its own one-line text. To give assistants the same three lines (code, message, next step) as every other refusal, we use the SDK's public `Protocol.use` middleware (`server.server.use("tools/call", ...)`). The SDK marks it experimental, so it may change in a minor release. `@modelcontextprotocol/server` is pinned exactly to 2.6.0. A unit test pins the SDK's literal 2.6.0 text, and the real-server tests pin the formatted text in both kinds of client, so an SDK change fails the tests instead of silently changing what assistants see. If the hook fails at runtime, the client gets the SDK's own refusal and the call does not crash. The fallback is removing one line in `src/server/mcp/server.ts`: calls are then still refused, with the SDK's one-line text instead of the three lines.

## Deployment (planned)

- One EC2 server, with **no load balancer**.
- Caddy terminates TLS and is the only public entry point.
- Caddy must **overwrite** (not append to) `X-Forwarded-For` with the real client IP.
- The app port is not publicly reachable: it is bound to localhost and/or closed in the security group.
- This is why the log in limiter can trust the first `X-Forwarded-For` value. Without that setup a client could send its own header and get a fresh limit each time.
- Postgres moves to RDS.

## Later stages

Planned, not built yet:

- MCP server at `/mcp`
- Genie chat agent
- Web UI and test logins
- Evals script
- Deployment
