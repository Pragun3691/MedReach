# Final local stabilization progress

Started 30 November 2026 on `integrate/medreach-final` at `577f6534372c1c78c0d2e92373b0029eed6be1c3`, with a clean working tree. Work is sequential. No push, production connection, deployment, real provider transaction/delivery, paid service or mandatory DocSentry activation is authorized.

## Resume and safety

- Normal API paused during verification to stop background data changes; restore ordinary `npm start` before the final checkpoint. Existing Vite may remain running.
- Confirmed local development: `postgres` / `medreach_dev` at 127.0.0.1:55459; 44 public tables and 23 migrations. Normal payment policy is enabled Razorpay Test Mode / required; DocSentry and normal TEST_DATABASE_URL are absent.
- Non-secret baseline: `%TEMP%/medreach-final-release-baseline.json` (table counts/content hashes, environment-file hash). Never retrieve real medical blobs or print environment secrets.
- Prior development backup verified readable and hash-matched: `postgres_dev_pre_medicine_payment_activation_1795985130883.dump`, SHA-256 `6e2dd75049ef6fe79357a53a99f2b94a40083f73afcbcedda6d75ade6c21304e`. It precedes the last additive payment migration; it is not a fresh final release backup.
- Before database tests: verify explicit TEST_DATABASE_URL, actual local database and restricted role. Tests and acceptance fixtures use only disposable local schemas/databases. Preserve development fingerprints.

## Phase ledger

| Phase | State | Checkpoint/evidence |
| --- | --- | --- |
| 1. Review preceding work | Verified | 98 focused payment/upload/migration/database-safety/disabled-scanner tests passed, zero failures/skips. Actual restricted test identity verified first. |
| 2. Completeness audit | Started | Feature status matrix added; footer routes fixed and modal focus regressions passed at f55a8a4. |
| 3. DocSentry decision | Reviewed | Keep disabled; prior measured assessment and synthetic evidence retained. |
| 4. UI/responsive acceptance | Pending | Shared dialog/route fixes verified; six requested widths still need actual measured browser acceptance. |
| 5. Security/dependencies | Started | Registry still reports 3 moderate migration-tool advisories; latest node-pg-migrate 9.0.0 requires glob ~13.0.0, with no compatible fixed 13.x/minimatch 10.x release available. No forced update. |
| 6. Coordinated synthetic data | Pending | Preserve 14 bookable fictional Doctors, 13 medicines/photos and 10 seeded articles; no development reseed without a specific safe reason. |
| 7. Dedicated role provisioning | Pending | Secure stdin secrets, no hardcoded working password, no broad seed-account login enablement. |
| 8. Deployment preparation | Pending | Offline plan/runbooks only; no Render/Neon access. |
| 9. Canonical documentation | Pending | Review all Markdown/config examples, preserve historical incident evidence. |
| 10. Handover/viva | Pending | Derive contributions/incidents from verified history. |
| 11. Final regression | Pending | Full tests/lint/build/audits/migrations/seeds/browser and preservation comparison. |
| 12. Local release checkpoint | Pending | Final review, secret scan, clean tree, readiness report and manual owner actions. |

## Decisions / findings

- Historical `seed-public-discovery.js` is separate from the guarded synthetic seed; root `npm run seed` still points to that older workflow. Review and consolidate the public entry point without weakening existing local-only guards.
- Older synthetic document seed bytes are signature-only and no longer satisfy the hardened upload validator. Replace seed fixtures with valid, clearly synthetic documents.
- A fixed example URL in deployment docs is not an actual deployed hostname. Canonical docs must use explicit placeholders.
- Existing local test results reported by the preceding checkpoint: 1,267 server / 844 client, zero failures/skips. These are historical evidence until fresh runs complete.

Update this ledger and create a meaningful local commit after each verified phase. If interrupted, resume from actual Git status and the latest ledger rather than restarting completed work.

## Completeness / accessibility checkpoint

Added a module status matrix, repaired three broken footer routes with bilingual demonstration notices, localized common loading/confirmation text, and added keyboard containment/restoration to appointment dialogs. Fresh focused client checks: 80 existing tests plus 5 new tests passed. Root lint and git diff --check passed. All-role and six-width browser acceptance remains unverified.


## Portrait / seed work in progress

All 14 requested fictional portraits generated with built-in imagegen, visually reviewed and saved as 512 x 512 WebP under client/public/images/doctors. Prompt provenance is docs/evidence/doctor-portrait-prompts.json. No medicine images regenerated. Public Doctor DTO now identifies seeded fictional accounts without exposing emails; directory/profile display explicit fictional qualification/clinic notices and map portraits only for marked records. Existing custom portraits retain precedence.

Full client suite before portrait integration: 849 passed, zero failures/skips. Seed fixture now structurally valid and visibly synthetic; transaction advisory lock and role/name/non-login identity collision checks added. Three focused seed/PDF tests passed on verified restricted medreach_test role. No development seed executed. Portrait integration focused checks and subsequent full regression must finish before claiming final acceptance.

Portrait integration verification: 49 server public-Doctor API/repository tests passed with loopback sockets permitted; the first sandboxed attempt was blocked by EACCES, then rerun successfully without weakening tests. Portrait mapping test passed. Lint/build checked before checkpoint. No development writes.


## Coordinated provisioning / accounts / browser checkpoint

Coordinated provisioning and secure stdin role-account commands implemented; seven focused provisioning/seed regressions passed. Root seed now defaults to guarded read-only planning. Legacy local-only guards retained. Full server suite: 1,275 passed, zero failures/skips, with explicit restricted medreach_test target. No development seed or migration performed.

Browser acceptance uses a new task-owned loopback :3002 harness and isolated mr_provision_browser_1983d17036f44c189ea0a09e46528671 schema. Actual measured widths 360/390/768/1024/1280 across major Patient/Doctor/Admin/public pages show no document horizontal overflow. 1440 clamped to1280: unverified. Raw measurements include unsuccessful requested widths and retries rather than hiding them. Settled screenshots and detailed limitations in docs/evidence/final-responsive-acceptance.json. Fourteen portraits and twelve active medicine WebP assets loaded. Synthetic article draft/submission/Admin publication and confirmation focus verified. Cross-tab logout verified. OTC cart/price preview, local fake payment dismissal-refresh-retry, one mock capture and order cancellation/refund-required UI verified. No external payment/refund. Password-login browser acceptance is not implied by fixture-only role entry.

Acceptance server is still running for remaining checks; stop it and drop only its disposable schema before finalizing. Dedicated evaluation accounts exist only inside that test schema, not development. Remaining work: seed incomplete-example category correction, final safety/security review, canonical docs/diagrams/handover, final client regression and fingerprint comparison, secret-history review and restoring ordinary API.

New seed installations now explicitly create two missing_credentials records with null submission/registration fields, rather than two invalid pending submissions. Existing development rows are preserved. Focused provisioning/seed checks passed again after this correction.

