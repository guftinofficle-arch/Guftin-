import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments Birthday and Wedding Surprise flow', () => {
  it('opens a dedicated birthday intro and then the Birthday Editor', () => {
    assert.match(screen, /Make a birthday unforgettable/);
    assert.match(screen, /Create Birthday Surprise/);
    assert.match(screen, /setBirthdayIntroOpen\(false\)/);
    assert.match(screen, /Birthday Editor/);
    assert.match(screen, /WHOSE BIRTHDAY IS IT\?/);
    assert.match(screen, /AGE \(OPTIONAL\)/);
    assert.match(screen, /chooseBirthdayPhoto/);
    assert.match(screen, /BIRTHDAY DATE/);
    assert.match(screen, /BIRTHDAY GREETING MESSAGE/);
  });

  it('offers selectable birthday designs and a live editor preview', () => {
    assert.match(screen, /BIRTHDAY_CARD_DESIGNS/);
    assert.match(screen, /CHOOSE A CARD DESIGN/);
    assert.match(screen, /BIRTHDAY CARD PREVIEW/);
    assert.match(screen, /setBirthdayCardDesign\(design\.id\)/);
  });

  it('saves age, birthday design, photo and event date to the moment settings', () => {
    assert.match(screen, /birthday_age:birthdayAge\.trim\(\)\?Number\(birthdayAge\):null/);
    assert.match(screen, /birthday_card_design:birthdayCardDesign/);
    assert.match(screen, /cover_object_path:coverPath/);
    assert.match(screen, /birthday_date:birthdayDate\.trim\(\)/);
    assert.match(screen, /birthdayRevealDate\.trim\(\)\+'T'\+birthdayRevealTime\.trim\(\)/);
  });

  it('validates birthday details and opens a separate Preview & Invite step', () => {
    assert.match(screen, /Birthday name required/);
    assert.match(screen, /Birthday photo required/);
    assert.match(screen, /Birthday date required/);
    assert.match(screen, /setBirthdayPreviewOpen\(true\)/);
    assert.match(screen, /birthdayPreviewOpen\?/);
    assert.match(screen, /Preview & Invite/);
  });

  it('renders a personalized birthday/anniversary card and lets users choose existing chats', () => {
    assert.match(screen, /YOUR BIRTHDAY SURPRISE CARD/);
    assert.match(screen, /YOUR WEDDING ANNIVERSARY SURPRISE CARD/);
    assert.match(screen, /Turning \{birthdayAge\.trim\(\)\}/);
    assert.match(screen, /Years of Love/);
    assert.match(screen, /Choose existing chats/);
    assert.match(screen, /selectedChatIds/);
    assert.match(screen, /chats\.filter\(\(chat:any\)=>\['direct','group'\]\.includes\(chat\.kind\)/);
    assert.match(screen, /Surprise reveal schedule/);
    assert.match(screen, /openBirthdayCalendar/);
    assert.match(screen, /openBirthdayClock/);
  });

  it('sends the card through each selected chat only when Send Surprise is chosen', () => {
    assert.match(screen, /createMoment\('send'\)/);
    assert.match(screen, /if\(mode==='send'&&\['birthday','wedding_anniversary'\]\.includes\(kind\)\)/);
    assert.match(screen, /role:'contributor'/);
    assert.match(screen, /notification_type:'invite'/);
    assert.match(screen, /onSendInvitationMessage\(chat\.id,cardBody\)/);
    assert.match(screen, /GUFTIN_MAGIC_MOMENT_CARD_V1:/);
    assert.match(screen, /joinUrl/);
  });

  it('saves drafts privately without notifying selected chats', () => {
    assert.match(screen, /createMoment\('draft'\)/);
    assert.match(screen, /invited_chat_ids:mode==='draft'\?\[\]:selectedChatIds/);
    assert.match(screen, /if\(mode==='send'&&\['birthday','wedding_anniversary'\]\.includes\(kind\)\)/);
    assert.match(screen, /No friends have been notified/);
  });

  it('supports Wedding Anniversary names, date, anniversary year count and distinct themes', () => {
    assert.match(screen, /weddingAnniversaryNames/);
    assert.match(screen, /weddingAnniversaryDate/);
    assert.match(screen, /weddingAnniversaryYears/);
    assert.match(screen, /WEDDING_ANNIVERSARY_CARD_DESIGNS/);
    assert.match(screen, /couple_names:weddingAnniversaryNames/);
    assert.match(screen, /anniversary_years:Number\(weddingAnniversaryYears\)/);
  });
});
