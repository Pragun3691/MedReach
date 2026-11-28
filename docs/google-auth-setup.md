# Local Google Identity Services Setup (Patient Sign-In)

MedReach uses **Google Identity Services (GSI)** on the frontend (`https://accounts.google.com/gsi/client`) and verifies Google ID tokens server-side using `jose` (`https://www.googleapis.com/oauth2/v3/certs` JWKS).

Google sign-in is **Patient-only** and is automatically hidden whenever `GOOGLE_CLIENT_ID` is not set.

## 1. Create an OAuth 2.0 Web Client in Google Cloud Console

1. Open [Google Cloud Console](https://console.cloud.google.com/) and select or create a project.
2. Navigate to **APIs & Services -> OAuth consent screen**:
   - Choose **External** (or Internal for Workspace testing).
   - Fill in App name (`MedReach Local`), support email, and developer contact email.
   - Add scopes `openid`, `email`, and `profile`.
   - In **Testing** mode, add your test Google email addresses under **Test users**.
3. Navigate to **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**:
   - Application type: **Web application**.
   - **Authorized JavaScript origins**:
     - `http://localhost:5173`
     - `http://localhost:3000`
   - No client secret or redirect URI is required for the GSI ID-token button flow.
4. Copy the generated **Client ID** (`*.apps.googleusercontent.com`).

## 2. Configure MedReach Server Environment

Set `GOOGLE_CLIENT_ID` in `server/.env` (never commit `.env` or real credentials):

```env
GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com
```

Restart the backend server (`npm run dev:server`) and refresh the frontend (`http://localhost:5173`).

## 3. Security Controls Verified Server-Side

- Signature (`RS256` via Google JWKS), `iss`, `aud` (`GOOGLE_CLIENT_ID`), `exp`, `sub`, and `email_verified === true` are verified via `jose`.
- A per-session single-use cryptographic `nonce` (`GET /api/auth/google/config`) is required and consumed immediately on `POST /api/auth/google` and `POST /api/auth/google/link` to prevent replay attacks.
- Existing password accounts with matching emails are **never** auto-linked; patients must sign in with their password and link explicitly in `/profile` (`POST /api/auth/google/link`).
- Doctor and Admin accounts cannot sign in or link via Google (`403 GOOGLE_ROLE_NOT_ALLOWED`).
- New Google patients must complete onboarding (`/google/onboarding` -> `POST /api/auth/google/complete-onboarding`) before accessing appointments, medical documents, or profile updates.
- **Single-process nonce claim guard**: `claimedGoogleNonces` in `auth.controller.js` provides immediate in-memory concurrent replay protection (TTL 15 minutes, capped at 10,000 entries) alongside PostgreSQL session persistence (`request.session.googleAuthNonces`). Across backend restarts, already-saved session nonces are removed from `user_sessions`; horizontal multi-instance deployments without sticky sessions or shared claim storage would require moving this claim guard to PostgreSQL/Redis.
- **Mobile verification**: `completePatientOnboarding` normalizes and stores `mobile_number` in E.164 (`+91...`) format with `mobile_verified_at = NULL`. Real SMS OTP ownership verification remains pending Phase C3.
