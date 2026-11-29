import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const root = process.cwd();
const app = readFileSync(path.join(root, 'App.tsx'), 'utf8');
const magicScreen = readFileSync(path.join(root, 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');

describe('Chat attachment menu → Magic Moments integration', () => {
  it('shows Magic Moments as an option in the attachment tray', () => {
    assert.match(app, /attachmentTrayOpen&&active\.kind!=='channel'&&active\.kind!=='announcement'/);
    assert.match(app, /label:'Magic Moments',icon:'✦',color:'#087e55',action:\(\)=>setTab\('Magic'\)/);
    assert.match(app, /setAttachmentTrayOpen\(false\);item\.action\(\)/);
  });

  it('keeps the attachment tray horizontally scrollable on narrow phones', () => {
    assert.match(app, /<ScrollView horizontal showsHorizontalScrollIndicator=\{false\} contentContainerStyle=\{\{flexDirection:'row',alignItems:'center',gap:8/);
  });

  it('opens the existing Magic Moments hub with all four requested creation flows', () => {
    assert.match(app, /tab==='Magic'\?<MagicMomentsScreen/);
    assert.match(magicScreen, /id:'birthday',title:'Birthday Surprise'/);
    assert.match(magicScreen, /id:'capsule',title:'Memory Capsule'/);
    assert.match(magicScreen, /id:'future_message',title:'Future Message'/);
    assert.match(magicScreen, /id:'secret_surprise',title:'Secret Surprise'/);
  });

  it('returns to Chats without clearing the active conversation', () => {
    assert.match(app, /const \[active,setActive\]=useState<Chat\|null>\(null\)/);
    assert.match(app, /tab==='Magic'\?<MagicMomentsScreen[^\n]*onBack=\{\(\)=>setTab\('Chats'\)\}/);
    assert.doesNotMatch(app, /onBack=\{\(\)=>\{setActive\(null\)/);
  });
});
