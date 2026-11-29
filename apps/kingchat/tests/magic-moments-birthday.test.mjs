import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Magic Moments Birthday Surprise flow', () => {
  it('opens a dedicated birthday introduction page from the Birthday occasion', () => {
    assert.match(screen, /id:'birthday',title:'Birthday Surprise'/);
    assert.match(screen, /if\(k\.id==='birthday'\)\{setBirthdayName\(''\);setBirthdayIntroOpen\(true\);\}/);
    assert.match(screen, /Make a birthday unforgettable/);
    assert.match(screen, /Create Birthday Surprise/);
  });

  it('opens a dedicated birthday creation form from the introduction page', () => {
    assert.match(screen, /setKind\('birthday'\);setBirthdayName\(''\).*setCreateOpen\(true\)/);
    assert.match(screen, /BIRTHDAY PERSON'S NAME/);
    assert.match(screen, /YOUR BIRTHDAY MESSAGE/);
    assert.match(screen, /BIRTHDAY DATE & REVEAL TIME/);
    assert.match(screen, /placeholder=\{birthdayName\.trim\(\)\?'Happy Birthday,/);
  });

  it('requires the birthday person's name and a valid future reveal time', () => {
    assert.match(screen, /Birthday name required/);
    assert.match(screen, /kind==='birthday'&&!revealAt\.trim\(\)/);
    assert.match(screen, /date\.getTime\(\)<=Date\.now\(\)/);
  });

  it('creates a real scheduled moment and stores birthday-specific details', () => {
    assert.match(screen, /creator_id:userId,kind,title:momentTitle,description:description\.trim\(\)/);
    assert.match(screen, /birthday_person_name:birthdayName\.trim\(\)/);
    assert.match(screen, /status:date&&\['secret_surprise','birthday','capsule','anniversary'\]\.includes\(kind\)\?'scheduled':'draft'/);
    assert.match(screen, /await load\(\);await openMoment\(data\)/);
  });
});
