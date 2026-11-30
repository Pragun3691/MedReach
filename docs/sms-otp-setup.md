# Indian SMS OTP Provider Research & Setup Guide

> Final release documentation navigation: this feature guide/report is preserved as dated engineering evidence. Current integrated commands, provisioning, deployment status and verification are indexed in [INDEX.md](INDEX.md); [FINAL-RELEASE-READINESS.md](FINAL-RELEASE-READINESS.md) records the final checkpoint. Historical simulation, storage and test-count descriptions below must be read with their dated integration updates.

Mobile OTP verification in MedReach normalizes Indian numbers to E.164 (`+91[6-9]XXXXXXXXX`), stores OTP challenges using keyed HMAC-SHA256 (`OTP_HMAC_SECRET`), enforces a 60-second resend cooldown and 5-attempt limit, and clears `mobile_verified_at` whenever the mobile number changes.

Real SMS delivery is **intentionally unconfigured** (`createUnconfiguredSmsProvider()`) and `REQUIRE_VERIFIED_MOBILE` defaults to `false`.

## 1. India TRAI DLT Regulatory Requirements

Sending transactional OTP SMS to Indian mobile numbers requires compliance with TRAI **DLT (Distributed Ledger Technology)** regulations:

1. **Principal Entity (PE) Registration**: Register business/organization KYC (PAN, GSTIN/incorporation, authorization letter) on an operator DLT portal (e.g., Airtel, Jio, Smartping, VILPower). Statutory fee: `₹5,000 + 18% GST (₹5,900)`.
2. **Header (Sender ID) & Content Template**: Register a 6-character alphabetic Sender ID and pre-approve the *Service Implicit* OTP template (with `{#var#}` for the code).
3. **Telemarketer Mapping**: Map your chosen SMS provider's Telemarketer ID in the DLT portal and pass `PE ID` + `Template ID` on every API request.

## 2. Provider Comparison

| Provider | India DLT Handling | Trial / Sandbox Limits | Approximate India Cost | Integration Notes |
| :--- | :--- | :--- | :--- | :--- |
| **MSG91** | Requires your DLT PE ID, Header & Template ID (supports automated mapping tools). | Developer sandbox/credits; live Indian carrier traffic requires DLT approval & funds. | ~₹0.15–₹0.25 per SMS OTP | Strong fit for India-primary traffic; REST API compatible with `fetch`. |
| **Twilio Verify** | Managed OTP generation/verification; supports DLT domestic route or non-DLT ILDO route. | Trial restricts SMS only to verified test numbers (up to 5) without custom templates. | ~$0.05/verification + carrier fees (~₹0.45+/OTP) | If used, delegate both send + check to Twilio Verify rather than local OTP generation. |
| **AWS SNS** | Requires DLT Entity ID & Template ID attributes (`AWS.MM.SMS.EntityId` / `TemplateId`). | Pay-as-you-go; unmapped DLT falls back to expensive ILDO routes. | ~$0.004–$0.007 domestic; ~$0.02–$0.07+ ILDO | Requires careful DLT attribute mapping to prevent ILDO billing spikes. |

## 3. Project Scope Decision (Future Enhancement)

For this academic project deployment, paid live SMS delivery is **deferred as a future enhancement** due to SMS provider costs and India TRAI DLT registration requirements:

- Backend OTP challenge/HMAC infrastructure, Indian mobile number validation (`+91[6-9]XXXXXXXXX`), and duplicate mobile prevention (`users_mobile_number_unique_idx`) remain preserved.
- `REQUIRE_VERIFIED_MOBILE` remains `false`, and no workflow requires mobile verification.
- In `ContactVerificationCard`, when `delivery.smsConfigured` is `false`, the OTP submission form is hidden and an informational note (in English and Hindi) states that live SMS OTP delivery is disabled and planned as a future enhancement.
- Unverified mobile numbers are never falsely marked verified.

## 4. Future Production Activation Checklist

- Set a strong 32+ character `OTP_HMAC_SECRET` in `server/.env` (required in `NODE_ENV=production`).
- Select and configure an approved SMS provider adapter in [delivery-provider.js](../server/src/services/delivery-provider.js).
- Keep `REQUIRE_VERIFIED_MOBILE=false` until real OTP delivery is verified, then enable staged enforcement (`REQUIRE_VERIFIED_MOBILE=true`).
