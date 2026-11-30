# Google Identity setup

Current integrated sign-in supports both Patient and Doctor portals, with role-specific onboarding and deliberate account linking. Configure the Google Web Client ID privately in GOOGLE_CLIENT_ID. The client obtains this public identifier through runtime API configuration; no Vite secret or client secret is needed.

The GIS browser callback submits an ID token to the backend, which validates issuer/audience/signature and consumes a session-bound durable nonce. This is not an invented authorization-code redirect endpoint. Configure exact local and chosen HTTPS JavaScript origins, review provider-required redirect settings/consent/users and verify both role flows privately. Do not grant Doctor approval through Google identity alone.

See [integrations](INTEGRATIONS.md), [environment](ENVIRONMENT.md), [security](SECURITY.md), server/src/security/google-oidc.js and server/src/services/google-auth.service.js. Real provider/production acceptance is an owner operation; no external sign-in was performed during final stabilization. Historical auth handoffs remain preserved separately.
