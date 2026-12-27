import { Vector3, WebGLRenderer } from 'three';
import { DiagnosticError } from '@aegis/core';
import type { GameMode, World } from '@aegis/core';
import { createRenderAdapter } from '../adapters/index.js';
import type { RenderAdapter } from '../adapter.js';
import type { GraphicsLoader } from '../graphics.js';
import type { EventLine } from '../protocol.js';
import type { GamepadSample } from '../gamepad.js';
import { loadPresentationAssets } from '../presentation/assets.js';
import type { PresentationAssets } from '../presentation/assets.js';
import { QUALITY } from '../presentation/schema.js';
import { CinematicPipeline, cinematicSize } from '../presentation/pipeline.js';
import { renderAdapter } from '../render.js';
import { validatePresentationWorld } from '../presentation/world.js';
import type { EventContracts } from '@aegis/harness';
import type { ResolvedPresentation } from '../presentation/schema.js';
import { createAudio } from './audio.js';
import type { AudioController } from './audio.js';
import { createHud } from './hud.js';
import type { Hud } from './hud.js';
import type { SessionCommand } from './input.js';
import type { InputCaptureState } from './input.js';
import type { FrameInputStatus } from '../frame-clients.js';
import { createInputFeedback } from './input-feedback.js';
import { gamepadStatus } from './gamepad-cursor.js';
import { createLossEnding } from './loss-ending.js';
import type { LossEnding } from './loss-ending.js';
import { EndingScene } from '../presentation/ending-scene.js';
import { createWinEnding } from './win-ending.js';
import type { WinEnding } from './win-ending.js';
import { WorldDisplay } from './world-display.js';
import { GraphicsAdapter } from './graphics-adapter.js';
import { QualityControl } from './quality-control.js';
import { ShaderPreparation } from './shader-preparation.js';
import { reveal } from '../presentation/reveal.js';

export interface PresentationHostOptions {
  canvas: HTMLCanvasElement;
  mode: GameMode;
  presentation?: ResolvedPresentation;
  loadGraphics?: GraphicsLoader;
  objective?: string;
  tickRate?: number;
  /** Build all shaders before the first picture. Default true. */
  prepareShaders?: boolean;
  /** Lower the quality when pictures come too slowly. Default false. */
  automaticQuality?: boolean;
  onCommand(command: SessionCommand): void;
  onGameplayBlocked?(blocked: boolean): void;
}

/** Shared browser-only lifecycle; neither transport gives this host the simulation's world. */
export class PresentationHost {
  readonly #inputFeedback = createInputFeedback();
  readonly #showController = gamepadStatus();
  readonly renderer: WebGLRenderer;
  readonly hud: Hud;
  readonly ready: Promise<void>;
  readonly #preload: Promise<void>;
  readonly #options: PresentationHostOptions;
  readonly #abort = new AbortController();
  readonly #listeners: (() => void)[] = [];
  #adapter: RenderAdapter | undefined;
  #graphics: GraphicsAdapter | undefined;
  #assets: PresentationAssets | undefined;
  #audio: AudioController | undefined;
  #audioStart: Promise<void> | undefined;
  #buttonDown = false;
  #pipeline: CinematicPipeline | undefined;
  #shaders!: ShaderPreparation;
  #ending: LossEnding | undefined;
  #winEnding: WinEnding | undefined;
  readonly #displays: WorldDisplay[] = [];
  #tick = 0;
  #paused = false;
  #endingResetPending = false;
  #endingOutcome: 'win' | 'lose' | undefined;
  #endingHistorical = false;
  #hydrating = false;
  #width = 1;
  #height = 1;
  readonly #quality: QualityControl;
  #qualityPending = false;
  #motionPreference: MediaQueryList | undefined;
  #generation = 0;
  #hydrated = false;
  #historyThrough = -1;
  #events: EventLine[] = [];
  #disposed = false;
  #ready = false;
  #mounted = false;
  #needsDraw = true;
  #error: string | undefined;
  #resolveReady!: () => void;
  #rejectReady!: (error: unknown) => void;

  constructor(options: PresentationHostOptions) {
    this.#options = options;
    this.ready = new Promise<void>((resolve, reject) => {
      this.#resolveReady = resolve;
      this.#rejectReady = reject;
    });
    void this.ready.catch(() => {
      /* The same failure is rendered and logged by fail(). */
    });
    this.#quality = new QualityControl({
      authored: options.presentation?.manifest.quality ?? 'standard',
      pipeline: options.presentation?.manifest.pipeline !== undefined,
      automatic: options.automaticQuality === true,
      gameGraphics: options.loadGraphics !== undefined,
    });
    this.hud = createHud(document, {
      ...(options.objective === undefined ? {} : { objective: options.objective }),
      ...(options.presentation?.manifest.hud === undefined
        ? {}
        : { spec: options.presentation.manifest.hud }),
      onOutcome: (outcome) => {
        if (this.#ending === undefined && this.#winEnding === undefined) return;
        if (outcome === undefined) {
          this.#endingResetPending = true;
          this.#endingOutcome = undefined;
        } else if (this.#endingResetPending) {
          this.#endingOutcome = outcome;
          this.#endingHistorical = this.#hydrating;
        } else {
          this.#ending?.outcome(outcome);
          this.#winEnding?.outcome(outcome, this.#hydrating);
        }
      },
    });
    this.hud.setLoading('loading', 'Preparing presentation');
    try {
      this.renderer = new WebGLRenderer({ canvas: options.canvas, antialias: true });
      this.#shaders = new ShaderPreparation(this.renderer, (built, total) =>
        this.hud.setLoading('loading', `Preparing graphics ${built}/${total}`),
      );
      this.renderer.setPixelRatio(this.#pixelRatio);
    } catch (error) {
      this.hud.setLoading(
        'error',
        `WebGL is unavailable: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
    this.#controls();
    const loss = options.presentation?.manifest.ui?.lossEnding;
    if (loss !== undefined) {
      if (options.onGameplayBlocked === undefined)
        throw new Error(
          '[aegis:ending] Loss presentation requires a gameplay input blocking callback.',
        );
      this.#ending = createLossEnding({
        spec: loss,
        canvas: options.canvas,
        onGameplayBlocked: options.onGameplayBlocked,
        onRestart: () => options.onCommand('restart'),
      });
    }
    if (
      options.presentation?.manifest.ui?.winEnding !== undefined &&
      options.onGameplayBlocked === undefined
    )
      throw new Error(
        '[aegis:ending] Win presentation requires a gameplay input blocking callback.',
      );
    if (options.presentation === undefined && options.loadGraphics === undefined) {
      this.#adapter = createRenderAdapter(options.mode);
      this.#applyMotionPreference();
      this.#ready = true;
      this.#preload = Promise.resolve();
    } else {
      this.#preload = this.#load(
        options.presentation ?? { manifest: { aegis: 'presentation/1' }, baseUrl: './' },
      );
      void this.#preload.catch((error: unknown) => {
        if (!this.#disposed) this.fail(error);
      });
    }
  }

  get adapter(): RenderAdapter {
    if (this.#adapter === undefined)
      throw new Error(
        '[aegis:render-three] presentation is not ready; await ready before mounting.',
      );
    return this.#adapter;
  }

  start(onReady: () => void): void {
    const start = (): void => {
      if (this.#disposed) return;
      try {
        onReady();
      } catch (error) {
        this.fail(error);
      }
    };
    if (this.#ready) start();
    else
      void this.#preload.then(start, () => {
        /* The readiness failure is already surfaced. */
      });
  }

  async #load(config: ResolvedPresentation): Promise<void> {
    this.#assets = await loadPresentationAssets(config, {
      signal: this.#abort.signal,
      onProgress: (loaded, total) =>
        this.hud.setLoading('loading', `Loading assets ${loaded}/${total}`),
    });
    if (this.#disposed) {
      this.#assets.dispose();
      return;
    }
    if (this.#options.loadGraphics !== undefined) {
      const graphics = await GraphicsAdapter.load(
        this.#options.loadGraphics,
        {
          mode: this.#options.mode,
          renderer: this.renderer,
          assets: this.#assets,
          signal: this.#abort.signal,
          quality: this.#quality.tier,
          reducedMotion: this.#motionPreference?.matches ?? false,
        },
        config.manifest,
      );
      if (this.#disposed) {
        graphics.dispose();
        return;
      }
      this.#graphics = graphics;
      this.#adapter = graphics;
      graphics.presentation?.setQuality(this.#quality.tier);
    } else {
      this.#adapter = createRenderAdapter(this.#options.mode, {
        deferHiddenLevel: true,
        presentation: {
          manifest: config.manifest,
          assets: this.#assets,
          quality: this.#quality.tier,
        },
      });
    }
    for (const spec of config.manifest.ui?.displays ?? [])
      this.#displays.push(new WorldDisplay(spec));
    const win = config.manifest.ui?.winEnding;
    if (win !== undefined) {
      const view = new EndingScene(this.#assets, win, this.#quality.tier);
      try {
        this.#winEnding = createWinEnding({
          spec: win,
          view,
          canvas: this.#options.canvas,
          onGameplayBlocked: this.#options.onGameplayBlocked!,
          onRestart: () => this.#options.onCommand('restart'),
          onMute: () => this.#toggleMute(),
          onCue: (event) =>
            this.#audio?.consume([{ type: event, tick: this.#tick }], this.#generation, this.#tick),
        });
        view.resize(this.#width, this.#height);
      } catch (error) {
        view.dispose();
        throw error;
      }
    }
    if (config.manifest.pipeline !== undefined)
      this.#pipeline = new CinematicPipeline(
        this.renderer,
        this.#adapter,
        config.manifest,
        this.#assets,
        this.#quality.tier,
      );
    this.#applyMotionPreference();
    const assets = this.#assets;
    const adapter = this.#adapter;
    const direction = new Vector3();
    const position = new Vector3();
    const up = new Vector3();
    const state = adapter.presentation?.state ?? this.#graphics?.audioState;
    this.#audio = createAudio({
      ...(config.manifest.audio === undefined ? {} : { spec: config.manifest.audio }),
      readBuffer: (id) => assets.audio(id),
      quality: this.#quality.soundTier,
      onState: (state) => {
        this.hud.setAudio(state);
        this.#winEnding?.setAudio(state);
        if (state.error !== undefined) this.#ending?.reportError(`Audio: ${state.error}`);
      },
      onCaption: (caption, tick) => this.hud.setCaption(caption, tick),
      ...(state === undefined
        ? {}
        : {
            spatial: {
              listener: () => {
                adapter.camera.getWorldPosition(position);
                adapter.camera.getWorldDirection(direction);
                up.set(0, 1, 0).transformDirection(adapter.camera.matrixWorld);
                return {
                  position: position.toArray(),
                  forward: direction.toArray(),
                  up: up.toArray(),
                };
              },
              position: (entity: string) => state.position(entity),
              ...(adapter.audioOccluded === undefined
                ? {}
                : { occluded: adapter.audioOccluded.bind(adapter) }),
              matches: (condition: import('../presentation/schema.js').StateCondition) =>
                state.matches(condition),
            },
          }),
    });
    this.hud.setAudio(this.#audio.state());
    this.#winEnding?.setAudio(this.#audio.state());
    this.#ready = true;
  }

  #listen(target: EventTarget, name: string, listener: EventListener): void {
    target.addEventListener(name, listener);
    this.#listeners.push(() => target.removeEventListener(name, listener));
  }

  #controls(): void {
    if (typeof globalThis.matchMedia === 'function') {
      this.#motionPreference = globalThis.matchMedia('(prefers-reduced-motion: reduce)');
      this.#listen(this.#motionPreference, 'change', () => this.#applyMotionPreference());
    }
    const button = (id: string, click: () => void): void => {
      const element = document.getElementById(id);
      if (element !== null) this.#listen(element, 'click', click);
    };
    button('action-pause', () => this.#options.onCommand('pause'));
    button('action-restart', () => this.#options.onCommand('restart'));
    button('action-retry', () => globalThis.location.reload());
    button('action-mute', () => this.#toggleMute());
    const focus = document.getElementById('action-focus');
    if (focus !== null)
      this.#listen(focus, 'click', () => {
        const active = focus.getAttribute('aria-pressed') !== 'true';
        this.#adapter?.setPlayerFocus?.(active);
        focus.setAttribute('aria-pressed', String(active));
      });
    const quality = document.getElementById('quality');
    if (typeof HTMLSelectElement !== 'undefined' && quality instanceof HTMLSelectElement) {
      quality.value = this.#quality.automatic ? 'auto' : this.#quality.tier;
      this.#listen(quality, 'change', () => {
        if (!this.#quality.choose(quality.value)) return;
        this.#audio?.setQuality(this.#quality.soundTier);
        this.#changeQuality();
        try {
          this.#applyQuality();
        } catch {
          // The next frame tries again, and there a failing resize hook stops the page.
        }
      });
    }
    const debug = document.getElementById('collision-debug');
    if (typeof HTMLInputElement !== 'undefined' && debug instanceof HTMLInputElement)
      this.#listen(debug, 'change', () => {
        this.#adapter?.presentation?.setDebugGeometry(debug.checked);
        this.#needsDraw = true;
      });
    const unlock = (event: Event): void => {
      if (event.isTrusted && this.#audio?.state().status === 'locked') this.#startAudio();
    };
    this.#listen(this.#options.canvas, 'pointerdown', unlock);
    this.#listen(globalThis, 'keydown', unlock);
  }

  get #pixelRatio(): number {
    // The cinematic pipeline counts the device's pixels itself.
    if (this.#options.presentation?.manifest.pipeline !== undefined) return 1;
    const { tier, scale } = this.#quality;
    return Math.min(globalThis.devicePixelRatio ?? 1, QUALITY[tier].pixelRatio) * scale;
  }

  /** With the next frame. */
  #changeQuality(): void {
    this.#qualityPending = true;
    this.#needsDraw = true;
  }

  #startAudio(): void {
    const attempt = this.#audio?.unlock();
    // A second gesture joins a pending attempt. Report its failure once.
    if (attempt === undefined || attempt === this.#audioStart) return;
    this.#audioStart = attempt;
    void attempt.catch((error: unknown) => this.audioFailure(error));
  }

  #toggleMute(): void {
    if (this.#audio === undefined) return;
    if (['locked', 'error'].includes(this.#audio.state().status)) this.#startAudio();
    else this.#audio.setMuted(!this.#audio.state().muted);
  }

  #audioPaused(): boolean {
    const ending = this.#winEnding?.state();
    return (
      this.#error !== undefined ||
      this.#paused ||
      (ending?.active === true && (ending.paused || ending.phase !== 'playing' || document.hidden))
    );
  }

  resize(width: number, height: number): void {
    // A hidden window can be without a size. It gets another call when it has one again.
    if (!(width > 0 && height > 0)) return;
    this.#width = width;
    this.#height = height;
    this.#quality.resize(width, height);
    this.#applyQuality();
  }

  /** Tell everything that draws about the quality and the size of the window. */
  #applyQuality(): void {
    this.#needsDraw = true;
    const width = this.#width;
    const height = this.#height;
    const { tier, scale } = this.#quality;
    this.#adapter?.presentation?.setQuality(tier);
    this.#winEnding?.view.setQuality(tier);
    if (this.#pipeline === undefined) {
      this.renderer.setPixelRatio(this.#pixelRatio);
      this.renderer.setSize(width, height, false);
    } else {
      this.#pipeline.setQuality(tier);
      const size = cinematicSize(width, height, globalThis.devicePixelRatio ?? 1, tier);
      const pixels = [size.width, size.height].map((side) => Math.max(1, Math.round(side * scale)));
      this.renderer.setSize(pixels[0]!, pixels[1]!, false);
      this.#pipeline.resize(pixels[0]!, pixels[1]!);
    }
    this.#adapter?.resize(width, height);
    this.#winEnding?.view.resize(width, height);
    this.#qualityPending = false;
  }

  /** Every display frame begins with this, also one that draws nothing. */
  beginFrame(time: number): void {
    this.#quality.frame(time);
  }

  /** A submitted cinematic world is tick-sampled; the separate ending has a wall clock. */
  get canReuseWorldFrame(): boolean {
    return (
      this.#graphics === undefined &&
      this.#pipeline !== undefined &&
      !this.#needsDraw &&
      !this.#winEnding?.state().active &&
      !this.#endingResetPending &&
      !this.#adapter?.presentation?.hasFrameEffects &&
      this.#events.length === 0
    );
  }

  /**
   * Draw the current state. False while the loading cover is still up, because the shaders of the
   * first picture are being built: the game must not go on without its player.
   */
  render(): boolean {
    this.#audio?.setPaused(this.#audioPaused());
    this.#winEnding?.advance(performance.now(), this.#paused);
    this.#audio?.setPaused(this.#audioPaused());
    const view = this.#winEnding?.state().active ? this.#winEnding.view : this.adapter;
    if (view !== this.adapter) this.#lightEnding();
    const draw = (): void => {
      if (this.#pipeline === undefined) renderAdapter(this.renderer, view);
      else this.#pipeline.render(view);
    };
    const frame = (): void => {
      if (this.#qualityPending) this.#applyQuality();
      if (this.#graphics !== undefined && view === this.adapter) this.#graphics.render(draw);
      else draw();
    };
    if (this.#mounted || this.#options.prepareShaders === false) {
      if (this.#quality.draw(this.renderer, frame)) this.#changeQuality();
    } else {
      const rehearse = {
        draw: () => this.#rehearse(),
        hidden: this.#graphics !== undefined,
        ...(this.#quality.automatic ? { trial: (draw: () => void) => this.#try(draw) } : {}),
      };
      if (!this.#shaders.draw(frame, this.#graphics?.drawsItself ? undefined : rehearse)) {
        this.#graphics?.hold();
        return false;
      }
    }
    this.#needsDraw = this.#qualityPending;
    this.mounted();
    return true;
  }

  /** Time test pictures behind the loading cover. True while that needs another display frame. */
  #try(draw: () => void): boolean {
    if (this.#quality.trial(this.renderer, draw)) return true;
    this.#changeQuality();
    return false;
  }

  #lightEnding(): void {
    const ending = this.#winEnding?.view.scene;
    if (ending === undefined) return;
    ending.environment = this.adapter.scene.environment;
    ending.environmentIntensity = this.adapter.scene.environmentIntensity;
  }

  #rehearse(): void {
    const draw = (view: Pick<RenderAdapter, 'scene' | 'camera' | 'foreground'>): void => {
      if (this.#pipeline === undefined) renderAdapter(this.renderer, view);
      else this.#pipeline.rehearse(view);
    };
    const ending = this.#winEnding?.view;
    if (ending !== undefined) {
      this.#lightEnding();
      const restore = reveal(ending.scene);
      try {
        draw(ending);
      } finally {
        restore();
      }
    }
    const runtime = this.adapter.presentation;
    if (runtime === undefined) draw(this.adapter);
    else runtime.rehearse(() => draw(this.adapter));
  }

  captureInput(state: InputCaptureState): void {
    this.#inputFeedback.capture(state);
  }
  /** Every polled controller sample, also while paused. */
  controller(sample: GamepadSample): void {
    this.#showController(sample);
    const pressed = sample.buttonDown && !this.#buttonDown;
    this.#buttonDown = sample.buttonDown;
    // Polling is what makes the browser count the press as a gesture; it sends no event for it.
    // Where it does not count (Safari), asking for sound would only fail.
    if (
      pressed &&
      this.#audio?.state().status === 'locked' &&
      globalThis.navigator?.userActivation?.hasBeenActive !== false
    )
      this.#startAudio();
  }
  inputStatus(state: FrameInputStatus): void {
    this.#inputFeedback.transport(state);
  }

  #applyMotionPreference(): void {
    this.#needsDraw = true;
    this.#adapter?.presentation?.setReducedMotion(this.#motionPreference?.matches ?? false);
    this.#ending?.setReducedMotion(this.#motionPreference?.matches ?? false);
    this.#winEnding?.setReducedMotion(this.#motionPreference?.matches ?? false);
  }

  receive(events: readonly EventLine[], generation = this.#generation): void {
    if (generation < this.#generation) return;
    if (generation !== this.#generation) this.reset(generation);
    const fresh = events.filter(
      (event) => event.sequence === undefined || event.sequence > this.#historyThrough,
    );
    this.#events.push(...fresh);
    this.hud.pushEvents(fresh);
  }

  hydrate(events: readonly EventLine[], generation: number, tick: number): void {
    if (generation < this.#generation) return;
    if (generation !== this.#generation) this.reset(generation);
    if (this.#hydrated) return;
    const runtime = this.adapter.presentation;
    if (runtime === undefined && this.#graphics === undefined)
      throw new Error('[aegis] Cannot hydrate event history without a presentation runtime.');
    runtime?.hydrate({
      tick,
      generation,
      events,
      paused: false,
      tickRate: this.#options.tickRate ?? 60,
    });
    this.#graphics?.hydrate(events);
    this.#historyThrough = events.length - 1;
    this.#events = this.#events.filter(
      (event) => event.sequence === undefined || event.sequence > this.#historyThrough,
    );
    this.hud.reset();
    this.#hydrating = true;
    try {
      this.hud.pushEvents(events);
    } finally {
      this.#hydrating = false;
    }
    this.hud.pushEvents(this.#events);
    this.#hydrated = true;
  }

  reset(generation = this.#generation + 1): void {
    this.#needsDraw = true;
    this.#generation = generation;
    this.#hydrated = false;
    this.#historyThrough = -1;
    this.#events.length = 0;
    this.hud.reset();
    this.#adapter?.resetPresentation?.();
    this.#audio?.reset(generation);
  }

  present(tick: number, paused: boolean): void {
    this.#tick = tick;
    this.#paused = paused;
    if (this.#endingResetPending) {
      this.#endingResetPending = false;
      this.#ending?.outcome(undefined);
      this.#winEnding?.outcome(undefined);
      if (this.#endingOutcome !== undefined) {
        this.#ending?.outcome(this.#endingOutcome);
        this.#winEnding?.outcome(this.#endingOutcome, this.#endingHistorical);
      }
      this.#endingOutcome = undefined;
      this.#endingHistorical = false;
    }
    const events = this.#events;
    this.#events = [];
    const frame = {
      tick,
      paused,
      generation: this.#generation,
      tickRate: this.#options.tickRate ?? 60,
      events,
    };
    this.#adapter?.present?.(frame);
    const runtime = this.#adapter?.presentation;
    if (runtime !== undefined) for (const display of this.#displays) display.sync(runtime);
    this.#graphics?.frame(frame, this.#quality.tier, this.#motionPreference?.matches ?? false);
    this.#audio?.setPaused(this.#audioPaused());
    this.#audio?.sync();
    this.#audio?.consume(events, this.#generation, tick);
  }

  /** The first picture is drawn. */
  mounted(): void {
    if (this.#mounted) return;
    this.#mounted = true;
    this.#shaders.shown();
    this.hud.setLoading('ready', '');
    this.#resolveReady();
  }

  validateWorld(world: World, events?: EventContracts): void {
    if (this.#options.presentation === undefined) return;
    const result = validatePresentationWorld(this.#options.presentation.manifest, world, events);
    if (!result.ok) throw new DiagnosticError(result.diagnostics);
  }

  connection(error?: unknown): void {
    if (this.#error !== undefined) return;
    if (error === undefined && !this.#mounted) return;
    if (error !== undefined) {
      this.#ending?.reportError(
        `Connection interrupted: ${error instanceof Error ? error.message : String(error)}. Retrying.`,
      );
      this.#winEnding?.reportError(
        `Connection interrupted: ${error instanceof Error ? error.message : String(error)}. Retrying.`,
      );
    }
    this.hud.setLoading(
      error === undefined ? 'ready' : 'reconnecting',
      error === undefined
        ? ''
        : `Connection interrupted: ${error instanceof Error ? error.message : String(error)}. Retrying.`,
    );
  }

  audioFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.#ending?.reportError(`Audio: ${message}`);
    this.#winEnding?.reportError(`Audio: ${message}`);
    this.hud.setAudio({
      status: 'error',
      muted: this.#audio?.state().muted ?? false,
      error: message,
    });
    console.error('[aegis:audio]', error);
  }

  fail(error: unknown): void {
    this.#error =
      error instanceof DiagnosticError
        ? error.diagnostics
            .map(
              (diagnostic) =>
                `${diagnostic.code}: ${diagnostic.message}${diagnostic.location?.path === undefined ? '' : `\n${diagnostic.location.path}`}${diagnostic.fix === undefined ? '' : `\n${diagnostic.fix}`}`,
            )
            .join('\n\n')
        : error instanceof Error
          ? error.message
          : String(error);
    this.hud.setLoading('error', this.#error);
    this.#ending?.reportError(this.#error);
    this.#winEnding?.reportError(this.#error);
    console.error('[aegis:presentation]', error);
    this.#audio?.setPaused(true);
    this.#rejectReady(error);
  }

  stats(): object {
    return {
      status: this.#disposed
        ? 'disposed'
        : this.#error !== undefined
          ? 'error'
          : this.#mounted
            ? 'ready'
            : 'loading',
      ...(this.#error === undefined ? {} : { error: this.#error }),
      quality: this.#quality.tier,
      automaticQuality: this.#quality.automatic,
      resolutionScale: this.#quality.scale,
      generation: this.#generation,
      assets: this.#assets?.stats(),
      ...(this.#graphics === undefined ? {} : { graphics: this.#graphics.stats() }),
      render: this.#adapter?.presentation?.stats(),
      audio: this.#audio?.state(),
      input: this.#inputFeedback.state(),
      ...(this.#ending === undefined ? {} : { ending: this.#ending.state() }),
      ...(this.#winEnding === undefined ? {} : { winEnding: this.#winEnding.state() }),
      pipeline: this.#pipeline?.stats(),
      shaders: this.#shaders.stats(),
    };
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (!this.#mounted)
      this.#rejectReady(new Error('[aegis:presentation] disposed before the first frame mounted.'));
    const errors: unknown[] = [];
    const releases = [
      () => this.#abort.abort(),
      ...this.#listeners,
      () => this.#audio?.dispose(),
      () => this.#ending?.dispose(),
      () => this.#winEnding?.dispose(),
      ...this.#displays.map((display) => () => display.dispose()),
      () => this.#pipeline?.dispose(),
      () => this.#adapter?.dispose(),
      () => this.#assets?.dispose(),
      () => this.renderer.dispose(),
      () => this.renderer.forceContextLoss(),
    ];
    for (const release of releases) {
      try {
        release();
      } catch (error) {
        errors.push(error);
      }
    }
    this.#listeners.length = 0;
    this.#events.length = 0;
    if (errors.length > 0) throw new AggregateError(errors, 'Presentation disposal failed.');
  }
}
