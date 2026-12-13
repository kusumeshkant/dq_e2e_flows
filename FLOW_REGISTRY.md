# FLOW_REGISTRY: promised feature → flow test → status

**v2, 2026-12-13, T4-E2E (E2E-1a; v1 E2E-0).** Every promise DQ makes to stores, shoppers or investors, with its source, the flow that will prove it, and that flow's state. A WP is DONE only when its rows are GREEN (PLAN §10).

**Rules.** Append-only for everyone except T4-E2E: add a row, or change a row's *Test* and *Status* when your flow PR merges. Never delete a row. A promise nobody can test (for example "no hardware") is marked `MANUAL` with the founder check that covers it.

**Status values:** `NO_TEST` (nothing yet) · `SMOKE` (only the E2E-0 smoke touches it) · `RED` (test exists, fails) · `CI_GREEN` (test merged, green on PR CI against the local stack; not yet on a UAT nightly, or local-only until WP-08 / the UAT accounts) · `GREEN` (test merged, green on PR CI **and** the last nightly) · `MANUAL` (founder device or field check, 20 §6.3) · `NOT_BUILT` (promised as roadmap only; any test claiming it fails the review).

**Layers:** L1 API (Jest) · L2 web (Playwright) · L3 Android-only (Flutter integration_test) · SEC security suite.

**Sources**
- **WEB**: dqstore.in, copy in `dq_website` `lib/site.ts` (CLAIMS, OFFER) and the FAQ components at release `84cf51f` (live since 2026-10).
- **DECK**: `investor/DQ_Investor_Deck_India_Preseed_Dec2026.pdf` (2026-12-05), slides "Solution", "Product status", "What is defensible", "Business model".
- **TC**: `docs/pos_engineering/trd/17_TEST_PLAN.md` §2, cases TC-01…TC-24.
- **TRD19**: `docs/pos_engineering/trd/19_TRD_FINAL_WEB_MOBILE.md` §7 "Done when", §8 screens.

---

## Claims that conflict between sources (founder to settle; tests follow the answer)

| # | Topic | WEB says | DECK says | Effect on tests |
|---|---|---|---|---|
| X-1 | Shopper channel | Android app only; "never mention web checkout" (site.ts `channel`) | "browser checkout, end to end since Oct 2026 in payment test mode" | Both are tested (L2 customer web in E2E-1b, L3 Android later); one of the two claims should change |
| X-2 | Pricing | "Pricing isn't final yet… no automatic charge" (`OFFER.afterPilot`) | Starter ₹2,999 (3 staff, 500 orders/month, 1 outlet), Growth ₹5,999 | Plan-limit flows (W-17, D-10) test what the backend enforces today and record it here |

---

## A. Website promises (WEB)

| ID | Promise (as written) | Flow folder | Layer | Owner | Test | Status |
|---|---|---|---|---|---|---|
| W-01 | "Shoppers use the DQ Android app on their own phone": scan product tags, cart builds with prices from your product list | `flows/scan_and_go/` | L3 (+L1 API path) | T3 (E2E-1b L1/L2), T3 L3 from WP-19 | | NO_TEST |
| W-02 | "Shoppers pay in the app through Razorpay (UPI and cards)" | `flows/payments_webhook/` | L1, L2 | T1 (E2E-1a), T3 (E2E-1b) | | NO_TEST |
| W-03 | "Card data is never stored by DQ: payments are handled by Razorpay" | `security/leaks/` (no card field in any response or stored order) | SEC | T1 (E2E-1a) | | NO_TEST |
| W-04 | Exit pass "a QR code plus a short typeable code"; staff check it against the paid order "in one tap" | `flows/exit_check/` | L1, L2 | T1 (E2E-1a), T2 (E2E-1c) | | NO_TEST |
| W-05 | "Every exit is checked against a paid order" (unpaid, cancelled, other-store orders refused) | `flows/exit_check/` | L1 | T1 (E2E-1a) | | NO_TEST |
| W-06 | "Set up in under 5 minutes once your barcoded product list is ready": store details + map pin → products → store code ready | `flows/store_setup/` (timed) | L2 | T3 (E2E-1b) | | NO_TEST |
| W-07 | "Upload your product list from Excel and map the columns once" | `flows/catalogue_tax/` | L1, L2 | T3 (E2E-1b) | | NO_TEST |
| W-08 | Store code shared with shoppers; "give your staff their logins" (staff invite) | `flows/store_setup/`, `flows/staff_roles/` | L1 | T1 (E2E-1a) | store-code lookup: `flows/smoke/customer_reads_store.*` | SMOKE |
| W-09 | Staff ask for a discount limit with a reason; owner approves it or a lower limit, and can take it away | `flows/discounts/` | L1 | T1 (E2E-1a) | | NO_TEST |
| W-10 | "Every discount is logged with the staff name, bill and amount. The log can't be edited." | `flows/discounts/` + `security/immutability/` | L1, SEC | T1 (E2E-1a) | | NO_TEST |
| W-11 | "Staff can never change a price or stock count" | `security/permissions/` (every product/stock mutation as staff → FORBIDDEN) | SEC | T1 (E2E-1a) | | NO_TEST |
| W-12 | Owner analytics: peak hours and days, unpaid baskets, low-stock list, sales and paid orders this week | `flows/reports_exports/` (numbers equal the seeded orders) | L1, L2 | T3 (E2E-1b) | | NO_TEST |
| W-13 | "English & Hindi" | `flows/i18n/` (every screen in both locales, no missing keys) | L2, L3 | T2, T3 | | NO_TEST |
| W-14 | "No new hardware"; staff app on "any phone your team already has" | L2 staff web on mobile viewport + founder device check | L2, MANUAL | T2 (E2E-1c) | | NO_TEST |
| W-15 | "Works alongside your existing till"; if the internet drops, shoppers pay at the counter | founder field check | MANUAL | founder | | MANUAL |
| W-16 | Shoppers pay only for what they buy: the price paid is the shelf price | `flows/scan_and_go/` (TC-01) | L1 | T3 (E2E-1b) | `flows/totals/scan_go_totals.flow.test.ts` (L1; the L2 web checkout stays with E2E-1b) | CI_GREEN |
| W-17 | "Free 90-day pilot… no automatic charge" | `flows/subscription/` (trial store is never charged; limits as enforced) | L1 | T1 | | NO_TEST |
| W-18 | Customer sign-in to the shopper app | `flows/smoke/` | L1 | T4 | `flows/smoke/customer_reads_store.flow.test.ts` | SMOKE |

## B. Investor deck promises (DECK)

| ID | Promise (as written) | Flow folder | Layer | Owner | Test | Status |
|---|---|---|---|---|---|---|
| D-01 | "Scan or typed barcode → cart → server-computed totals"; "the server recomputes every total"; "totals are recomputed from live prices before payment" | `flows/scan_and_go/` + `security/tamper/` (client-sent price ignored; price changed between cart and pay) | L1, SEC | T4 (E2E-1a), T3 | `flows/totals/scan_go_totals.flow.test.ts`, `flows/payments_webhook/webhook_payment.flow.test.ts` PARTIAL: client-sent names/prices ignored; "price changed between cart and pay" not yet | CI_GREEN |
| D-02 | "Browser checkout, end to end since Oct 2026 in payment test mode" (see X-1) | `flows/scan_and_go/` + `flows/payments_webhook/` (Razorpay test checkout) | L2 | T3 (E2E-1b) | | NO_TEST |
| D-03 | Exit pass: "a single-use QR plus short code. Staff tick each paid item against the bag in one tap." | `flows/exit_check/` (second scan → ALREADY_EXITED; per-line tick) | L1, L2 | T1, T2 | `flows/staff_invite_exit/invite_exit.flow.test.ts` (L1: per-line tick, LINES_NOT_VERIFIED, ALREADY_EXITED, OWN_ORDER, typed code; L2 with T2) | CI_GREEN |
| D-04 | "Self-serve store onboarding… no sales call, no hardware, no approval gate"; live in under 5 minutes | `flows/store_setup/` | L2 | T3 (E2E-1b) | | NO_TEST |
| D-05 | Discount governance: limit request with reason, owner can grant less, "every rupee is logged against the employee" | `flows/discounts/` | L1 | T1 | | NO_TEST |
| D-06 | "Staff can't touch prices. Enforced on the server, not hidden in the UI." | `security/permissions/` | SEC | T1 | | NO_TEST |
| D-07 | Analytics: peak hour and day, basket abandonment, discount depth by staff, cancellations, customer lifetime value | `flows/reports_exports/` | L1 | T3 | | NO_TEST |
| D-08 | "English and Hindi" | `flows/i18n/` | L2, L3 | T2, T3 | | NO_TEST |
| D-09 | "Card data never touches DQ (PCI SAQ-A)" | `security/leaks/` | SEC | T1 | | NO_TEST |
| D-10 | Starter: 3 staff, 500 orders a month, 1 outlet; Growth: unlimited orders (see X-2) | `flows/subscription/` (limit hit → clear refusal) | L1 | T1 | | NO_TEST |
| D-11 | Live payments with split settlement (Razorpay Route): "gated by company setup" | n/a until built | | | | NOT_BUILT |
| D-12 | Roadmap, "not built yet": multi-outlet, loyalty points, refunds and reconciliation, per-order billing, iOS, API and white-label | n/a until built | | | | NOT_BUILT |

## C. TRD 17 key test cases (TC)

| ID | Case → expected | WP | Flow folder | Layer | Owner | Test | Status |
|---|---|---|---|---|---|---|---|
| TC-01 | Price = MRP, any rate → grand total ≤ MRP × qty | 02, 04 | `flows/catalogue_tax/`, `flows/scan_and_go/` | L1 | T4 (E2E-1a), T3 | `flows/totals/scan_go_totals.flow.test.ts` (T9, D-no-mrp; shelf price incl. GST, never added on top) | CI_GREEN |
| TC-02 | Apparel ₹2,499.99 / 2,500.00 / 2,500.01 → 5% / 5% / 18% | 02, 04 | `flows/catalogue_tax/` (fixture `fixtures/tax/`) | L1 | T1 | `flows/totals/scan_go_totals.flow.test.ts` (T1, T2, T4, T4b, S-qty-per-piece …: slab per piece, boundary, dead band) | CI_GREEN |
| TC-03 | Discount takes ₹2,799 → ₹2,379.15 → 5%, `SLAB_CHANGED_BY_DISCOUNT` | 02, 08 | `flows/counter_billing/` | L1 | T1 | | NO_TEST |
| TC-04 | Bill discount across 3 lines → shares sum exactly | 02, 08 | `flows/counter_billing/` | L1 | T1 | | NO_TEST |
| TC-05 | Composition store → BOS series, tax 0 | 06 | `flows/invoicing/` | L1 | T1 | `flows/invoices/scan_go_invoice_series.flow.test.ts` (WB series, docType BOS, tax 0) + `flows/totals/scan_go_totals.flow.test.ts` (T6, T6-unreg) | CI_GREEN |
| TC-06 | 1,000 parallel invoices on 2 devices → consecutive per device, no gaps | 06 | `flows/invoicing/` | L1 | T1 | `flows/invoices/scan_go_invoice_series.flow.test.ts` PARTIAL: scan-and-go only, 5 captures at once → consecutive, no gap; devices wait for WP-08 | CI_GREEN |
| TC-07 | Failure after series allocate → no invoice, number not consumed | 06 | `flows/invoicing/` | L1 | T1 | `flows/invoices/scan_go_invoice_series.flow.test.ts` PARTIAL: a refused capture (amount mismatch) uses no number; failure inside the allocate transaction needs fault injection (not reachable by API) | CI_GREEN |
| TC-08 | Same `clientId` twice / different content → same invoice / `DUPLICATE_CLIENT_ID_CONFLICT` | 06 | `flows/invoicing/` | L1 | T1 | | NO_TEST |
| TC-09 | Payments ≠ total → `PAYMENT_MISMATCH` | 09 | `flows/counter_billing/` | L1 | T1 | | NO_TEST |
| TC-10 | UPI QR not yet credited → `PAYMENT_NOT_CAPTURED` | 09 | `flows/counter_billing/` | L1 | T1 | | NO_TEST |
| TC-11 | Webhook replay ×5 / bad signature → one effect / 400 | 05 | `flows/payments_webhook/`, `security/webhook/` | L1, SEC | T4 (E2E-1a) | `flows/payments_webhook/webhook_payment.flow.test.ts` (replay ×5 in parallel, redelivery under a new id) + `security/webhook/webhook_signature.test.ts` (bad/missing/non-hex signature, tampered body, 503 without secret) | CI_GREEN |
| TC-12 | Pay scan-and-go, no client callback → order + invoice from webhook | 05, 06 | `flows/payments_webhook/` | L1 | T4 (E2E-1a) | `flows/payments_webhook/webhook_payment.flow.test.ts` (webhook only → order + invoice; callback before/after webhook → one order) | CI_GREEN |
| TC-13 | Return 1 then 2 of 3 units → Σ CN == original line | 13 | `flows/returns/` | L1 | T1, T2 | | NO_TEST |
| TC-14 | Return more than remaining → `RETURN_QTY_EXCEEDED` | 13 | `flows/returns/` | L1 | T1 | | NO_TEST |
| TC-15 | Exchange 32 → 34 same price → 1 CN + 1 invoice, net 0, stock moves | 13, 14 | `flows/returns/` | L1 | T1 | | NO_TEST |
| TC-16 | Cancel next day → `INVOICE_NOT_CANCELLABLE` | 06 | `flows/invoicing/` | L1 | T1 | | NO_TEST |
| TC-17 | Close shift, variance over limit, no grant → refused | 12 | `flows/shift_day_end/` | L1 | T1, T2 | | NO_TEST |
| TC-18 | Z-report vs documents → totals equal | 12 | `flows/shift_day_end/` | L1, L2 | T1, T3 | | NO_TEST |
| TC-19 | Cashier from store A on store B → `FORBIDDEN` everywhere | 07 | `security/cross_store/` | SEC | T4 (E2E-1a) | `security/cross_store/cross_store_access.test.ts` PARTIAL (admin/staff; cashier/manager roles wait for WP-08). **E2E-BUG-01**: admin of B can approve/reject A's permission requests (test.failing until fixed) | RED |
| TC-20 | Used / mismatched approval grant → `APPROVAL_INVALID` | 07 | `security/approvals/` | SEC | T1 (E2E-1a) | | NO_TEST |
| TC-21 | Revoked device → `DEVICE_REVOKED` | 07 | `security/devices/` | SEC | T1 (E2E-1a) | | NO_TEST |
| TC-22 | Stock ledger after suite → `stock == Σ movements` | 14 | `flows/stock/` (+ hop check after every flow) | L1 | T1 | | NO_TEST |
| TC-23 | Audit chain tampering → verify tool reports the `seq` | 07 | `security/audit/` | SEC | T4 (E2E-1a) | `flows/invoices/scan_go_invoice_series.flow.test.ts` (an audit event changed in Mongo → verifyAuditChain reports the store and seq; local) | CI_GREEN |
| TC-24 | Issued invoice edit attempts via every mutation → no change | 06, 08 | `security/immutability/` | SEC | T1 | `flows/staff_invite_exit/invite_exit.flow.test.ts` PARTIAL: exit and order cancel leave the issued invoice byte-identical; counter mutations wait for WP-08 | CI_GREEN |

## D. TRD 19 work-package outcomes ("Done when", §7) and screens (§8)

Rows only where 19 promises something beyond the TC rows above.

| ID | WP | Promise ("Done when") | Flow folder | Layer | Owner | Test | Status |
|---|---|---|---|---|---|---|---|
| R19-04 | WP-04 | "Shopper pays the shelf price; order shows the GST split; old orders still render" | `flows/scan_and_go/` | L1, L2 | T1, T3 | `flows/totals/scan_go_totals.flow.test.ts` (L1 part) | CI_GREEN |
| R19-05 | WP-05 | "Closing the tab after paying still creates the order"; duplicate events are a no-op | `flows/payments_webhook/` | L1, L2 | T1, T3 | `flows/payments_webhook/webhook_payment.flow.test.ts` (L1 part: no-callback order, duplicates no-op) | CI_GREEN |
| R19-06 | WP-06 | "200 parallel issues → no gap, no duplicate; issued invoice has no update path" | `flows/invoicing/` | L1 | T1 | `flows/invoices/scan_go_invoice_series.flow.test.ts` PARTIAL: 6 issues incl. 5 parallel, no gap/duplicate; 200-parallel needs 200 checkouts (rate limit) → WP-08 counter path | CI_GREEN |
| R19-07 | WP-07 | "Cross-store and revoked-device calls fail; audit chain verifies"; 13 permission keys × roles as 11 §3 | `security/` (matrix) | SEC | T4 (E2E-1a) | `security/cross_store/cross_store_access.test.ts`, `flows/staff_invite_exit/invite_exit.flow.test.ts`, `flows/invoices/scan_go_invoice_series.flow.test.ts` PARTIAL: cross-store (admin/staff), removal ends rights + audited, chain verifies; devices and the 13-key matrix wait for WP-08 | RED |
| R19-08 | WP-08 | "Every operation has a guard test" (wrong store, wrong role, revoked device) | `security/cross_store/` (generated per operation) | SEC | T1 | | NO_TEST |
| R19-09 | WP-09 | `issueInvoice` rejects unless payments sum to the total and any UPI is captured | `flows/counter_billing/` | L1 | T1 | | NO_TEST |
| R19-10 | WP-10 | "Scan → bill → pay → print in < 30 s for 5 items" (mid-range Android, Windows laptop) | `flows/counter_billing/` (timed) | L2, MANUAL | T2 | | NO_TEST |
| R19-11 | WP-11 | Receipt has every mandatory field (POS-INV-005); duplicate print says DUPLICATE | `flows/receipts/` | L1, L2 | T2, T1 | | NO_TEST |
| R19-12 | WP-12 | "Z-report matches invoices + payments exactly for a 200-bill test day" | `flows/shift_day_end/` | L1 | T1 | | NO_TEST |
| R19-13 | WP-13 | CN maths matches 08 §2 examples; exchange is one transaction | `flows/returns/` | L1 | T1 | | NO_TEST |
| R19-14 | WP-14 | "Σ movements = Product.stock for every product after the race test" | `flows/stock/` | L1 | T1 | | NO_TEST |
| R19-15 | WP-15 | POS can be switched on only with a complete GST profile and all products mapped | `flows/store_setup/` | L1, L2 | T3 | | NO_TEST |
| R19-16 | WP-16 | "Shopper sees the same invoice the store sees" | `flows/invoicing/` | L2 | T3 | | NO_TEST |
| R19-17 | WP-17 | Installable PWA; opens offline with a "billing needs internet" banner; update never interrupts a bill | `flows/pwa/` | L2 | T2 | | NO_TEST |
| R19-18 | WP-18 | Phone masked in lists; B2B GSTIN checksum validated | `flows/customers/` | L1, L2 | T1, T2 | | NO_TEST |
| R19-S1 | §8 | Staff screens: Counter, PaymentSheet, HeldBills, ManagerPin, Open/Close shift, Returns, PairDevice, Exit, each behind its permission | `flows/counter_billing/` … per screen | L2 | T2 | | NO_TEST |
| R19-S2 | §8 | Admin POS screens (GST profile, tax mapping, devices, roles, approvals, Z, HSN summary, invoice register) behind `posCounter` | `flows/store_setup/`, `flows/reports_exports/` | L2 | T3 | | NO_TEST |
| R19-S3 | §8 | Customer order detail with invoice block and download | `flows/invoicing/` | L2 | T3 | | NO_TEST |
