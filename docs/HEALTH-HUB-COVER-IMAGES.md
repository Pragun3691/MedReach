# MedReach Health Hub — Article Cover Images

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Current upload protections, actual regression/preservation evidence and remaining limits: [Upload security review](UPLOAD-SECURITY-REVIEW.md). DocSentry remains disabled; see [measured feasibility](docsentry-feasibility.md).

> Central integration update (30 November 2026): see [CENTRAL-HEALTH-HUB-INTEGRATION.md](CENTRAL-HEALTH-HUB-INTEGRATION.md). The integrated branch appends article/news migrations after the original 19, uses bounded PostgreSQL cover storage by default, explicitly blocks the reserved seed identities from sign-in and the author from discovery/booking, and preserves the central test-database safeguards. Earlier filesystem-only storage, discovery-blocker and test-count statements below describe the incoming branch before integration.


## 1. Implementation Overview

Health Hub article cover images allow approved doctors to attach, replace, and remove a single cover image on their articles, while enabling admin moderation review (including historical revision snapshots) and anonymous public display on the Health Hub listing, reading page, and homepage.

- **Phases A–B (Backend):** Provider-neutral storage adapter (`memory` for tests, `local` filesystem for development, intentionally unconfigured `503` in production), strict image validation/normalization via Multer + Sharp, multipart upload concurrency limiting, and doctor/admin/public HTTP endpoints.
- **Phases C–D (Frontend):** Doctor editor cover upload/replace/remove controls with dirty-text preservation and optimistic concurrency (`version`), plus reusable `ArticleCoverImage` display across public cards, homepage recent articles, public reading page, admin review panel, and admin historical revision viewer.

---

## 2. Architecture and Important Source Files

### Backend (`server/`)
- [server/src/storage/article-cover.storage.js](../server/src/storage/article-cover.storage.js) — Storage key generation/validation, `createMemoryArticleCoverStorage`, `createLocalArticleCoverStorage`, `createArticleCoverStorageFromEnv`, `resolveArticleCoverStorageFromEnv`.
- [server/src/validation/article-cover-image.js](../server/src/validation/article-cover-image.js) — Magic-byte detection, PNG/WebP container inspection (APNG / animated WebP rejection, `IEND` / RIFF boundary checks), Sharp decoding, EXIF orientation normalization, metadata stripping, and re-encoding.
- [server/src/middleware/article-cover-upload.js](../server/src/middleware/article-cover-upload.js) — `createInFlightUploadLimiter` (`maxConcurrent = 4` default) and `createArticleCoverUploadMiddleware` (Multer memory storage, 2 MiB limit, strict multipart field validation).
- [server/src/validation/article.schemas.js](../server/src/validation/article.schemas.js) — `adminCoverQuerySchema`, `publicCoverQuerySchema`, `expectedVersionSchema`.
- [server/src/data-access/article.repository.js](../server/src/data-access/article.repository.js) — `withTransaction` (`ArticleTransactionOutcomeError` + pool client destruction on uncertain `COMMIT`/`ROLLBACK`), `checkCoverUploadEligibility`, `setCoverImage`, `removeCoverImage`, `isCoverKeyReferenced`, `findCoverForDoctor`, `findCoverForAdmin`, `findPublicCoverById`.
- [server/src/services/article.service.js](../server/src/services/article.service.js) — `uploadCover`, `removeCover`, `getCoverForDoctor`, `getCoverForAdmin`, `getPublicCover`, `hasCoverImage` DTO mapping, conservative rollback/ambiguous-commit object handling, MIME/byte integrity verification.
- [server/src/controllers/article.controller.js](../server/src/controllers/article.controller.js) & [server/src/routes/article.routes.js](../server/src/routes/article.routes.js) — Route wiring, binary response headers, and controller limiter lifecycle.

### Frontend (`client/`)
- [client/src/lib/api.js](../client/src/lib/api.js) — `requestJson` skips `Content-Type: application/json` when `body instanceof FormData`.
- [client/src/lib/articleApi.js](../client/src/lib/articleApi.js) — `uploadDoctorArticleCover`, `removeDoctorArticleCover`, `getDoctorArticleCoverUrl`, `getPublicArticleCoverUrl`, `getAdminArticleCoverUrl`.
- [client/src/lib/articleValidation.js](../client/src/lib/articleValidation.js) — `validateCoverImageFile`, `validateCoverImageAlt`, `coverImageAlt` snapshot/dirty/patch handling.
- [client/src/components/DoctorArticleCoverSection.jsx](../client/src/components/DoctorArticleCoverSection.jsx) — Doctor editor cover UI, temporary `URL.createObjectURL` preview and revocation.
- [client/src/pages/DoctorArticleEditorPage.jsx](../client/src/pages/DoctorArticleEditorPage.jsx) — Cover mutation coordination, confirmation dialogs, `staleLock` recovery, and unsaved text preservation.
- [client/src/components/ArticleCoverImage.jsx](../client/src/components/ArticleCoverImage.jsx) — Internally keyed (`ArticleCoverImageInner`) image display with isolated error fallback.
- [client/src/components/PublicArticleCard.jsx](../client/src/components/PublicArticleCard.jsx), [client/src/pages/PublicArticleDetailPage.jsx](../client/src/pages/PublicArticleDetailPage.jsx), [client/src/components/AdminArticleReviewPanel.jsx](../client/src/components/AdminArticleReviewPanel.jsx), [client/src/components/AdminArticleHistorySection.jsx](../client/src/components/AdminArticleHistorySection.jsx).

---

## 3. API Contracts

### Doctor Endpoints
- **`POST /api/doctors/me/articles/:id/cover`**
  - Auth: Enabled, approved Doctor owner + `X-CSRF-Token`.
  - Request (`multipart/form-data`): `cover` (1 file, JPEG/PNG/WebP, `<= 2 MiB`), `version` (required positive integer), `coverImageAlt` (optional, `<= 200` Unicode code points, no control chars; omitted or blank sets `null` on replacement).
  - Response: `200 OK { article }`.
- **`DELETE /api/doctors/me/articles/:id/cover`**
  - Auth: Enabled, approved Doctor owner + `X-CSRF-Token`.
  - Request (`application/json`): `{ version }`.
  - Response: `200 OK { article }` (clears all 4 cover columns; idempotent no-op when no cover exists).
- **`GET /api/doctors/me/articles/:id/cover`**
  - Auth: Enabled, approved Doctor owner (all lifecycle states).
  - Response: `200 OK` binary image (`Content-Type`, `Content-Length`, `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`).

### Admin Endpoints
- **`GET /api/admin/articles/:id/cover`** — Returns current article cover image (`200 OK` binary) or `404`.
- **`GET /api/admin/articles/:id/cover?revisionNumber=N`** — Returns historical revision `N` cover image for article `:id` (`200 OK` binary) or `404` (`REVISION_NOT_FOUND` / `COVER_IMAGE_NOT_FOUND`; never falls back to current cover).

### Public Endpoint & DTOs
- **`GET /api/articles/:id/cover`** — Rejects query parameters (`400 VALIDATION_ERROR`). Resolves only `published_revision_number` for `status = 'published'` and enabled, approved doctor authors. Returns `200 OK` binary image or `404`.
- **Public list/detail DTOs:** Expose `hasCoverImage: boolean` and `coverImageAlt: string | null`; internal `cover_image_key` is never exposed.

### Key Error Codes
`VALIDATION_ERROR` (`400`), `CSRF_INVALID` / `ROLE_FORBIDDEN` / `ACCOUNT_DISABLED` / `DOCTOR_NOT_APPROVED` (`403`), `ARTICLE_NOT_FOUND` / `REVISION_NOT_FOUND` / `COVER_IMAGE_NOT_FOUND` (`404`), `ARTICLE_CONFLICT` / `REVISION_STATE_INVALID` (`409`), `COVER_IMAGE_TOO_LARGE` (`413`), `COVER_IMAGE_EMPTY` / `COVER_IMAGE_UNSUPPORTED_FORMAT` / `COVER_IMAGE_INVALID` / `COVER_IMAGE_DIMENSIONS_EXCEEDED` / `COVER_IMAGE_ANIMATED_NOT_ALLOWED` (`400`), `COVER_IMAGE_CORRUPT` / `COVER_IMAGE_UNAVAILABLE` / `COVER_UPLOAD_OUTCOME_UNCERTAIN` / `COVER_REMOVAL_OUTCOME_UNCERTAIN` (`500`), `COVER_STORAGE_UNAVAILABLE` / `COVER_UPLOAD_BUSY` (`503`).

---

## 4. Article Lifecycle Rules

- **New unsaved articles (`/doctor/articles/new`):** Draft must be saved first before cover controls appear.
- **`draft` and `rejected`:** Upload, replace, remove, and `coverImageAlt` editing allowed; increments `version`, preserves `status`. Unreferenced replaced/removed draft objects are deleted post-commit.
- **`pending_review` and `archived`:** Read-only cover preview for doctor/admin; cover mutations rejected with `409 ARTICLE_CONFLICT`.
- **`published`:** Upload, replacement, and removal allowed after explicit confirmation in the doctor editor. Server atomically creates a `published_edit` revision, updates `published_revision_number` and `last_edited_after_publish_at`, appends a `published_edit` moderation event, increments `version`, and retains historical revision images.

---

## 5. Storage, Validation, and Security Controls

- **Image validation:** Magic-byte signature check + PNG/WebP container inspection (APNG `acTL`, WebP `ANIM`/`ANMF`/`VP8X` animation bit, malformed `IEND`, RIFF padding bounds) + Sharp `failOn: 'warning'` metadata & full decode, `<= 4096x4096` and `<= 16,777,216` pixels, EXIF auto-orient + metadata strip, re-encoded to JPEG/PNG/WebP (`<= 2 MiB`).
- **Storage isolation:** Server-generated UUID keys (`articles/<id>/<uuid>.<ext>`), no client-supplied keys, `lstat`/`realpath` symlink and Windows junction escape checks, exclusive temp-file `writeFile(..., { flag: 'wx' })` + `link`, no public static mount of `server/storage/`.
- **Concurrency & transaction safety:** Authentication, role, CSRF, and preliminary eligibility checks run before Multer buffering; `createInFlightUploadLimiter` bounds concurrent accepted uploads (default `4`) and holds capacity until controller processing completes (never releasing early on client disconnect during active processing). Authoritative eligibility, ownership, and `version` checks repeat under `FOR SHARE` -> `FOR UPDATE` transaction locks. Ambiguous `COMMIT` failures destroy the DB client (`client.release(true)`) and conservatively retain the newly written storage object.
- **Response security:** All image responses set `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Content-Type`, and `Content-Length`, without reflecting uploaded filenames. Stored object MIME and byte size are verified against database metadata on read.

---

## 6. Local Configuration

Configured via `server/.env` (see [server/.env.example](../server/.env.example)):
- `ARTICLE_COVER_STORAGE_DRIVER`: `local` (default in `development`) or `memory` (default in `test`).
- `ARTICLE_COVER_LOCAL_DIR`: Optional directory override for local filesystem storage (defaults to `server/storage/article-covers`, ignored by `.gitignore`).

---

## 7. Production Integration & Storage Handover

- **Production behavior today:** In `NODE_ENV=production`, `createArticleCoverStorageFromEnv` refuses local/memory storage and `resolveArticleCoverStorageFromEnv` returns an unconfigured adapter. Application startup and all text-only article routes continue working normally, while cover operations fail safely with `503 COVER_STORAGE_UNAVAILABLE`. Production image uploads are **not operational** yet.
- **Durable private object storage requirements:**
  - Private bucket (no public bucket ACLs); all reads mediated by backend endpoints or short-lived signed URLs if adopted later.
  - Immutable keys (`articles/<id>/<uuid>.<ext>`), conditional `If-None-Match: *` (no overwrite), MIME/size verification, and `deleteObject` support.
  - **Recommended provider:** Cloudflare R2 or AWS S3 via the official `@aws-sdk/client-s3` adapter behind the existing `putObject`/`getObject`/`deleteObject` storage interface (R2 offers S3-compatible APIs with zero egress fees for image delivery).
- **Deployment-level rate limiting:** Pair the per-process `createInFlightUploadLimiter` with reverse-proxy / API-gateway rate limiting on `POST /api/doctors/me/articles/:id/cover` and cover `GET` routes before production rollout.
- **Orphaned object retention:** Ambiguous `COMMIT` outcomes and unreachable post-commit cleanup retain objects rather than risking data loss; a future scheduled reconciliation job can compare storage keys against `health_articles.cover_image_key` and `article_revisions.cover_image_key` after a safe grace window.
- **Native `sharp` compatibility:** `sharp@0.35.5` ships platform-specific `libvips` prebuilt binaries (`@img/sharp-*`). Ensure the production build/runtime image (e.g., Render Linux x64 glibc) runs `npm ci` in the target Linux environment (avoid copying Windows `node_modules`) and verify `sharp` loads at build/deploy time.

---

## 8. Automated Test Coverage

- **Backend unit & integration (`server/test/`):**
  - `article-cover-storage.test.js` (7 tests)
  - `article-cover-upload.test.js` (8 tests)
  - `article-cover-lifecycle.test.js` (6 tests)
  - `article-cover.integration.test.js` (3 PostgreSQL + HTTP integration suites)
- **Frontend unit & component (`client/src/`):**
  - `lib/articleApi.test.js` (10 tests)
  - `pages/DoctorArticleEditorCover.test.jsx` (5 tests)
  - `components/ArticleCoverDisplay.test.jsx` (4 tests)
  - Preserved all existing `DoctorArticleEditorPage.test.jsx` (26), `HealthHubPage.test.jsx` (12), `PublicArticleDetailPage.test.jsx` (13), `HomePage.test.jsx` (4), and `AdminArticlesPage.test.jsx` (27) tests.

---

## 9. Manual Browser Verification Checklist (`medreach_dev`)

**Status:** All 19 live browser scenarios below are **`NOT EXECUTED`** in this automated CLI session (no pre-seeded `medreach_dev` doctor/admin credentials were used). Run locally with:

1. Start local PostgreSQL (`medreach_dev`) and run `npm --prefix server run migrate:up`.
2. Start backend: `npm --prefix server run dev`
3. Start frontend: `npm --prefix client run dev`
4. Execute scenarios 1–19 using synthetic JPEG/PNG/WebP images (`<= 2 MiB`):
   1. Log in as an approved doctor.
   2. Create and save an article draft (`/doctor/articles/new` -> `/doctor/articles/:id`).
   3. Upload a valid cover image with alternative text.
   4. Verify saved preview and incremented article version.
   5. Edit article text and save successfully.
   6. Replace the cover image (verify omitted alt text clears prior alt text).
   7. Submit the article for review.
   8. Verify pending-review cover controls are read-only.
   9. Log in as an admin (`/admin/articles`).
   10. Inspect the submitted article and its cover.
   11. Approve the article.
   12. Verify the cover on `/health-hub`, `/health-hub/:id`, and `/` homepage.
   13. Replace the published cover after confirmation.
   14. Verify the new public cover.
   15. Verify the older image remains accessible in admin revision history (`?revisionNumber=1`).
   16. Remove the published cover.
   17. Verify public category placeholder fallback.
   18. Archive the article.
   19. Verify public article and cover retrieval return `404`.

---

## 10. Known Limitations

- Production object storage is intentionally unconfigured (`503 COVER_STORAGE_UNAVAILABLE`).
- No background orphan-reconciliation job exists yet.
- Live browser end-to-end verification on `medreach_dev` remains `NOT EXECUTED` and requires manual execution with local dev accounts.
