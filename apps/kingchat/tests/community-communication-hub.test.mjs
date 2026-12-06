import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const migration = readFileSync(path.join(root, 'supabase', 'migrations', '20261129100000_community_communication_privacy_and_controls.sql'), 'utf8');
const latestCommunityMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202090000_guftin_community_roster_official_and_logo_rls.sql'), 'utf8');
const ownerOnlyRosterMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202122000_guftin_community_roster_owner_only_and_group_photo_path.sql'), 'utf8');
const ownMembershipReadMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261202123000_guftin_community_members_self_membership_read.sql'), 'utf8');
const storeAndOrdersMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261205150000_guftin_official_reply_permissions_and_business_orders.sql'), 'utf8');
const sellerChatMigration = readFileSync(path.join(root, 'supabase', 'migrations', '20261206110000_guftin_store_seller_chat_by_user_id.sql'), 'utf8');

describe('Guftin community communication hub', () => {
  it('shows one Guftin Communication entry and keeps announcement/group chats inside the hub', () => {
    assert.match(app, /kind:'community_hub'/);
    assert.match(app, /name:'Guftin Communication'/);
    assert.match(app, /hiddenCommunityConversationIds/);
    assert.match(app, /openCommunityAnnouncement/);
  });

  it('allows every community member to create a community group using their own contacts', () => {
    assert.match(app, /await loadGroupContacts\(\);/);
    assert.match(app, /Create group/);
    assert.match(migration, /private\.kc_is_community_member\(p_community_id\)/);
    assert.match(migration, /kc_create_community_group/);
  });

  it('restricts announcement posting to the community owner at UI and database layers', () => {
    assert.match(app, /const canPost=selectedCommunity\.role==='owner'/);
    assert.match(app, /Only the community owner can post announcements/);
    assert.match(migration, /Only the community owner can publish announcements/);
    assert.match(migration, /auth\.uid\(\) is distinct from v_owner_id/);
  });

  it('restricts the community member roster to the owner in UI, RPC and direct table access', () => {
    assert.match(ownerOnlyRosterMigration, /c\.owner_id = \(select auth\.uid\(\)\)/);
    assert.match(ownerOnlyRosterMigration, /Only the community owner can view the member list/);
    assert.match(ownerOnlyRosterMigration, /create policy kc_community_members_owner_read/);
    assert.match(ownMembershipReadMigration, /user_id = \(select auth\.uid\(\)\)/);
    assert.match(ownMembershipReadMigration, /c\.owner_id = \(select auth\.uid\(\)\)/);
    assert.match(app, /selectedCommunity\?\.role==='owner'\?<View style=\{\{backgroundColor:C\.white,borderRadius:14/);
    assert.match(app, /community\.role==='owner'\?supabase\.rpc\('kc_list_community_members'/);
    assert.match(app, /members:community\.role==='owner'\?members:\[\]/);
    assert.match(latestCommunityMigration, /manual member additions are disabled/);
    assert.match(latestCommunityMigration, /community owner uploads own branding/);
  });

  it('moves community invitations into the header overflow menu and removes the invite card', () => {
    assert.match(app, /setCommunityMenuOpen\(true\)/);
    assert.match(app, /Community options/);
    assert.match(app, /Share invitation link/);
    assert.doesNotMatch(app, />Invite people</);
  });

  it('uses the UUID conversation folder before the groups folder for chat-media uploads', () => {
    assert.match(app, /session\.user\.id\+'\/'\+active\.id\+'\/groups\//);
    assert.doesNotMatch(app, /session\.user\.id\+'\/groups\/'\+active\.id/);
  });

  it('places a compact Create action beside the community heading and keeps the Official marketplace separate', () => {
    const hubStart = app.indexOf("{tab==='Hub'?<ScrollView");
    const communityHeading = app.indexOf(">Guftin Official & Your Communities</Text>", hubStart);
    const createAction = app.indexOf(">Create</Text>", communityHeading);
    const communityItems = app.indexOf("{hubLoading?", communityHeading);
    const shoppingHeading = app.indexOf(">SHOPPING STORE</Text>", hubStart);
    assert.ok(hubStart >= 0 && communityHeading > hubStart && createAction > communityHeading && communityItems > createAction && shoppingHeading > communityItems);
    assert.match(app, /Private communities · only invited members can join/);
    assert.match(app, /owner_id===officialOwnerId\?'Guftin Official Community'/);
    assert.match(app, /Available to every Guftin account/);
    assert.match(app, /Guftin Official Shopping Store/);
    assert.match(app, /Your seller profile/);
    assert.match(app, /One shared marketplace for all sellers and products/);
    assert.doesNotMatch(app, />Create Community</);
    assert.doesNotMatch(app, /shoppingStoreDirectoryOpen|shoppingStoreSearch/);
  });

  it('caches store products and images for offline browsing and exposes owner product deletion', () => {
    assert.match(app, /guftin-cache-business-store-v2:/);
    assert.match(app, /cacheBusinessImage/);
    assert.match(app, /Paths\.document/);
    assert.match(app, /deleteBusinessProduct\(product\)/);
    assert.match(app, /upgrade20\.deleteBusinessProduct/);
  });

  it('routes each product enquiry to the exact seller in Guftin Chat and keeps the Official seal seller-specific', () => {
    assert.match(app, /const sellerId=String\(product\?\.owner_id\|\|selectedBusinessProduct\?\.owner_id/);
    assert.match(app, /kc_save_contact_by_user_id/);
    assert.match(app, /product\.owner_id===officialOwnerId\?<OfficialTickBadge\/>/);
    assert.match(sellerChatMigration, /auth\.uid\(\)/);
    assert.match(sellerChatMigration, /revoke all on function public\.kc_save_contact_by_user_id\(uuid\) from public, anon/);
    assert.match(sellerChatMigration, /grant execute on function public\.kc_save_contact_by_user_id\(uuid\) to authenticated/);
  });

  it('records orders server-side and prevents ordering while offline', () => {
    assert.match(app, /kc_place_business_order/);
    assert.match(app, /if\(!isOnline\|\|!onlineRef\.current\)/);
    assert.match(app, /Connect to place order/);
    assert.match(storeAndOrdersMigration, /create table if not exists public\.kc_business_orders/i);
    assert.match(storeAndOrdersMigration, /enable row level security/i);
    assert.match(storeAndOrdersMigration, /kc_business_orders_buyer_or_seller_read/i);
    assert.match(storeAndOrdersMigration, /create or replace function public\.kc_place_business_order/i);
    assert.match(storeAndOrdersMigration, /grant execute on function public\.kc_place_business_order/i);
  });
});
