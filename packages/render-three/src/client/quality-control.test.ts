import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebGLRenderer } from 'three';
import { QualityControl } from './quality-control.js';
import type { QualityOptions } from './quality-control.js';

let stored: Map<string, string>;
beforeEach(() => {
  stored = new Map();
  vi.useFakeTimers({ toFake: ['setTimeout', 'performance', 'Date'] });
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
  visit('');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function visit(search: string, pathname = '/play/game/'): void {
  vi.stubGlobal('location', { search, pathname });
}

function control(options: Partial<QualityOptions> = {}): QualityControl {
  const quality = new QualityControl({
    authored: 'high',
    pipeline: true,
    automatic: true,
    gameGraphics: false,
    ...options,
  });
  quality.resize(1280, 720);
  return quality;
}

interface Machine {
  /** Milliseconds between two pictures in full quality, and until the card has finished one. */
  gap: number;
  card: number;
  /** Fewer pixels make it faster. */
  faster?: boolean;
  /** What the card's own clock says, where the browser has it. */
  clock?: number;
}

/**
 * Finishes every picture after as many milliseconds as `card` says at that moment. In Chromium the
 * card's `clock` tells what it really took.
 */
function rendererWith(card: () => number, clock?: () => number): WebGLRenderer {
  let running: { until: number; took: number } | null = null;
  const gl = {
    SYNC_STATUS: 1,
    UNSIGNALED: 2,
    QUERY_RESULT: 3,
    QUERY_RESULT_AVAILABLE: 4,

    flush: () => {},
    fenceSync: () => ({ until: Date.now() + card() }),
    getSyncParameter: ({ until }: { until: number }) => (Date.now() < until ? 2 : 3),
    deleteSync: () => {},
    getExtension: () => (clock === undefined ? null : {}),
    getQuery: () => running,
    createQuery: () => ({ until: Infinity, took: 0 }),
    beginQuery: (_target: unknown, query: typeof running) => (running = query),
    endQuery: () => {
      Object.assign(running!, { until: Date.now() + card(), took: clock!() });
      running = null;
    },
    getQueryParameter: (query: { until: number; took: number }, name: number) =>
      name === 4 ? Date.now() >= query.until : query.took * 1e6,
    getParameter: () => false,
    deleteQuery: () => {},
  };
  return { getContext: () => gl } as unknown as WebGLRenderer;
}

/** Draws pictures for some seconds and counts the changes of quality. */
function play(quality: QualityControl, machine: Machine, seconds = 8): number {
  const { gap, card, faster, clock } = machine;
  const share = (): number =>
    faster === true ? quality.scale ** 2 * (quality.tier === 'low' ? 0.75 : 1) : 1;
  const renderer = rendererWith(
    () => card * share(),
    clock === undefined ? undefined : () => clock * share(),
  );
  const end = Date.now() + seconds * 1000;
  let changes = 0;
  while (Date.now() < end) {
    vi.advanceTimersByTime(Math.max(16, gap * share()));
    // Two display frames per picture, and only the second one draws.
    quality.frame(Date.now() - 8);
    quality.frame(Date.now());
    if (quality.draw(renderer, () => {})) changes++;
  }
  return changes;
}

const SLOW = { gap: 50, card: 48, faster: true };

describe('which quality gets drawn', () => {
  it('follows the address first, then the choice of the last visit, then this computer', () => {
    expect(control()).toMatchObject({ automatic: true, tier: 'high', scale: 1 });
    control().choose('low');
    expect(control()).toMatchObject({ automatic: false, tier: 'low', soundTier: 'low' });
    visit('?quality=standard');
    expect(control()).toMatchObject({ automatic: false, tier: 'standard' });
    visit('?quality=auto');
    expect(control()).toMatchObject({ automatic: true, tier: 'high' });
    visit('?quality=best');
    expect(control()).toMatchObject({ automatic: false, tier: 'low' });

    visit('', '/play/another/');
    expect(control().automatic).toBe(true);
    visit('');
    expect(control().choose('auto')).toBe(true);
    expect(stored.size).toBe(0);
    expect(control().automatic).toBe(true);
  });

  it('offers "high" and "photo" only with a pipeline', () => {
    visit('?quality=photo');
    expect(control().tier).toBe('photo');
    const plain = control({ pipeline: false, authored: 'standard' });
    expect(plain).toMatchObject({ automatic: true, tier: 'standard' });
    expect(plain.choose('high')).toBe(false);
    expect(plain.choose('low')).toBe(true);
    expect(plain.tier).toBe('low');
  });

  it('keeps to the authored quality on a page without the automatic one, and remembers nothing', () => {
    stored.set('aegis:quality:/play/game/', 'low');
    visit('?quality=low');
    const quality = control({ automatic: false });
    expect(quality).toMatchObject({ automatic: false, tier: 'high', scale: 1 });
    expect(play(quality, SLOW)).toBe(0);
    expect(quality.choose('auto')).toBe(false);
    expect(quality.choose('standard')).toBe(true);
    expect(quality.tier).toBe('standard');
    expect([...stored.values()]).toEqual(['low']);
  });

  it('works without storage', () => {
    vi.stubGlobal('localStorage', undefined);
    const quality = control();
    expect(quality.choose('low')).toBe(true);
    expect(quality.tier).toBe('low');
  });
});

describe('the automatic quality', () => {
  it('goes down when the graphics card is too slow, and leaves the sound as it is', () => {
    const quality = control();
    expect(play(quality, SLOW)).toBeGreaterThan(0);
    expect(quality.tier).toBe('low');
    expect(quality.soundTier).toBe('high');
    // Whatever the player chooses is drawn, however slow it is.
    quality.choose('high');
    expect(play(quality, SLOW)).toBe(0);
    expect(quality).toMatchObject({ tier: 'high', scale: 1 });
  });

  it('stays when the pictures are late although the card has long finished them', () => {
    const quality = control();
    expect(play(quality, { gap: 40, card: 4 })).toBe(0);
    expect(quality).toMatchObject({ tier: 'high', scale: 1 });
  });

  it("believes the card's own clock, unless the game may be using it", () => {
    // Another program keeps the answer waiting.
    const busy = { gap: 40, card: 38, clock: 5 };
    expect(play(control(), busy)).toBe(0);
    expect(play(control({ gameGraphics: true }), busy)).toBeGreaterThan(0);
    expect(play(control(), { ...busy, clock: 36, faster: true })).toBeGreaterThan(0);
  });

  it('does not take a pause or another tab for slow pictures', () => {
    const quality = control();
    expect(play(quality, { gap: 4000, card: 4000 }, 200)).toBe(0);
  });

  it('begins with what its test pictures allow, but does not test for long', () => {
    for (const [cards, tier, pictures, wait] of [
      [[6], 'high', 1, 50],
      // A card that has to wake up first is not a slow one.
      [[300, 60, 45, 30], 'high', 4, 550],
      [[100, 100, 100, 100, 100], 'low', 5, 600],
      [[9000], 'low', 1, 3100],
    ] as const) {
      const quality = control();
      const draw = vi.fn();
      const renderer = rendererWith(() => cards[draw.mock.calls.length - 1] ?? 0);
      const start = Date.now();
      while (quality.trial(renderer, draw)) vi.advanceTimersByTime(16);
      expect(quality.tier, `${cards}`).toBe(tier);
      expect(draw).toHaveBeenCalledTimes(pictures);
      expect(Date.now() - start, `${cards}`).toBeLessThan(wait);
    }
  });
});
