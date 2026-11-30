import { Buffer } from 'node:buffer';
import { sin, TAU } from '@aegis/core/math';

const RATE = 22050;

function wav(seconds, sample) {
  const count = Math.round(seconds * RATE);
  const buffer = Buffer.alloc(44 + count * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(RATE, 24);
  buffer.writeUInt32LE(RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(count * 2, 40);
  let state = 0x76a91e23;
  let noise = 0;
  for (let i = 0; i < count; i++) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    noise = noise * 0.86 + (((state >>> 0) / 0xffffffff) * 2 - 1) * 0.14;
    const value = sample(i / RATE, i / count, noise);
    if (!Number.isFinite(value) || Math.abs(value) > 0.96) {
      throw new Error(`Audio exceeds the authored unclipped peak budget at sample ${i}`);
    }
    buffer.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  return buffer;
}

const tone = (hz, t) => sin(TAU * hz * t);
const fade = (progress, attack = 0.05) => {
  const remaining = 1 - progress;
  return Math.min(1, progress / attack) * (remaining * remaining);
};

function phrase(frequencies, noteSeconds) {
  const phase = [0];
  for (const frequency of frequencies) phase.push(phase.at(-1) + frequency * noteSeconds);
  return (t) => {
    const note = Math.min(frequencies.length - 1, Math.floor(t / noteSeconds));
    // Pitch changes keep their accumulated phase instead of inserting an audible click.
    return sin(TAU * (phase[note] + frequencies[note] * (t - note * noteSeconds)));
  };
}

const accessTone = phrase([660, 880, 1100], 0.18);
const alertTone = phrase([440, 660], 0.24);
const chimeTone = phrase([1046.5, 1318.5, 1568, 2093], 0.09);
const clearTone = phrase([523.25, 659.25, 783.99, 1046.5], 0.16);
const crackedTone = phrase([523.25, 659.25, 783.99, 1046.5, 1318.5, 1568], 0.14);
const klaxonTone = phrase([392, 311.13, 392, 311.13, 392, 311.13], 0.2);
/** Silence the first and last few milliseconds so every cue starts and ends at rest. */
const edges = (p, seconds) => Math.min(1, (p * seconds) / 0.006, ((1 - p) * seconds) / 0.006);

export function audio() {
  return new Map([
    [
      'vault-air.wav',
      wav(
        4,
        (t, p) =>
          (tone(55, t) * 0.12 + tone(110, t) * 0.025 + tone(165, t) * 0.012) *
          (0.85 + tone(0.5, t) * 0.15) *
          Math.min(1, p * 100, (1 - p) * 100),
      ),
    ],
    [
      'pulse-shot.wav',
      wav(0.2, (t, p, noise) => (tone(740 - 1150 * t, t) * 0.48 + noise * 0.45) * fade(p, 0.015)),
    ],
    [
      'armor-hit.wav',
      wav(
        0.26,
        (t, p, noise) =>
          (tone(135, t) * 0.23 + tone(394, t) * 0.12 + noise * 0.48) * fade(p, 0.015),
      ),
    ],
    [
      'guard-alert.wav',
      wav(
        0.48,
        (t, p) =>
          (alertTone(t) * 0.22 + tone(220, t) * 0.08) *
          fade(p, 0.025) *
          (0.6 + tone(12.5, t) * 0.4),
      ),
    ],
    ['access-granted.wav', wav(0.62, (t, p) => accessTone(t) * 0.3 * fade(p, 0.04))],
    [
      'vault-unseal.wav',
      wav(
        0.95,
        (t, p, noise) =>
          (noise * 0.33 + tone(82 + t * 62, t) * 0.21) *
          Math.min(1, p * 12) *
          Math.min(1, (1 - p) * 7),
      ),
    ],
    [
      'route-denied.wav',
      wav(0.24, (t, p) => (tone(174, t) * 0.23 + tone(261, t) * 0.1) * fade(p, 0.04)),
    ],
    [
      'extraction.wav',
      wav(
        1.2,
        (t, p) =>
          (tone(440, t) * 0.12 + tone(660, t) * 0.1 + tone(880, t) * 0.09) *
          Math.min(1, p * 7) *
          (1 - p),
      ),
    ],
    // A bright four-note sparkle: a data cache was recovered.
    [
      'data-chime.wav',
      wav(
        0.56,
        (t, p) =>
          (chimeTone(t) * 0.24 + tone(2093, t) * 0.04 * (1 - p)) * fade(p, 0.02) * edges(p, 0.56),
      ),
    ],
    // A rising, warm sweep: integrity restored at a repair dock.
    [
      'repair-hum.wav',
      wav(
        0.9,
        (t, p) =>
          (tone(196 + 220 * p, t) * 0.18 + tone(392 + 440 * p, t) * 0.08) *
          Math.min(1, p * 8) *
          (1 - p) *
          edges(p, 0.9),
      ),
    ],
    // A short triumphant arpeggio: a deck is cleared and the lift descends.
    [
      'deck-clear.wav',
      wav(
        1.05,
        (t, p) =>
          (clearTone(t) * 0.22 + tone(261.63, t) * 0.07 * Math.min(1, t * 4)) *
          fade(p, 0.02) *
          edges(p, 1.05),
      ),
    ],
    // A two-tone klaxon with a tremolo: the lockdown has begun.
    [
      'lockdown.wav',
      wav(
        1.2,
        (t, p) =>
          (klaxonTone(t) * 0.26 + tone(196, t) * 0.06) *
          (0.7 + tone(8, t) * 0.3) *
          Math.min(1, p * 30) *
          (1 - p) *
          edges(p, 1.2),
      ),
    ],
    // A falling zap through static: the Warden's shield collapses.
    [
      'shield-down.wav',
      wav(
        0.72,
        (t, p, noise) =>
          (tone(880 - 700 * p, t) * 0.24 + noise * 0.22 * (1 - p)) * fade(p, 0.015) * edges(p, 0.72),
      ),
    ],
    // The payoff: a rising major run resolving onto a held chord.
    [
      'vault-cracked.wav',
      wav(
        2.4,
        (t, p) => {
          const blend = Math.min(1, Math.max(0, (t - 0.7) / 0.25));
          const chord =
            tone(523.25, t) * 0.1 +
            tone(659.25, t) * 0.09 +
            tone(783.99, t) * 0.08 +
            tone(1046.5, t) * 0.06;
          return (
            (crackedTone(t) * 0.22 * (1 - blend) + chord * blend * (1 + tone(5, t) * 0.08)) *
            Math.min(1, p * 40) *
            (1 - p) *
            edges(p, 2.4)
          );
        },
      ),
    ],
  ]);
}
