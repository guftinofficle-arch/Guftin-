import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const authClient = readFileSync(path.join(root, 'src', 'lib', 'supabase.ts'), 'utf8');
const badgeMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202124352_kc_official_badges_with_owner_reauth.sql'), 'utf8');
const revocationMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202132200_grant_official_badge_revocation_marker.sql'), 'utf8');
const applicationMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202130000_guftin_official_badge_applications.sql'), 'utf8');
const edge = readFileSync(path.join(root, 'supabase', 'functions', 'official-badge-control', 'index.ts'), 'utf8');
const emailDocs = readFileSync(path.join(root, 'docs', 'email-otp-setup.md'), 'utf8');
const emailTemplateConfigurator = readFileSync(path.join(root, 'scripts', 'configure-official-badge-email-template.mjs'), 'utf8');

describe('Guftin Official badge application and owner controls', () => {
  it('limits badge management to the verified Guftin Official owner and uses the requested one-second chat hold', () => {
    assert.match(app, /action:'status'/);
    assert.match(app, /setCanManageOfficialBadges\(isOwner\)/);
    assert.ok(app.includes("canManageOfficialBadges&&item.kind==='direct'?1000:420"));
    assert.match(app, /Give Official Tick/);
    assert.match(app, /Remove Official Tick/);
    assert.match(edge, /const isOwner = actor\.id === ownerId/);
    assert.match(edge, /if \(!isOwner\) return json/);
    assert.match(edge, /eq\("handle", "guftin-official"\)/);
  });

  it('checks email OTP and password in a separate non-persistent Auth session without sending the password to the Edge Function', () => {
    const verificationStart = app.indexOf('const completeOfficialBadgeVerification=async()=>{');
    const nextFunction = app.indexOf('\n  const ', verificationStart + 10);
    assert.ok(verificationStart >= 0 && nextFunction > verificationStart);
    const verificationFlow = app.slice(verificationStart, nextFunction);
    const otpAt = verificationFlow.indexOf('isolatedAuth.auth.verifyOtp');
    const passwordAt = verificationFlow.indexOf('isolatedAuth.auth.signInWithPassword');
    const completeAt = verificationFlow.indexOf("action:'complete'");
    assert.ok(otpAt >= 0 && passwordAt > otpAt && completeAt > passwordAt);
    assert.match(authClient, /persistSession:false,autoRefreshToken:false,detectSessionInUrl:false/);
    assert.match(app, /createIsolatedAuthClient\(\)/);
    assert.match(app, /otp_access_token:otpData\.session\.access_token/);
    assert.match(app, /password_access_token:passwordData\.session\.access_token/);
    assert.doesNotMatch(app, /password:officialBadgePassword\s*\}\s*\}\);/);
    assert.match(edge, /admin\.auth\.getUser\(otpAccessToken\)/);
    assert.match(edge, /admin\.auth\.getUser\(passwordAccessToken\)/);
    assert.match(edge, /const otpMethod = "otp"/);
    assert.match(edge, /hasFreshMethod\(otpAccessToken, otpMethod/);
    assert.match(edge, /hasFreshMethod\(passwordAccessToken, "password"/);
    assert.match(app, /await isolatedAuth\.auth\.signOut\(\)/);
  });

  it('rejects stale or wrong-method tokens and rate-limits failed owner verification attempts', () => {
    assert.match(edge, /function decodeJwtClaims\(jwt: string\)/);
    assert.match(edge, /function hasFreshMethod\(/);
    assert.match(edge, /entry\?\.method === method/);
    assert.match(edge, /Number\(entry\.timestamp\) >= challengeTime/);
    assert.match(edge, /challenge\.attempts >= 5/);
    assert.match(edge, /attempts: Math\.min\(5, challenge\.attempts \+ 1\)/);
    assert.match(edge, /expires_at: new Date\(now \+ 10 \* 60_000\)\.toISOString\(\)/);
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
    assert.match(revocationMigration, /grant select \(revoked_at\) on table public\.kc_official_badges to authenticated/);
    assert.match(applicationMigration, /alter table public\.kc_official_badge_applications enable row level security/);
    assert.match(applicationMigration, /revoke all on table public\.kc_official_badge_applications from public, anon, authenticated/);
    assert.match(applicationMigration, /grant all on table public\.kc_official_badge_applications to service_role/);
    assert.doesNotMatch(applicationMigration, /national_id|cnic|passport_number/i);
    assert.match(app, /Do not enter a national identity card number, passport number/);
  });

  it('offers the Official owner a long-press self-verification setting without opening it to ordinary members', () => {
    assert.match(app, /Verify Guftin Official account/);
    assert.match(app, /delayLongPress=\{1200\}/);
    assert.match(app, /officialBadgeIsSelfVerification/);
    assert.match(app, /body:\{action:'owner_self_request'\}/);
    assert.match(edge, /if \(body\.action === "owner_self_request"\)/);
    assert.match(edge, /target_user_id: ownerId/);
    assert.match(edge, /action: "grant"/);
    assert.match(edge, /const isOwner = actor\.id === ownerId/);
    assert.match(edge, /if \(!isOwner\) return json/);
    assert.match(edge, /if \(body\.target_user_id === ownerId\) return json/);
  });
  it('uses a real six-digit email OTP and validates numeric codes correctly', () => {
    assert.match(app, /if\(!\/\^\\d\{6\}\$\/\.test\(officialBadgeCode\.trim\(\)\)\)/);
    assert.match(app, /token:officialBadgeCode\.trim\(\)/);
    assert.match(app, /type:completingOwnerSelfVerification\?'reauthentication':'email'/);
    assert.match(app, /keyboardType="number-pad"/);
    assert.match(app, /autoComplete="one-time-code"/);
    assert.doesNotMatch(edge, /resetPasswordForEmail\(OFFICIAL_EMAIL\)/);
    assert.match(edge, /Official Tick email separate from the shared Password Recovery template/);
    assert.match(app, /isolatedAuth\.auth\.reauthenticate\(\)/);
    assert.match(edge, /authClient\.auth\.signInWithOtp\(\{/);
    assert.match(edge, /options: \{ shouldCreateUser: false \}/);
    assert.doesNotMatch(edge, /emailRedirectTo/);
    const otpTemplate = emailDocs.split('## Member badge grant/removal email')[1]?.split('## Official owner self-verification')[0] || '';
    assert.match(otpTemplate, /Authentication → Email Templates → Magic Link/);
    assert.match(emailDocs, /Official owner self-verification — dedicated Reauthentication OTP template/);
    assert.match(emailDocs, /verifyOtp\(\{ type: "reauthentication" \}\)/);
    assert.match(emailDocs, /does not reset or change your account password/);
    assert.match(emailDocs, /The normal \*\*Reset password \/ Recovery\*\* template remains dedicated to Forgot Password/);
    const otpTemplateHtml = otpTemplate.match(/```html\n([\s\S]*?)\n```/)?.[1] || '';
    assert.ok(otpTemplateHtml.length > 0, 'Official badge OTP HTML template must be present');
    assert.match(otpTemplateHtml, /\{\{ \.Token \}\}/);
    assert.doesNotMatch(otpTemplateHtml, /\{\{ \.ConfirmationURL \}\}/);
    assert.match(emailTemplateConfigurator, /SUPABASE_ACCESS_TOKEN/);
    assert.match(emailTemplateConfigurator, /mailer_subjects_magic_link/);
    assert.match(emailTemplateConfigurator, /mailer_templates_magic_link_content/);
    assert.match(emailTemplateConfigurator, /mailer_subjects_reauthentication/);
    assert.match(emailTemplateConfigurator, /mailer_templates_reauthentication_content/);
    assert.match(emailTemplateConfigurator, /Guftin Official Tick verification code/);
    const templateHtmlStart = emailTemplateConfigurator.indexOf('const html = \`') + 'const html = \`'.length;
    const templateHtmlEnd = emailTemplateConfigurator.indexOf('\`.trim();', templateHtmlStart);
    assert.ok(templateHtmlStart >= 0 && templateHtmlEnd > templateHtmlStart, 'Six-digit email HTML must be configured');
    const generatedTemplateHtml = emailTemplateConfigurator.slice(templateHtmlStart, templateHtmlEnd);
    assert.match(generatedTemplateHtml, /\{\{ \.Token \}\}/);
    assert.doesNotMatch(generatedTemplateHtml, /\{\{ \.ConfirmationURL \}\}/);
    const ownerHtmlStart = emailTemplateConfigurator.indexOf('const ownerHtml = `') + 'const ownerHtml = \\`'.length;
    const ownerHtmlEnd = emailTemplateConfigurator.indexOf('`.trim();', ownerHtmlStart);
    assert.ok(ownerHtmlStart >= 0 && ownerHtmlEnd > ownerHtmlStart, 'Dedicated Official Tick email HTML must be present');
    const ownerHtml = emailTemplateConfigurator.slice(ownerHtmlStart, ownerHtmlEnd);
    assert.match(ownerHtml, /\{\{ \.Token \}\}/);
    assert.doesNotMatch(ownerHtml, /\{\{ \.ConfirmationURL \}\}/);
    assert.match(ownerHtml, /does not reset or change your account password/);
  });
  it('renders the original green spiked Official seal with a blue check and blue OFFICIAL label', () => {
    assert.match(app, /function OfficialTickBadge/);
    assert.match(app, /backgroundColor:'#16a45c'/);
    assert.match(app, /color:'#fff'/);
    assert.match(app, /textAlign:'center'/);
    assert.match(app, /✹/);
    assert.match(app, /color:'#2387e8'.*fontWeight:'900'.*letterSpacing:\.55/);
    assert.match(app, />OFFICIAL<\/Text>/);
  });

  it('shows the official seal on groups created by Guftin Official, including community group listings', () => {
    assert.match(app, /kc_conversations!inner\(id,kind,title,photo_url,created_by\)/);
    assert.match(app, /group\.kc_conversations\?\.created_by===officialOwnerId/);
    assert.match(app, /conv\.kind==='group'&&!!officialOwnerId&&conv\.created_by===officialOwnerId/);
    assert.match(app, /peer\?\.id===officialOwnerId/);
    assert.match(app, /setProfileIsOfficialBadge\(ownBadgeActive\)/);
    assert.match(app, /const ownBadgeActive=!!ownActiveBadge\|\|session\.user\.id===officialOwnerId/);
    assert.match(app, /const ownBadgeActive=!!ownActiveBadge\|\|session\.user\.id===officialOwnerId\|\|canManageOfficialBadges/);
  });

  it('keeps the You self-chat discoverable only through the account username search result', () => {
    assert.ok(app.includes("supabase.rpc('kc_start_self_conversation')"));
    assert.match(app, /name:'You'/);
    assert.match(app, /const ownUsernameSearchMatches/);
    assert.ok(app.includes("showSelfChatSearchResult?"));
    assert.ok(app.includes("String(profile.username).toLowerCase().includes(selfChatSearchQuery)"));
    assert.ok(app.includes("Your personal chat"));
    assert.ok(!app.includes("['you','u','message yourself']"));
  });

});
