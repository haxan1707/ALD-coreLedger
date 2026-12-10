# ALD CoreLedger — Cloudflare Workers & D1 Deployment Guide

This application runs as a full-stack **Cloudflare Worker** (`worker/index.ts` via Hono) backed by **Cloudflare D1** (`env.DB`) and **Cloudflare Workers Static Assets** (`./dist` via `env.ASSETS`).

All `/api/*` requests are routed directly to the Worker (`"run_worker_first": ["/api/*"]` in `wrangler.jsonc`) so API calls never fall back to static HTML or return HTTP 405.

---

## 1. Prerequisites

- Node.js 20+ (or Bun 1.2+)
- Wrangler authenticated with your Cloudflare account:
  ```bash
  npx wrangler login
  ```

---

## 2. Create the Cloudflare D1 Database

Create the production D1 database:

```bash
npx wrangler d1 create ald-coreledger-db
```

Copy the `database_id` printed by Wrangler and replace the placeholder `"00000000-0000-0000-0000-000000000000"` in `wrangler.jsonc`:

```jsonc
"d1_databases": [
  {
    "binding": "DB",
    "database_name": "ald-coreledger-db",
    "database_id": "<YOUR_D1_DATABASE_ID>",
    "migrations_dir": "migrations"
  }
]
```

---

## 3. Apply Database Schema Migrations

### Remote (Production Cloudflare D1)

```bash
npm run db:migrate:remote
```

### Local Development (Miniflare D1)

```bash
npm run db:migrate:local
```

---

## 4. Local Development & Testing

Run the full-stack Worker + Vite frontend locally:

```bash
npm run build
npm run db:migrate:local
npx wrangler dev --ip 0.0.0.0 --port 3000
```

Run unit tests and type checking:

```bash
npm test
npm run lint
```

---

## 5. Deploy to Cloudflare Workers

Build the frontend assets and deploy both the Worker API and static assets together:

```bash
npm run deploy
```

Once deployed:
1. Open your Workers URL (for example `https://ald-coreledger.<subdomain>.workers.dev`).
2. Complete **Initial Administrator Setup** (creates the single primary Admin account with a 4-digit Recovery PIN and permanently locks public Admin setup).
3. Staff users can submit registrations via **Register User** (`POST /api/auth/register`) and await Admin approval in **User Management**.
