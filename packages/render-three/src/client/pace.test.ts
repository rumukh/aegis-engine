import { describe, expect, it } from 'vitest';
import { cinematicSize } from '../presentation/pipeline.js';
import { gears, Pace } from './pace.js';
import type { Gear } from './pace.js';

/** Steps of a cinematic game that asks for "high", in a window of this size. */
const stepsFor = (width: number, height: number): Gear[] =>
  gears('high', (tier) => {
    const size = cinematicSize(width, height, 1, tier);
    return size.width * size.height * (tier === 'low' ? 0.75 : 1);
  });
const STEPS = stepsFor(2560, 1440);
const label = ({ tier, scale }: Gear): string => `${tier} ${scale}`;

interface Machine {
  /** What the graphics card needs for the best gear (ms). */
  card: number;
  /** What the processor needs in each tier (ms). */
  processor?: Partial<Record<Gear['tier'], number>>;
  /** Pictures per second of the screen. */
  screen?: number;
  /** The driver prepares one picture while the card still draws another: some are late, some not. */
  ahead?: boolean;
  /** Share of the pictures that another program delays. */
  disturbed?: number;
  /** Every picture shows an answer of the game's server, which takes so long (ms). */
  server?: number;
  /** What the page learns: the card's own time, only when it was ready (the default), or nothing. */
  measured?: 'exactly' | 'ready' | 'nothing';
}

const cardTime = ({ card }: Machine, gear: Gear): number => (card * gear.cost) / STEPS[0]!.cost;

/** Lets the time run and notes the gear at every change. */
function run(pace: Pace, machine: Machine, seconds: number) {
  const { processor = {}, screen = 60, ahead = false, disturbed = 0, server = 0 } = machine;
  const { measured = 'ready' } = machine;
  const beat = 1000 / screen;
  const changes: { at: number; gear: Gear }[] = [];
  let now = 0;
  let busyUntil = 0;
  let inTime = 0;
  let askedAt = -Infinity;
  let dice = 1;
  const roll = (): number => (dice = (dice * 16807) % 2147483647) / 2147483647;
  while (now < seconds * 1000) {
    const script = processor[pace.gear.tier] ?? 3;
    busyUntil = Math.max(busyUntil, now) + Math.max(cardTime(machine, pace.gear), script);
    if (measured !== 'nothing' && now - askedAt >= pace.interval) {
      askedAt = now;
      const card = Math.max(0, busyUntil - now - script) + 1 + 6 * roll() * (disturbed > 0 ? 3 : 1);
      const own = cardTime(machine, pace.gear);
      if (measured === 'exactly') pace.work(script, own, Math.max(script, own * 1.3));
      else pace.work(script, card, script + card);
    }
    let next = now + beat + (roll() < disturbed ? beat : 0);
    while (busyUntil - next > (ahead ? beat : beat * 0.02) || next < now + server) next += beat;
    const gap = next - now;
    now = next;
    if (gap < 18) inTime += gap;
    if (pace.picture(gap)) changes.push({ at: now / 1000, gear: pace.gear });
  }
  return { changes, inTime: inTime / now };
}

describe('steps of quality', () => {
  it('get cheaper every time, from the authored quality down', () => {
    for (const steps of [STEPS, stepsFor(1920, 1080), stepsFor(1280, 720), stepsFor(960, 540)]) {
      expect(label(steps[0]!)).toBe('high 1');
      expect(steps.at(-1)!.tier).toBe('low');
      for (const [index, { cost }] of steps.entries())
        if (index > 0) expect(cost).toBeLessThan(steps[index - 1]!.cost * 0.95);
    }
    // "Standard" draws the same as "high" in a window that stays below both budgets.
    expect(stepsFor(1920, 1080).some(({ tier }) => tier === 'standard')).toBe(false);
  });

  it('never include "photo", and keep to a game that asks for less', () => {
    expect(gears('photo', () => 1).map(label)[0]).toBe('high 1');
    expect(new Set(gears('low', () => 1).map(({ tier }) => tier))).toEqual(new Set(['low']));
  });
});

describe('the pace of the pictures', () => {
  it('leaves a fast computer alone, on any screen, also on one that saves energy', () => {
    for (const screen of [30, 48, 50, 60, 75, 120, 144]) {
      const pace = new Pace(STEPS);
      expect(run(pace, { card: 5, screen }, 300).changes, `${screen} Hz`).toEqual([]);
    }
  });

  it('finds a fitting step within seconds and stays in time', () => {
    for (const measured of ['exactly', 'ready', 'nothing'] as const)
      for (const ahead of [false, true])
        for (const card of [26, 45, 80, 160]) {
          const machine = { card, ahead, measured };
          const name = JSON.stringify(machine);
          const pace = new Pace(STEPS);
          const { changes } = run(pace, machine, 6);
          expect(changes[0]!.at, name).toBeLessThan(6);
          // Now and then it tries more, for a moment, and ever more rarely.
          expect(run(pace, machine, 60).inTime, name).toBeGreaterThan(0.85);
          const later = run(pace, machine, 900);
          expect(later.inTime, name).toBeGreaterThan(0.98);
          expect(later.changes.length, name).toBeLessThan(16);
        }
  });

  it('goes straight to the last step when even that is too slow', () => {
    const pace = new Pace(STEPS);
    const { changes } = run(pace, { card: 4000 }, 60);
    expect(changes.map(({ gear }) => gear)).toEqual([STEPS.at(-1)]);
  });

  it('stays calm while another program disturbs the pictures', () => {
    for (const disturbed of [0.02, 0.05, 0.15, 0.4]) {
      const { changes } = run(new Pace(STEPS), { card: 6, disturbed }, 900);
      expect(changes.length, `${disturbed}`).toBeLessThan(8);
      for (const { gear } of changes) expect(gear.tier).toBe('high');
      const slow = run(new Pace(STEPS), { card: 45, ahead: true, disturbed }, 900);
      expect(slow.changes.length, `${disturbed}`).toBeLessThan(25);
    }
  });

  it('does not blame the picture for a slow server, but a slow card all the same', () => {
    const waiting = { card: 14, processor: { high: 13 }, server: 120 };
    expect(run(new Pace(STEPS), waiting, 300).changes).toEqual([]);
    const pace = new Pace(STEPS);
    run(pace, { card: 90, server: 120 }, 15);
    expect(cardTime({ card: 90 }, pace.gear)).toBeLessThan(18);
  });

  it('gives the picture back when a slower one did not help', () => {
    // Without an answer from the card it has to find out by trying.
    const saving = { card: 5, screen: 30, measured: 'nothing' } as const;
    const pace = new Pace(STEPS);
    expect(run(pace, saving, 300).changes.length).toBeLessThan(4);
    expect(pace.gear).toBe(STEPS[0]);
    // A scene that is really too heavy still gets help.
    const heavy = { ...saving, card: 100 };
    run(pace, heavy, 15);
    expect(cardTime(heavy, pace.gear)).toBeLessThan(34);

    const processor = new Pace(STEPS);
    run(processor, { card: 8, processor: { high: 30, standard: 30, low: 29 } }, 60);
    expect(processor.gear).toBe(STEPS[0]);
  });

  it('takes passes away, not only pixels, when the processor is the slow part', () => {
    const machine = { card: 8, processor: { high: 30, standard: 30, low: 14 } };
    const pace = new Pace(STEPS);
    const { changes } = run(pace, machine, 5);
    expect(changes.map(({ gear }) => label(gear))).toEqual(['low 1']);
    expect(run(pace, machine, 900).inTime).toBeGreaterThan(0.95);
  });

  it('comes back up within seconds after a slow moment, also on a 50 Hz screen', () => {
    for (const screen of [50, 60]) {
      const pace = new Pace(STEPS);
      run(pace, { card: 90, screen }, 6);
      expect(pace.gear.tier).toBe('low');
      run(pace, { card: 6, screen }, 25);
      expect(label(pace.gear), `${screen} Hz`).toBe('high 1');
    }
  });

  it('does not count a single hiccup or the first pictures after a pause', () => {
    const pace = new Pace(STEPS);
    for (let n = 0; n < 600; n++) expect(pace.picture(n % 30 === 0 ? 400 : 16.7)).toBe(false);
    for (let n = 0; n < 40; n++) {
      pace.rest();
      for (let k = 0; k < 4; k++) expect(pace.picture(400)).toBe(false);
    }
    expect(pace.gear).toBe(STEPS[0]);
  });

  it('begins with the best gear that fits the test picture', () => {
    for (const card of [5, 30, 40, 80, 4000, Infinity]) {
      const pace = new Pace(STEPS);
      pace.start(card);
      const fits = STEPS.find((gear) => cardTime({ card }, gear) <= 17) ?? STEPS.at(-1);
      expect(pace.gear, `${card} ms`).toBe(card < 34 ? STEPS[0] : fits);
    }
  });

  it('does not ask a computer that draws the best gear in time', () => {
    const pace = new Pace(STEPS);
    run(pace, { card: 6 }, 30);
    expect(pace.interval).toBe(Infinity);
    run(pace, { card: 45 }, 30);
    expect(pace.interval).toBeLessThan(1000);
  });

  it('draws as many pixels as before when the window changes', () => {
    const pace = new Pace(STEPS);
    pace.start(40);
    const { cost } = pace.gear;
    pace.resize(stepsFor(1280, 720));
    expect(label(pace.gear)).toBe('high 1');
    pace.resize(STEPS);
    expect(label(pace.gear)).toBe('high 1');
    pace.start(40);
    pace.resize(stepsFor(1920, 1080));
    expect(pace.gear.cost).toBeLessThanOrEqual(cost * 1.02);
    expect(pace.gear.cost).toBeGreaterThan(cost * 0.5);
  });

  it('keeps within its steps when the window shrinks during a try upwards', () => {
    const pace = new Pace(STEPS);
    pace.start(4000);
    while (!pace.picture(16.7)) pace.work(3, 1, 4);
    expect(pace.gear).toBe(STEPS.at(-2));
    pace.resize(stepsFor(320, 180));
    run(pace, { card: 4000 }, 60);
    expect(pace.gear.tier).toBe('low');
  });
});
