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


## Official badge verification email — required live Supabase setting

The Official badge owner flow uses Supabase Auth email OTP for the existing Guftin Official account. **This template is a hosted Supabase Auth setting; changing app code or building a new APK does not change it.** Open Supabase Dashboard → Authentication → Email Templates → Magic Link (or use the [Guftin Supabase Email Templates settings](https://supabase.com/dashboard/project/oyjemlbsmffvofefgxvd/auth/templates)), then set the subject to:

`Guftin Official badge verification code`

Replace the default link-based body completely with this OTP template. The body must contain `{{ .Token }}` and must **not** contain `{{ .ConfirmationURL }}` or a clickable sign-in link. Supabase uses the Magic Link template for both email magic links and email OTP; `{{ .Token }}` makes the email show the six-digit code that the app's code-entry screen verifies. Keep the member/action variables so the message states exactly which account is being changed:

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

The Android app verifies the six-digit email code and then the Guftin Official password using a separate Supabase Auth client configured with `persistSession: false`. This prevents the Official re-authentication from replacing the current app session. The app sends only the resulting OTP-authenticated and password-authenticated access tokens to the badge Edge Function. The Edge Function asks Supabase Auth to validate both tokens and checks that their signed JWT `amr` claims contain fresh `otp` and `password` methods issued after the matching badge challenge was created. The raw Official password is sent from the app directly to Supabase Auth over HTTPS; it is not sent to the badge Edge Function and is not stored in the application or badge tables.

**Hosted template note:** changing app code alone does not change the live Supabase email template. The Guftin production APK workflow now runs `scripts/configure-official-badge-email-template.mjs` and updates/verifies the hosted Magic Link template when the GitHub Actions repository secret `SUPABASE_ACCESS_TOKEN` is configured with a Supabase Personal Access Token that can manage project auth settings. The token is read only from Actions secrets and is never printed. If that secret is absent or does not have permission, the workflow records a warning and continues the APK build; then save the Magic Link template above manually in the Supabase Dashboard. After the template is saved, request a fresh code; emails already sent before the change will still contain their original link.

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
