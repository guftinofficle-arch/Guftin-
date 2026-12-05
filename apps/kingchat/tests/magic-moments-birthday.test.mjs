import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments celebration flow', () => {
  it('keeps the dedicated Birthday Surprise introduction and editor', () => {
    assert.match(screen, /id:'birthday',title:'Magic Birthday'/);
    assert.match(screen, /Make a birthday unforgettable/);
    assert.match(screen, /Create Birthday Surprise/);
    assert.match(screen, /Birthday Editor/);
    assert.match(screen, /WHOSE BIRTHDAY IS IT\?/);
    assert.match(screen, /chooseBirthdayPhoto/);
    assert.match(screen, /BIRTHDAY DATE/);
    assert.match(screen, /BIRTHDAY GREETING MESSAGE/);
  });

  it('captures the birthday age and includes it in the card and saved moment', () => {
    assert.match(screen, /AGE THEY ARE TURNING/);
    assert.match(screen, /birthday_age:birthdayAge\.trim\(\)\?Number\(birthdayAge\):null/);
    assert.match(screen, /Turning \{birthdayAge\}/);
  });

  it('preserves selectable birthday card designs and a live card preview', () => {
    assert.match(screen, /BIRTHDAY_CARD_DESIGNS/);
    assert.match(screen, /CHOOSE A CARD DESIGN/);
    assert.match(screen, /BIRTHDAY CARD PREVIEW/);
    assert.match(screen, /setBirthdayCardDesign\(design\.id\)/);
    assert.match(screen, /YOUR BIRTHDAY SURPRISE CARD/);
  });

  it('supports wedding anniversaries with couple names, wedding date, year count and their own themes', () => {
    assert.match(screen, /id:'wedding_anniversary',title:'Wedding Anniversary'/);
    assert.match(screen, /COUPLE NAMES/);
    assert.match(screen, /COUPLE PHOTO \(OPTIONAL\)/);
    assert.match(screen, /WEDDING DATE/);
    assert.match(screen, /ANNIVERSARY NUMBER \/ YEARS OF MARRIAGE/);
    assert.match(screen, /Golden Rings/);
    assert.match(screen, /Rose Romance/);
    assert.match(screen, /anniversary_years:Number\(weddingAnniversaryYears\)/);
    assert.match(screen, /YOUR WEDDING ANNIVERSARY CARD/);
  });

  it('selects multiple existing direct or group chats on the separate Preview & Invite page', () => {
    assert.match(screen, /birthdayPreviewOpen\?/);
    assert.match(screen, /Preview & Invite/);
    assert.match(screen, /SELECTED CHATS/);
    assert.match(screen, /setSelectedChatIds\(current=>current\.includes\(chat\.id\)/);
    assert.match(screen, /chats\.filter\(\(chat:any\)=>\['direct','group'\]/);
    assert.match(screen, /Surprise reveal schedule/);
    assert.match(screen, /Choose the exact date and Pakistan time/);
  });

  it('sends the actual invitation card through the secure sender and adds every chat member to one room', () => {
    assert.match(screen, /onSendInvitationMessage\(chat\.id,cardBody\)/);
    assert.match(screen, /magic_moment_members/);
    assert.match(screen, /role:'contributor'/);
    assert.match(screen, /notification_type:'invite'/);
    assert.match(screen, /https:\/\/guftin-official\.pages\.dev\/magic\/'\+data\.id/);
    assert.match(screen, /GUFTIN_MAGIC_MOMENT_CARD_V1:/);
    assert.match(screen, /createMoment\('send'\)/);
  });

  it('keeps drafts private and retains the Memory Capsule introduction', () => {
    assert.match(screen, /createMoment\('draft'\)/);
    assert.match(screen, /status:mode==='draft'\?'draft'/);
    assert.match(screen, /No friends have been notified/);
    assert.match(screen, /capsuleIntroOpen\?<ScrollView/);
    assert.match(screen, /Create Capsule/);
  });
});
