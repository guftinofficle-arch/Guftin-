import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const migration = readFileSync(
  path.join(root, 'supabase', 'migrations', '20261208173000_guftin_official_report_center.sql'),
  'utf8'
);
const profileLookupMigration = readFileSync(
  path.join(root, 'supabase', 'migrations', '20261208190000_guftin_official_report_profile_lookup.sql'),
  'utf8'
);
const reportPrivacyMigration = readFileSync(
  path.join(root, 'supabase', 'migrations', '20261208191000_guftin_report_target_privacy.sql'),
  'utf8'
);

describe('Guftin Official private reports center', () => {
  it('stores a bounded chat evidence snapshot with every new report', () => {
    assert.match(migration, /add column if not exists evidence_snapshot jsonb not null default '\[\]'::jsonb/i);
    assert.match(migration, /jsonb_typeof\(evidence_snapshot\) = 'array'/i);
    assert.match(app, /evidence_snapshot:safeSnapshot/);
    assert.match(app, /\.slice\(-10\)/);
    assert.match(app, /Submit report for review\?/);
  });

  it('only recognizes the owner of the verified Guftin Official channel', () => {
    assert.match(migration, /create schema if not exists private/i);
    assert.match(migration, /grant usage on schema private to authenticated/i);
    assert.match(migration, /create or replace function private\.kc_is_guftin_official_owner\(\)/i);
    assert.match(migration, /c\.handle = 'guftin-official'/i);
    assert.match(migration, /c\.is_official = true/i);
    assert.match(migration, /c\.owner_id = \(select auth\.uid\(\)\)/i);
    assert.match(migration, /lower\(u\.email\) = 'guftinofficle@gmail\.com'/i);
  });

  it('keeps report reads private and grants Official-owner-only moderation', () => {
    assert.match(reportPrivacyMigration, /reporter_id = \(select auth\.uid\(\)\)/i);
    assert.doesNotMatch(reportPrivacyMigration, /target_user_id = \(select auth\.uid\(\)\)/i);
    assert.match(reportPrivacyMigration, /or private\.kc_is_guftin_official_owner\(\)/i);
    assert.match(migration, /create policy kc_spam_reports_official_update[\s\S]*using \(private\.kc_is_guftin_official_owner\(\)\)[\s\S]*with check \(private\.kc_is_guftin_official_owner\(\)\)/i);
  });

  it('loads only minimal reporter and target identity through an owner-gated RPC', () => {
    assert.match(app, /supabase\.rpc\('kc_official_report_profiles',\{p_user_ids:profileIds\}\)/);
    assert.match(profileLookupMigration, /create or replace function private\.kc_official_report_profiles\(p_user_ids uuid\[\]\)/i);
    assert.match(profileLookupMigration, /private\.kc_is_guftin_official_owner\(\)/i);
    assert.match(profileLookupMigration, /create or replace function public\.kc_official_report_profiles\(p_user_ids uuid\[\]\)[\s\S]*security invoker/i);
    assert.match(profileLookupMigration, /returns table \([\s\S]*id uuid,[\s\S]*display_name text,[\s\S]*username text[\s\S]*\)/i);
    const exposedProfileFields = profileLookupMigration.match(/returns table\s*\(([^)]*)\)/i)?.[1] || '';
    assert.match(exposedProfileFields, /id uuid/i);
    assert.match(exposedProfileFields, /display_name text/i);
    assert.match(exposedProfileFields, /username text/i);
    assert.doesNotMatch(exposedProfileFields, /\b(phone|about|email)\b/i);
    assert.match(profileLookupMigration, /revoke all on function private\.kc_official_report_profiles\(uuid\[\]\) from public, anon, authenticated/i);
    assert.match(profileLookupMigration, /grant execute on function private\.kc_official_report_profiles\(uuid\[\]\) to authenticated/i);
  });

  it('gates the Official Reports menu item to the verified owner account', () => {
    assert.match(app, /label:'Official Reports',[\s\S]{0,180}openOfficialReportsGate\(\)/);
    assert.match(app, /canManageOfficialBadges&&session\?\.user\?\.id===officialOwnerId/);
  });

  it('re-checks the Official account password without replacing the app session', () => {
    assert.match(app, /const isolatedAuth=createIsolatedAuthClient\(\);[\s\S]{0,900}signInWithPassword\(\{email:'guftinofficle@gmail\.com',password:officialReportsPassword\}\)/);
    assert.match(app, /data\?\.user\?\.id!==session\.user\.id/);
    assert.match(app, /await isolatedAuth\.auth\.signOut\(\)/);
    assert.match(app, /secureTextEntry/);
  });

  it('shows report sender, target, reason, evidence and status controls in the Official inbox', () => {
    assert.match(app, /Official Reports/);
    assert.match(app, /Reported by/);
    assert.match(app, /Reported account/);
    assert.match(app, /Chat evidence/);
    assert.match(app, /Mark reviewing/);
    assert.match(app, /Mark resolved/);
    assert.match(app, /Dismiss/);
    assert.match(app, /import \* as Clipboard from 'expo-clipboard'/);
    assert.match(app, /Clipboard\.setStringAsync\(formatOfficialReportText\(report\)\)/);
    assert.match(app, /Copy evidence/);
    assert.match(app, /Share evidence/);
  });

  it('preserves the existing chat-report reasons, including suspicious links', () => {
    assert.match(app, /'suspicious_link'/);
    assert.match(app, /Suspicious link/);
    assert.match(app, /Report conversation/);
  });
});
