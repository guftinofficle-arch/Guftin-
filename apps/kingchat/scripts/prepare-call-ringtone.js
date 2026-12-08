#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const sampleRate = 44100;
const durationSeconds = 18;
const sampleCount = sampleRate * durationSeconds;
const pcm = Buffer.alloc(sampleCount * 2);

// Original Guftin call signature: three ascending, rounded chime pulses.
// The sound is intentionally distinct from third-party messenger ringtones.
// Android plays this on the device's ringtone channel; the foreground app
// loops the same bundled sound until the call is answered or declined.
const burstStarts = [0, 0.56, 1.12];
const pulseLength = 0.40;
const cycleLength = 3.6;
const cycles = 5;
const notes = [587.33, 739.99, 880.0];

for (let index = 0; index < sampleCount; index += 1) {
  const time = index / sampleRate;
  const cyclePosition = time % cycleLength;
  const cycleNumber = Math.floor(time / cycleLength);
  let value = 0;

  if (cycleNumber < cycles) {
    for (let noteIndex = 0; noteIndex < burstStarts.length; noteIndex += 1) {
      const start = burstStarts[noteIndex];
      if (cyclePosition < start || cyclePosition >= start + pulseLength) continue;
      const pulseTime = cyclePosition - start;
      const fade = 0.014;
      const envelope = Math.max(0, Math.min(1, pulseTime / fade, (pulseLength - pulseTime) / fade));
      const frequency = notes[noteIndex];
      const fundamental = Math.sin(2 * Math.PI * frequency * time);
      const harmonic = Math.sin(2 * Math.PI * frequency * 2 * time) * 0.18;
      const warmth = Math.sin(2 * Math.PI * frequency * 0.5 * time) * 0.08;
      value = (fundamental + harmonic + warmth) * envelope * 0.76;
      break;
    }
  }

  pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), index * 2);
}

const wav = Buffer.alloc(44 + pcm.length);
wav.write('RIFF', 0);
wav.writeUInt32LE(36 + pcm.length, 4);
wav.write('WAVE', 8);
wav.write('fmt ', 12);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write('data', 36);
wav.writeUInt32LE(pcm.length, 40);
pcm.copy(wav, 44);

const output = path.join(__dirname, '..', 'assets', 'guftin_call_ringtone.wav');
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, wav);
process.stderr.write('Generated original Guftin incoming-call ringtone: ' + output + '\\n');
