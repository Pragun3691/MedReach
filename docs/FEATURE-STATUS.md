# Integrated feature status — 30 November 2026

“Implemented” means source and regression coverage exist. It does not imply a live provider or production acceptance. Fresh final regression results belong in FINAL-RELEASE-READINESS.md; previous acceptance evidence remains in the linked historical reports.

| Area | Implementation / evidence | Remaining acceptance or limitation |
| --- | --- | --- |
| Patient registration, session, profile | Implemented; auth/profile routes and client forms | Real delivery and production cookie/origin acceptance require owner configuration |
| Doctor registration/onboarding | Implemented, role-specific profile and credentials | Fictional verification is demonstration data, not real licensure validation |
| Admin verification | Implemented, review history and protected downloads | Operational reviewer policy remains owner responsibility |
| Google sign-in | Implemented identity-token validation and onboarding | Actual production OAuth origin and account acceptance deferred |
| Gmail verification/reset | Implemented hashed expiring single-use tokens and provider adapter | No email sent in this session; deployment authorization/refresh token required |
| Mobile verification | Optional provider boundary and guards | Live SMS intentionally deferred; not a delivered integration |
| Discovery/availability | Implemented approved/bookable filtering, recurring rules, slots | Refresh dated demonstration availability explicitly; no startup seeding |
| Booking/cancellation | Implemented server capability checks, concurrency protection | Browser/provider acceptance separate from regression tests |
| Appointment Razorpay | Required policy, authoritative capture verification, reconciliation | Test Mode only; no external payment initiated; webhook secret is an owner setup requirement |
| Refund administration | Implemented state transitions/provider reconciliation | No real refund executed; provider acceptance deferred |
| JaaS consultation | Token generation, room eligibility, clinical lifecycle | Real two-device media acceptance requires configured service and consent |
| Documents/sharing | Private PostgreSQL blobs, ownership, appointment-specific authorization, deterministic validation | Not antivirus; compressed/encrypted PDF and decoder limitations in UPLOAD-SECURITY-REVIEW.md |
| Clinical records/prescriptions | Implemented Doctor workspace, Patient record, catalog entitlement | Not clinically certified; fictional examples only |
| Medicine catalog/cart | Implemented 13 fictional products with existing WebP assets | Public clinical/pharmacy operations unsupported |
| Marketplace payments | Implemented guarded Test Mode checkout, retries/recovery/webhooks | No external charge; production provider lifecycle requires owner acceptance |
| Inventory/Rx entitlement | Transactional stock and entitlement checks; concurrency regressions | Historical simulated orders must never impersonate captured payment records |
| Health articles | Draft/revision/submission/moderation/publication and PostgreSQL covers | Ten demonstration articles include both languages, not ten translated pairs |
| CDC news | Fixed-source bounded ingestion, scheduler/lock and attribution | Sleeping free instances cannot promise a 30-minute ingestion SLA |
| Notifications | Database-backed in-app notifications | Push/email notification delivery is not implied |
| English/Hindi | Broad Patient/public localization; common dialog/loading labels updated | Doctor/Admin workspaces retain English; full bilingual acceptance incomplete |
| Footer information | About/Privacy/Terms routes now implemented in English/Hindi | Demonstration notices; reviewed production policies still required |
| Modal keyboard behavior | Shared trap handles boundaries, callback changes, empty actions, restoration; appointment prompts use it | Automated DOM tests do not replace assistive-technology acceptance |
| DocSentry | Feasibility measured; integration disabled | Experimental PDF classifier, not antivirus; owner-approved advisory worker only after privacy/auth/resource review |

## Audit boundaries

Reviewed registered frontend routes, backend route modules, provider flags, seeds, package commands and existing integration handoffs. Historical TODOs and disabled provider paths are not automatically missing product requirements. Keep established navigation/design and all existing medicine images. Six-width, all-role browser acceptance and comprehensive coordinated provisioning remain separate unfinished work until explicitly evidenced in the progress ledger.

See [upload review](UPLOAD-SECURITY-REVIEW.md), [DocSentry assessment](docsentry-feasibility.md), [Marketplace payments](MARKETPLACE-PAYMENT-INTEGRATION.md), [appointment payments](payment-gateway-setup.md), [integration acceptance](CENTRAL-HEALTH-HUB-INTEGRATION.md) and [progress ledger](FINAL-AUTONOMOUS-PROGRESS.md).
