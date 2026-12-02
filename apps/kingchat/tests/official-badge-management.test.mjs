import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const authClient = readFileSync(path.join(root, 'src', 'lib', 'supabase.ts'), 'utf8');
const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202124352_kc_official_badges_with_owner_reauth.sql'), 'utf8');
const edge = readFileSync(path.join(root, 'supabase', 'functions', 'official-badge-control', 'index.ts'), 'utf8');
const emailDocs = readFileSync(path.join(root, 'docs', 'email-otp-setup.md'), 'utf8');

describe('Guftin Official member badge controls', () => {
  it('shows badge management only to the server-confirmed Official owner after a 3-second long press', () => {
    assert.match(app, /action:'status'/);
    assert.match(app, /setCanManageOfficialBadges\(!error&&data\?\.isOfficialOwner===true\)/);
    assert.match(app, /delayLongPress=\{canManageOfficialBadges&&item\.kind==='direct'\?3000:420\}/);
    assert.match(app, /Give Official badge/);
    assert.match(app, /Remove Official badge/);
    assert.match(edge, /eq\("handle", "guftin-official"\)/);
    assert.match(edge, /actor\.id !== ownerId/);
  });

  it('keeps the Official re-authentication session isolated from the currently signed-in app session', () => {
    assert.match(authClient, /persistSession:false,autoRefreshToken:false,detectSessionInUrl:false/);
    assert.match(app, /createIsolatedAuthClient\(\)/);
    assert.match(app, /await isolatedAuth\.auth\.signOut\(\)/);
  });

  it('verifies email OTP before password and requires separate server-validated Auth evidence', () => {
    const otpAt = app.indexOf('isolatedAuth.auth.verifyOtp');
    const passwordAt = app.indexOf('isolatedAuth.auth.signInWithPassword');
    const completeAt = app.indexOf("action:'complete'");
    assert.ok(otpAt >= 0 && passwordAt > otpAt && completeAt > passwordAt);
    assert.match(app, /email:'guftinofficle@gmail.com',token:officialBadgeCode\.trim\(\),type:'email'/);
    assert.match(app, /email:'guftinofficle@gmail.com',password:officialBadgePassword/);
    assert.match(app, /otp_access_token:otpData\.session\.access_token/);
    assert.match(edge, /function decodeAuthClaims\(jwt: string\)/);
    assert.match(edge, /hasFreshMethod\(otpClaims, "otp"\)/);
    assert.match(edge, /hasFreshMethod\(passwordClaims, "password"\)/);
  });

  it('stores only active badge visibility for authenticated reads and blocks client-side writes', () => {
    assert.match(migration, /alter table public\.kc_official_badges enable row level security/);
    assert.match(migration, /revoke all on table public\.kc_official_badges from public, anon, authenticated/);
    assert.match(migration, /grant select \(user_id, granted_at\) on table public\.kc_official_badges to authenticated/);
    assert.match(migration, /using \(revoked_at is null\)/);
    assert.match(migration, /kc_official_badge_challenges/);
    assert.match(app, /from\('kc_official_badges'\)\.select\('user_id'\)/);
  });

  it('includes the member name and grant/revoke action in the Official email template instructions', () => {
    assert.match(emailDocs, /Authentication → Email Templates → Magic Link/);
    assert.match(emailDocs, /{{ \.Data\.official_badge_target_name }}/);
    assert.match(emailDocs, /{{ \.Data\.official_badge_action }}/);
    assert.match(emailDocs, /{{ \.Token }}/);
  });
});
