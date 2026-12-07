# WYLDERNESS API

Node 22, Express 5 and strict TypeScript. The frontend is a separate sibling repository; run backend commands here.

```powershell
npm ci
# Fresh checkout only: copy .env.example to .env, then replace secret/mail placeholders.
npm run dev
npm run check
```

`GET http://localhost:4000/health` returns `{status:"ok"}`. `npm run check` runs strict typecheck, 76 tests and build; `npm start` runs the compiled server. The local environment is already configured. Use frontend `http://localhost:5173` with its `/api` proxy.

## Environment

- `JWT_SECRET`: random secret, at least 32 characters; example placeholder is rejected.
- `RESET_HMAC_SECRET`: independent random secret for recovery-code/account-key HMACs. If absent, a domain-separated HMAC uses the JWT key; configure an independent key for real operation.
- `DATA_DIR`: private writable runtime directory; default `data/runtime` relative to backend working directory.
- `FRONTEND_ORIGIN`: exact trusted HTTP(S) origin, no trailing slash; production requires it explicitly.
- `SMTP_HOST`, `SMTP_PORT` (465 TLS, other ports require STARTTLS), `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`: real authorized sender/SMTP configuration. Recovery fails explicitly if missing or delivery fails. No production mock delivery.
- `NODE_ENV`, `PORT`: normal server configuration.

Generate each signing/HMAC secret independently with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`. Keep all secrets only in backend environment; `.env.example` is documentation, not usable credentials.

## Modules and routes

`src/app.ts` exports Express for tests/Vercel; `server.ts` owns local startup/shutdown. `modules/auth` contains request schemas, controllers, session service and recovery service; `modules/users` validates/preferences routes; `repositories/auth.repository.ts` serializes private local JSON persistence; `services/email.service.ts` sends email; `middleware/authenticate.ts` verifies token/session/version. The route files define the endpoints listed below.

For review, follow `auth.routes.ts` → `auth.controller.ts` → `auth.service.ts` (or `recovery.service.ts`) → `auth.repository.ts`. Routes choose the handler and rate limit, controllers read input and send responses, services perform account/recovery operations, and the repository reads/writes private records. Smaller modules keep short handlers in their route files instead of adding unnecessary layers.

Auth has six endpoints: register, login, logout, current session (`me`), request recovery (`forgot-password`), and apply recovery (`reset-password`). Requesting a code and using it are separate operations. A `*.test.ts` file is a test suite, not an endpoint.

All backend test suites and test configuration live in `tests/`, mirroring source modules. `tests/vitest.config.ts` discovers only `tests/**/*.test.ts`; `tests/tsconfig.json` typechecks source and tests. Production compilation includes only `src/`. Run `npm test` for the existing suites or `npm run check` for typecheck, tests and build. Tests use temporary private data and mocked recovery email.

Zod validates request/file shapes at entry points. Catalogue price-range/category checks and stored account/session relationships use ordinary TypeScript after parsing. Required security and data-integrity checks remain; custom Zod callbacks are reserved for simple checks such as matching passwords and the bcrypt byte limit.

Registration uses first/last name, email, password and confirmation; it creates an authenticated session immediately. Public profile includes first/last name, derived `name`, email, preferences, onboarding status, ID and created time. No hashes, JWTs, recovery/security fields are returned. Login errors are generic; duplicate signup is explicit.

Passwords: bcrypt cost 12, minimum 8 characters, maximum 72 UTF-8 bytes without silent truncation or password trimming. JWT: HS256, explicit issuer/audience, 24-hour expiry, user subject, session ID and token version. Cookie: HTTP-only, host-only, SameSite=Lax, Secure in production. Logout revokes one session. Recovery increments version and removes all sessions.

Recovery code: crypto randomness, six digits, HMAC bound to purpose/user, 10-minute expiry, 60-second resend cooldown, five attempts/code, five code requests/account/hour, IP limit. Unknown emails and suppressed resends get the same generic response. SMTP configuration/delivery failure is an operational 503, not a fabricated success. Failed delivery removes that exact pending code. Password replacement/code consumption/session revocation are one serialized operation. No codes in URLs, responses or logs.

Onboarding preferences are optional. Backend validates exact values from immutable product personalization metadata and collection groups; experience is a separate customer attribute. Saving completes onboarding. Skipping preserves any stored interests. No recommendation engine.

## Persistence and security limits

Local store is ignored `data/runtime/auth.json`, schema version 2. It stores users/hashes, sessions, recovery HMAC records and HMAC-keyed request histories. V1 migration preserves old account IDs/hashes/sessions. Do not delete the file to handle schema problems: malformed state fails visibly.

Writes serialize checks/mutations, fsync a private same-directory temporary file and atomically rename it. This protects a single local process; it is not distributed storage or a power-loss durability claim. Runtime catalogue: `data/seed/catalog.json`, an unchanged copy of the supplied v2.1.0 catalogue. It is the only runtime product seed; do not edit it to simulate inventory changes.

Helmet, private response headers, exact credentialed CORS, trusted mutation Origin, JSON-only writes, 100 KB strict body limit and safe logging are enabled. Register/login: shared 20 attempts/IP/15min; recovery: shared 30 requests/IP/15min. In-memory IP limits are process-local. Proxy trust stays disabled pending verified deployment topology. Auth and recovery integration tests use temporary stores and mocked email delivery.

Vercel hosting is selected, but private persistent storage remains deferred. Repository access refuses Vercel function-local storage with `STORAGE_NOT_CONFIGURED`. Configure durable non-database storage, safe concurrency, same-origin API routing/cookies and provider/shared rate limits before deployed acceptance. No real database, OAuth, authenticated password-change flow, admin or recommendation system has been added.

## S02 catalogue discovery

Five public GET routes: `/api/v1/navigation`, `/categories`, `/products`, `/products/:slug`, `/products/:slug/reviews`. Existing success envelope is `{ data: payload }`; listing payload is `{ items, totalItems }` and reviews payload `{ reviews, summary }`. Invalid queries return standard 400 errors; unknown products return 404. No backend sorting/pagination.

`modules/catalogue` parses/validates and freezes `data/seed/catalog.json` once. Repository functions resolve canonical relationships; ordinary service/mapping functions own search, same-SKU filters and lightweight responses. Preference validation reuses this catalogue load. The unchanged catalogue is included in this repository, so the backend runs independently of the original reference collection. `modules/reviews` validates `data/seed/reviews.seed.json` separately; 108 fictional sample reviews, aggregation only, no submission endpoint. Both seed files must remain alongside the compiled backend.

All effective prices use `pricing.ts`: deterministic 10/12/15% discount per product, integer paise, seed variant price as reference. Archive badge remains a curated filter, not a second discount. Listing summaries retain matching variants so price, stock, image and colour agree.

Inventory is read once per catalogue request from optional private `DATA_DIR/inventory.json`:

```ts
{ schemaVersion: 1, inventory: Record<variantId, nonNegativeIntegerStock> }
```

A snapshot must contain exactly the known SKU IDs. Malformed snapshots fail closed with `INVENTORY_ERROR`. Absent a snapshot, canonical variant `availableStock` is the local baseline. S03 stores mutable inventory together with accounts, addresses, orders, coupon redemptions and tracking in the existing private `auth.json`. A legacy inventory snapshot is used only until the first successful purchase initializes that field. Never edit the product seed to simulate purchases.

Compiled cold-start smoke covers all 24 detail/review endpoints and cross-endpoint pricing. Auth regression tests still use isolated stores/mock mail. No runtime accounts or secrets are exposed through public catalogue endpoints.

## Repository layout

`src/` contains application code, `tests/` contains every test suite and test configuration, and `data/seed/` contains the immutable catalogue, review and coupon fixtures. Dependencies, build output, private `data/runtime/`, environment files, planning documents and reference collections are ignored by Git. This repository has no runtime dependency on the sibling frontend or the outer workspace.

## S03 commerce

Public POST routes: `/api/v1/cart/quote`, `/api/v1/coupons/available`, `/api/v1/coupons/validate`. Valid cookies add account-specific coupon eligibility; guests can keep a client-managed bag without a backend cart CRUD API. Delivery is free from ?5,000 merchandise before coupons, otherwise ?99. Coupons use current promotional selling prices. Definitions live in `data/seed/coupons.seed.json`, with an expired and minimum-spend-locked offer for demonstration.

Protected routes: GET/POST `/api/v1/users/me/addresses`, PATCH/DELETE `/api/v1/users/me/addresses/:id`, GET/POST `/api/v1/orders`, GET `/api/v1/orders/:orderId`, GET `/api/v1/tracking/:trackingId`, and POST `/api/v1/tracking/:trackingId/advance`. Ownership is checked on the backend. Address validation supports Indian phone/PIN formats without claiming serviceability.

Quotes include a five-minute server-signed `quoteToken`. Order requests include variant IDs/quantities, owned `addressId`, optional `couponCode`, `paymentMethod: "cod"`, UUID `idempotencyKey` and `quoteToken`. Stock, coupon eligibility and approved pricing are rechecked inside the serialized operation. Order, stock deduction, coupon redemption and initial tracking commit through one atomic runtime-file replacement. Retrying the same purchase key returns the existing order; changing the purchase with that key returns 409. Historical products and address details are snapshots.

Tracking is fictional: Maharashtra distributor ? Delhi transit ? Delhi distributor ? Out for delivery ? Delivered, every 20 seconds. GET reconciles persisted timestamps, including transitions missed while offline. The manual advance POST requires `{ expectedStage }`; stale stages return 409 with the latest state. `DEMO_TRACKING=true` enables the demo control, `false` disables it. If omitted, it is enabled in development/test and disabled in production. No courier, GPS or real payment system is connected.

Latest local checks: strict typecheck, **76 tests across six suites**, and production build passed. Coverage includes ownership, final-unit races, simultaneous idempotent retries, write-failure rollback, coupon eligibility, quote expiry, default addresses and tracking races/catch-up. A real backend process-restart smoke test and deployed persistence verification remain pending. Storage still assumes one Node process and a durable private writable directory.
