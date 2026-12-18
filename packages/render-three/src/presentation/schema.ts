import type { VisualRole } from '../appearance.js';

export type Vec3 = readonly [number, number, number];
export type QualityTier = 'low' | 'standard' | 'high' | 'photo';
export interface StateField {
  entity: string;
  component: string;
  /** Dot-separated own-property path, never an expression. */
  field: string;
}
export interface StateCondition extends StateField {
  equals: boolean | number | string;
}
export interface PipelineSpec {
  toneMapping: 'aces';
  /** Keep gated spot and shadow counts fixed in the material programs. */
  stableSpotLights?: boolean;
  exposure?: number;
  saturation?: number;
  bloom?: { strength: number; radius: number; threshold: number };
  ambientOcclusion?: { radius: number; minDistance: number; maxDistance: number };
}
export interface SpotSpec {
  id: string;
  color: string;
  intensity: number;
  position: Vec3;
  target: Vec3;
  distance: number;
  /** Cone half-angle in degrees. */
  angle: number;
  penumbra?: number;
  decay?: number;
  anchor?: 'world' | 'camera' | { entity: string };
  enabledWhen?: StateCondition;
  shadow?: { mapSize?: 512 | 1024 | 2048; bias?: number; normalBias?: number };
}
export interface Provenance {
  author: string;
  license: string;
  source: string;
  /** An explicit upstream restriction is a veto, never a grant of rights. */
  commercialUse?: 'restricted';
}
export interface AssetBase {
  id: string;
  src: string;
  provenance: Provenance;
}
export type AssetSpec =
  | (AssetBase & {
      kind: 'texture';
      colorSpace?: 'srgb' | 'linear';
      filter?: 'linear' | 'nearest';
      /** Normalized rectangles in top-left image coordinates. */
      frames?: Readonly<Record<string, readonly [number, number, number, number]>>;
    })
  | (AssetBase & { kind: 'gltf'; deduplicateFaces?: boolean })
  | (AssetBase & { kind: 'audio' });
export interface MaterialSpec {
  id: string;
  shading: 'standard' | 'unlit';
  color?: string;
  map?: string;
  normalMap?: string;
  roughnessMap?: string;
  metalnessMap?: string;
  aoMap?: string;
  emissiveMap?: string;
  normalScale?: number;
  aoIntensity?: number;
  envMapIntensity?: number;
  emissive?: string;
  emissiveIntensity?: number;
  roughness?: number;
  metalness?: number;
  opacity?: number;
  alphaTest?: number;
  doubleSided?: boolean;
  repeat?: readonly [number, number];
}
export type SpriteState = 'idle' | 'move' | 'rise' | 'fall' | 'dead';
export interface SpriteSequence {
  frames: readonly string[];
  frameTicks: number;
}
export interface ClipProgress {
  value: StateField;
  /** A positive number or numeric field. Omit for a normalized value. */
  max?: number | StateField;
  /** Sample the last key even if value resets after completion. */
  completeWhen?: StateCondition;
}
export interface ModelStride {
  /** Completed steps, two per loop, and travel within the current step. */
  steps: StateField;
  distance: StateField;
  stepLength: number;
  /** Allow a short final stride to enter the stop blend before the next stationary sample. */
  settleWhen?: StateCondition;
}
export type ObservedMotion = 'moving' | 'stationary';
export interface ModelStateClip {
  /** Motion reads the bound entity's displacement between distinct world ticks, not its AI. */
  when: StateCondition | { motion: ObservedMotion };
  clip: string;
  /** Drive gait phase from simulation distance; timeScale advances the outgoing fade only. */
  stride?: ModelStride;
  timeScale?: number;
  /** Crossfade from the outgoing loop over this many simulation ticks on entry (default: cut). */
  blendTicks?: number;
}
export type VisualSpec =
  | { kind: 'primitive'; shape: 'box' | 'plane'; material?: string }
  | {
      kind: 'sprite';
      texture: string;
      frame?: string;
      material?: string;
      animations?: Readonly<Partial<Record<SpriteState, SpriteSequence>>>;
    }
  | {
      kind: 'model';
      mesh: string;
      material?: string;
      clip?: string;
      /** Seek clip directly instead of looping. Exclusive with animations and stateClips. */
      clipProgress?: ClipProgress;
      animations?: Readonly<Partial<Record<SpriteState, string>>>;
      /** First matching condition selects a looping clip; event effects still take priority. */
      stateClips?: readonly ModelStateClip[];
    };
export interface Pose {
  position?: Vec3;
  /** Euler angles in degrees, XYZ order. */
  rotation?: Vec3;
  scale?: Vec3;
}
export interface Motion {
  kind: 'bob' | 'spin' | 'pulse';
  axis: 'x' | 'y' | 'z';
  amplitude: number;
  periodTicks: number;
}
export interface Decoration {
  id: string;
  visual: VisualSpec;
  anchor?: 'world' | 'camera' | { entity: string };
  pose?: Pose;
  parallax?: number;
  motion?: Motion;
  instances?: readonly Pose[];
  visibleWhen?: StateCondition;
  /** Reveal once per generation, measured from the original event rather than its delivery. */
  revealAfter?: { event: string; delayTicks: number };
}
export interface EventEffect {
  event: string;
  kind: 'burst' | 'pulse' | 'recoil' | 'clip' | 'frames';
  target: ({ entity: string } | { object: string }) & { node?: string };
  durationTicks: number;
  color?: string;
  count?: number;
  amount?: number;
  clip?: string;
  holdLast?: boolean;
  frames?: readonly string[];
  frameTicks?: number;
}
export interface SpatialAudioSpec {
  target: { entity: string } | { position: Vec3 };
  refDistance?: number;
  maxDistance?: number;
  rolloffFactor?: number;
  /** FPS only: low-pass cutoff while level geometry obstructs the direct path. */
  occludedLowpassHz?: number;
}
export interface CaptionSpec {
  text: string;
  speaker?: string;
  durationTicks?: number;
}
export interface AudioLayer {
  id: string;
  asset: string;
  volume?: number;
  spatial?: SpatialAudioSpec;
  enabledWhen?: StateCondition;
  fadeSeconds?: number;
}
export interface AudioCue {
  event: string;
  when?: { field: string; equals: boolean | number | string };
  asset?: string;
  volume?: number;
  cooldownTicks?: number;
  maxVoices?: number;
  /** Named monophonic group shared across cues; a new voice replaces the previous one. */
  voiceGroup?: string;
  fadeSeconds?: number;
  spatial?: SpatialAudioSpec;
  caption?: CaptionSpec;
}
export interface AudioSpec {
  volume?: number;
  headroom?: number;
  ambient?: { asset: string; volume?: number };
  layers?: readonly AudioLayer[];
  cues?: readonly AudioCue[];
}
export interface HudSpec {
  playerName: string;
  winEvent: string;
  loseEvents: readonly string[];
  steps?: readonly { id: string; label: string; event: string }[];
  alertWhen?: StateCondition;
  bindings?: Partial<
    Record<'objective' | 'prompt' | 'subtitle' | 'subtitleUntil' | 'status', StateField>
  >;
}
export interface WorldDisplaySpec {
  entity: string;
  /** Name of a single mesh material in the bound glTF, not a library material ID. */
  material: string;
  title: string;
  selection: StateField;
  choices: readonly string[];
  progress: ClipProgress;
}
export interface LossEndingSpec {
  title?: string;
  message?: string;
  fadeSeconds?: number;
}
export interface WinEndingSpec {
  /** A separate, preloaded glTF set; never the authoritative world's scene or camera. */
  model: string;
  clip: string;
  camera: { eye: string; target: string; fov?: number };
  /** Directional key casting shadows over a bounded part of this set, in world units. */
  sun?: { color: string; intensity: number; position: Vec3; target: Vec3; shadowRadius: number };
  title: string;
  message: string;
  fadeSeconds?: number;
  captions?: readonly { startSeconds: number; endSeconds: number; text: string }[];
  /** Presentation-only audio events, not events emitted into the simulation. */
  cues?: readonly { atSeconds: number; event: string }[];
}
export interface PresentationManifest {
  aegis: 'presentation/1';
  assets?: readonly AssetSpec[];
  materials?: readonly MaterialSpec[];
  surfaces?: Readonly<Partial<Record<VisualRole, string>>>;
  entities?: readonly {
    target: { name: string } | { role: VisualRole };
    visual: VisualSpec;
    pose?: Pose;
    fit?: 'bounds' | 'authored';
  }[];
  objects?: readonly Decoration[];
  effects?: readonly EventEffect[];
  environment?: {
    background?: string;
    ambient?: { color: string; intensity: number };
    directional?: { color: string; intensity: number; position: Vec3 };
    points?: readonly {
      color: string;
      intensity: number;
      position: Vec3;
      distance: number;
    }[];
    spots?: readonly SpotSpec[];
    reflections?: { texture: string; intensity?: number };
    fog?: { color: string; near: number; far: number };
  };
  audio?: AudioSpec;
  hud?: HudSpec;
  /** Iso-only framing override; omission retains the authoritative camera's follow behavior. */
  camera?: {
    framing: 'follow' | 'level';
    /** Nonnegative world-unit margin around the level; used only for level framing. */
    padding?: number;
    /** Optional player-focused alternative to the overview; keep named landmarks on screen. */
    focus?: { height: number; landmarks: readonly string[] };
  };
  ui?: {
    accent?: string;
    eyebrow?: string;
    cover?: string;
    layout?: 'standard' | 'cinematic' | 'tactical';
    displays?: readonly WorldDisplaySpec[];
    lossEnding?: LossEndingSpec;
    winEnding?: WinEndingSpec;
  };
  quality?: QualityTier;
  /** Omission keeps the original direct rendering path. */
  pipeline?: PipelineSpec;
  /** Explicit replacement only; collision geometry remains available in diagnostic view. */
  legacy?: { level?: boolean; triggers?: boolean };
}
export interface PresentationSource {
  manifest: PresentationManifest;
  /** Absolute host directory. Never serialize this into a page. */
  assetRoot?: string;
}
export interface ResolvedPresentation {
  manifest: PresentationManifest;
  /** Page-relative directory URL. */
  baseUrl: string;
  /** Prepared local dependency closure, relative to baseUrl. */
  files?: readonly string[];
}
export const PRESENTATION_LIMITS = {
  assets: 256,
  objects: 256,
  instances: 4096,
  pointLights: 8,
  spotLights: 8,
  shadowLights: 4,
  audioLayers: 8,
  fileBytes: 32 * 1024 * 1024,
  totalBytes: 64 * 1024 * 1024,
  loadConcurrency: 4,
} as const;
export const QUALITY = {
  low: { pixelRatio: 1, effects: 32, voices: 8 },
  standard: { pixelRatio: 2, effects: 128, voices: 16 },
  high: { pixelRatio: 2, effects: 128, voices: 24 },
  photo: { pixelRatio: 3, effects: 128, voices: 32 },
} as const;

export const CINEMATIC_QUALITY = {
  low: { pixels: 1280 * 720, shadowMap: 512, ao: false, bloom: false },
  standard: { pixels: 1920 * 1080, shadowMap: 1024, ao: true, bloom: true },
  high: { pixels: 2560 * 1440, shadowMap: 1024, ao: true, bloom: true },
  photo: { pixels: 3840 * 2160, shadowMap: 2048, ao: true, bloom: true },
} as const;
