import type { QualityTier } from '../presentation/schema.js';

/** One step of the automatic quality. */
export interface Gear {
  tier: QualityTier;
  /** Share of the resolution of that tier, per side. */
  scale: number;
  /** What a picture costs the graphics card, counted in pixels with all passes. */
  cost: number;
}

const TIERS = ['low', 'standard', 'high'] as const;
const SCALES = [1, 0.86, 0.74];
const SMALLEST = 0.62;

/**
 * The authored quality first, then ever cheaper steps, the last ones always in "low". `cost` is that of
 * a tier in full resolution. "Photo" is for screenshots and never automatic.
 */
export function gears(authored: QualityTier, cost: (tier: QualityTier) => number): Gear[] {
  const list: Gear[] = [];
  const best = TIERS.indexOf(authored === 'photo' ? 'high' : authored);
  for (const tier of TIERS.slice(0, best + 1).reverse())
    for (const scale of tier === 'low' ? [...SCALES, SMALLEST] : SCALES) {
      const next = cost(tier) * scale ** 2;
      const last = list.at(-1);
      // Small windows stay below the budget of several tiers. A step that saves nothing only flickers.
      if (last === undefined || next < last.cost * 0.95) list.push({ tier, scale, cost: next });
    }
  return list;
}

/** Milliseconds between two pictures, on average: in time up to this. A step down aims at it. */
const GOAL = 17;
/**
 * A test picture up to this (ms) is no reason to begin lower. The graphics card needs about half as
 * long again until it has left its power-saving state, and the answer comes a little late.
 */
export const QUICK_TEST = 34;
/** A screen with 48 or 50 pictures per second takes up to this long, but evenly. */
const SCREEN = 22.5;
/** Pictures come evenly as long as none takes so much longer than the quick ones. */
const EVEN = 1.3;
/** The script or the graphics card alone is quick enough when it needs less than this for a picture. */
const EARLY = 16;
/** A look at the pace takes about a second (ms), and at least a few pictures. */
const LOOK = 1000;
const FEW = 5;
/** One picture in so many may be a hiccup, which does not count. */
const HICCUP = 30;
/** Pictures that do not count after a change: the first ones prepare memory. */
const SETTLE = 4;
/** The browser is still busy for so long (ms) after loading. */
const START = 2000;
/** Before it tries a better gear, things must have gone well for so long (ms). */
const QUICK = 2000;
/** If that gear has been too much before, for so long, and twice as long after every further time. */
const WAIT = 8000;
const LONGEST = 240_000;

/**
 * Finds out how much this computer can draw in time. Pure logic: times go in, a gear comes out. It
 * goes down at once as far as needed, and comes back up in single careful steps.
 * Taken over from the game Divoká hlídka.
 */
export class Pace {
  #gears: readonly Gear[];
  #at = 0;
  readonly #gaps: number[] = [];
  #sum = 0;
  #skip = SETTLE;
  #start = START;
  /** The quickest picture of this look: the script's part, the graphics card's part and the whole. */
  #script = 0;
  #card = Infinity;
  #ready = Infinity;
  #late = 0;
  #well = 0;
  /** For every gear that has been too much: how long to wait before the next try. */
  readonly #waits: number[] = [];
  /** The last change was a try upwards, and it has not gone well for long enough yet. */
  #raised = false;
  /** The gear before the last step down and how it went, to see whether the step helped. */
  #before: { at: number; time: number; work: number } | undefined;
  /** Nothing shortens this time between pictures. */
  #floor = 0;

  constructor(list: readonly Gear[]) {
    this.#gears = list;
  }

  get gear(): Gear {
    return this.#gears[this.#at]!;
  }

  /** The window has another size. The card can still draw as many pixels as before. */
  resize(list: readonly Gear[]): void {
    const { cost } = this.gear;
    const same = list.findIndex((gear) => gear.cost <= cost * 1.02);
    this.#at = this.#at === 0 ? 0 : same < 0 ? list.length - 1 : same;
    this.#gears = list;
    this.#waits.length = 0;
    this.#raised = false;
    this.#before = undefined;
    this.rest();
  }

  /** The graphics card took so long for a test picture in the present gear. Begin with one that fits. */
  start(card: number): void {
    this.#script = 0;
    this.#card = card;
    if (card > QUICK_TEST) this.#at = this.#fitting(card);
    this.rest();
  }

  /**
   * How often it wants to hear what a picture takes (ms). That is not quite free, so a computer that
   * draws the best gear in time is not asked at all.
   */
  get interval(): number {
    if (this.#late > 0) return 50;
    return this.#at > 0 ? 500 : Infinity;
  }

  /** Forget the look that has just begun, after a pause. */
  rest(): void {
    this.#forget();
    this.#skip = SETTLE;
  }

  /**
   * What the script and the graphics card took for a picture, and after how long it was ready (ms).
   * Other programs can delay a sample but never shorten it, so the quickest one of a look counts.
   */
  work(script: number, card: number, ready: number): void {
    if (this.#skip > 0 || ready >= this.#ready) return;
    this.#script = script;
    this.#card = card;
    this.#ready = ready;
  }

  /** The time since the last picture. True when the gear has changed. */
  picture(gap: number): boolean {
    if (this.#skip > 0 || this.#start > 0) {
      this.#skip--;
      this.#start -= gap;
      return false;
    }
    this.#gaps.push(gap);
    this.#sum += gap;
    const count = this.#gaps.length;
    if (count < FEW || this.#sum < LOOK) return false;
    const sorted = this.#gaps.sort((a, b) => a - b);
    const most = sorted.slice(0, count - Math.floor(count / HICCUP));
    const time = most.reduce((sum, value) => sum + value, 0) / most.length;
    const even = most.at(-1)! < sorted[Math.floor(count / 10)]! * EVEN;
    const next = this.#judge(time, time <= GOAL || (even && time <= SCREEN));
    this.#forget();
    if (next === this.#at) return false;
    if (next > this.#at) {
      const last = this.#waits[this.#at];
      this.#waits[this.#at] = last === undefined ? WAIT : Math.min(LONGEST, last * 2);
    }
    this.#at = next;
    this.#skip = SETTLE;
    return true;
  }

  #forget(): void {
    this.#gaps.length = 0;
    this.#sum = 0;
    this.#script = 0;
    this.#card = Infinity;
    this.#ready = Infinity;
  }

  /**
   * Whether drawing is not the reason for late pictures: this one was ready before the next was due,
   * or both parts are quick enough and it was ready long before the next one came. Then the pictures
   * wait for another program, for the game's server or for a screen that saves energy.
   */
  #innocent(time: number): boolean {
    const quick = Math.max(this.#script, this.#card) < EARLY;
    return this.#ready < EARLY || (quick && this.#ready < time - GOAL);
  }

  #judge(time: number, inTime: boolean): number {
    const at = this.#at;
    if (inTime || this.#innocent(time)) {
      this.#late = 0;
      this.#before = undefined;
      this.#well += this.#sum;
      if (this.#well >= (this.#waits[at] ?? WAIT)) {
        this.#raised = false;
        this.#floor = 0;
      }
      if (at === 0) return at;
      // The samples may be too long, so once in a while it tries even what should not fit.
      const fits = this.#expect(at - 1, time) <= GOAL;
      if (this.#well < (fits ? (this.#waits[at - 1] ?? QUICK) : LONGEST)) return at;
      this.#well = 0;
      this.#raised = true;
      return at - 1;
    }
    this.#well = 0;
    if (time <= this.#floor) return at;
    // It may be a passing moment, so look twice.
    if (++this.#late < 2) return at;
    this.#late = 0;
    if (this.#raised) {
      this.#raised = false;
      return at + 1;
    }
    const before = this.#before;
    const work = this.#script + Math.min(this.#card, time);
    if (time <= SCREEN) {
      // For a small delay one step is enough. If it was not, the graphics card is not the reason.
      if (before !== undefined && before.time <= SCREEN) return this.#giveBack(time);
    } else if (
      Math.max(this.#script, this.#card) >= EARLY &&
      (this.#script > this.#card || (before !== undefined && work > before.work * 0.9))
    ) {
      // Fewer pixels do not help the processor. Fewer passes might, and only "low" leaves some out.
      if (this.gear.tier === 'low') return this.#giveBack(time);
      this.#before ??= { at, time, work };
      return this.#gears.findIndex(({ tier }) => tier === 'low');
    }
    if (at === this.#gears.length - 1) return at;
    this.#before = { at, time, work };
    return time <= SCREEN ? at + 1 : this.#fitting(time);
  }

  /** Less work did not help, so at least keep the picture, and accept this time between pictures. */
  #giveBack(time: number): number {
    const at = this.#before?.at ?? this.#at;
    this.#before = undefined;
    this.#floor = time * 1.25;
    return at;
  }

  /** The time between pictures that another gear should reach. */
  #expect(index: number, time: number): number {
    // The card may have had two pictures to finish, so it never needs longer than the pace. And it
    // works on one picture while the script prepares the next, so only the slower of them counts.
    const card = (Math.min(this.#card, time) * this.#gears[index]!.cost) / this.gear.cost;
    return Math.max(this.#script, card);
  }

  /** The best cheaper gear that should be in time, or the last one. */
  #fitting(time: number): number {
    for (let index = this.#at + 1; index < this.#gears.length; index++)
      if (this.#expect(index, time) <= GOAL) return index;
    return this.#gears.length - 1;
  }
}
