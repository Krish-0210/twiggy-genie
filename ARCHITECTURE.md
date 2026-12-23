# Architecture

This describes what is built in stage 1 and, where marked "planned", what is intended next.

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
   |  src/server/services   auth, profile, eval, restaurants |
   |  (no Next.js imports, so routes, MCP and agent share)   |
   +--------------------------------------------------------+
            |                                  |
            v                                  v
   +-----------------------+        +----------------------+
   | src/server/domain     |        | Drizzle ORM          |
   | pure rules: diet,     |        | src/server/db        |
   | allergens, ETA, hours |        +----------------------+
   | ranking, funnel       |                   |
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
| `carts` | A user's cart (planned use) | `user_id` NOT NULL; partial unique index so a user has at most one `active` cart; one `restaurant_id` per cart |
| `cart_items` | Lines in a cart (planned use) | `quantity` CHECK above 0; unique (`cart_id`, `dish_id`) |
| `order_previews` | What the user is asked to confirm (planned use) | The preview `id` is the confirmation id; `user_id` NOT NULL; `cart_hash` (SHA-256 of the exact cart contents) and an `items` snapshot; `subtotal`, `delivery_fee`, `total` as integer rupees with CHECK not negative; `high_value_confirmed` for the extra confirmation above Rs 2,000; `created_at`, `expires_at`, `used_at` |
| `orders` | Placed orders (planned use) | `user_id` NOT NULL; `preview_id` UNIQUE, so one confirmation id can create at most one order even when two requests arrive together; delivery address and totals copied at order time; `placed_at` and `cancelled_at`; index on `user_id` |
| `order_items` | Lines of an order (planned use) | Dish name, unit price and quantity copied at order time, so later menu changes never alter old orders; `quantity` CHECK above 0; index on `order_id` |

Decisions in the model:

- **No stored order status.** Status will be worked out from `placed_at`, `cancelled_at` and the current time, so it survives a server restart and has one source of truth.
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
- **Auth.**
  - Passwords are hashed with scrypt (`node:crypto`) and compared with `timingSafeEqual`. Emails are lowercased and unique.
  - Tokens are random, 30 days long, and stored only as a SHA-256 hash. Log out deletes the row, so an old copy stops working, and expired tokens are rejected.
  - The cookie is httpOnly, sameSite lax, and secure in production. A Bearer header wins over the cookie.
  - The user id always comes from the verified token, never from the body, query or URL. Profile updates use a strict schema that rejects unknown keys such as `user_id`.
  - Password hashes and token hashes are never returned, and passwords and tokens are never logged.
  - `/api/eval/token` creates a new user with no email and no password on every call, so it cannot be used through the log in form. A token with an invalid body creates no user.

## Decision record: orders depend on `is_open`, not on opening hours

- **Decision.** A restaurant takes orders when its `is_open` flag is true. `open_hours` is information only, exposed as `within_listed_hours`. Restaurants with `is_open` false sort last, and `is_open=true` in search returns only restaurants that take orders.
- **Reason.** Hidden tests may run at any hour. Between 02:00 and 10:00 India time, no restaurant is within its listed hours, so enforcing hours would make every order fail at night.
- **Where it lives.** `acceptsOrders()` in `src/server/domain/hours.ts` is the single place this rule is written. Cart and order code must call it.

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

## Deployment (planned)

- One EC2 server, with **no load balancer**.
- Caddy terminates TLS and is the only public entry point.
- Caddy must **overwrite** (not append to) `X-Forwarded-For` with the real client IP.
- The app port is not publicly reachable: it is bound to localhost and/or closed in the security group.
- This is why the log in limiter can trust the first `X-Forwarded-For` value. Without that setup a client could send its own header and get a fresh limit each time.
- Postgres moves to RDS.

## Later stages

_Nothing here yet._
