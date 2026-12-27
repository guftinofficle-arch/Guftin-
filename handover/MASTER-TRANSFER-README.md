# Guftin Master Transfer Package

This package is designed to produce one encrypted ZIP for a technical handover. It is not a magic clone of the hosted provider accounts.

## Current verified inventory (2026-12-27)

- GitHub repository: guftinofficle-arch/Guftin-
- Source branch: feature/guftin-20-feature-upgrade
- Supabase project: King2 / oyjemlbsmffvofefgxvd / ap-northeast-1
- Supabase inventory observed through the connected project: 89 public tables, 116 migrations, 12 active Edge Functions.
- Expo project ID: 814cd723-8bea-4288-84b5-d489fdb37269
- Android package and iOS bundle ID: com.guftin.app
- Expo slug: guftin-
- LiveKit is used by calls, HoloSpace and LIVEVERSE through three Supabase Edge Functions.
- Cloudflare Pages site: https://guftin-official.pages.dev

See SERVICE-INVENTORY.json for machine-readable details and live Edge Function source snapshots in supabase-live-functions/.

## What the single ZIP can contain

- Git bundle with available branches, tags and repository history, plus a source snapshot.
- Expo app config, EAS build profiles, source assets, and environment-variable template.
- Supabase roles/schema dump; optionally application data, Auth user metadata and Storage files.
- Live Supabase Edge Function source snapshots (including LiveKit token functions).
- Cloudflare Pages website/deployment source committed in Git.
- Restore checklist, service inventory, checksums and optional owner-supplied credential JSON.
- AES-256 encrypted ZIP; passphrase is never stored inside the ZIP.

## Important: hosted accounts are not files

The package cannot automatically transfer ownership of Supabase, GitHub, Expo/EAS, LiveKit, Cloudflare, Google/Firebase, AdMob, SMTP/email, or a domain registrar. Their project secrets, root keys, private signing keys, account access, billing and provider-side resources are not generally exportable from source code.

For a buyer to operate the app independently, either:
1. Transfer the provider accounts/projects using each provider's supported ownership process; or
2. Have the buyer create new provider accounts/projects, restore the database/files, deploy functions and website, then replace environment values and rotate all credentials.

Do not hand over your personal account password. Prefer provider-supported ownership transfer and rotate API keys after the handover.

## Before running the workflow

Add these GitHub Actions repository secrets (never paste them into chat):

- SUPABASE_DB_URL — database connection string for the King2 project.
- BACKUP_PASSPHRASE — unique passphrase, at least 20 characters; keep it separately.
- SUPABASE_SERVICE_ROLE_KEY — required only when including live user data.
- TRANSFER_SECRETS_BUNDLE — optional JSON string containing owner-approved vendor credentials for the buyer. This is included only inside the encrypted ZIP. Do not add personal login passwords; use scoped/revocable API credentials.

The workflow is manual. Open Actions → Guftin Master Transfer Package → Run workflow. The option include_live_user_data defaults to false. Turn it on only if you have the legal authority and appropriate consent to transfer users' personal data, messages and media.

After a successful run, download the single artifact named Guftin-Master-Transfer. GitHub keeps the artifact for 30 days, so download it and store an independent copy. Keep the ZIP passphrase separately.

## What is deliberately excluded

- Auth password hashes, active sessions, refresh tokens, one-time tokens and MFA secrets.
- Supabase platform root/JWT signing/encryption keys and provider-managed secrets.
- GitHub Actions secret values unless the owner manually supplies an approved transfer bundle.
- Expo/EAS account ownership and managed Android/iOS signing credentials unless separately exported by the owner and securely supplied.
- LiveKit account ownership, project-side recordings and API credentials unless separately transferred/recreated.
- Cloudflare account, DNS registrar and domain ownership.
- Third-party account credentials or data held outside this repository and Supabase.

## Privacy and sale handover

A production database can contain private profiles, contacts, messages, recordings and media. Do not transfer live user data to a buyer without the required legal authority, disclosures and user consent. If that is not in place, use the default code/schema-only package and reset/seed test data for the buyer.

For a commercial sale or assignment, involve a parent/guardian and obtain appropriate legal/privacy review before transferring accounts, personal data, domains or signing credentials.
