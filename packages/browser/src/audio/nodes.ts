/** Shared production output, voice cleanup and gain automation, extracted from render-three audio. */
export interface OwnedAudioVoice {
  source: AudioBufferSourceNode;
  gain?: GainNode;
  panner?: PannerNode;
  started: boolean;
}
export interface GainRamp {
  from: number;
  to: number;
  start: number;
  end: number;
}

export function cleanupAudioActions(actions: readonly (() => void)[]): unknown[] {
  const errors: unknown[] = [];
  for (const action of actions) {
    try {
      action();
    } catch (cause) {
      errors.push(cause);
    }
  }
  return errors;
}

export function releaseAudioVoice(voice: OwnedAudioVoice, stop = true): unknown[] {
  voice.source.onended = null;
  return cleanupAudioActions([
    () => {
      if (stop && voice.started) voice.source.stop();
    },
    () => voice.source.disconnect(),
    () => voice.gain?.disconnect(),
    () => voice.panner?.disconnect(),
    () => {
      voice.source.buffer = null;
    },
  ]);
}

export interface AudioOutput {
  /** Connect whatever should be heard to this node. */
  readonly input: AudioNode;
  disconnect(): void;
}

/** Peaks above this level (dB) are held down. */
const LIMIT = -3;
const RATIO = 20;

/**
 * The way to the loudspeaker. Several sounds together can be louder than full scale; the sound card
 * cuts that off, which crackles. Peaks are held down instead, up to 12 dB over full scale. Anything
 * below the limit arrives unchanged, 6 ms later, because the compressor looks ahead.
 */
export function connectAudioOutput(context: BaseAudioContext): AudioOutput {
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = LIMIT;
  limiter.knee.value = 0;
  limiter.ratio.value = RATIO;
  // A shorter release follows the wave of a bass note and distorts it.
  limiter.release.value = 0.2;
  // A new compressor acts as if something very loud had just ended: the first word would fade in.
  // It settles within 50 ms and cannot turn anything down before that.
  limiter.attack.value = 1;
  limiter.attack.setValueAtTime(0.001, context.currentTime + 0.05);
  // Web Audio raises everything by 0.6 of what a full-scale signal loses. Take that back.
  const level = context.createGain();
  level.gain.value = 10 ** ((0.6 * LIMIT * (1 - 1 / RATIO)) / 20);
  limiter.connect(level);
  level.connect(context.destination);
  return {
    input: limiter,
    disconnect(): void {
      limiter.disconnect();
      level.disconnect();
    },
  };
}

export function rampAudioGain(
  gain: AudioParam,
  previous: GainRamp | undefined,
  now: number,
  volume: number,
  seconds: number,
): GainRamp {
  const from =
    previous === undefined
      ? gain.value
      : previous.from +
        (previous.to - previous.from) *
          (previous.end === previous.start
            ? 1
            : Math.min(1, Math.max(0, (now - previous.start) / (previous.end - previous.start))));
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(from, now);
  gain.linearRampToValueAtTime(volume, now + seconds);
  return { from, to: volume, start: now, end: now + seconds };
}
