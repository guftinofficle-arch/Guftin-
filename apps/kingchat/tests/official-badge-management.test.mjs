import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const badgeMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202124352_kc_official_badges_with_owner_reauth.sql'), 'utf8');
const applicationMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202130000_guftin_official_badge_applications.sql'), 'utf8');
const edge = readFileSync(path.join(root, 'supabase', 'functions', 'official-badge-control', 'index.ts'), 'utf8');
const emailDocs = readFileSync(path.join(root, 'docs', 'email-otp-setup.md'), 'utf8');

describe('Guftin Official badge application and owner controls', () => {
  it('limits badge management to the verified Guftin Official owner and uses the requested three-second chat hold', () => {
    assert.match(app, /action:'status'/);
    assert.match(app, /setCanManageOfficialBadges\(!error&&data\?\.isOfficialOwner===true\)/);
    assert.match(app, /delayLongPress=\{canManageOfficialBadges&&item\.kind==='direct'\?3000:420\}/);
    assert.match(app, /Give Official badge/);
    assert.match(app, /Remove Official badge/);
    assert.match(edge, /const isOwner = actor\.id === ownerId/);
    assert.match(edge, /if \(!isOwner\) return json/);
    assert.match(edge, /eq\("handle", "guftin-official"\)/);
  });

  it('requires both the Guftin Official six-digit email OTP and account password on the server', () => {
    assert.match(app, /action:'complete'/);
    assert.match(app, /token:officialBadgeCode\.trim\(\)/);
    assert.match(app, /password:officialBadgePassword/);
    assert.match(edge, /const token = String\(body\.token \|\| ""\)\.trim\(\)/);
    assert.match(edge, /const password = String\(body\.password \|\| ""\)/);
    assert.match(edge, /authClient\.auth\.verifyOtp\(/);
    assert.match(edge, /authClient\.auth\.signInWithPassword\(/);
    assert.match(edge, /otpResult\?\.user\?\.id !== ownerId/);
    assert.match(edge, /passwordResult\?\.user\?\.id !== ownerId/);
    assert.match(edge, /await authClient\.auth\.signOut\(\)/);
    assert.match(edge, /challenge\.attempts >= 5/);
    assert.match(edge, /expires_at: new Date\(\)\.toISOString\(\)/);
  });

  it('sends a personalized verification email and binds the challenge to the selected member and action', () => {
    assert.match(edge, /official_badge_target_name: targetName/);
    assert.match(edge, /official_badge_action: body\.mode/);
    assert.match(edge, /target_user_id: target\.id/);
    assert.match(edge, /application_id: applicationId/);
    assert.match(emailDocs, /Authentication → Email Templates → Magic Link/);
    assert.match(emailDocs, /{{ \.Data\.official_badge_target_name }}/);
    assert.match(emailDocs, /{{ \.Data\.official_badge_action }}/);
    assert.match(emailDocs, /{{ \.Token }}/);
  });

  it('lets ordinary verified accounts submit grant or badge-removal applications using profile details', () => {
    assert.match(app, /Apply for Official badge/);
    assert.match(app, /Request to remove Official badge/);
    assert.match(app, /officialBadgeRequestModalOpen/);
    assert.match(app, /submitOfficialBadgeApplication/);
    assert.match(app, /action:'submit'/);
    assert.match(app, /application_action:profileIsOfficialBadge\?'revoke':'grant'/);
    assert.match(app, /YouTuber \/ Content Creator/);
    assert.match(app, /Business Owner/);
    assert.match(app, /Personal \/ Individual/);
    assert.match(app, /officialBadgeRequestCategory==='Other'/);
    assert.match(app, /optional_phone:officialBadgeRequestPhone\.trim\(\)/);
    assert.match(app, /verification_reference:officialBadgeRequestReference\.trim\(\)/);
    assert.match(edge, /actor\.email_confirmed_at/);
    assert.match(edge, /if \(!profile\.avatar_url\)/);
    assert.match(edge, /if \(!String\(profile\.display_name \|\| ""\)\.trim\(\)\)/);
    assert.match(edge, /ALLOWED_CATEGORIES\.has\(category\)/);
  });

  it('provides a private Official requests inbox, manual review, applicant chat and English decision notification', () => {
    assert.match(app, /Official badge requests/);
    assert.match(app, /action:'list'/);
    assert.match(app, /action:'review'/);
    assert.match(app, /reviewOfficialBadgeApplication/);
    assert.match(app, /Open applicant chat/);
    assert.match(app, /ensureOfficialApplicantChat/);
    assert.match(app, /Your Official badge application has been approved/);
    assert.match(edge, /status: verified \? "verified_pending_badge" : "rejected"/);
    assert.match(edge, /decision_message:/);
    assert.match(edge, /application\.status !== "verified_pending_badge"/);
  });

  it('locks profile identity while the badge is active in the database and profile UI', () => {
    assert.match(applicationMigration, /create or replace function private\.kc_lock_verified_profile_identity/);
    assert.match(applicationMigration, /before update of display_name, avatar_url, username on public\.kc_profiles/);
    assert.match(applicationMigration, /b\.revoked_at is null/);
    assert.match(app, /if\(profileIsOfficialBadge\)\{Alert\.alert\('Official profile is locked'/);
    assert.match(app, /if\(profileIsOfficialBadge&&\(cleanName/);
    assert.match(app, /editable=\{!profileIsOfficialBadge\}/);
    assert.match(edge, /status: approved \? "approved" : "removed"/);
  });

  it('keeps badge and application data protected by RLS and does not collect government identity numbers', () => {
    assert.match(badgeMigration, /alter table public\.kc_official_badges enable row level security/);
    assert.match(badgeMigration, /revoke all on table public\.kc_official_badges from public, anon, authenticated/);
    assert.match(badgeMigration, /grant select \(user_id, granted_at\) on table public\.kc_official_badges to authenticated/);
    assert.match(applicationMigration, /alter table public\.kc_official_badge_applications enable row level security/);
    assert.match(applicationMigration, /revoke all on table public\.kc_official_badge_applications from public, anon, authenticated/);
    assert.match(applicationMigration, /grant all on table public\.kc_official_badge_applications to service_role/);
    assert.doesNotMatch(applicationMigration, /national_id|cnic|passport_number/i);
    assert.match(app, /Do not enter a national identity card number, passport number/);
  });
});
