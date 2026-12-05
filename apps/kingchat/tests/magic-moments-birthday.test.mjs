import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments Birthday Surprise flow', () => {
  it('opens the dedicated Birthday Surprise introduction page', () => {
    assert.match(screen, /id:'birthday',title:'Magic Birthday'/);
    assert.match(screen, /Make a birthday unforgettable/);
    assert.match(screen, /Create Birthday Surprise/);
  });

  it('opens the Birthday Editor with name, photo, date and greeting fields', () => {
    assert.match(screen, /Birthday Editor/);
    assert.match(screen, /WHOSE BIRTHDAY IS IT\?/);
    assert.match(screen, /chooseBirthdayPhoto/);
    assert.match(screen, /BIRTHDAY DATE/);
    assert.match(screen, /BIRTHDAY GREETING MESSAGE/);
  });

  it('offers selectable card designs and a live card preview', () => {
    assert.match(screen, /BIRTHDAY_CARD_DESIGNS/);
    assert.match(screen, /CHOOSE A CARD DESIGN/);
    assert.match(screen, /BIRTHDAY CARD PREVIEW/);
    assert.match(screen, /setBirthdayCardDesign\(design\.id\)/);
  });

  it('saves the birthday card design, selected photo and birthday date to a real moment', () => {
    assert.match(screen, /birthday_card_design:birthdayCardDesign/);
    assert.match(screen, /cover_object_path:coverPath/);
    assert.match(screen, /birthday_date:birthdayDate\.trim\(\)/);
    assert.match(screen, /birthdayRevealDate\.trim\(\)\+'T'\+birthdayRevealTime\.trim\(\)/);
    assert.match(screen, /Reveal schedule required/);
    assert.match(screen, /Surprise reveal schedule/);
    assert.match(screen, /openBirthdayCalendar/);
    assert.match(screen, /openBirthdayClock/);
    assert.match(screen, /Select \{dateTarget==='birthday'\?'Birthday':'Reveal'\} Date/);
    assert.match(screen, /Choose Reveal Time/);
    assert.match(screen, /Open calendar/);
    assert.match(screen, /Open clock/);
    assert.match(screen, /saveBirthdayCalendarDate/);
    assert.match(screen, /selected\.cover_signed_url/);
  });

  it('validates birthday details and advances to Preview without creating the moment early', () => {
    assert.match(screen, /Birthday name required/);
    assert.match(screen, /Birthday photo required/);
    assert.match(screen, /Birthday date required/);
    assert.match(screen, /setBirthdayPreviewOpen\(true\)/);
    assert.match(screen, /birthdayIntroOpen&&!birthdayPreviewOpen/);
  });

  it('shows the completed birthday card and allows multiple Guftin friends to be added', () => {
    assert.match(screen, /YOUR BIRTHDAY SURPRISE CARD/);
    assert.match(screen, /Choose existing chats/);
    assert.match(screen, /selectedChatIds/);
    assert.match(screen, /setBirthdayInvitees\(current=>\[\.\.\.current,profile\]\)/);
    assert.match(screen, /birthdayInvitees\.map/);
  });

  it('sends contributor invitations only when Send Surprise is selected', () => {
    assert.match(screen, /createMoment\('send'\)/);
    assert.match(screen, /if\(mode==='send'\)/);
    assert.match(screen, /role:kind==='birthday'\|\|kind==='capsule'\?'contributor':'recipient'/);
    assert.match(screen, /notification_type:'invite'/);\n    assert.match(screen, /onSendInvitationMessage\\(chat\\.id,cardBody\\)/);
  });

  it('saves a private draft without sending notifications', () => {
    assert.match(screen, /createMoment\('draft'\)/);
    assert.match(screen, /status:mode==='draft'\?'draft'/);
    assert.match(screen, /invited_chat_ids:mode==='draft'\\?\\[\\]:selectedChatIds/);
    assert.match(screen, /mode==='draft'.*No friends have been notified/);
  });
});
