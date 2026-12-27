# Guftin Supabase Backup

This workflow creates an **AES-256 encrypted ZIP** from the Supabase project configured in the workflow. It runs on demand and once daily.

## What the archive includes

- A source snapshot of the Guftin Git repository at the workflow commit.
- PostgreSQL custom roles, schema, and application data dumps (roles.sql, schema.sql, data.sql).
- All Edge Function source that the Supabase CLI can download.
- Auth Admin API user records and profile metadata, with ephemeral tokens and password hashes removed.
- Storage bucket settings, object index metadata, and downloaded object files.
- A manifest and REST export summary.

The database dump uses the supported Supabase CLI logical-dump path. Supabase-managed schemas are excluded from that dump; Auth user metadata and Storage files are exported separately.

## Important limits — not a literal platform clone

No customer-controlled workflow can export every internal Supabase/platform value. This backup does **not** contain:
- Password hashes, active sessions, refresh tokens, one-time tokens, or MFA secrets.
- Supabase project secrets' values, JWT signing keys, encryption root keys, or all platform-managed project settings.
- Third-party credentials or data held by services such as LiveKit, Cloudflare, SMTP, OAuth providers, SMS providers, or other external vendors.
- Supabase-managed internal database schemas that are not supported by the logical dump.
- Function import maps / deno.json dependency files that Supabase's function-download command does not return.

Keep a separate secure record of required third-party credentials and project settings. Never put secrets or unencrypted backup files in this repository.

## One-time GitHub setup

Open the repository on GitHub, then go to **Settings → Secrets and variables → Actions → New repository secret**. Add these four secrets:

| Secret name | Value |
|---|---|
| SUPABASE_DB_URL | Supabase **Session pooler** connection string from Project → Connect. Use the connection string with the database password inserted. Do not paste it into chat. |
| SUPABASE_ACCESS_TOKEN | A Supabase personal access token with access to this project; used only to download Edge Function source. |
| SUPABASE_SERVICE_ROLE_KEY | The project's server-side service-role key; used only by the runner to export Auth user metadata and Storage objects. Never put it in app code. |
| BACKUP_PASSPHRASE | A long, unique passphrase (at least 20 characters). Keep a separate copy somewhere safe. It encrypts the ZIP with AES-256. |

The repository is currently public. The workflow uploads **only the encrypted ZIP artifact**; it never commits database contents or plaintext backups. Anyone may be able to download a public-repository artifact, so the encryption passphrase must remain private and strong. Prefer moving this workflow to a private repository before storing any backup artifacts if you want repository-level access control as well.

## Run it

1. Open **Actions** in the GitHub repository.
2. Select **Guftin Full Backup**.
3. Tap **Run workflow**.
4. Wait for the run to finish successfully.
5. Open that run, find **Artifacts**, and download **Guftin-Full-Backup**.
6. The downloaded file is Guftin-Full-Backup.zip, protected by BACKUP_PASSPHRASE. Use an archive utility that supports AES-encrypted ZIP files and enter the passphrase to extract it.

A scheduled run is configured for daily at 01:17 UTC. GitHub artifact retention is 30 days; download important backups and keep an independent copy. A failed run is not a valid backup.

## Restore outline

Restore into a new/empty Supabase project after checking compatibility and enabling required extensions:
1. Restore custom roles from database/roles.sql.
2. Restore application schema from database/schema.sql.
3. Restore application data from database/data.sql.
4. Recreate required Edge Function environment secrets and external provider configuration separately, then deploy the downloaded functions.
5. Recreate Storage buckets from storage/buckets.json, then upload files from each bucket's objects/ directory.
6. Recreate Auth users using the exported auth/users.json records and the supported Auth Admin API. Users may need to reset their passwords because password hashes are intentionally not exported.

Do not restore over the live production project without a separate tested recovery plan. Test a restore on a fresh project first.
