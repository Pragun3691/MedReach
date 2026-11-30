# Security posture and release limits

This is a college demonstration, not a certified clinical, pharmacy or malware-analysis service. Security controls are implemented and regression-tested locally; external deployment and provider acceptance remain separate.

## Controls and code ownership

| Boundary | Implemented control / authoritative source |
| --- | --- |
| Authentication | Argon2id passwords; PostgreSQL-backed sessions; regeneration on login; enabled-account recheck in authenticate middleware; private session cookie. |
| Roles/ownership | Server role guards plus service/repository ownership checks for profiles, appointments, records, credentials, orders and article revisions. Client route guards are presentation controls only. |
| Cross-site requests | Session-bound constant-time CSRF token verification for authenticated mutations. Login/registration use separate validation/rate limits. Signed provider webhooks authenticate the raw event. |
| Account recovery | Hashed expiring single-use reset/verification challenges; Google issuer/audience/nonce checks and durable atomic replay protection. |
| Input/SQL | Zod request schemas; canonical bigint IDs/money arithmetic; parameterized values and explicit transactions. Dynamic schema identifiers occur only in guarded local test/provisioning code. |
| Stored content | Restricted article Markdown rendering and safe URL handling. Raw HTML is not a trusted article API. RSS HTML/text is normalized before exposure. |
| Appointment payments | Paid direct booking fails closed; capture must match authoritative provider order, amount, currency and owner. HMAC alone does not prove capture. Free booking remains available. |
| Medicine payments | Server prices; idempotent reservation/verification/reconciliation; row-locked stock and prescription allocations; explicit expiry/cancellation and refund states. Unknown provider outcomes remain uncertain, never fabricated successes. |
| Webhooks | Bounded uninflated raw JSON body before normal JSON parser, independent HMAC secret, deduplication and lifecycle validation. |
| Uploads | Shared signature/MIME/extension agreement, 2 MiB bounds, deterministic PDF envelope/selected-name checks, strict image decode/re-encode, pixel/concurrency/time limits and metadata stripping. Private ownership/quota/audit/download controls remain. See UPLOAD-SECURITY-REVIEW.md for exact limits. |
| Downloads | Attachment disposition, nosniff, no-store and restrictive sandbox/CSP headers for untrusted documents; no public static private-document mount. Public article covers remain publication-aware. |
| Resource limits | JSON 1 MiB; payment webhook 256 KiB; bounded uploads, account/IP rate limits and two image decodes per process. These do not replace upstream limits or distributed admission control. |
| RSS/SSRF | Fixed CDC source selection, bounded response/time, redirect refusal, parser safeguards. Arbitrary database-supplied feed URLs do not become fetch destinations. |
| Production transport | trust proxy 1; Secure, HttpOnly, SameSite=Lax cookies; verified external PostgreSQL TLS. Exact proxy/origin topology must be reviewed on deployment. |
| Database tests | Explicit TEST_DATABASE_URL, loopback/test-name checks, actual identity verification and restricted role. Never development/production fixtures. |
| Demonstration provisioning | Separate local/production modes, explicit production authorization, target identity and fresh backup attestation; no startup seed, password resets or fabricated payment rows. |

## Three unresolved moderate dependency findings

Registry audit was rechecked during this task. `glob`, `minimatch` and transitive `node-pg-migrate` remain moderate findings. The migration tool is version 9.0.0 and requires `glob ~13.0.0`; available compatible glob 13.x / minimatch 10.x do not include the advisory fixes. Forcing an older migration-tool major or cross-major override is not a verified fix. No `npm audit fix --force`, suppression or lockfile deception was used.

Exposure is in migration/file matching tooling rather than a public request route. The project migration runner fixes the repository directory, uses `useGlob:false`, suppresses sensitive upstream logging and never accepts public patterns. This contains the reachable pattern surface but does **not** remove vulnerable packages or prove unreachability everywhere in the dependency tree. Keep migration commands trusted/operator-only, monitor upstream compatible releases, rerun audits and migration tests after an update, and explicitly accept or resolve this risk before deployment. Final exact audit totals are in FINAL-RELEASE-READINESS.md.

## Remaining limitations

Raw PDF name checks cannot inspect every compressed/encrypted object or validate complete semantics; validated is never “malware-free.” Native image decoders need patching and process/resource isolation. Doctor credentials retain per-owner quotas but lack an aggregate credential-table quota. In-memory rate limits are per process, not coordinated across workers. Real privacy/retention policy, backup restoration drills, capacity/abuse monitoring, legal/clinical/pharmacy policy and live integration acceptance are owner work. Do not publish real medical information in demonstrations.

DocSentry remains disabled: the measured PDF-only statistical classifier produced false positives on harmless synthetic reports, needs private authenticated bounded isolation, and is not antivirus. See docsentry-feasibility.md for model/source hashes, synthetic timings and accuracy caveats. No real medical document was transmitted to it.

## Secret review

Ignore real `.env`, OAuth token files, backups, real medical documents, private manifests and temporary reports. Review the **entire outgoing history**, not just HEAD. Fixture-shaped keys must be demonstrably fake and usable only in isolated tests; never whitelist real provider prefixes indiscriminately. Never log request tokens, medical bodies, passwords, signing material or database URLs. Report candidate locations/counts without printing candidate values. A pattern scan is useful evidence, not a guarantee that every secret format is detected.

## Observed local privilege blocker

The existing medreach_dev development role was found to have superuser/create-database/create-role privileges during final verification. The new provisioner deliberately refuses it, including local planning, rather than weakening its least-privilege guard. No role, credential or development data was changed. Restricted medreach_tester provisioning passes in disposable schemas. Before local write provisioning or deployment, the owner must review database ownership/recovery and arrange an approved restricted role; do not copy the local privileged role configuration to production. This is an observed blocker, not a failed seed requiring reset.

Primary advisory identifiers from the npm audit: [glob cancellation traversal](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) and [minimatch globparts amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249). node-pg-migrate is the affected direct dependency chain. Client audit: zero findings; server: three moderate, zero high/critical.
