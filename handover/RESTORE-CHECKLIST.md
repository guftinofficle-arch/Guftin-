# Guftin Restore Checklist

Restore into NEW buyer-owned provider projects first. Never overwrite the current production project as a first test.

## 1. GitHub source

- Extract the encrypted ZIP.
- Import the Git bundle into a new repository: `git clone Guftin-all-branches.bundle Guftin`.
- Review all branches and select the approved production source branch.
- Add new repository secrets; GitHub does not export existing Actions secret values.

## 2. Supabase

- Create a buyer-owned Supabase project in a compatible region and PostgreSQL version.
- Enable required extensions before restoring.
- Restore roles, then schema, then (only if present and legally authorized) application data.
- Recreate RLS policies, grants, triggers, functions, indexes, realtime publication settings and scheduled jobs; verify these are present in the schema dump and test.
- Restore Storage bucket configuration and upload each bucket's object files if included.
- Recreate Auth users from exported metadata through supported Auth Admin APIs. Passwords are not exported; users must complete a password reset/invitation flow.
- Set new Edge Function secrets and deploy the function source snapshots. Never reuse old production secrets without rotation.
- Test login, profile, chat, group, channels, push, calls, HoloSpace, LIVEVERSE, Magic Moments and owner controls.

## 3. Expo / Android / iOS

- Install the required Node version and dependencies from apps/kingchat/package.json.
- Review app.config.js and eas.json.
- Create or transfer the Expo/EAS project and set EXPO_PUBLIC_EAS_PROJECT_ID.
- Recreate environment values from .env.example.
- Import the Android upload keystore and iOS signing credentials through Expo's supported credential workflow, or generate new credentials and plan for app-store signing continuity.
- Build and test Android APK/AAB and iOS separately.

## 4. LiveKit

- Create or transfer the LiveKit project.
- Configure LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET as Supabase Edge Function secrets.
- Deploy livekit-token, holospace-livekit-token and liveverse-livekit-token.
- Test voice/video calls, HoloSpace and LIVEVERSE with test accounts.

## 5. Cloudflare Pages and domain

- Create/transfer the Pages project and connect the buyer's repository.
- Configure build output and environment variables.
- Transfer the domain and DNS at the registrar if the buyer is to own the same public URL.
- Test PWA, deep links, web chat and TLS.

## 6. Google / push / ads / email

- Recreate or transfer Google OAuth clients and authorized redirect URLs.
- Reconfigure FCM/push credentials and test device notifications.
- Review AdMob account ownership and replace test IDs only through the publisher's approved account.
- Reconfigure SMTP/email provider and test signup, OTP and password reset.

## 7. Final acceptance

- Compare database table counts and storage object counts.
- Run a test restore from the ZIP into a clean project.
- Verify no missing secrets, no failed Edge Functions, and no broken app links.
- Rotate all credentials after transfer.
- Keep the encrypted original ZIP and passphrase stored separately.
