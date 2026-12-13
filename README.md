# dq_e2e_flows

End-to-end flow tests for DQ: scripted personas (store admin, manager, cashier, staff, customer) use the backend and the apps the way real people do, and every step checks what was sent, what came back and what is stored.

- Plan and rules: [PLAN.md](PLAN.md). Promised features and their test status: [FLOW_REGISTRY.md](FLOW_REGISTRY.md).
- This repo is **public**. No secret ever goes in a file here: secrets live only in GitHub Actions secrets (or your untracked `.env.local`). Reports, screenshots and traces are never committed.

## The guard comes first

`env/guard.ts` runs before every Jest and Playwright run and on every backend request. It refuses production (`api.dqstore.in`, `dqstore.in`, `app.dqstore.in`, any host containing `prod`), any host not on the allow-list, a backend whose `/version` is not `staging` + the expected service, and any database other than `dq_e2e` (local) or `dq_uat` (UAT). Never weaken or skip it.

## Run locally

Needs Node 24, Docker Desktop and git.

```bash
npm ci
npx playwright install chromium
npm run stack:up        # mongo 7 (replica set) + Firebase Auth Emulator + Razorpay stub + de_backend at the pinned commit
npm run test:unit       # harness unit tests
npm run test:flows:api  # L1 flows
npm run stack:reset-limiter   # restarts the backend: empties its 200-requests/15-min rate-limit window
npm run test:security   # security suite
npx playwright test --project=smoke
npm run stack:down      # stops the stack and deletes its data
```

`stack:up` checks out `de_backend` at the commit pinned in `env/versions.json` into `.stack/`, generates a throwaway service account and webhook secret in `.local/` (both git-ignored; the emulator accepts any well-formed key), and builds the backend from its own Dockerfile with `NODE_ENV=staging`. Backend logs: `npm run stack:logs`.

What else the stack holds (local only, never on UAT):
- **Razorpay stub** (`env/razorpay-stub/`): the backend's Razorpay SDK has a fixed host, so the stub answers as `api.razorpay.com` through a compose network alias, over TLS from a CA it generates on start (the backend trusts it via `NODE_EXTRA_CA_CERTS`). It implements `POST /v1/orders` and checks the throwaway key pair in `.local/backend.env`. Captures reach the backend as signed synthetic webhooks from the System persona (PLAN §8).
- **`backend-nosecret`** on `127.0.0.1:4001`: the same image without a webhook secret, for the 503 check.
- **GST rules**: `stack:up` runs de_backend migration 003 (idempotent).
- Each local run empties the Auth Emulator first; personas sign up fresh.

**Rate limit.** The backend allows 200 GraphQL requests per IP per 15 minutes (hard-coded). One run of flows + security uses about 170, so CI runs them as two groups with `stack:reset-limiter` between. Running groups back to back by hand: reset in between, or you get HTTP 429. The suite never fakes client IPs to get around the limit.

## Run against UAT

Only the nightly workflow does this normally. By hand (founder), with the secrets in your shell, never in a file in this repo:

```bash
TARGET=uat npm run guard          # must print OK: uat → https://dq-backend-uat.onrender.com
TARGET=uat npm run test:flows
TARGET=uat npx playwright test --project=full
TARGET=uat npm run clean:sweep    # tagged data older than 24 h
```

On UAT the suite only signs in fixed, pre-made accounts (UAT Firebase is the production Firebase project until C-004) and only deletes documents tagged with a run id.

## Layout

| Path | What | Who edits |
|---|---|---|
| `env/` | guard, targets, docker stack, pinned versions | T4-E2E (lock-required) |
| `lib/` | config, run id + tags, recorder, scrubber + leak scan, GraphQL client, auth, seed/clean, hop checks | T4-E2E (lock-required) |
| `personas/` | Persona base + one class per role | base: T4-E2E; steps: flow PRs |
| `flows/<feature>/` | `*.flow.test.ts` (L1), `*.spec.ts` (L2, tag `@smoke` for the PR smoke set) | the terminal that builds the feature |
| `security/<area>/` | security suite (PLAN §7) | T1 + T4 |
| `fixtures/` | tax fixture (byte copy of de_backend's, sha-checked), L2 harness pages | T4-E2E |
| `tests/harness/` | tests of the harness itself (no stack, no network) | T4-E2E |

## Writing a flow

1. Seed only through `System` (or an admin persona), so every record carries the run tag (`lib/run.ts`). Add new collections to `TAGGED_FIELDS` in `lib/data.ts`, or the teardown will not clean them and the run fails.
2. After each step, use the hop checks in `lib/hop.ts` (API ↔ stored, rendered ↔ API, no leaks, HTTP ok).
3. Add or update your row in `FLOW_REGISTRY.md` in the same PR.

## CI

- PR: `test` (unit, then L1 flows, a rate-limit reset, then security, on the local stack), `e2e-web-smoke` (Playwright `@smoke` on the local stack), `secret-scan` (gitleaks). All three are required by the ruleset on `develop` and `main`.
- Nightly 02:30 IST (`nightly-uat.yml`): guard → L1 + security → L2 full → sweep → HTML report artifact (30 days); a red run opens or updates the issue "Nightly UAT red". On UAT, Playwright keeps no traces or screenshots.
