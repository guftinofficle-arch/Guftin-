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


## Member badge grant/removal email — Magic Link template

This template remains in use when Guftin Official grants or removes a badge for another member after application review. Configure it in Supabase Dashboard → Authentication → Email Templates → Magic Link (or open the [Guftin Supabase Email Templates settings](https://supabase.com/dashboard/project/oyjemlbsmffvofefgxvd/auth/templates)).

Set the subject to:

`Guftin Official badge verification code`

For another member's badge action, keep the Magic Link body configured as a six-digit OTP template with `{{ .Token }}`, not `{{ .ConfirmationURL }}`. The member/action variables state exactly which account is being changed:

```html
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#102b27">
  <h2 style="color:#087f6b">Guftin Official badge verification</h2>
  <p>This request is for the following Guftin member:</p>
  <p style="font-size:20px;font-weight:700">{{ .Data.official_badge_target_name }}</p>
  <p>Requested action: <strong>{{ .Data.official_badge_action }}</strong></p>
  <p>Enter this one-time code in Guftin:</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f1f7f5;border-radius:12px;text-align:center">{{ .Token }}</div>
  <p>This code is valid for a short time and must never be shared.</p>
  <p>If you did not request this badge change, ignore this email.</p>
</div>
```

The Magic Link template is only used by the owner when granting or removing a badge for a different member. Its hosted value is independent from app source and APK builds. The production APK workflow can update it automatically only when the GitHub Actions secret `SUPABASE_ACCESS_TOKEN` is configured; the secret is never printed by the workflow.

## Official owner self-verification — existing Recovery OTP template

The Guftin Official account's own tick activation uses Supabase Auth `resetPasswordForEmail`, so it reuses the project's already-working **Reset password / Recovery** email template instead of the Magic Link template. Keep that Reset password template set to a six-digit code using `{{ .Token }}`, not `{{ .ConfirmationURL }}`.

The owner enters this code on the Official Tick screen, where the app verifies it with `verifyOtp({ type: "recovery" })`. Supabase issues an OTP-authenticated session for this code; the server checks for fresh `otp` and separate fresh `password` authentication methods before activating the tick. This process does **not** call `updateUser({ password })` and does not change the current account password. The message may use the Reset Password subject because it comes from the Recovery template.

The Android app verifies the six-digit code and then the Guftin Official password using a separate Supabase Auth client with `persistSession: false`, so owner re-authentication does not replace the current app session. Only the resulting OTP-authenticated and password-authenticated access tokens are sent to the badge Edge Function. The raw password is sent directly from the app to Supabase Auth over HTTPS; it is not sent to the badge Edge Function and is not stored in the application or badge tables.

## Password reset OTP template

In Supabase Dashboard → Authentication → Email Templates → Reset password, set the subject to `Your Guftin password reset code` and use a template containing `{{ .Token }}` (not `{{ .ConfirmationURL }}`):

```html
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#102b27">
  <h2 style="color:#087f6b">Reset your Guftin password</h2>
  <p>Enter this one-time code in the Guftin app to reset your password.</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f1f7f5;border-radius:12px;text-align:center">{{ .Token }}</div>
  <p>This code is for your Guftin account only. Do not share it with anyone.</p>
</div>
```

Keep email OTP enabled and configure SMTP for reliable delivery. The app requests a recovery code, verifies it with `verifyOtp({ type: "recovery" })`, then saves the new password using the verified recovery session.
