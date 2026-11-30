# Health Hub Development Demo Article Seed

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

> Central integration update (30 November 2026): see [CENTRAL-HEALTH-HUB-INTEGRATION.md](CENTRAL-HEALTH-HUB-INTEGRATION.md). The integrated branch appends article/news migrations after the original 19, uses bounded PostgreSQL cover storage by default, explicitly blocks the reserved seed identities from sign-in and the author from discovery/booking, and preserves the central test-database safeguards. Earlier filesystem-only storage, discovery-blocker and test-count statements below describe the incoming branch before integration.


This document describes the development-only demo article seeding mechanism for the MedReach Health Hub.

## Command

```powershell
$env:NODE_ENV = 'development'
npm.cmd --prefix server run seed:health-hub-demo
```

Or from `server/`:

```powershell
$env:NODE_ENV = 'development'
npm.cmd run seed:health-hub-demo
```

## Required Environment Configuration

The seed guard ([health-hub-demo-seed.js](../server/src/seed/health-hub-demo-seed.js)) validates effective configuration **before** opening a database connection and verifies `SELECT current_database()` **before** any writes:

- `NODE_ENV=development` (explicitly required; unset, `test`, and `production` are rejected).
- `DATABASE_SSL=false` (explicitly required).
- `DATABASE_URL` must use `postgres:` or `postgresql:`, host `127.0.0.1` or `localhost`, port `5432`, database `medreach_dev`, and no query parameters or URL fragments.
- A session-level PostgreSQL advisory lock (`pg_advisory_lock`) is held on a dedicated connection across the entire seed run and released in `finally` to prevent concurrent executions from creating duplicates.

## Synthetic Account Identities

The seed script creates (or validates) two dedicated synthetic accounts without modifying any existing user accounts:

- **Synthetic Demo Author (`doctor`):**
  - Email: `demo.healthhub.doctor@medreach.example.test`
  - Full Name: `MedReach Demo Health Educator (Synthetic)`
  - Qualification: `Synthetic Demo Author Account`
  - Verification: `approved` (`DEMO-SYNTHETIC-001`)
  - Availability / Bookings: `0` availability blocks, `0` slots, `0` appointments.
- **Synthetic Demo Moderator (`admin`):**
  - Email: `demo.healthhub.admin@medreach.example.test`
  - Full Name: `MedReach Demo Content Moderator (Synthetic)`

Both accounts use a non-login Argon2id placeholder hash (`NON_LOGIN_SEED_HASH`) that fails password verification. If an unexpected account occupies either reserved email, seeding aborts without modifying data.

## Interrupted-Seed Recovery Behavior

Articles are processed through the standard `articleService` lifecycle (`createDraft` → `uploadCover` → `submit` → `approve`). On re-run:

- **Unchanged `published`:** skipped.
- **Unchanged `draft` without cover:** uploads synthetic cover, submits, and approves using the authoritative `version`.
- **Unchanged `draft` with cover:** submits and approves using the authoritative `version`.
- **Unchanged `pending_review`:** approves the existing submitted revision using the authoritative `version`, preserving revision and moderation history.
- **Modified articles** (including edited title, language, summary, body, or category) and **`rejected` / `archived`** articles are preserved untouched and never overwritten or republished.

## Demo Content Limitations

- All 10 seeded articles (8 English, 2 Hindi) are synthetic educational summaries derived from official WHO fact sheets and are **not** clinician-authored or peer-reviewed medical advice.
- Each article includes a visible `Demo educational summary` / `डेमो शैक्षिक सारांश` prefix, a `Demonstration Content Notice` banner in the body, a `Demo guide` / `डेमो गाइड` badge, and a canonical WHO source link.
- Within Health Hub, `isDemoAuthor` is exposed on the public `author` DTO (without exposing email or password hash) so synthetic author names render as plain text rather than clickable doctor profile links.

## Outstanding Shared Doctor Discovery Blocker

> [!IMPORTANT]
> **Central integration blocker:** Because the synthetic demo author has `role = 'doctor'`, `is_enabled = true`, and `doctor_verifications.status = 'approved'` (required by `publicAuthorRule` in `article.repository.js`), the synthetic doctor currently remains visible in `public-doctor.repository.js` (`GET /api/doctors` and `GET /api/doctors/:id`), though it has zero slots and cannot receive bookings.
>
> **Required central owner actions:**
> 1. Approve and apply the `u.email <> 'demo.healthhub.doctor@medreach.example.test'` exclusion to `publicDoctorRule` in `server/src/data-access/public-doctor.repository.js`.
> 2. Verify synthetic account exclusion against all integrated authentication, public discovery, slot, and booking paths before any production or shared staging release.
