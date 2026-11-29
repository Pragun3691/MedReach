# MedReach Gmail API Setup & Limitations

MedReach uses the Gmail API (`https://gmail.googleapis.com/gmail/v1/users/me/messages/send`) with OAuth2 Desktop credentials and a refresh token as the active transactional email provider. The Brevo adapter (`createBrevoEmailProvider`) remains preserved in `server/src/services/delivery-provider.js` as an inactive alternative.

## Environment Configuration

Set the following in `server/.env` (never commit `server/.env` or print secret values):

- `EMAIL_PROVIDER=gmail` (`gmail` | `brevo` | `disabled`)
- `APP_BASE_URL=http://localhost:5173` (trusted base URL used for verification, reset, and appointment links)
- `GMAIL_CLIENT_ID`
- `GMAIL_CLIENT_SECRET`
- `GMAIL_REFRESH_TOKEN`
- `GMAIL_SENDER_EMAIL`
- `GMAIL_SENDER_NAME=MedReach`

## Supported Email Flows

1. **Patient and Doctor email verification** (initial registration send when configured + `/verify-email?token=...`)
2. **Resend verification email** (from Patient/Doctor profile `ContactVerificationCard`, with 60s cooldown and rate limiting)
3. **Forgot password & secure password reset** (`/forgot-password`, `/reset-password?token=...`, single-use 30-minute tokens, enumeration protection)
4. **Appointment booking confirmation emails** (dispatched safely after direct booking or Razorpay payment confirmation; delivery failures never corrupt booking or payment state)
5. **Google OAuth sign-in compatibility**: Google-authenticated accounts preserve `email_verified_at` and global mandatory email verification remains disabled (`REQUIRE_VERIFIED_EMAIL=false`).

## Development OAuth Authorization & Smoke Test

1. Authorize the Desktop OAuth client (`https://www.googleapis.com/auth/gmail.send` scope only):
   ```bash
   node server/scripts/authorize-gmail.js --sender your-sender@gmail.com
   ```
2. Send a single smoke-test email:
   ```bash
   node --env-file=server/.env server/scripts/smoke-test-gmail.js --to recipient@example.com
   ```

## Provider Limitations

- **7-day OAuth Testing Mode Token Expiration:** While the Google Cloud OAuth consent screen (`medreach-516106`) is in **Testing** mode, refresh tokens expire automatically after **7 days** (`invalid_grant`). Re-run `node server/scripts/authorize-gmail.js` to refresh credentials, or publish/verify the OAuth app in Google Cloud Console before production deployment.
- **Gmail Sending Quotas:** Standard Gmail accounts are subject to Google daily recipient/rate limits (`429 DELIVERY_RATE_LIMITED`).
- **No Secret/Content Logging:** Delivery errors map to sanitized `AppError` codes (`DELIVERY_PROVIDER_UNAVAILABLE`, `DELIVERY_RATE_LIMITED`, `DELIVERY_FAILED`) without logging tokens, credentials, or email contents.

## Acceptance Status & Pending Verification

- **Manually verified:** Gmail OAuth authorization, live Gmail API delivery, resend email verification, forgot password, and password reset + login.
- **Pending final acceptance testing:** Automatic initial registration verification email delivery and live appointment booking confirmation email delivery (covered by unit/integration tests with mocked providers; live end-to-end acceptance still pending).
- **SMS / Mobile OTP:** Mobile OTP infrastructure exists, but no real SMS provider is configured yet.
- **Compatibility:** `REQUIRE_VERIFIED_EMAIL` remains `false` until final compatibility review.
