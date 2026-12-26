import { Camera, PerspectiveCamera, Scene } from 'three';
import { DiagnosticError } from '@aegis/core';
import type { GameMode, World } from '@aegis/core';
import { aspectOf } from '../adapter.js';
import type { PickedPoint, RenderAdapter } from '../adapter.js';
import { createRenderAdapter } from '../adapters/index.js';
import type { GameGraphics, GraphicsContext, GraphicsLoader, GraphicsWorld } from '../graphics.js';
import { MAX_CATCHUP_SECONDS, systemClock } from '../loop.js';
import type { PresentationAssets } from '../presentation/assets.js';
import { RenderCode, renderDiagnostic } from '../presentation/diagnostics.js';
import type { PresentationFrame } from '../presentation/runtime.js';
import type { PresentationManifest, QualityTier } from '../presentation/schema.js';
import { PresentationState } from '../presentation/state.js';
import type { EventLine } from '../protocol.js';

function graphicsError(stage: string, error: unknown): DiagnosticError {
  if (error instanceof DiagnosticError) return error;
  const failure = new DiagnosticError([
    renderDiagnostic(
      RenderCode.Graphics,
      `graphics.${stage}`,
      `Game graphics ${stage} failed: ${error instanceof Error ? error.message : String(error)}`,
      stage === 'shader'
        ? 'Check the vertex and fragment source and the types of their shared varyings.'
        : 'Check the graphics module default export and its Three.js lifecycle hooks.',
    ),
  ]);
  failure.cause = error;
  return failure;
}

function invoke<T>(stage: keyof GameGraphics, callback: () => T): T {
  try {
    const result = callback();
    if (result instanceof Promise) {
      void result.catch((error: unknown) => console.error('[aegis:graphics]', error));
      throw new Error('Frame hooks must run synchronously. Await startup work in the factory.');
    }
    return result;
  } catch (error) {
    throw graphicsError(stage, error);
  }
}

function readMirror(world: World): GraphicsWorld {
  return Object.freeze({
    get tick() {
      return world.tick;
    },
    get entityCount() {
      return world.entityCount;
    },
    query: world.query,
    isAlive: world.isAlive,
    has: world.has,
    get: world.get,
    getOrThrow: world.getOrThrow,
    getResource: world.getResource,
  });
}

function validateGraphics(
  graphics: GameGraphics,
  manifest: PresentationManifest,
  usesMode: boolean,
): void {
  if (!(graphics?.view?.scene instanceof Scene) || !(graphics.view.camera instanceof Camera))
    throw new Error('Return { view: { scene, camera } } using the shared "three" import.');
  const foreground = graphics.view.foreground;
  if (
    foreground !== undefined &&
    (!(foreground?.scene instanceof Scene) || !(foreground.camera instanceof Camera))
  )
    throw new Error('Supply a Three.js scene and camera for the foreground pass.');
  for (const hook of [
    'mount',
    'sync',
    'frame',
    'render',
    'resize',
    'pick',
    'audioOccluded',
    'reset',
    'dispose',
  ] as const)
    if (graphics[hook] !== undefined && typeof graphics[hook] !== 'function')
      throw new Error(`Expected "${hook}" to be a function.`);
  if (usesMode) return;
  const field = (
    ['entities', 'objects', 'effects', 'surfaces', 'environment', 'camera', 'legacy'] as const
  ).find((key) => manifest[key] !== undefined);
  if (field !== undefined || manifest.ui?.displays !== undefined)
    throw new Error(
      `The presentation's "${field ?? 'ui.displays'}" needs the mode scene. Call useMode() or remove that binding from the custom scene.`,
    );
}

/** Only created for a game module. A fully custom view never constructs a stock level. */
export class GraphicsAdapter implements RenderAdapter {
  readonly audioState?: PresentationState;
  readonly audioOccluded?: RenderAdapter['audioOccluded'];
  #mirror?: World;
  #world?: GraphicsWorld;
  #lastFrame?: number;
  #history?: readonly EventLine[];
  #disposed = false;

  private constructor(
    readonly mode: GameMode,
    private readonly graphics: GameGraphics,
    private readonly base: RenderAdapter | undefined,
    manifest: PresentationManifest,
  ) {
    const occluded = graphics.audioOccluded;
    this.audioOccluded = occluded
      ? (source) => invoke('audioOccluded', () => occluded.call(graphics, source))
      : base?.audioOccluded?.bind(base);
    if (!base && manifest.audio) this.audioState = new PresentationState(mode);
  }

  static async load(
    load: GraphicsLoader,
    context: Omit<GraphicsContext, 'useMode' | 'assets'> & { assets: PresentationAssets },
    manifest: PresentationManifest,
  ): Promise<GraphicsAdapter> {
    let base: RenderAdapter | undefined;
    let graphics: GameGraphics | undefined;
    let settingUp = true;
    try {
      const { default: create } = await load();
      context.signal.throwIfAborted();
      if (typeof create !== 'function') throw new Error('Expected a default factory function.');
      // Three normally logs a bad shader and returns a frame that looks successful to the host.
      context.renderer.debug.onShaderError = (gl, program, vertex, fragment) => {
        const logs = [
          gl.getProgramInfoLog(program),
          gl.getShaderInfoLog(vertex),
          gl.getShaderInfoLog(fragment),
        ].filter(Boolean);
        throw graphicsError('shader', logs.join('\n') || 'WebGL program failed to link.');
      };
      graphics = await create({
        ...context,
        useMode() {
          context.signal.throwIfAborted();
          if (!settingUp) throw new Error('Call useMode() during graphics setup.');
          base ??= createRenderAdapter(context.mode, {
            deferHiddenLevel: true,
            presentation: { manifest, assets: context.assets, quality: context.quality },
          });
          const { scene, camera, foreground, presentation } = base;
          return { scene, camera, foreground, presentation };
        },
      });
      context.signal.throwIfAborted();
      validateGraphics(graphics, manifest, base !== undefined);
      return new GraphicsAdapter(context.mode, graphics, base, manifest);
    } catch (error) {
      try {
        if (typeof graphics?.dispose === 'function') graphics.dispose();
      } finally {
        base?.dispose();
      }
      throw graphicsError('setup', error);
    } finally {
      settingUp = false;
    }
  }

  get scene() {
    return this.graphics.view.scene;
  }
  get camera() {
    return this.graphics.view.camera;
  }
  get foreground() {
    return this.graphics.view.foreground;
  }
  get presentation() {
    return this.base?.presentation;
  }

  /** The game's own hook draws; otherwise the engine draws the game's scene. */
  get drawsItself(): boolean {
    return this.graphics.render !== undefined;
  }

  stats(): object {
    return {
      base: this.base === undefined ? 'custom' : 'mode',
      scene: this.scene.name,
      camera: this.camera.type,
      draw: this.drawsItself ? 'game' : 'engine',
    };
  }

  #read(mirror: World): GraphicsWorld {
    if (this.#mirror !== mirror || this.#world === undefined) {
      this.#mirror = mirror;
      this.#world = readMirror(mirror);
    }
    return this.#world;
  }

  mount(world: World): void {
    this.base?.mount(world);
    invoke('mount', () => this.graphics.mount?.(this.#read(world)));
  }

  sync(world: World): void {
    this.base?.sync(world);
    this.audioState?.sync(world);
    const mirror = this.#read(world);
    invoke('sync', () => this.graphics.sync?.(mirror));
    this.camera.updateWorldMatrix(true, false);
  }

  hydrate(history: readonly EventLine[]): void {
    this.#history = history;
  }

  present(frame: PresentationFrame): void {
    this.base?.present?.(frame);
  }

  frame(frame: PresentationFrame, quality: QualityTier, reducedMotion: boolean): void {
    const world = this.#world;
    if (!world) throw graphicsError('frame', 'Synchronize the mirror before drawing.');
    const now = systemClock();
    const deltaSeconds =
      frame.paused || this.#lastFrame === undefined
        ? 0
        : Math.min(MAX_CATCHUP_SECONDS, Math.max(0, now - this.#lastFrame));
    this.#lastFrame = frame.paused ? undefined : now;
    invoke('frame', () =>
      this.graphics.frame?.({
        ...frame,
        world,
        deltaSeconds,
        quality,
        reducedMotion,
        history: this.#history,
      }),
    );
    this.#history = undefined;
  }

  /** The frame stayed behind the loading cover, so no time passes until the next one. */
  hold(): void {
    this.#lastFrame = undefined;
  }

  render(drawDefault: () => void): void {
    invoke('render', () =>
      this.graphics.render ? this.graphics.render(drawDefault) : drawDefault(),
    );
  }

  resize(width: number, height: number): void {
    this.base?.resize(width, height);
    if (this.camera !== this.base?.camera && this.camera instanceof PerspectiveCamera) {
      this.camera.aspect = aspectOf(width, height);
      this.camera.updateProjectionMatrix();
    }
    invoke('resize', () => this.graphics.resize?.(width, height));
  }

  pick(x: number, y: number): PickedPoint | null {
    return invoke('pick', () =>
      this.graphics.pick ? this.graphics.pick(x, y) : (this.base?.pick(x, y) ?? null),
    );
  }

  setPlayerFocus(enabled: boolean): void {
    this.base?.setPlayerFocus?.(enabled);
  }

  resetPresentation(): void {
    this.#lastFrame = undefined;
    this.#history = undefined;
    this.base?.resetPresentation?.();
    invoke('reset', () => this.graphics.reset?.());
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    try {
      invoke('dispose', () => this.graphics.dispose?.());
    } finally {
      this.base?.dispose();
    }
  }
}
