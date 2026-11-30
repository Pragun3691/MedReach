# MedReach Health Hub — Final Handover Documentation

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

> Central integration update (30 November 2026): see [CENTRAL-HEALTH-HUB-INTEGRATION.md](CENTRAL-HEALTH-HUB-INTEGRATION.md). The integrated branch appends article/news migrations after the original 19, uses bounded PostgreSQL cover storage by default, explicitly blocks the reserved seed identities from sign-in and the author from discovery/booking, and preserves the central test-database safeguards. Earlier filesystem-only storage, discovery-blocker and test-count statements below describe the incoming branch before integration.


**Branch:** `feat/health-articles-news`
**Scope:** Health Education Articles, Doctor Authoring & Cover Upload, Admin Moderation & Revision History, Synthetic Demo Article Seeding & Cover Refresh, and Medical News RSS Ingestion & Editorial Newsroom.

---

## 1. Architecture & Features

Health Hub follows MedReach's layered architecture:

- **Backend (`server/`)**:
  - **Routes (`server/src/routes/`)**: Express routers with `Cache-Control: no-store`, role authorization (`authorizeRoles`), CSRF validation (`requireCsrf`) on mutations, in-flight concurrency limiting (`createInFlightUploadLimiter`), and public rate limiting on `/api/news`.
  - **Controllers (`server/src/controllers/`)**: Request parsing and HTTP response mapping (`article.controller.js`, `medical-news.controller.js`).
  - **Services (`server/src/services/`)**: Business logic, optimistic version checks, `sharp`-backed image normalization (`article.service.js`), RSS XML parsing (`medical-news-parser.js`), conditional HTTP feed ingestion (`medical-news-ingest.service.js`), and public news querying (`medical-news.service.js`).
  - **Data Access (`server/src/data-access/`)**: Parameterized PostgreSQL queries, transactional integrity, and session-level advisory locks (`article.repository.js`, `medical-news.repository.js`).
  - **Background Job (`server/src/jobs/`)**: Disabled-by-default periodic RSS refresh job (`medical-news-refresh.job.js`) with `AbortController` graceful shutdown and PostgreSQL advisory lock serialization.
  - **Storage (`server/src/storage/`)**: Cover image storage abstraction (`article-cover.storage.js`) supporting `local` filesystem (dev) and `memory` (tests); production object storage is not yet provisioned.
- **Frontend (`client/`)**:
  - **Public Health Hub (`/health-hub`, `/health-hub/:id`)**: Tabbed experience (`Health Articles` and `Medical News`), search, category/language/source filters, pagination, safe Markdown rendering (`react-markdown` without raw HTML), English/Hindi UI localization (`messages.js`), and synthetic Demo Guide attribution without doctor booking links.
  - **Doctor Authoring (`/doctor/articles`, `/doctor/articles/new`, `/doctor/articles/:id`)**: Draft creation, cover image upload/replacement/removal, live preview, submit/withdraw workflow, and rejection feedback display.
  - **Admin Moderation (`/admin/articles`)**: Status queue filtering, authoritative article detail inspection, approve/reject/archive actions with optimistic locking, and full revision/moderation event history.
  - **Editorial Medical Newsroom (`MedicalNewsSection.jsx`, `MedicalNewsCard.jsx`)**: Newsroom hero, `1+3` Featured Stories split on unfiltered page 1, `3/2/1`-column (`lg:grid-cols-3` / `md:grid-cols-2` / `grid-cols-1`) `Latest updates` grid with `16:9` topic-matched WebP photography + SVG error fallback, conservative headline shortening (`formatConciseNewsHeadline`) with accessible `aria-expanded` full-title toggle, single source attribution, and illustrative-photo disclosure.

---

## 2. Important Files

### Backend (`server/`)
- `server/src/app.js` — Mounts `/api/news`, `/api/articles`, `/api/admin/articles`, and `/api/doctors/me/articles`.
- `server/src/routes/article.routes.js` & `server/src/routes/medical-news.routes.js`
- `server/src/controllers/article.controller.js` & `server/src/controllers/medical-news.controller.js`
- `server/src/services/article.service.js`, `server/src/services/medical-news.service.js`, `server/src/services/medical-news-ingest.service.js`, `server/src/services/medical-news-parser.js`
- `server/src/data-access/article.repository.js` & `server/src/data-access/medical-news.repository.js`
- `server/src/jobs/medical-news-refresh.job.js`
- `server/src/config/medical-news-sources.js` & `server/src/config/env.js`
- `server/src/storage/article-cover.storage.js` & `server/src/validation/article-cover-image.js`
- `server/src/seed/health-hub-demo-data.js`, `server/src/seed/health-hub-demo-seed.js`, `server/scripts/seed-health-hub-demo.js`, `server/scripts/refresh-health-hub-demo-covers.js`
- `server/src/seed/assets/demo-covers/*.webp` (10 Health Article cover images)

### Frontend (`client/`)
- `client/src/pages/HealthHubPage.jsx`, `client/src/pages/PublicArticleDetailPage.jsx`
- `client/src/pages/DoctorArticlesPage.jsx`, `client/src/pages/DoctorArticleEditorPage.jsx`, `client/src/pages/AdminArticlesPage.jsx`
- `client/src/components/MedicalNewsSection.jsx`, `client/src/components/MedicalNewsCard.jsx`, `client/src/components/MedicalNewsIllustration.jsx`
- `client/src/components/ArticleCoverImage.jsx`, `client/src/components/ArticleMarkdownRenderer.jsx`, `client/src/components/ArticleStatusBadge.jsx`, `client/src/components/ArticleConfirmDialog.jsx`
- `client/src/lib/articleApi.js`, `client/src/lib/articlePresentation.js`, `client/src/lib/newsApi.js`, `client/src/lib/newsIllustrations.js`
- `client/src/i18n/messages.js`
- `client/public/images/health-news/*.webp` (17 Medical News photographs)

### Documentation (`docs/`)
- `docs/HEALTH-HUB-HANDOVER.md` (this document)
- `docs/HEALTH-HUB-COVER-IMAGES.md`
- `docs/HEALTH-HUB-DEMO-SEED.md`
- `docs/HEALTH-HUB-MEDIA-CREDITS.md`

---

## 3. Database Migrations & Tables

### Migration Filenames
1. `server/migrations/1792300000000_create-health-articles-schema.js`
2. `server/migrations/1792400000000_create-medical-news-schema.js`

### Tables
- `article_categories` — Predefined article taxonomy (`slug`, English/Hindi labels, active flag).
- `health_articles` — Authoritative current article state (`status`: `draft`, `pending_review`, `published`, `rejected`, `archived`; `language`: `en`/`hi`; optimistic `version`; cover metadata `cover_image_key`, `cover_image_mime`, `cover_image_size_bytes`, `cover_image_alt`; `has_been_withdrawn`).
- `article_revisions` — Immutable sequential revision snapshots (`revision_number`, text + cover snapshot) per article.
- `article_moderation_events` — Immutable audit trail of moderation transitions (`submit`, `withdraw`, `approve`, `reject`, `archive`, reasons, actor/revision links).
- `medical_news_sources` — Configured trusted RSS feed sources (`source_key`, `feed_url`, `etag`, `last_modified_header`, `last_fetched_at`, `last_success_at`, `consecutive_failures`, `last_error_code`).
- `medical_news_items` — Cached news items deduplicated by `(source_id, external_guid)` and `canonical_url` (`title`, `summary`, `category`, `language`, `published_at`, `is_active`).

---

## 4. API Endpoints

### Public Health Articles (`/api/articles`)
- `GET /api/articles/categories` — List active categories.
- `GET /api/articles` — List published articles (`q`, `category`, `language`, `limit`, `offset`).
- `GET /api/articles/:id` — Fetch single published article detail.
- `GET /api/articles/:id/cover` — Stream cover image for a published article.

### Doctor Article Management (`/api/doctors/me/articles`, authenticated `doctor` + CSRF on mutations)
- `GET /api/doctors/me/articles` — List doctor's own articles.
- `POST /api/doctors/me/articles` — Create draft article.
- `GET /api/doctors/me/articles/:id` — Fetch owned article detail.
- `PATCH /api/doctors/me/articles/:id` — Update draft or published article (`version` required).
- `POST /api/doctors/me/articles/:id/cover` — Upload/replace cover image (concurrency-limited `4`, `multipart/form-data`).
- `DELETE /api/doctors/me/articles/:id/cover` — Remove cover image.
- `GET /api/doctors/me/articles/:id/cover` — Stream owned cover image.
- `POST /api/doctors/me/articles/:id/submit` — Submit draft/rejected article for review.
- `POST /api/doctors/me/articles/:id/withdraw` — Withdraw `pending_review` or `published` article back to `draft`.

### Admin Moderation (`/api/admin/articles`, authenticated `admin` + CSRF on mutations)
- `GET /api/admin/articles` — List articles for moderation queue.
- `GET /api/admin/articles/:id` — Fetch authoritative article detail.
- `GET /api/admin/articles/:id/cover` — Stream cover image across any status.
- `POST /api/admin/articles/:id/approve` — Approve `pending_review` article.
- `POST /api/admin/articles/:id/reject` — Reject `pending_review` article with required reason.
- `POST /api/admin/articles/:id/archive` — Archive article.
- `GET /api/admin/articles/:id/revisions` — Inspect sequential revision history.
- `GET /api/admin/articles/:id/moderation-events` — Inspect moderation event history.

### Public Medical News (`/api/news`, rate-limited `120` req/min per IP)
- `GET /api/news` — List cached active news items (`q`, `source`, `category`, `limit`, `offset`) and source metadata.

---

## 5. Setup Commands & Exact Environment Variables

### Commands (`server/package.json` & `client/package.json`)
- Server migrate up: `npm --prefix server run migrate:up`
- Seed 10 demo Health Articles (`medreach_dev`, `NODE_ENV=development`, `DATABASE_SSL=false`): `npm --prefix server run seed:health-hub-demo`
- Refresh demo WebP covers (idempotent via normalized asset SHA-256 comparison): `npm --prefix server run refresh:health-hub-demo-covers`
- Run server dev/start: `npm --prefix server run dev` / `npm --prefix server run start`
- Run client dev/build: `npm --prefix client run dev` / `npm --prefix client run build`
- Lint & test: `npm --prefix server run lint`, `npm --prefix server test`, `npm --prefix client run lint`, `npm --prefix client test`

### Exact Environment Variables (`server/src/config/env.js` & `server/.env.example`)
- `NODE_ENV` (`development` | `test` | `production`, default `development`)
- `PORT` (1–65535, default `3000`)
- `DATABASE_URL` (PostgreSQL connection string)
- `DATABASE_SSL` (`true` | `false`, default `false`)
- `DATABASE_SSL_CA` (optional PEM CA string)
- `SESSION_SECRET` (min 32 characters)
- `JAAS_APP_ID`, `JAAS_API_KEY_ID`, `JAAS_PRIVATE_KEY_BASE64`, `JAAS_TOKEN_TTL_SECONDS` (existing consultation config)
- `ARTICLE_COVER_STORAGE_DRIVER` (`local` | `memory`, optional; `local` in `.env.example`)
- `ARTICLE_COVER_LOCAL_DIR` (non-empty path, optional; `./storage/article-covers` in `.env.example`)
- `MEDICAL_NEWS_SYNC_ENABLED` (`true` | `false`, default `false`)
- `MEDICAL_NEWS_SYNC_INTERVAL_MS` (integer `60000`–`86400000`, default `1800000` = 30 min)

---

## 6. Media Credits & Asset Audit

All `27` bundled WebP photographs (`10` Health Article covers = `853,082` bytes; `17` Medical News photos = `937,706` bytes; **total = `1,790,788` bytes / `1.71 MB`**) are locally bundled with individually verified open-license attributions (`Public domain`, `CC0 1.0`, `CC BY 2.0`, `CC BY 3.0`, `CC BY-SA 4.0`) recorded in `docs/HEALTH-HUB-MEDIA-CREDITS.md`. No branded product recall photos or hotlinked third-party URLs are used.

---

## 7. Automated & Manual Verification Summary

### Automated Checks (Phase 5E Final Run)
- **Server Lint**: Passed (`0` warnings, `0` errors across `145` files).
- **Client Lint**: Passed (`0` warnings, `0` errors across `105` files).
- **Client Tests**: Passed — `27/27` files, `309/309` tests passed, `0` failed, `0` skipped.
- **Client Production Build**: Passed (`262` modules transformed).
- **Guarded Server Tests (`medreach_test`)**: `45/46` files passed, `759/763` tests passed, `4` failed, `0` skipped. All Health Hub test suites passed `100%`.

### Manual & Live Verification
- **Public Health Hub & Medical News (against `medreach_dev`)**: Passed — 10 demo articles and WebP covers (`200`), 49–50 cached CDC news items, `1+3` featured split, `3/2/1`-column grid, product-first photo matching, `Full title` / `पूरा शीर्षक` expand/collapse, search/category/source filters, pagination, Hindi UI toggle, and automatic news refresh (`enabled: true`, 30-min interval, deduplication, graceful `stop()`) all verified.
- **Blocked Doctor & Admin Manual Browser E2E**: Blocked because all `11` seeded accounts in `medreach_dev` use non-login placeholder hashes with no configured local login passwords. Full Doctor/Admin/Public HTTP + PostgreSQL lifecycle behavior is verified by automated integration tests (`test/article-api.test.js`, `test/article.integration.test.js`, `test/article-cover.integration.test.js`).

---

## 8. Known Limitations & Central Integration Requirements

1. **Blocked Doctor/Admin Manual Testing**: Live browser testing of Doctor authoring and Admin moderation requires provisioning authorized local development credentials or an interactive login flow in central integration.
2. **Synthetic Doctor Exclusion**: `demo.healthhub.doctor@medreach.example.test` is seeded with `is_demo_author = true` (explicitly marked `Demo guide`, plain-text non-bookable attribution on Health Hub, and excluded from `doctor_profiles`/appointment availability).
3. **Production Cover Storage**: Only `local` filesystem and in-memory cover storage drivers exist (`ARTICLE_COVER_STORAGE_DRIVER`). Production deployments (e.g., Render + Neon) require integrating a persistent object storage driver or persistent disk before enabling cover uploads in production.
4. **Shared Header Overflow (`PublicHeader.jsx`)**: The shared `PublicHeader` component (outside Health Hub scope) places role/language/auth controls and a secondary `overflow-x-auto` mobile navigation bar; on narrow viewports (`320px–375px`), multiple navigation links can horizontally scroll/clip. Resolving this belongs to shared layout integration.
5. **External Redirect Risk**: Medical News links strictly enforce `https:` and `ALLOWED_NEWS_DESTINATION_HOSTS` (`tools.cdc.gov`, `www.cdc.gov`) with `rel="noopener noreferrer"`. However, upstream `tools.cdc.gov` embed downloader URLs issue `302` redirects to external destinations (including `http://www.fda.gov/...` for recall notices), which is outside MedReach's origin control.
6. **Four Pre-Existing Backend Test Failures**: `server/test/availability-exception-repository.integration.test.js` has 4 failing tests (`suppresses exception slots...`, `restores only otherwise-bookable slots...`, `soft-removes a whole owned range...`, `keeps recurring materialization intact...`) caused by hardcoded November 2026 fixture dates relative to `2026-11-29`. These are teammate-owned availability tests and were not modified.
7. **Multi-Instance News Sync**: `MEDICAL_NEWS_SYNC_ENABLED` defaults to `false`; if enabled in multi-instance environments, enable it on at most one designated worker instance to avoid redundant upstream RSS traffic.
