# Twiggy Genie

Twiggy Genie is a food ordering app with a chat assistant. It is one Next.js app (App Router, strict TypeScript) that runs as a long-lived Node server and stores data in Postgres. Stage 1 covers the project setup, the database, sign up and log in, and restaurant search.

## Feature status

| Feature | Status |
|---|---|
| Project setup, Docker Postgres | in progress |
| Database schema and seed data | in progress |
| Auth (sign up, log in, log out) and profile | in progress |
| Eval token endpoint | in progress |
| Restaurant search and menu | in progress |
| Carts and orders | planned |
| Order simulator | planned |
| MCP server at /mcp | planned |
| Genie chat agent | planned |
| Evals | planned |
| Deployment | planned |

## Tech stack

- Next.js (App Router), React, TypeScript (strict)
- Postgres with Drizzle ORM
- Zod for validation
- Vitest for tests
- Docker Compose for local Postgres

## Prerequisites

- Node 24
- Docker

## Setup

1. Copy `.env.example` to `.env`.
2. `npm install`
3. `npm run db:up` (starts Postgres in Docker; wait until `docker compose ps` shows it as healthy)
4. `npm run db:migrate` (creates the tables from the SQL files in `drizzle/`)
5. `npm run db:seed` (loads the 120 restaurants and 3,000 dishes from `data/`; safe to rerun, it updates existing rows and never deletes any)
6. `npm run dev`, then open http://localhost:3000 (health check: http://localhost:3000/api/health)

## Environment variables

_To be completed._

## Scripts

_To be completed._

## API

_To be completed._

## Getting a test token

_To be completed._

## Test logins

Added with the web UI stage.

## Testing

- Unit tests: `npm test`. They need no database and no Docker.
- Integration tests: `npm run test:integration`. They need Postgres, so run `npm run db:up` first. They use the separate `twiggy_test` database (set by `TEST_DATABASE_URL`), which is migrated and seeded automatically. They refuse to run on any database whose name does not end in `_test`.
- Both: `npm run test:all`.

If `twiggy_test` is missing because the Docker volume is old, run `docker compose down -v` and then `npm run db:up`. This erases the local database, so run `npm run db:migrate` and `npm run db:seed` again afterwards.

## AI usage log

_To be completed: the tools used and what they were used for._
