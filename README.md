# WYLDERNESS API

Express, TypeScript, Prisma 7 and Neon PostgreSQL. The frontend remains a separate sibling repository. API paths, cookie authentication and public response shapes are unchanged.

## Local setup

Requires Node.js 22.12 or newer. Configure an ignored .env from .env.example, preserving existing signing and recovery secrets when migrating accounts.

~~~powershell
npm ci
npm run db:generate
npm run db:migrate
npm run db:seed
# Once only, if importing the existing local accounts/orders:
npm run db:import
npm run dev
~~~

Default API: http://localhost:4000/health. Frontend defaults to http://localhost:5173. The current shared-computer session uses backend 4001/frontend 5174 to avoid other projects; FRONTEND_ORIGIN must match the frontend origin exactly.

## Database configuration and commands

- DATABASE_URL: private pooled Neon connection for application traffic. TLS certificate verification is enabled.
- DIRECT_URL: direct connection to the same Neon database for migrations. Prisma generation itself does not require a live database.
- JWT_SECRET: existing random signing key, at least 32 characters. Preserve it to keep imported sessions valid.
- RESET_HMAC_SECRET: independent recovery key; preserve it to validate imported recovery records. Existing domain-separated JWT-key fallback is retained.
- FRONTEND_ORIGIN, PORT, NODE_ENV: browser origin and local server settings. Production requires the exact trusted origin.
- SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM: existing recovery-email transport. Never commit configured credentials.
- DEMO_TRACKING: explicit demo control; defaults on in development and off in production.
- DATA_DIR: used by the one-time local runtime importer only. The running app does not read/write account or inventory JSON files.

~~~powershell
npm run db:migrate   # Apply reviewed, committed migrations; never resets the database
npm run db:seed      # Insert missing catalogue/coupon/sample-review rows
npm run db:import    # One-time local private-data import; refuses a merge into live users/orders
npm run build
npm start
~~~

Do not run reset commands on shared/live data. Seeds use insert-if-missing and never reset purchased inventory. The import records a completion marker, preserves IDs/password hashes, and leaves the original ignored runtime files intact. The supplied reference collection and seed files remain unchanged.

## Data layout

prisma/schema.prisma defines catalogue metadata, categories, products, variants, assets, inventory, coupons, sample reviews, users, sessions, password resets, recovery request history, addresses, orders, coupon redemptions and tracking.

Catalogue identity/relationships are columns with primary/unique/foreign-key constraints. Detailed immutable catalogue fields retain their validated original JSON shape per record; image URLs and metadata are preserved. Purchase items and delivery addresses are JSON snapshots so later profile/address changes do not rewrite historical orders.

Catalogue, coupon definitions and sample reviews load from Neon once per process and remain immutable until restart. Mutable stock and private records are queried from Neon. There is no writable file-store fallback or browser access to the database.

src/lib/prisma.ts owns one client/pool per process. src/lib/records.ts converts database dates/JSON to the existing API types. Routes/services use ordinary Prisma calls. Existing auth repository functions remain small named operations; the former whole-store read/mutate API has been removed.

## Request flow

- Auth: routes/controller -> auth service -> named Prisma account/session operations. bcrypt hashes, HTTP-only cookies, JWT/session/version checks and generic login errors remain.
- Profile/preferences: authenticated route -> Zod -> Prisma update -> sanitized public user.
- Addresses: authenticated route -> Prisma transaction; account-row lock serializes default-address changes. A partial unique index also permits at most one default per account.
- Cart/coupons: API product/stock data plus coupon-use context -> existing pricing functions -> signed five-minute quote. Client prices remain untrusted.
- Checkout: authenticate -> validate -> transaction -> database checkout lock -> idempotency lookup -> owned address -> stock/coupon/quote revalidation -> stock deductions + order + tracking + redemption. Any failure rolls everything back. The lock spans database clients/server instances, replacing the old single-process file queue; it intentionally serializes checkouts for this small store.
- Tracking: owner lookup -> lock that tracking row -> reconcile persisted timestamps -> optionally advance -> persist. All tracking remains fictional.
- Recovery: keyed account lock -> resend/attempt/expiry rules -> HMAC record. A successful reset updates the hash, increments tokenVersion, revokes sessions and consumes the reset in one transaction. Failed attempts persist. SMTP happens outside the transaction; failed delivery removes only its own pending reset.

## Verification and test boundaries

Migration, seed, runtime import, builds and TypeScript checks are recorded in the outer workspace docs/PROJECT_STATUS.md. Current local private records were preserved. No deployment is implied by a successful database migration.

Latest backend regression run: **80 tests passed across six suites** after the readability cleanup. Build/typecheck and whitespace checks also passed. The disposable database was removed afterward; normal user/order records and original inventory were preserved.

`npm test` runs the Prisma-backed Vitest regression suites. The runner creates a uniquely named disposable PostgreSQL database, applies migrations/seeds, points the test process at it, then removes that exact database in `finally`, including on a test failure. It requires the configured Neon role's existing CREATE DATABASE permission. Normal account/order data is never used for test fixtures. Tests run serially across files, while individual concurrency cases use independent database transactions.

```powershell
npm test
npm run typecheck
npm run build
# All three:
npm run check
```

Recovery email is mocked in the regression suite. Stock races, duplicate purchases, competing default addresses and one-time recovery consumption are exercised against PostgreSQL. The rollback case installs a temporary failure trigger inside the disposable database, forces a failure after stock/order writes, then checks that the original database state remains intact. The auth suite reconnects the client to check persisted sessions. No real SMTP delivery or production deployment is part of these tests.

`NODE_ENV=test` requires `TEST_DATABASE_URL` and rejects the normal database. The test setup also requires the runner's disposable database prefix before clearing fixtures. The original JSON-file assertions have been replaced with database assertions; the immutable catalogue checksum check remains.

For reading the code, start at a route and follow its service or named repository function. Coupon history and eligibility live together in `modules/coupons/coupons.service.ts`. Catalogue filtering/grouping uses ordinary loops; order response fields are listed explicitly so private ownership/retry fields cannot accidentally reach the client. Short comments explain transaction locks, recovery attempt persistence and PATCH defaults. Formatted calls and blank lines separate each operation from its checks.

An intentional manual migration smoke script lives in tests/manual/database-smoke.ts. It uses the local API, temporary demo accounts/orders, mocked-by-insertion recovery verification (no email), and restores its own purchased stock/removes its own records afterward. Run it only when that mutation/cleanup is intended:

~~~powershell
npx tsx tests/manual/database-smoke.ts
~~~

Production hosting, same-origin API routing and environment secrets are now configured as described below. IP rate limits remain process-local.

## Production deployment

Live API health: https://wylderness-backend.vercel.app/health

Vercel project: wylderness-backend. The project uses the native Express framework with the existing default app export in src/app.ts; server.ts remains the local listener. Deploy from this repository with vercel deploy --prod. Installation explicitly includes development dependencies needed during compilation, and Prisma Client is generated before the TypeScript build. The explicit node_modules/@types root lets the Vercel TypeScript 7 compiler find Node types from its temporary compilation directory.

Production environment is stored privately in Vercel: NODE_ENV=production, FRONTEND_ORIGIN=https://wylderness-frontend.vercel.app, DATABASE_URL, DIRECT_URL, JWT_SECRET, RESET_HMAC_SECRET, SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, EMAIL_FROM and DEMO_TRACKING=true. The database and sender values were taken from the existing ignored local environment; they are never copied into source. The frontend forwards /api requests here and preserves its own browser origin. Vercel proxy trust is enabled only when VERCEL=1. Cookies retain Secure, HTTP-only and SameSite=Lax settings.

Neon already has the approved schema/catalogue/data. Deployment builds deliberately do not run migrations, seed or the one-time runtime importer. For future schema changes, review and apply migrations deliberately before deploying dependent code. The .vercelignore file excludes private local environment/runtime files and generated output from uploads.

The deployed purchase/account smoke check passed auth/session/profile/preferences, address creation/editing, coupons, quote and COD purchase, idempotent retry, ownership, inventory, tracking and recovery-code verification. It removed its temporary accounts/orders and restored its purchased stock afterward. It sent no real email, so SMTP delivery remains unverified. IP limit counters remain per server instance; database recovery limits and commerce locks remain shared. Production is configured; separate preview environments and automatic Git deployments have not been configured.
