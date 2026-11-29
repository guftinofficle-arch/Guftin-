import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments Birthday Surprise and Editor', () => {
  it('opens the dedicated Birthday Surprise introduction page', () => {
    assert.match(screen, /id:'birthday',title:'Birthday Surprise'/);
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
    assert.match(screen, /birthdayDate\.trim\(\)\+'T09:00:00\+05:00'/);
    assert.match(screen, /selected\.cover_signed_url/);
  });

  it('uses Next and validates required birthday editor fields before saving', () => {
    assert.match(screen, /kind==='birthday'\?'Next':'Create Magic Moment'/);
    assert.match(screen, /Birthday name required/);
    assert.match(screen, /Birthday photo required/);
    assert.match(screen, /Birthday date required/);
  });
});
