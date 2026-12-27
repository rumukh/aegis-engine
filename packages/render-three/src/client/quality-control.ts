import type { WebGLRenderer } from 'three';
import { cinematicSize } from '../presentation/pipeline.js';
import { QUALITY } from '../presentation/schema.js';
import type { QualityTier } from '../presentation/schema.js';
import { gears, Pace, QUICK_TEST } from './pace.js';
import { timePicture } from './time-picture.js';

/**
 * What a pixel costs in "low", without bloom and antialiasing. Measured in NULL MERIDIAN: 0.76 on a
 * software renderer, 0.71 to 0.84 on a GeForce RTX 4070 Ti SUPER.
 */
const LOW_COST = 0.75;
/** A gap this long is a pause or another tab, not a slow picture. */
const PAUSE_MS = 1500;
/** Draw test pictures behind the loading cover for so long, until one is quick enough. */
const TEST_MS = 500;

export interface QualityOptions {
  /** The quality the game asks for. */
  authored: QualityTier;
  /** With a cinematic pipeline, which counts its pixels itself and offers "high" and "photo". */
  pipeline: boolean;
  /** Let the page find out what this computer can draw in time. */
  automatic: boolean;
  /** The game brings graphics code of its own. */
  gameGraphics: boolean;
}

/**
 * Decides which quality gets drawn. First comes `?quality=` in the address, then the player's choice
 * in the menu, which is kept for the next visit, and then what this computer manages.
 */
export class QualityControl {
  readonly #options: QualityOptions;
  readonly #pace: Pace | undefined;
  #chosen: QualityTier | undefined;
  /** The display's time of the present frame, and when the script began with it. */
  #frameAt = 0;
  #beganAt = 0;
  /** The display's time of the last picture. */
  #pictureAt = 0;
  #timedAt = 0;
  #timing = false;
  #testingSince: number | undefined;
  /** The quickest test picture (ms). */
  #tested = Infinity;

  constructor(options: QualityOptions) {
    this.#options = options;
    if (!options.automatic) return;
    this.#pace = new Pace(this.#gears(1, 1));
    const asked = new URLSearchParams(globalThis.location?.search ?? '').get('quality');
    this.#chosen = asked === 'auto' ? undefined : (this.#tier(asked) ?? this.#tier(recall()));
  }

  /** Nobody has chosen a quality, so the pace of the pictures does. */
  get automatic(): boolean {
    return this.#pace !== undefined && this.#chosen === undefined;
  }

  get tier(): QualityTier {
    if (this.#chosen !== undefined) return this.#chosen;
    return this.#pace?.gear.tier ?? this.#options.authored;
  }

  /** Share of the resolution of the tier, per side. */
  get scale(): number {
    return this.automatic ? this.#pace!.gear.scale : 1;
  }

  /** Sound costs the graphics card nothing, so an automatic step down takes no voice away. */
  get soundTier(): QualityTier {
    return this.#chosen ?? this.#options.authored;
  }

  /** The player's choice in the menu: a tier or "auto". False if the menu has no such entry. */
  choose(value: string): boolean {
    const tier = this.#tier(value);
    if (tier === undefined && !(value === 'auto' && this.#pace !== undefined)) return false;
    this.#chosen = tier;
    this.#pace?.rest();
    if (this.#pace !== undefined) remember(tier);
    return true;
  }

  resize(width: number, height: number): void {
    this.#pace?.resize(this.#gears(width, height));
  }

  /**
   * Behind the loading cover, once all shaders are ready: time test pictures, to begin with a quality
   * that is fast enough. True while that needs another display frame.
   */
  trial(renderer: WebGLRenderer, draw: () => void): boolean {
    const now = performance.now();
    this.#testingSince ??= now;
    if (this.#timing) return true;
    if (this.#tested > QUICK_TEST && now - this.#testingSince < TEST_MS) {
      this.#time(renderer, draw, (card) => {
        this.#tested = Math.min(this.#tested, card);
      });
      return true;
    }
    this.#pace?.start(this.#tested);
    return false;
  }

  /** Every display frame begins with this, also one that draws nothing. */
  frame(time: number): void {
    this.#frameAt = time;
    this.#beganAt = performance.now();
  }

  /** Draw the picture of this frame. True when another quality has to be drawn from now on. */
  draw(renderer: WebGLRenderer, picture: () => void): boolean {
    const gap = this.#frameAt - this.#pictureAt;
    this.#pictureAt = this.#frameAt;
    if (!this.automatic) {
      picture();
      return false;
    }
    const pace = this.#pace!;
    if (this.#timing || performance.now() - this.#timedAt < pace.interval) picture();
    else {
      let script = 0;
      const drawAll = (): void => {
        picture();
        script = performance.now() - this.#beganAt;
      };
      this.#time(renderer, drawAll, (card, exact) =>
        // The card works while the script does. Leave some of its time to the browser's own drawing.
        pace.work(script, card, exact ? Math.max(script, card * 1.3) : script + card),
      );
    }
    if (gap <= PAUSE_MS) return pace.picture(gap);
    pace.rest();
    return false;
  }

  #time(
    renderer: WebGLRenderer,
    draw: () => void,
    report: (card: number, exact: boolean) => void,
  ): void {
    this.#timedAt = performance.now();
    this.#timing = true;
    timePicture(
      renderer.getContext() as WebGL2RenderingContext,
      { draw, foreign: this.#options.gameGraphics },
      (card, exact) => {
        this.#timing = false;
        report(card, exact);
      },
    );
  }

  #tier(value: string | null): QualityTier | undefined {
    if (value === 'low' || value === 'standard') return value;
    if (this.#options.pipeline && (value === 'high' || value === 'photo')) return value;
    return undefined;
  }

  #gears(width: number, height: number) {
    const ratio = globalThis.devicePixelRatio ?? 1;
    return gears(this.#options.authored, (tier) => {
      if (!this.#options.pipeline)
        return width * height * Math.min(ratio, QUALITY[tier].pixelRatio) ** 2;
      const size = cinematicSize(width, height, ratio, tier);
      return size.width * size.height * (tier === 'low' ? LOW_COST : 1);
    });
  }
}

const key = (): string => `aegis:quality:${globalThis.location.pathname}`;

function recall(): string | null {
  try {
    return globalThis.localStorage.getItem(key());
  } catch {
    return null;
  }
}

function remember(tier: QualityTier | undefined): void {
  try {
    if (tier === undefined) globalThis.localStorage.removeItem(key());
    else globalThis.localStorage.setItem(key(), tier);
  } catch {
    // Without storage the choice lasts for this visit.
  }
}
