import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const app = readFileSync(path.join(process.cwd(), 'App.tsx'), 'utf8');
const modal = readFileSync(path.join(process.cwd(), 'src/features/modal/DismissibleModal.tsx'), 'utf8');
const chatPopover = readFileSync(path.join(process.cwd(), 'src/features/chat-menu/ChatOptionsPopover.tsx'), 'utf8');

describe('chat options dismissal and management', () => {
  it('routes app popups through the shared dismissible modal wrapper', () => {
    assert.match(app, /import \{ DismissibleModal \} from '\.\/src\/features\/modal\/DismissibleModal'/);
    assert.ok((app.match(/<DismissibleModal\b/g) || []).length >= 25);
    assert.doesNotMatch(app, /<Modal\b|<\/Modal>/);
    assert.match(modal, /transparent && dismissOnBackdrop && onRequestClose/);
    assert.match(modal, /accessibilityLabel="Close dialog"/);
    assert.match(modal, /onPress=\{onRequestClose\}/);
    assert.match(modal, /onRequestClose=\{onRequestClose\}/);
    assert.match(modal, /React\.cloneElement\(children as React\.ReactElement<any>, \{ pointerEvents: 'box-none' \}\)/);
    assert.match(modal, /pointerEvents: 'box-none'/);
  });

  it('keeps the chat options popover dismissible by outside tap and Android Back', () => {
    assert.match(chatPopover, /onRequestClose=\{onClose\}/);
    assert.match(chatPopover, /accessibilityLabel="Close chat menu"/);
    assert.match(chatPopover, /onPress=\{onClose\}/);
    assert.match(app, /onClose=\{\(\)=>\{setChatOptionsOpen\(false\);setChatOptionsTarget\(null\);setChatOptionsAnchor\(null\);setChatOptionsMode\('full'\);\}\}/);
  });

  it('opens the same full chat options menu from the header and long-pressing a chat row', () => {
    assert.match(app, /const openChatActions=\(item:Chat,event\?:any\)=>\{/);
    assert.ok(app.includes('onLongPress={(event:any)=>openChatActions(item,event)}'));
    assert.match(app, /setChatOptionsTarget\(active\);setChatOptionsOpen\(true\)/);
  });

  it('restores Chat info, Chat Lock, Block, Delete Chat and Clear Chat actions in the full menu', () => {
    assert.match(app, /label:'Chat info'/);
    assert.match(app, /label:'Chat Lock'/);
    assert.match(app, /label:'Block'/);
    assert.match(app, /label:'Clear chat'/);
    assert.match(app, /label:'Delete Chat'/);
    assert.match(app, /const openChatPinSettings=\(chat:Chat\)=>/);
    assert.match(app, /const blockCurrentContact=async\(chat:Chat\)=>/);
    assert.match(app, /const clearChatForMe=async\(chat:Chat\)=>/);
    assert.match(app, /const hideChat=async\(chat:Chat\)=>/);
  });

  it('opens the four-action long-press menu beside the pressed row', () => {
    assert.match(app, /const openChatActions=\(item:Chat,event\?:any\)=>/);
    assert.ok(app.includes('onLongPress={(event:any)=>openChatActions(item,event)}'));
    assert.match(app, /setChatOptionsAnchor\(\{/);
    assert.match(app, /chatOptionsMode==='longPress'\?\[/);
    assert.match(app, /label:'Delete Chat'/);
    assert.match(app, /label:'Lock Chat'/);
    assert.match(app, /\+' · Official'/);
    assert.match(app, /label:'Who can message me\?'/);
    assert.match(chatPopover, /anchor\?: \{ x:number; y:number \} \| null/);
    assert.match(chatPopover, /anchor\.x - menuWidth - 10/);
    assert.match(chatPopover, /anchor\.y - 16/);
  });

  it('retains Official Tick controls in the same chat options menu for authorized owners', () => {
    assert.match(app, /canManageOfficialBadges&&chatOptionsChat\?\.kind==='direct'/);
    assert.match(app, /Give Official Tick/);
    assert.match(app, /Remove Official Tick/);
  });

  it('exposes WhatsApp-style chat overflow actions with working navigation and persisted settings', () => {
    assert.match(app, /label:'New group'/);
    assert.match(app, /label:chatOptionsChat\?\.kind==='group'\?'Group info':'View contact'/);
    assert.match(app, /label:'Search'/);
    assert.match(app, /label:'Media, links and docs'/);
    assert.match(app, /label:chatNotificationsMuted\?'Unmute notifications':'Mute notifications'/);
    assert.match(app, /label:'Disappearing messages'/);
    assert.match(app, /label:'Chat theme'/);
    assert.match(app, /label:'More'/);
    assert.match(app, /const toggleChatNotifications=async\(chat:Chat\)=>/);
    assert.match(app, /const openDisappearingSettings=async\(chat:Chat\)=>/);
    assert.match(app, /const saveDisappearingSettings=async\(\)=>/);
    assert.match(app, /const applyChatTheme=async\(key:keyof typeof CHAT_THEME_PRESETS\)=>/);
    assert.match(app, /initialSection=\{chatToolsInitialSection\}/);
    assert.match(app, /chatOptionsMode==='more'\?\[/);
    assert.match(app, /label:'Report'/);
    assert.match(app, /label:'Block'/);
    assert.match(app, /label:'Clear chat'/);
    assert.match(app, /label:'Export chat'/);
    assert.match(app, /label:chatShortcutIds\.includes\(chatOptionsChat\?\.id\|\|''\)\?'Remove shortcut':'Add shortcut'/);
    assert.match(app, /label:'Add to list'/);
    assert.match(app, /const reportCurrentChat=async\(chat:Chat\)=>/);
    assert.match(app, /const exportChatHistory=async\(chat:Chat\)=>/);
    assert.match(app, /const toggleChatShortcut=async\(chat:Chat\)=>/);
    assert.match(app, /guftin-chat-shortcuts:/);
    assert.match(app, /Quick shortcuts/);
    assert.match(app, /chooseChatFolder\(chatOptionsChat\)/);
  });
});
