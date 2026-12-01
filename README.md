# Fitness Gym API

Backend for the Fitness Gym app: member sign-up and memberships, the member database, QR door check-in and member photos.

Built with NestJS 12, PostgreSQL (Drizzle ORM) and Cloudflare R2.

## Requirements

- Bun 1.4+ and Node 22+
- Docker (for Postgres)

## Setup

```bash
cp .env.example .env
bun install
bun run db:up        # Postgres on port 5433, plus a gym_test database
bun run db:migrate
bun --env-file=.env run start:dev
```

The API runs on http://localhost:3001.

## Photos

Set `STORAGE_DRIVER=r2` and the `R2_*` values in `.env` to store photos in Cloudflare R2. Check the connection with `bun run check:r2`. Without R2, photos are stored in `./storage`.

## Tests

```bash
bun run test        # unit
bun run test:e2e    # end-to-end, needs the database from `bun run db:up`
bun run lint
```

## Database changes

Edit `src/db/schema.ts`, then run `bun run db:generate` and commit the new file in `drizzle/`.
