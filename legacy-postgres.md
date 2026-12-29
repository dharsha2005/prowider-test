Archived instructions for the retired SQL implementation.

# Prowider — lead generation & automatic distribution

A small full-stack implementation of the practical assignment. Next.js App Router + React + Node.js API handlers + PostgreSQL. Real database records are used for all enquiries, quotas, assignments, rotation, subscriptions, events and notification attempts.

## Run locally (Node.js 22+ recommended)

1. Create a PostgreSQL database. You can use a local PostgreSQL instance or a Neon project. Use an empty database dedicated to this application.
2. Install dependencies.

   ```bash
   npm ci
   ```

3. Copy `.env.example` to `.env.local` (PowerShell: `Copy-Item .env.example .env.local`). Configure the variables:

   | Variable | Purpose |
   |---|---|
   | DATABASE_URL | PostgreSQL connection string; Neon pooled SSL URL recommended on Vercel |
   | ADMIN_PASSWORD | At least 12 characters; share only with the evaluator |
   | AUTH_SECRET | Random private secret of at least 24 characters, used to sign admin sessions |
   | WEBHOOK_SECRET | Separate random private secret for HMAC webhook verification |

   Generate two independent random secrets locally: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` (run twice). Do not commit .env.local or share the database URL, AUTH_SECRET or WEBHOOK_SECRET.

4. Create tables and seed exactly three services / eight providers:

   ```bash
   npm run db:setup
   npm run dev
   ```

   The seed is idempotent and does not reset existing records or quota usage. Open http://localhost:3000/request-service.

5. Sign in at /dashboard or /test-tools using ADMIN_PASSWORD. A public visitor can only create enquiries; evaluator pages and mutation APIs require a signed HttpOnly session. For demo safety, use synthetic contact details.

### Production

Push this directory to a GitHub repository. In Vercel, import that repository as a Next.js project, add the four environment variables to Production settings and deploy. Configure DATABASE_URL with the Neon **pooled** connection string as provided by Neon (including SSL parameters). Run the setup command against the production database first, or paste the content of db/schema.sql into the Neon SQL editor and run it. It is intentionally not run on every request/build. Confirm that the deployed /request-service works in an incognito browser and provide the evaluator the URL and ADMIN_PASSWORD separately from other secrets.

`npm run build` validates the production Next.js build; `npm start` starts it locally. Use `npm run dev` for local login over HTTP, because production session cookies use Secure.

## Features and business rules

- Public enquiry: required customer name, mobile, city, service type and description. Normalizes whitespace, hyphens and Indian +91 mobile prefix to a 10-digit key. Unique database key on (mobile, service_id).
- Service 1: Provider 1 mandatory; choose two from 2, 3, 4.
- Service 2: Provider 5 mandatory; choose two from 6, 7, 8.
- Service 3: Providers 1 and 4 mandatory; choose one from 2, 3, 5, 6, 7, 8.
- Exact three distinct assignments or zero. Inactive and exhausted providers are excluded. If any mandatory provider is unavailable or fewer than three are eligible, save a pending record with reason. Retry in protected test tools.
- Persist a next-index cursor per service in the rotation table. Scan circularly from that cursor, skipping ineligible providers; advance only after a successful allocation. This gives bounded round-robin selection while a provider stays eligible; it is not a global equal-count guarantee across different services.
- Quota counters are shared across services. All providers start active with quota 10. Counters reset at calendar-month rollover (UTC) and after a **new verified successful payment**, as explicitly requested. A verified renewal starts a new quota allowance even within the same calendar month; historical received counts are never overwritten. Thus the 10 cap is per current allowance, not a lifetime or pre-renewal calendar total. A failed or repeated payment does not reset counters.
- Dashboard polls the database API every 2.5 seconds; quotas, received totals and the selected provider's lead list update without a page refresh. Includes name/mobile/city/description search, service filter and eight-row pagination.
- Test tools: generate 1/10/20 leads concurrently, fail notification delivery on the first attempt, create pending subscription, simulate signed success/failure/duplicate/invalid webhook events, list quotas/pending/payments/events, activate/deactivate providers, and retry pending allocations or notifications.
- Payment and notification transports are deliberately simulated for assessment safety. No money is charged or actual email sent. The notification outbox persists failed/pending state and attempts; swapping in a production email delivery adapter would need provider contact details and idempotent external delivery.

## Architecture and database design

| Table | Purpose / constraints |
|---|---|
| services | Three service rows, unique names |
| providers | Eight providers, activity/subscription state, 10-unit quota and bounded usage |
| provider_services | Many-to-many service eligibility; composite primary key |
| rotation | Persistent round-robin cursor per service |
| enquiries | Customer details, allocation state and failure reason; unique mobile/service |
| assignments | Enquiry/provider relationship, received date; unique pair |
| notifications | One durable outbox record per assignment, status, attempts, failure details |
| payments | UUID pending payment record, provider, amount, currency, status |
| payment_events | Unique event ID, payment FK, payload hash, outcome and date |

### Concurrency

All allocation, renewal, retry and activity mutations take a PostgreSQL transaction-scoped advisory lock with a common key. PostgreSQL releases it automatically on commit/rollback. This serializes the shared global quota/rotation state across concurrent connections and separate application instances, not just within a Node process. A provider row is additionally locked while eligibility is read. Each allocation computes all three candidates before updating quota counters, inserting assignments and outbox rows and marking the lead allocated. These writes commit atomically. A database uniqueness violation is converted to HTTP 409. Quota updates use bounded conditional updates and provider check constraints. If any unexpected write fails, the whole transaction rolls back.

This intentionally favors consistency over throughput for a small assessment. The global lock can become a bottleneck at higher loads; production could use carefully ordered fine-grained locking with retries.

### Webhook security and idempotency

`POST /api/subscribe` creates a pending record and cannot activate a subscription. The webhook receives raw request bytes; HMAC-SHA256 over that exact body is verified with WEBHOOK_SECRET using a timing-safe comparison. It validates event type, UUID, amount and currency. A unique event ID plus payload hash allows exact replays to receive an idempotent acknowledgement and rejects changed payloads under the same event ID. The payment's terminal status handles duplicate events with different IDs. Within the same database transaction, only the first pending → succeeded transition activates the provider and resets quota. Failed events record a terminal failed status without modifying quota. Valid accepted events are retained in payment_events; invalid signatures are rejected before DB writes. The secret never enters client code. Test controls are server-side authenticated.

### Notification recovery

The assignment and its unique outbox row commit together. Delivery is attempted after commit. A simulated first-attempt failure records status=failed and an error but never rolls back the lead, nor changes its assignments. Retry handles pending and failed notifications under a row lock, increments attempts and skips already-sent records. If the process crashes after allocation and before notification delivery, the pending outbox row remains retriable. Pending allocation recovery is separate from notification retry. Retries process up to 100 pending leads or 200 notifications per invocation.

## API reference

JSON bodies unless specified. Protected routes require the evaluator session cookie obtained using POST /api/auth/login. API URLs are implemented as a Next.js catch-all route with explicit method/path dispatch.

| Method and path | Access | Input / behavior |
|---|---|---|
| POST /api/enquiries | Public | customer_name, mobile, city, service_id (1–3), description; 201 allocated or pending; 409 duplicate |
| POST /api/auth/login | Public | password; sets signed HttpOnly session cookie |
| GET /api/auth/session | Public | authenticated boolean |
| POST /api/auth/logout | Public | clears cookie |
| GET /api/dashboard | Session | provider=1–8, service=0–3, search, page |
| POST /api/subscribe | Session | provider_id; creates pending payment |
| POST /api/webhook/payment-success | Signed | Raw JSON fields event_id, payment_id, type, amount_minor, currency; x-webhook-signature: sha256=HEX |
| GET /api/test-tools | Session | quotas, pending leads, failures, history |
| POST /api/test-tools/generate | Session | count (1/10/20), service_id, simulate_failure (boolean) |
| POST /api/test-tools/payment | Session | provider_id, mode (success/failed/duplicate/invalid), optional payment_id |
| POST /api/test-tools/retry-allocations | Session | {} |
| POST /api/test-tools/retry-notifications | Session | {} |
| POST /api/test-tools/provider-status | Session | provider_id, active (boolean) |

Example public enquiry:

```json
{
  "customer_name": "Test Customer",
  "mobile": "9999999999",
  "city": "Erode",
  "service_id": 1,
  "description": "Synthetic request for evaluation."
}
```

Example webhook event:

```json
{
  "event_id": "evt_example_01",
  "payment_id": "<UUID returned by subscribe>",
  "type": "payment.succeeded",
  "amount_minor": 10000,
  "currency": "INR"
}
```

Sign the exact raw JSON string with HMAC-SHA256 and send `x-webhook-signature: sha256=<64 hex characters>`. A failed webhook uses type payment.failed at the same endpoint.

## Integration tests

**Warning: never run on the deployed database.** Tests truncate transactional tables and reset providers. Create a dedicated PostgreSQL database with a name ending in `_test`. Set DATABASE_URL to that database and ALLOW_DESTRUCTIVE_TESTS=1, then run `npm test`.

PowerShell:

```powershell
$env:DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/prowide_test"
$env:ALLOW_DESTRUCTIVE_TESTS = "1"
npm test
Remove-Item Env:ALLOW_DESTRUCTIVE_TESTS
Remove-Item Env:DATABASE_URL
```

The tests cover seed eligibility, 20-way duplicate race, same number/different service, mandatory/rotating providers, 20-way quota exhaustion, inactive mandatory/optional providers, retry behavior, notification failures, signed/invalid/failed/replayed webhooks, calendar rollover, dashboard filters and simulation outcomes.

### Evaluator smoke test

1. Open /dashboard in one tab (sign in) and /request-service in another.
2. Submit a unique synthetic mobile for Service 1. Provider 1 and two eligible optional providers receive it. Observe the dashboard update automatically; repeat the same form and verify 409.
3. Submit same mobile for Service 2; it is allowed, provided it has not already been used for Service 2.
4. Sign in to /test-tools, use the concurrent generation buttons and inspect quota and pending lead results; previously used quota affects the exact number allocated.
5. Create pending payment, inspect unchanged quota, then simulate success / failures / duplicate events. Retrying an identical successful event must not reset quota again.
6. Select notification-failure simulation and generate a lead for a service with available capacity; inspect the failure list and retry.
7. Deactivate a mandatory provider, generate a lead for its service, reactivate and retry allocations. Ensure no provider gets more than its quota.

### Scope and assumptions

- The assignment's text says an enquiry can be opened without selecting a service, but its required fields and allocation rules require a service by submit time. The form is accessible without preselecting a service; submission requires one.
- No real payment gateway or real email service is integrated, intentionally.
- Initial providers have an active demo subscription/quota; a verified payment renews it.
- Testing pages and the common provider dashboard are password-protected to avoid publicly exposing customer contacts. Share the evaluator password through the submission instructions, not in Git.
- No production rate limiting, individual provider authentication, full billing system, external notification transport or public customer lookup is included.
