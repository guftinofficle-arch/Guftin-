import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { parseFutureMessageSchedule } from '../src/features/magic-moments/futureMessageSchedule.mjs';

const screen = readFileSync(path.join(process.cwd(), 'src', 'features', 'magic-moments', 'MagicMomentsScreen.tsx'), 'utf8');
const dispatcher = readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261124171200_guftin_scheduled_message_dispatcher.sql'), 'utf8');

describe('Magic Moments Future Message', () => {
  it('opens a dedicated page instead of the generic moment creator', () => {
    assert.match(screen, /id:'future_message',title:'Future Message'/);
    assert.match(screen, /setFutureMessageOpen\(true\)/);
    assert.match(screen, /Write a message today and choose when it should arrive/);
  });

  it('collects message text, a direct chat or group, and separate date and time fields', () => {
    assert.match(screen, /WRITE YOUR MESSAGE/);
    assert.match(screen, /SELECT RECIPIENT \/ CHAT/);
    assert.match(screen, /chat\.kind==='direct'\|\|chat\.kind==='group'/);
    assert.match(screen, /placeholder="YYYY-MM-DD"/);
    assert.match(screen, /placeholder="HH:MM \(24-hour\)"/);
    assert.match(screen, /Schedule Message/);
  });

  it('validates the date and time in the device local timezone and rejects past times', () => {
    assert.match(screen, /parseFutureMessageSchedule\(futureDate,futureTime,new Date\(\)\)/);
    const now = new Date(2026, 10, 29, 10, 30, 0, 0);
    const scheduled = parseFutureMessageSchedule('2026-11-29', '11:00', now);
    assert.equal(scheduled.getHours(), 11);
    assert.throws(() => parseFutureMessageSchedule('2026-02-30', '11:00', now), /valid delivery date|not valid/);
    assert.throws(() => parseFutureMessageSchedule('2026-12-01', '24:00', now), /valid delivery time/);
    assert.throws(() => parseFutureMessageSchedule('2026-11-29', '10:29', now), /in the future/);
  });

  it('stores only encrypted message content in the scheduled-message RPC', () => {
    assert.match(screen, /encryptMessageForDevices\(futureText\.trim\(\),activeDevices,identity\)/);
    assert.match(screen, /p_body_envelope:envelope/);
    assert.match(screen, /kc_schedule_magic_moment_message/);
    assert.match(screen, /conversation_id:targetChat\.id/);
    assert.match(screen, /recipient_id:recipientId/);
  });

  it('shows queued, sent and failed delivery status in the Future Message detail', () => {
    assert.match(screen, /FUTURE MESSAGE DELIVERY/);
    assert.match(screen, /Message delivered/);
    assert.match(screen, /Message scheduled/);
    assert.match(screen, /Delivery needs attention/);
    assert.match(screen, /from\('kc_scheduled_messages'\)/);
  });

  it('uses the server cron dispatcher to insert scheduled encrypted messages into chat', () => {
    assert.match(dispatcher, /kc_process_scheduled_messages/);
    assert.match(dispatcher, /insert into public\.kc_messages/);
    assert.match(dispatcher, /'guftin-scheduled-message-delivery'/);
    assert.match(dispatcher, /'\* \* \* \* \*'/);
  });
});
