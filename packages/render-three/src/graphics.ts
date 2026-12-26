/** Game-owned Three.js graphics. Browser-safe; no server, session or game entry points. */
import type { GameMode, World } from '@aegis/core';
import type { WebGLRenderer } from 'three';
import type { PickedPoint, RenderAdapter } from './adapter.js';
import type { PresentationAssets } from './presentation/assets.js';
import type { PresentationFrame } from './presentation/runtime.js';
import type { QualityTier, Vec3 } from './presentation/schema.js';
import type { EventLine } from './protocol.js';

export { disposeTree, ObjectPool } from './adapter.js';
export { syncFpsCamera } from './adapters/fps.js';
export { ForegroundScene, renderAdapter } from './render.js';

/** Borrowed reads from the detached mirror. Do not mutate or retain component values. */
export type GraphicsWorld = Pick<
  World,
  'tick' | 'entityCount' | 'query' | 'isAlive' | 'has' | 'get' | 'getOrThrow' | 'getResource'
>;

export type GraphicsView = Pick<RenderAdapter, 'scene' | 'camera' | 'foreground'>;

export interface GraphicsContext {
  readonly mode: GameMode;
  readonly renderer: WebGLRenderer;
  readonly assets: Omit<PresentationAssets, 'dispose'>;
  readonly signal: AbortSignal;
  readonly quality: QualityTier;
  readonly reducedMotion: boolean;
  /** Opt into the mode's geometry, camera, picking and declarative bindings during setup. */
  useMode(): GraphicsView & Pick<RenderAdapter, 'presentation'>;
}

export interface GraphicsFrame extends Readonly<PresentationFrame> {
  readonly world: GraphicsWorld;
  /** Display time, not simulation time. Zero until the first picture is shown, on pause and restart. */
  readonly deltaSeconds: number;
  readonly quality: QualityTier;
  readonly reducedMotion: boolean;
  /** First frame after a live join only. Restore persistent state, not transient feedback. */
  readonly history?: readonly EventLine[];
}

export interface GameGraphics {
  /** Supply your own scene and camera or return the result of useMode(). */
  readonly view: GraphicsView;
  mount?(world: GraphicsWorld): void;
  /** Repeatable, including before picking/projection. Never consume events here. */
  sync?(world: GraphicsWorld): void;
  /** Once per display, after mode animation. Use tick / tickRate for replayable time. */
  frame?(frame: GraphicsFrame): void;
  /** Replaces the world draw. Call drawDefault() to include the engine's pass(es). */
  render?(drawDefault: () => void): void;
  /** CSS pixels. The renderer's drawing buffer has already been sized. */
  resize?(width: number, height: number): void;
  pick?(ndcX: number, ndcY: number): PickedPoint | null;
  audioOccluded?(source: Vec3): boolean;
  reset?(): void;
  dispose?(): void;
}

export type GraphicsFactory = (context: GraphicsContext) => GameGraphics | Promise<GameGraphics>;
export type GraphicsLoader = () => Promise<{ default: GraphicsFactory }>;

/** Contextual types for a game's default export, with no runtime registration. */
export function defineGraphics(create: GraphicsFactory): GraphicsFactory {
  return create;
}
