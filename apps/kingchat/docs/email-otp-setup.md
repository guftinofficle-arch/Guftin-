# Guftin email OTP signup configuration

The Android app now uses Supabase Auth `signUp` followed by `verifyOtp({ email, token, type: "signup" })`.
Keep email confirmation enabled. Do not disable it.

## Required hosted Supabase settings

Project: `oyjemlbsmffvofefgxvd`

1. Open Supabase Dashboard → Authentication → Email Templates → Confirm signup.
2. Set the subject to: `Your Guftin verification code`
3. Replace the confirmation-link template with the HTML below. It must contain `{{ .Token }}`, not `{{ .ConfirmationURL }}`.
4. Open Authentication → Sign In / Providers → Email and keep Confirm email enabled.
5. Ensure the email OTP length is 6 digits.
6. Configure a working SMTP provider under Authentication → SMTP Settings for dependable delivery to real inboxes; test with an address you control.

## Confirm signup email template

```html
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#102b27">
  <h2 style="color:#087f6b">Verify your Guftin email</h2>
  <p>Enter this one-time code in the Guftin app to verify your email address.</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f1f7f5;border-radius:12px;text-align:center">{{ .Token }}</div>
  <p>This code is for your Guftin account only. Do not share it with anyone.</p>
  <p>If you did not try to create a Guftin account, you can ignore this email.</p>
</div>
```

## Important

Changing app code alone cannot change the hosted Supabase email template or SMTP delivery settings. After the dashboard settings are saved, test a new signup and confirm the 6-digit email arrives. The app does not create an authenticated session until Supabase accepts the OTP.

The app also handles an email address that already has an unconfirmed signup by requesting a fresh signup OTP instead of silently failing. If a prior pending signup exists, the user should verify using the password chosen for that original signup.


## Official Tick and member badge actions — shared Recovery OTP

The Guftin Official owner's self-verification and the owner's grant/removal actions for other members now use the **same Supabase Auth Recovery email route**. This deliberately avoids the earlier split between Recovery and Magic Link templates.

In Supabase Dashboard → Authentication → Email Templates → Reset password, use a six-digit code template containing `{{ .Token }}`, not `{{ .ConfirmationURL }}`. The subject can be `Your Guftin security verification code`.

Use this shared template so it remains understandable for both Official badge verification and ordinary password/PIN recovery:

```html
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#102b27">
  <h2 style="color:#087f6b">Guftin security verification</h2>
  <p>Use this six-digit code in Guftin to confirm your email for a security action or password recovery.</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f1f7f5;border-radius:12px;text-align:center">{{ .Token }}</div>
  <p>This code expires shortly and can be used only once. Never share it with anyone.</p>
  <p>If you did not request a Guftin security action or password recovery, ignore this email.</p>
</div>
```

The app requests the code with `resetPasswordForEmail(OFFICIAL_EMAIL)` and verifies it with `verifyOtp({ type: "recovery" })` for **both** owner self-verification and member badge grant/removal. The server separately checks a fresh password-authenticated session before changing a badge. It does not call `updateUser({ password })`; Official Tick verification itself does not change the current account password.

The owner enters the six-digit code and the current Guftin Official account password. The email code is checked in a separate non-persistent Auth client, so re-authentication does not replace the app's active session. The raw password is sent directly from the app to Supabase Auth over HTTPS; it is not sent to the badge Edge Function and is not stored in the app or badge tables.

The Magic Link template is no longer used by either Official badge verification path. Leave it independent for any other sign-in flow that may rely on it.

## Automated Recovery template setup

The production APK workflow runs `scripts/configure-official-badge-email-template.mjs` when the GitHub Actions secret `SUPABASE_ACCESS_TOKEN` is configured. The script updates and reads back only the Reset Password / Recovery template, checks for `{{ .Token }}`, and confirms `{{ .ConfirmationURL }}` is absent. The secret is never printed by the workflow. If the secret is unavailable, the workflow warns and skips this hosted-template update; the template can be checked manually in the Dashboard.

## Password reset OTP

The same Recovery template is also used by password reset and PIN recovery. Its copy therefore refers to both security verification and password recovery rather than claiming that every code is for a password reset. The app's reset flow still verifies the code with `verifyOtp({ type: "recovery" })` before it saves a new password or PIN.
