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

## Official owner self-verification — dedicated Reauthentication OTP template

The Guftin Official account's own Official Tick verification uses Supabase Auth `auth.reauthenticate()` on the already signed-in owner session. It uses the separate **Reauthentication** email template, not the shared Reset password / Recovery template and not the Magic Link template.

In Supabase Dashboard → Authentication → Email Templates → Reauthentication, set the subject to:

`Guftin Official Tick verification code`

Use a six-digit OTP template containing `{{ .Token }}` (not `{{ .ConfirmationURL }}`):

```html
<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#102b27">
  <h2 style="color:#087f6b">Guftin Official Tick verification</h2>
  <p>Use this one-time code to verify the Guftin Official account owner.</p>
  <div style="font-size:32px;font-weight:700;letter-spacing:8px;padding:18px;background:#f1f7f5;border-radius:12px;text-align:center">{{ .Token }}</div>
  <p>This code confirms your identity for Official Tick. It does not reset or change your account password.</p>
  <p>This code expires shortly and can be used only once. Never share it with anyone.</p>
  <p>If you did not request this verification, ignore this email.</p>
</div>
```

The app verifies the code with `verifyOtp({ type: "reauthentication" })` and separately confirms the account password using an isolated Supabase Auth client. This process does not call `updateUser({ password })`, does not change the password, and does not send the raw password to the badge Edge Function. Only the resulting verification tokens are sent to the server.

The normal **Reset password / Recovery** template remains dedicated to Forgot Password and must continue to say “Reset your password.” The member grant/removal flow continues to use the separate Magic Link OTP template described above.

The GitHub production APK workflow can configure and verify both the Magic Link and Reauthentication templates automatically when the repository Actions secret `SUPABASE_ACCESS_TOKEN` is present. This secret must be entered directly in GitHub repository Settings → Secrets and variables → Actions; never paste it into chat. Without that secret, configure the Reauthentication template manually in the Supabase dashboard.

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
