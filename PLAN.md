# dq_e2e_flows: plan for end-to-end flow testing

**Status:** APPROVED by the founder 2026-12-12. Decisions (C-010): D1 = B (repo is **public**, no GitHub Pro), D2 = A, D3 = A, D4 = A. Builder: **T4-E2E** (brief: `terminals/T4_E2E.md`); T0-LEAD reviews.
**Owner:** T4-E2E (builds) · T0-LEAD (lead + reviewer) · **Board row:** E2E-0 · **Date:** 2026-12-12
**Source:** copied from docs/pos_engineering/e2e/PLAN.md in DQ_Platform; this copy is the one the repo follows.

---

## 1. Goal

Test DQ the way real people use it, across all the apps and the backend in one run:
store admin, manager, cashier, staff and customer, each scripted as a **persona**.
Every flow checks the data at **every hop** (what was sent, what came back, what is stored),
not just "the screen loaded".

A WP is not finished when its own unit tests pass. It is finished when the business flow it
belongs to runs green end to end (rule in §10).

## 2. Founder decisions (C-010 on the board; DECIDED 2026-12-12: D1 B, D2 A, D3 A, D4 A)

| # | Question | Options | T0 recommends |
|---|---|---|---|
| D1 | **Private + same ruleset is not possible today.** GitHub rulesets and branch protection on a private repo need a paid plan. The four app repos are public, so they are protected. `dq_pos_core` is private and is **unprotected right now** (API answers 403 "Upgrade to GitHub Pro"). | A. GitHub Pro (~US$4/month): both private repos get the same ruleset as the others. B. Make `dq_e2e_flows` public (no secrets would be in it, but test account emails, UAT URLs and the security test catalogue would be public). C. Private with no enforcement: rules kept by convention only. | **A**: it also closes the dq_pos_core gap, and gives 3,000 Actions minutes a month. Linked to **C-008** (T2): if dq_pos_core is made public there, the gap for dq_pos_core closes anyway, and D1 is only about this repo |
| D2 | **Test accounts on UAT live in the PRODUCTION Firebase project** (`dqueue-716ad`) until C-004 is done. "The suite creates and cleans its own accounts" would create and delete users in production Firebase. | A. Until C-004: on UAT the suite uses a FIXED set of pre-made `uat+…@dqstore.in` accounts (founder creates them once; passwords go in GitHub secrets) and never creates or deletes Firebase users; only database data is seeded and cleaned. Local runs use the Firebase Auth Emulator and create everything. B. Bring C-004 (dqueue-uat project) forward to before E2E-1. | **A now, B before the pilot** (as already decided for C-004) |
| D3 | **How the suite cleans UAT data.** The backend has no "delete store" API, and adding a test-only mutation to the backend is a security risk. | A. A Mongo user restricted to the `dq_uat` database only (readWrite on dq_uat, nothing else), its connection string stored only as a GitHub secret; the cleaner deletes only documents tagged with the run id. B. No cleanup: tagged data piles up in dq_uat and is wiped by hand. | **A** |
| D4 | **Real Razorpay webhooks on UAT.** The full scan-and-go flow needs Razorpay test mode to call the UAT webhook. | A. Founder configures the test-mode webhook to `https://dq-backend-uat.onrender.com/webhooks/razorpay` (you are already setting its secret) and puts the same test secret in GitHub secrets so the security suite can also send signed and badly-signed events. B. Only synthetic signed events, no real Razorpay call. | **A** |

## 3. Hard rules for the suite

1. **Never production.** `env/guard.ts` runs before anything and stops the run unless all of these hold:
   - the target host is on the allow-list (`localhost`, `127.0.0.1`, `dq-backend-uat.onrender.com`, `uat-*.dqstore.in`);
   - it is not on the deny-list (`api.dqstore.in`, `dqstore.in`, `app.dqstore.in`, anything containing `prod`);
   - `GET /version` answers `env: "staging"` and `service: "dq-backend-uat"` (or `local`);
   - `/health` reports `firebase: ok` (C-007, be#10). It does not report the database name yet: T4 asks T1 (HANDOFF/conflict) for a `db: "dq_uat"` field in a later small PR; until then the guard relies on `/version`.
2. **Secrets only in GitHub secrets or a local untracked `.env.local`**, never in the repo, reports or logs. Gitleaks runs in CI, and a report scrubber removes tokens, cookies and `Authorization` headers before any report is written.
3. **Every record the suite creates is tagged** with the run id (`E2E-<yyyymmdd-hhmm>-<sha>`), in store names, product SKUs and order notes, so cleanup touches only its own data.
4. **No changes to other repos from this repo.** The suite tests pinned commits of the app repos; it never pushes to them.
5. **Read-only for Razorpay, Firebase and Render settings.** The suite uses them; it never configures them.
6. **The repo is public (D1 = B).** So nothing in it may identify a real account or person: no email addresses (the fixed `uat+` accounts are referenced by alias; their emails and passwords are GitHub **secrets**), no UAT database names beyond `dq_uat`, no Razorpay ids, no screenshots or traces with personal data (reports are workflow artifacts only, never committed). Secrets are used **only** by `nightly-uat.yml` (`schedule` + `workflow_dispatch` on `develop`); PR CI runs the local stack with no secrets, so a fork PR can never read them. Workflows use `permissions: contents: read` by default.

## 4. Layers

| Layer | Tool | What it covers | Runs |
|---|---|---|---|
| L1 API flows | Jest + TypeScript, a small GraphQL client (`graphql-request`) | Every persona step through backend GraphQL and `/webhooks/razorpay`; the hop checks in §6 | local (every PR) + UAT nightly |
| L2 Web/PWA flows | Playwright (Chromium; Edge channel for counter checks) | Staff counter PWA, admin web, customer web, including the Razorpay **test** checkout page | local (every PR, smoke set) + UAT nightly (full set) |
| L3 App-only screens | Flutter `integration_test`, kept in **this** repo under `flutter/` with path deps on pinned checkouts of the app repos | Screens that exist only in the Android apps (camera scanning, Bluetooth printer, offline store) | nightly on an Android emulator, from WP-17/19 on; manual founder device checks stay in 20 §6.3 |
| Security | Jest (API) + Playwright (UI leaks) | §7 | local + nightly |

## 5. Personas and the system flow

`personas/` holds one class per role. A persona owns its login (Firebase emulator locally, fixed accounts on UAT), its GraphQL client, and the steps it can take, so a test reads like a script:

```ts
const admin = await StoreAdmin.signIn(env, 'admin1');
const store = await admin.createStore({ name: run.tag('DQ Test Fashion'), state: 'MH', gst: 'regular' });
await admin.addProducts(store, fixtures.products.apparelSlabSet);
const cashier = await admin.inviteStaff(store, 'cashier1', { posRole: 'cashier' });
const customer = await Customer.signIn(env, 'customer1');
const order = await customer.scanAndGo(store, [sku('TSHIRT-2499'), sku('JEANS-2500')]);
await customer.payWithRazorpayTestCard(order);       // real test checkout (L2) or signed webhook (L1)
await staff.validateExit(order.exitCode);
```

The **main system flow**, built up as WPs land:

| Step | Persona | Needs (WP) | Flow folder |
|---|---|---|---|
| 1 Store setup, GST profile | admin | existing + WP-04-ad | `flows/store_setup/` |
| 2 Products, HSN, tax rules | admin | WP-02, WP-04 | `flows/catalogue_tax/` |
| 3 Staff invite + POS roles, device pairing, manager PIN | admin, manager | existing invite + WP-07 | `flows/staff_roles/` |
| 4 Customer scan-and-go order | customer | existing + WP-04 | `flows/scan_and_go/` |
| 5 Razorpay test payment + webhook, no-callback recovery | customer, system | WP-05 | `flows/payments_webhook/` |
| 6 Staff exit check | staff | existing exit flow | `flows/exit_check/` |
| 7 Invoice and number series | system | WP-06 | `flows/invoicing/` |
| 8 Counter billing (cart, discounts, approvals, split pay) | cashier, manager | WP-08, 09, 10 | `flows/counter_billing/` |
| 9 Receipts and printing | cashier, customer | WP-11a/b, 16 | `flows/receipts/` |
| 10 Shift open/close, day-end, Z-report | cashier, manager | WP-12, 15b | `flows/shift_day_end/` |
| 11 Stock ledger | system | WP-14 | `flows/stock/` |
| 12 Returns, exchanges, credit notes | cashier, manager | WP-13 | `flows/returns/` |
| 13 Customers, khata (R2) | cashier | WP-18, 24 | `flows/customers/` |
| 14 Exports, purchases (R2) | admin | WP-22, 23 | `flows/reports_exports/` |

## 6. Hop checks (every flow)

Each persona call goes through a recorder that keeps request, response and timing. After each step the flow asserts:

- **Totals:** every line and bill total equals the tax engine output for the same input. The expected values come from `fixtures/tax/` (a byte copy of `de_backend/tests/fixtures/tax_cases.json`, sha256 checked against de_backend develop, as dq_pos_core does after C-005) and, for carts not in the fixture, from `dq_pos_core` run as the oracle.
- **What each app shows equals what the API returned** (L2: Playwright reads the rendered total and compares it with the recorded API response, to the paisa).
- **Invoice numbers:** consecutive per series and device, with no gaps after failures (TC-06/07).
- **Stock:** `stock == Σ movements` for every product touched (TC-22).
- **Audit chain:** the chain verifies after the run (`jobs/verifyAuditChain.js` locally; on UAT through an admin read once WP-08 exposes one).
- **Payments:** the Razorpay payment id, the PendingPayment state and the Order match, and a webhook replay changes nothing (TC-11/12).
- **No leaks:** no response contains secret-shaped values (§7).

The full TC-01…TC-24 list in `trd/17_TEST_PLAN.md` §2 is mapped one-to-one in `FLOW_REGISTRY.md`.

## 7. Security suite (`security/`)

| Check | Cases |
|---|---|
| Cross-store access | a store-A cashier, manager, staff and admin call every store-scoped query and mutation on store B → `FORBIDDEN` (TC-19); reads included (`tests/cross_store_reads.test.js` is the unit-level model) |
| Role / permission matrix | 13 POS permission keys × every role → allowed / denied exactly as 11 §3 says (generated from the same table WP-07 uses) |
| Devices | revoked device → `DEVICE_REVOKED` on every counter mutation (TC-21); pairing code reuse and expiry |
| Approvals | a used grant, a grant for another action, store, device or cart → `APPROVAL_INVALID` (TC-20); PIN lockout after 5 wrong tries |
| Webhook | bad signature → 400; no secret configured → 503; replay ×5 → one effect (TC-11) |
| Tokens | expired, revoked and other-project Firebase tokens → `UNAUTHENTICATED`; a disabled user cannot act |
| Leaks | every recorded response and (locally) every backend log line is scanned for: private keys, `rzp_live_`/`rzp_test_` secrets, Mongo URIs, Firebase service-account fields, raw ID tokens, stack traces in production mode |
| Invoice immutability | every mutation that could touch an issued invoice → no change (TC-24) |

## 8. Environments

| | Local (and PR CI) | UAT (nightly) |
|---|---|---|
| Backend | `docker compose`: `de_backend` image built from a pinned develop commit | Render `dq-backend-uat` |
| Database | `mongo:7` single-node **replica set** (WP-06 series allocation will need transactions) for L2; `mongodb-memory-server` (replica-set mode) for fast L1 runs | `dq_uat` (guarded, §3) |
| Auth | Firebase Auth Emulator; personas create their own users | fixed `uat+` accounts (D2) |
| Razorpay | stub server + signed synthetic webhooks | Razorpay test mode (D4) |
| Web apps | `flutter build web` of the pinned develop commits, served locally | the same builds served in the CI runner against UAT (no deploy needed) |
| Seed / clean | fresh per run | seeded per run with the run tag, cleaned at the end and by a 24 h sweeper (D3) |

**Possible backend dependency (T1, small):** `src/middleware/auth.js` initialises Firebase Admin from a service account or Application Default Credentials. For the Auth Emulator it must also start with only `FIREBASE_AUTH_EMULATOR_HOST` + a project id. **Confirmed in E2E-0: no backend change needed.** The local stack mounts a throwaway, runtime-generated service account (fresh RSA key, never committed) and sets FIREBASE_AUTH_EMULATOR_HOST; firebase-admin then verifies emulator tokens, including the revocation check.

## 9. Repo structure

```
dq_e2e_flows/
  PLAN.md                 this file
  FLOW_REGISTRY.md        promised feature → flow test → status
  README.md               how to run locally and against UAT
  env/                    guard.ts, local.ts, uat.ts, docker-compose.yml, versions.json (pinned commits)
  personas/               StoreAdmin, Manager, Cashier, Staff, Customer, System (webhooks, jobs)
  flows/<feature>/        *.flow.test.ts (L1) and *.spec.ts (L2), one folder per §5 row
  security/               §7
  fixtures/               tax/ (fixture copy + sha), products/, stores/, users.json (aliases only, no passwords)
  flutter/                L3 integration_test (from WP-17 on)
  reports/                generated, not committed (HTML + JUnit); CI uploads them as artifacts
  .github/workflows/      ci.yml (PR), nightly-uat.yml, gitleaks
```

**CI (same shape as the other repos):** required checks `test` (L1 + security, local stack), `e2e-web-smoke` (L2 smoke, local stack), `secret-scan` (gitleaks). Ruleset identical to the others (no deletion, no force push, PR required, required checks): the repo is public, so it is free.
**Nightly:** `nightly-uat.yml` at 02:30 IST: guard → seed → L1 + L2 full + security → clean → Playwright HTML report + a summary page as a workflow artifact (kept 30 days); a red run opens or updates one GitHub issue "Nightly UAT red" in this repo. T0 reads it at each daily sync.
**Actions minutes:** a nightly run is estimated at 25–35 min; standard runners are free for public repos.

## 10. Rule added to the build plan (after OK)

Proposed text for `20_PARALLEL_BUILD_PLAN_TERMINALS.md` §6 and `COORDINATION_PROTOCOL.md` §8:

> **Flow-tested before DONE.** From the day E2E-0 merges, a WP is DONE only when (1) its PR is merged, and (2) its flow test is merged in `dq_e2e_flows`, listed in `FLOW_REGISTRY.md`, and green on PR CI and on the next nightly UAT run. The board gets a new last status **DONE** after MERGED. The flow test is written by the terminal that builds the WP, in the same week, as a separate PR into `dq_e2e_flows`. A WP that is already MERGED before E2E-0 merges is not held back; its flows are back-filled in E2E-1.

So **be#9 (WP-07) is not blocked**: it merges under today's rules, and its permission matrix is back-filled in E2E-1.

## 11. Work split and order (no effect on be#9)

| WP | Terminal | Needs | What | Size |
|---|---|---|---|---|
| **E2E-0** Harness | **T4-E2E** | founder OK ✓ + C-010 ✓ | repo (public), CI, ruleset JSON for the founder, `env/` + guard, docker stack, recorder + hop-check helpers, persona base, seed/clean, report scrubber, nightly workflow, `FLOW_REGISTRY.md` v1 (site + deck + TRD claims mapped, all `NO_TEST`), one smoke flow (customer signs in, reads a store) | ~3–4 days |
| E2E-1a API back-fill | **T1-BACKEND** | E2E-0; **after** the be#9 fixes are merged, between WPs | L1 flows for what is merged: tax totals (WP-02), payments + webhook (WP-05), roles/devices/approvals/audit (WP-07), staff invite + exit check (existing); security suite §7 | ~3 days |
| E2E-1b Web back-fill | **T3-ADMIN-CUSTOMER** | E2E-0 (T3 is idle now) | L2: admin store setup + products, customer web scan-and-go with the Razorpay test checkout, exit QR shown | ~3 days |
| E2E-1c Staff web | **T2-STAFF** | E2E-0; after WP-03 tag + handoff | L2: staff exit validation; `dq_pos_core` as the totals oracle | ~1–2 days |
| Per-WP flows | the WP's terminal | rule §10 | from WP-04 on, each WP ships its flow test | in each WP |
| L3 Flutter | T2 (staff), T3 (customer) | WP-17 / WP-19 | Android-only screens | later |

T4 owns `env/`, `personas/` base classes, CI and the nightly workflow (lock-required for others; T0 reviews every PR); terminals add files under `flows/<their feature>/` and `security/<area>/` without a lock, and append to `FLOW_REGISTRY.md` (append-only).

## 12. Done-criteria for E2E-0

- [ ] Repo exists, **public**, `develop` + `main`; ruleset JSON in `docs/pos_engineering/rulesets/dq_e2e_flows.json` applied by the founder.
- [ ] `npm test` runs L1 + security against the local docker stack; `npx playwright test --project=smoke` passes; both in CI on PRs.
- [ ] The guard refuses a prod URL (a test proves it) and refuses UAT unless `/version` says staging.
- [ ] Seed + clean leave no tagged data behind (checked by a final query).
- [ ] Nightly workflow runs once by hand (`workflow_dispatch`) against UAT and uploads an HTML report.
- [ ] `FLOW_REGISTRY.md` v1 lists every promised feature from the website, the investor deck and TRD 19/17, each with its source.
- [ ] No secret in the repo (gitleaks green); report scrubber tested.
- [ ] Rule §10 in force: T0 has written it into the protocol (§8) and the board's status list (DONE); file 20 §6 refers to it.
