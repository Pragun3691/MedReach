# Central Health Hub integration — 30 November 2026

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Current medicine-payment implementation and verification: [Marketplace Razorpay Test Mode integration](MARKETPLACE-PAYMENT-INTEGRATION.md). Earlier simulation-only/proposed-payment statements below describe their original checkpoint. Required appointment payment enforcement and all production/provider restrictions remain in force.

This record supersedes incoming-branch handover limitations only where explicit new evidence is recorded. Starting checkpoint: `c03f429` on `integrate/medreach-final`. Incoming tip: `c3ab4bcdae514c4b2bbd851fa264b4e074848547` (`origin/feat/health-articles-news`). The local non-fast-forward merge preserves both histories. Recovery branch: `backup/pre-health-hub-merge`, pointing to the starting checkpoint. No push, rebase, deployment, Neon connection, real payment/refund, email/SMS delivery or DocSentry enablement is part of this work.

## Preflight and conflicts

The working tree was clean. Fetch verified the exact incoming commit. All 27 incoming commits were scanned for high-confidence credential patterns and sensitive file paths. Credential-shaped URLs were synthetic guard-test fixtures, including deliberately rejected remote examples; they were reviewed without exposing their values. No real credential or sensitive runtime file was identified. This is pattern-based review, not a guarantee that every secret format is detectable.

Initial verified custom-format development backup: `postgres_dev_pre_health_hub_1795980766660.dump`, 164,544 bytes, SHA-256 `ad2e82cbda355326fa63b9da9963805afa226504ea27262308d41e8797746ffa`. `pg_restore --list` read its 330-line contents. Archive readability is not a restore rehearsal. Count/hash fingerprints covered all 33 original public tables.

Eleven merge conflicts were resolved individually: client lockfile, App routes, PublicHeader, shared localization, API helper, HomePage, server environment example, app/router wiring, environment schema, SPA fallback and fallback tests. Central routes, body-parser protections, raw payment webhook ordering, authentication/session synchronization, CSRF, Marketplace assets/recovery and required paid-booking guards were preserved. No pre-existing installed package version was downgraded by the combined lockfiles. New incoming dependencies are react-markdown, fast-xml-parser, Multer and Sharp.

Patient navigation remains Find Doctors → My Appointments → Medicines → Health Hub → Notifications → language → profile greeting → Logout. Doctor authoring and Admin moderation links are localized and role-specific. One wrapping primary header replaces duplicated mobile role menus, preserving profile/refund/availability/verification controls and avoiding forced horizontal menu scrolling. Desktop/mobile browser evidence is recorded below; CSS implementation alone is not viewport acceptance.

## Migration compatibility and recovery

The target had 19 applied migrations and no Health Hub tables. The two incoming migrations had not been applied to it. Their filenames were advanced, preserving relative order:

- `1792300000000_create-health-articles-schema.js`: four tables for categories/current articles/revisions/moderation events, ten category rows, indexes and constraints; depends on existing users and Doctor profiles.
- `1792400000000_create-medical-news-schema.js`: two news tables, two hardcoded CDC source rows, deduplication constraints and query indexes.
- `1792500000000_create-article-cover-objects.js`: bounded private PostgreSQL binary objects for current and historical covers.

The original 19 migration definitions remain unchanged. Ordering checks, advisory locks, real migration history and single-transaction execution remain enabled. No history rows are edited, faked or reordered. Article and cover migrations are forward-only. News has a destructive down operation for its own new tables; it is not a recovery strategy and was not run on development. Transaction failure rolls back; post-commit recovery requires operator review of the verified archive and application state, with no automatic database restore/reset.

The runner verification covers fresh installation of all 22 migrations, an upgrade from exactly 19, preservation of the original 19 history rows, related Patient/Doctor/profile/availability/slot/appointment/consultation fixtures and every legacy table fingerprint, then an idempotent no-op. Only generated disposable test schemas are dropped.

## Security and account compatibility

All eight incoming database-backed test files now explicitly require `TEST_DATABASE_URL`, use the central loopback/test-name guard and verify the actual connected database before schema creation. They create/drop only uniquely named test schemas. Central setup still strips provider credentials, deletes development fallback, and executes with one worker; RSS scheduling is disabled during tests. RSS fetches in automated suites are mocked. Connected test identity: `medreach_test` / `medreach_tester`, loopback port 55459, with no superuser/create-database/create-role privileges.

Article owner comparisons now use exact canonical bigint identity comparisons. Public/private/revision/moderation DTO user IDs preserve large values as strings and retain safe numeric legacy responses. Public author filtering also accepts exact bigint strings and rejects unsafe numbers. Article resource/category/version identifiers retain their existing bounded safe-integer contract. Adjacent-bigint ownership and DTO/filter regressions were added.

Seed identities are explicitly non-interactive: reserved author/moderator emails are blocked in password authentication, session identity lookup, registration and Google identity resolution, even if their placeholder password were changed. The author remains represented by a Doctor profile because article FKs and author eligibility require it; it is separately excluded from public discovery and profile lookup. Direct booking, paid reservations and captured-payment slot confirmation reject that reserved author. This exact exclusion does not hide the existing bookable demonstration Doctors. Public attribution remains a clearly labelled, non-linked Demo guide. There is no newly added `is_demo_author` database column; the incoming DTO marker derives from the reserved identity.

Public SQL resolves only published snapshots with enabled, approved authors. Doctor writes require an approved owner and optimistic version checks; Admin moderation requires an enabled Admin. Browser mutations retain current-session CSRF. Upload authorization and preliminary eligibility precede multipart buffering, then repeat under transaction locks. Text is stored as Markdown, rendered with an element allowlist and no raw-HTML plugin; unsafe link schemes, protocol-relative URLs, control characters and backslashes are rejected. Content is not treated as trusted HTML. Images are decoded, dimension-bounded, orientation-normalized, stripped of metadata and re-encoded; animated/malformed/oversized files are rejected.

## Durable cover storage

The production/default development driver is now **postgres**; tests default to memory. Explicit local/memory production drivers still fail closed with 503. `ARTICLE_COVER_STORAGE_DRIVER` accepts postgres/local/memory. `ARTICLE_COVER_MAX_STORAGE_BYTES` defaults to **67,108,864 bytes (64 MiB)** and is configurable from 2 MiB to 1 GiB. The existing 2 MiB per-object and 4096×4096/16,777,216-pixel decoding limits remain, with at most four accepted uploads per process.

Immutable UUID keys index `article_cover_objects`, containing MIME, byte count, bytes and creation time. A transaction advisory lock serializes quota checks/insertion across instances. Duplicate keys cannot overwrite data. Reads verify MIME/key/length consistency and use the existing authorized public/Doctor/Admin endpoints with nosniff/no-store headers. Current and historical objects survive process replacement and are included in PostgreSQL backups. No paid storage dependency was introduced.

Tests exercise adapter-instance restart persistence, immutable duplicate rejection, concurrent quota enforcement, invalid keys and oversized payloads. Existing lifecycle tests retain historical images and conservative handling of ambiguous article commits. Storage may retain orphan objects after uncertain outcomes; there is no automatic orphan cleanup job. The quota bounds logical image bytes, not indexes, database/WAL/backups or runtime decode memory. Production resource sizing, backup retention and native Sharp installation still require deployment validation. Existing filesystem deployments would need an explicitly reviewed object-copy migration; this local target had no previous Health Hub covers.

## News ingestion and scheduler

Feeds are selected by hardcoded source keys and exact configured CDC HTTPS URLs; database URLs/user input cannot redirect server fetches. Redirects are rejected, requests time out after ten seconds, streamed bodies are capped at 5 MiB, XML DTD/entity declarations are rejected, nesting depth is capped at 24 and each refresh retains at most 50 parsed items. Source/item uniqueness, conditional ETag/Last-Modified requests, failure metadata, bounded retention and advisory-lock coordination remain. No snippets are republished without verified permission; cached summaries stay empty.

The scheduler retains a disabled-by-default flag and a default interval of **1,800,000 ms (30 minutes)**, immediate initial refresh when enabled, overlap suppression and abortable shutdown. Multi-instance deployments should designate one enabled scheduler despite the database lock. Outbound article links enforce HTTPS and allowed CDC hosts with noopener/noreferrer. Upstream CDC downloader URLs can themselves redirect visitors to another agency or HTTP; MedReach does not control that later navigation. This remaining boundary must be understood before deployment.

## Verification and local activation

- Complete client suite: **830 passed, 0 failed, 0 skipped** (`npm --prefix client test -- --testTimeout=15000 --maxWorkers=2`).
- Complete server suite: **1,186 passed, 0 failed, 0 skipped** (`npm --prefix server test -- --testTimeout=15000`), with the separately injected restricted test target. The final focused safety pass additionally passed **23/23**, covering the strengthened upgrade fingerprints, seed/account exclusions and an added accidental-author-slot booking regression. These counts overlap and must not be added together.
- Lint and production build passed. Both dependency trees passed `npm ls --depth=0`. Working and staged whitespace checks passed during checkpoint preparation. The final build's primary chunk was 916.52 kB / 236.46 kB gzip; Health Hub workspaces and Markdown rendering are split into separate chunks.
- All **33 stopped-runtime development table fingerprints matched** after automated testing, before local activation. Automated RSS requests were mocked; no destructive test connected to development.

Fresh pre-activation backup: `postgres_dev_pre_health_hub_activation_1795981993917.dump`, **164,706 bytes**, SHA-256 `595ddb251f0c1efc49d9eadb50641cf1b5094573f9f20bc2263415221e587eec`; its 330-line archive contents were readable. Only after the mandatory checks passed, the normal guarded migration command applied **exactly three** migrations. Post-migration comparison matched all 32 legacy data tables and all original 19 history rows. No applied migration definition or history row was modified.

The explicitly opted-in local seed created **10 published articles with covers**, recovered none and reported no unexpected records. A repeat created zero and skipped all ten. The cover-refresh command also refreshed zero and skipped all ten. Neither operation was repeated during checkpoint finalization. Eight articles are English and two Hindi, with bilingual public UI and synthetic/source attribution. Two reserved non-login seed users were added; no existing account was promoted or overwritten.

Ordinary `npm start` and the declared Vite dev script were restarted. Only two non-secret settings were appended to ignored `server/.env`: `MEDICAL_NEWS_SYNC_ENABLED=true` and `MEDICAL_NEWS_SYNC_INTERVAL_MS=1800000`. All prior configuration bytes were compared with ignored backup `server/.env.before-health-hub-1795982071812` and are unchanged, including credentials, database selection and `PAYMENT_ENFORCEMENT=required`. `TEST_DATABASE_URL` remains absent from the application file. No temporary acceptance backend/provider override remains.

The live API returned HTTP 200 for health and payment configuration, reporting **Test Mode, enabled provider, required enforcement and paymentRequired=true**. No payment/refund was initiated. Startup scanned 14 recurring availability rules, extended none and skipped all 14. Its initial real CDC refresh succeeded for both configured feeds (50 and 24 upserts before deduplication/retention); **49 cached news items** remain. These were post-test local runtime requests, not automated test requests. The 30-minute configuration and mocked timer/shutdown tests are verified; acceptance did not wait for a complete 30-minute interval.

### Actual browser acceptance

| Scenario | Observed result |
| --- | --- |
| Public Health Hub | Ten seeded articles and labelled non-linked Demo guide attribution rendered; Hindi article filter returned two; English/Hindi public UI switched correctly; Dengue search returned one article. |
| News | 49 cached items rendered with the 1+3 featured layout, local illustrative photos, source filter, headline expansion, Page 2 of 5, and Measles search returning one result. No external article link was followed. |
| Doctor authoring | Existing dedicated synthetic Doctor created article #11, saved a draft, uploaded a bundled WebP and submitted it. Pending editing was locked and its public page reported unavailable. |
| Admin publication | Existing dedicated synthetic Admin inspected the pending article/cover and explicitly approved publication. Its public reading page and saved cover then rendered. |
| Revisions and cover lifecycle | Published text edit created a revision; confirmed cover replacement appeared publicly; confirmed removal displayed the no-image state. Admin revision #1 retained and displayed the original image after removal. Four immutable revisions were visible. |
| Archival privacy | Admin archived only synthetic acceptance article #11 with an explicit reason. The public article and cover subsequently returned 404. The fixture/history remain stored; the ten seeded articles remain published. |
| Existing application | Patient header order exactly matches the requested sequence; Marketplace rendered 12 active products; the Patient appointment page rendered; discovery retained 15 bookable Doctors (14 original approved demos plus the earlier synthetic polish Doctor). No new appointment or medicine order was created. |
| Responsive limit | Actual viewport remained 1280×720 despite the documented 375-width request. Desktop showed no document overflow and the header uses wrapping controls. Narrow-width browser acceptance is **UNVERIFIED**; the ineffective override was reset. |
| Coverage boundaries | Doctor/Admin workspace forms retain their incoming English wording; public Health Hub/news and article-language selection support English/Hindi. Rejection/resubmission, concurrent editing, upload-abuse and complete assistive-technology/mobile cases are covered only to the extent of automated tests, not claimed as browser passes. |

Screenshots: [articles](../artifacts/health-hub-integration/articles.jpg), [news and Patient navigation](../artifacts/health-hub-integration/news.jpg), [moderation](../artifacts/health-hub-integration/moderation.jpg), [retained revision cover](../artifacts/health-hub-integration/revision-history.jpg).

### Final preservation evidence

Read-only connected identity remained `postgres` / `medreach_dev` / 127.0.0.1:55459. Final counts: **36 users, 23 Doctor profiles, 613 slots, 6 appointments, 13 medicines, 5 medicine orders, 22 migrations, 10 published demo articles, one archived acceptance article, 49 news items and 12 retained cover objects (1,088,806 bytes)**.

After excluding only the two identified seed users and their author profile/verification row, **31 of the original 33 tables match their stopped-runtime fingerprints**, including the original 19 migration rows. The remaining two are expected synthetic browser session and Google nonce activity. The reserved author has zero availability blocks and cannot resolve to an authenticated session; neither can the reserved moderator. Public discovery still reports 15 bookable Doctors. Both new seed identities are distinct from those bookable Doctors. All ten public cover endpoints returned HTTP 200 with WebP MIME and bounded lengths. The original cancelled ₹500 checkout remains cancelled, and the earlier owner appointment remains untouched. No database reset, restore, reseed of existing features or original-record repair was performed.

The first full client run found one incoming Doctor-route mock missing the central Google-login config API; the mock was completed. Earlier focused expectations were adjusted for bounded parser errors, durable production storage and one responsive navigation. The first full backend run found one remaining filesystem-only production expectation; it now explicitly exercises an unsupported local production driver while retaining all 503/no-write assertions.

The four handover availability failures were already fixed in the central branch before this merge: affected live-discovery fixtures derive dates from the database's current India-local date plus seven days rather than expired November dates. The existing deterministic September validation fixtures remain where appropriate. The complete availability-exception suite passed during the focused safety run; no test was skipped, deleted or weakened.

Before the first isolated test started at 19:40:37 UTC on 29 November, the still-running original app acquired one cancelled-checkout record at 19:35:39–19:35:47 UTC and a session refresh. These explain the two differences from the initial 19:32 preflight fingerprints. No agent payment action was issued. The record was preserved; a stable baseline after stopping the backend is retained separately for automated-test preservation checks.

## Release boundaries

Registry audits: client zero findings; server three moderate findings, zero high/critical: [glob 13.0.7 AbortSignal cancellation bypass](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4), [minimatch 10.2.6 globparts amplification](https://github.com/advisories/GHSA-g3hv-75wg-m249), and the inherited node-pg-migrate 9.0.0 finding via glob. npm proposes a breaking downgrade to node-pg-migrate 7.6.1, which was not applied. `useGlob:false` remains on the application migration runner, containing that path without removing the vulnerable dependency tree. The production build retains a large primary-chunk warning despite Health Hub route splitting.

Media credit/license information supplied with all 27 bundled Health Hub photos is retained in HEALTH-HUB-MEDIA-CREDITS.md; this integration did not redownload or regenerate them. Ten demo articles comprise eight English and two Hindi examples with bilingual UI and visible synthetic/source attribution, rather than ten translation pairs.

Local verification does not establish production readiness. Render/Neon deployment, TLS/proxy/session/provider-origin configuration, production migrations/backups/restore rehearsal, live email/SMS/JaaS/payment/webhook/refund acceptance and DocSentry enablement remain outside this checkpoint. Marketplace remains a simulation; no medicine-payment gateway is added.
