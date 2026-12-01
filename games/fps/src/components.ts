/**
 * Sector Breach components: the game-altitude vocabulary layered on top of `@aegis/mode-fps`.
 *
 * These are deliberately thin. The mode owns the *physics* nouns (capsule, camera, hitscan);
 * the game owns the *meaning* nouns: who is the player, who is an enemy, what is shootable, how a
 * sentry decides to fire, which doors, sectors, pickups, checkpoints and relays exist, and the
 * mission's score and HUD state. Registering them via the plugin's
 * `components()` is what lets a scene's `tags: ["Player"]` become a queryable marker and a
 * scene's `GruntAi: { … }` data merge over these defaults (ADR-0003, and the harness note that
 * unregistered scene component ids are a validation error).
 * @packageDocumentation
 */
import { defineComponent, defineTag } from '@aegis/core';
import type { ComponentType, Vec3 } from '@aegis/core';

/** Marker: the human-controlled first-person actor. Queried by the assertions as `"Player"`. */
export const Player: ComponentType<Record<string, never>> = defineTag('Player');

/** Marker: a hostile entity. The grunt carries it; `deathMappingSystem` reads it to re-spell
 * a generic `entity.died` as the semantic `enemy.killed`. */
export const Enemy: ComponentType<Record<string, never>> = defineTag('Enemy');

/** Marker: the shootable wall panel that opens the blast door when a hitscan ray strikes it. */
export const Button: ComponentType<Record<string, never>> = defineTag('Button');

/**
 * Presentation-facing behaviour state of a sentry. Read by the presentation's state clips, so a
 * telegraph, a volley, a stagger and a shutdown each read on the model without per-enemy events.
 * `offline` is the terminal state: no clip rule matches it and the model falls back to its `dead`
 * pose.
 */
export type GruntMode = 'idle' | 'alert' | 'firing' | 'stagger' | 'down' | 'offline';

/** Data of {@link GruntAi}: a deterministic, RNG-free sentry with a telegraphed fire cadence. */
export interface GruntAiData {
  /** Maximum engagement distance (world units) from the grunt's eye to the target's eye. */
  range: number;
  /** Damage applied to the player's `Health` per shot. */
  damage: number;
  /** Ticks between shots once engaged. */
  fireInterval: number;
  /** Ticks until the grunt may fire again. Counts down each tick; a shot resets it to `fireInterval`. */
  cooldownRemaining: number;
  /** The unit direction the grunt looks; a target only counts as "in front" when it lies along it. */
  facing: Vec3;
  /**
   * Telegraph, in ticks, between acquiring the player and the first shot. The player sees the
   * `alert` pose and hears the lock-on ping for this long — the fair window to kill it first.
   */
  windup: number;
  /** Ticks of telegraph still to run before this engagement's first shot. */
  alertRemaining: number;
  /** Whether the sentry currently has the player acquired. */
  engaged: boolean;
  /**
   * A tracking sentry turns to face the player once it sees them (within `fovDeg`); a fixed one
   * only engages along its `facing` lane, `lane` units either side of it.
   */
  track: boolean;
  /** Field of view, in degrees, a tracking sentry uses to acquire a player it is not engaged with. */
  fovDeg: number;
  /** Half-width of a fixed sentry's firing lane, perpendicular to `facing`. */
  lane: number;
  /**
   * Height above the sentry's feet where its optic crown begins. A player round striking at or
   * above it is a critical hit and deals double damage.
   */
  critY: number;
  /** The sector this sentry guards; the sector is secured when all of its sentries are down. */
  sector: string;
  /** Points awarded for the takedown (before streak and precision bonuses). */
  points: number;
  /** Behaviour state for presentation (see {@link GruntMode}). */
  mode: GruntMode;
  /** Ticks left in a timed `mode` (`firing`, `stagger`, `down`). */
  modeTicks: number;
  /** Whether the most recent round that struck this sentry was a critical hit. */
  lastHitCritical: boolean;
}

/**
 * The sentry targeting brain. Purely a function of the two actors' positions and the collision
 * grid — no randomness, no wall-clock — so incoming damage is bit-reproducible, which is exactly
 * what the game test's pinned damage counts rely on.
 */
export const GruntAi: ComponentType<GruntAiData> = defineComponent<GruntAiData>({
  id: 'GruntAi',
  defaults: () => ({
    range: 6,
    damage: 10,
    fireInterval: 60,
    cooldownRemaining: 0,
    facing: { x: 0, y: 0, z: -1 },
    windup: 0,
    alertRemaining: 0,
    engaged: false,
    track: false,
    fovDeg: 120,
    lane: 1.5,
    critY: 1.7,
    sector: '',
    points: 100,
    mode: 'idle',
    modeTicks: 0,
    lastHitCritical: false,
  }),
});

/** Data of {@link Door}. */
export interface DoorData {
  /** What unlocks it: a shot on the named button, or a semantic event emitted elsewhere. */
  lock: 'button' | 'event';
  /** `Name` of the {@link Button} that opens it (`lock: "button"`). */
  button: string;
  /** Event type that opens it (`lock: "event"`), e.g. a sector's secured event. */
  opensOn: string;
  /** Event type this door emits, once, when it opens. Presentation keys its `Open` clip on it. */
  emits: string;
  /** Horizontal half-extent of the door footprint; every `door` cell whose centre lies inside opens. */
  half: { x: number; z: number };
  /** Whether it has opened. */
  open: boolean;
}

/**
 * A pressure door over one or more `door` cells of the floorplan. Opening flips those cells
 * non-solid in the hashed collision grid, exactly as the original blast door did.
 */
export const Door: ComponentType<DoorData> = defineComponent<DoorData>({
  id: 'Door',
  defaults: () => ({
    lock: 'event',
    button: '',
    opensOn: '',
    emits: 'door.opened',
    half: { x: 0.5, z: 0.5 },
    open: false,
  }),
});

/** Data of {@link Sector}. */
export interface SectorData {
  /** Short id that sentries name in {@link GruntAiData.sector}. */
  id: string;
  /** Player-facing name, used in callouts. */
  label: string;
  /** Event emitted, once, when every sentry of the sector is down. */
  event: string;
  /** Score bonus for securing it. */
  bonus: number;
  /** Whether it has been secured. */
  secured: boolean;
}

/** One combat sector of the facility. Securing it is a milestone, and usually opens a door. */
export const Sector: ComponentType<SectorData> = defineComponent<SectorData>({
  id: 'Sector',
  defaults: () => ({ id: '', label: '', event: '', bonus: 500, secured: false }),
});

/** What a {@link Pickup} does. */
export type PickupKind = 'med' | 'core' | 'overcharge';

/** Data of {@link Pickup}. */
export interface PickupData {
  kind: PickupKind;
  /** Health restored (`med`) or score awarded (`core`). Unused by `overcharge`. */
  amount: number;
  /** Horizontal pickup radius from the item's `Transform`. */
  radius: number;
  /** Whether it has been taken. */
  collected: boolean;
}

/** A floor item collected by walking over it. */
export const Pickup: ComponentType<PickupData> = defineComponent<PickupData>({
  id: 'Pickup',
  defaults: () => ({ kind: 'core', amount: 250, radius: 0.9, collected: false }),
});

/** Data of {@link Checkpoint}. */
export interface CheckpointData {
  /** Player-facing name. */
  label: string;
  /** Yaw, in degrees, the player faces after a suit reboot here. */
  yaw: number;
  /** Horizontal half-extent of the activation footprint around the `Transform`. */
  half: { x: number; z: number };
  /** Whether the player has reached it. */
  reached: boolean;
}

/** A respawn beacon: reaching it moves the suit-reboot point here. */
export const Checkpoint: ComponentType<CheckpointData> = defineComponent<CheckpointData>({
  id: 'Checkpoint',
  defaults: () => ({ label: '', yaw: 0, half: { x: 1.5, z: 0.6 }, reached: false }),
});

/** Data of {@link Relay}. */
export interface RelayData {
  /** Sector that must be secured before the relay will vent (it is shielded until then). */
  requires: string;
  /** Whether it has been vented. */
  vented: boolean;
}

/** A reactor coolant relay: a shootable {@link Button} that vents once its guard sector falls. */
export const Relay: ComponentType<RelayData> = defineComponent<RelayData>({
  id: 'Relay',
  defaults: () => ({ requires: '', vented: false }),
});

/** Data of {@link Mission}: the run's progression, score and the HUD strings derived from them. */
export interface MissionData {
  /** Current score. */
  score: number;
  /** Takedowns chained inside the streak window. */
  streak: number;
  /** Tick the current streak window closes. */
  streakUntil: number;
  /** Data cores collected, and how many exist. */
  cores: number;
  coresTotal: number;
  /** Emergency suit reboots left. */
  reboots: number;
  /** Where, and facing which yaw, a suit reboot restores the player. */
  respawn: Vec3;
  respawnYaw: number;
  /** Shots fired, rounds that struck a live sentry, critical hits, takedowns. */
  shots: number;
  hits: number;
  crits: number;
  kills: number;
  /** Total damage the player has taken, and how many times the suit went down. */
  damageTaken: number;
  downs: number;
  /** Whether the weapon has been overcharged. */
  overcharged: boolean;
  /** Ticks left on the reactor purge (`-1` while the reactor is stable). */
  purgeRemaining: number;
  /** Whether the purge alarm is sounding (mirrors `purgeRemaining >= 0`, for presentation). */
  purging: boolean;
  /** Final rank once extracted (`""` before). */
  rank: string;
  /** Final score once extracted (`0` before). */
  finalScore: number;
  /** HUD strings (see the presentation's `hud.bindings`). */
  objective: string;
  prompt: string;
  status: string;
  subtitle: string;
  subtitleUntil: number;
}

/** The single mission-state component, carried by the `mission` entity. */
export const Mission: ComponentType<MissionData> = defineComponent<MissionData>({
  id: 'Mission',
  defaults: () => ({
    score: 0,
    streak: 0,
    streakUntil: 0,
    cores: 0,
    coresTotal: 0,
    reboots: 2,
    respawn: { x: 0, y: 0, z: 2 },
    respawnYaw: 0,
    shots: 0,
    hits: 0,
    crits: 0,
    kills: 0,
    damageTaken: 0,
    downs: 0,
    overcharged: false,
    purgeRemaining: -1,
    purging: false,
    rank: '',
    finalScore: 0,
    objective: '',
    prompt: '',
    status: '',
    subtitle: '',
    subtitleUntil: 0,
  }),
});

/**
 * The cause of the blow that killed the player, latched on the player the tick it lands.
 *
 * Exists so a *hazard* death is a real death and not just an announcement. `hazardSystem` used to
 * emit `player.died` without touching `Health`, so `Dead` never latched for a pit fall: nothing in
 * the world knew the player was dead, and a run that kept driving `Forward` climbed back out of
 * the pit and reached the exit at t200 — emitting `player.died` and `level.completed` in one run.
 * Now the hazard zeroes `Health` and records the cause here; `@aegis/content`'s `healthSystem`
 * turns that into `entity.died` + `Dead`, and `deathMappingSystem` re-spells it with this cause.
 * Mirrors `games/platformer`'s `LethalHit`.
 */
export const LethalHit: ComponentType<{ cause: string }> = defineComponent<{ cause: string }>({
  id: 'LethalHit',
  defaults: () => ({ cause: 'unknown' }),
});

/** Every component the game contributes to the registry (in addition to the mode's set). */
export const GAME_COMPONENTS: readonly ComponentType<unknown>[] = [
  Player,
  Enemy,
  Button,
  GruntAi,
  LethalHit,
  Door,
  Sector,
  Pickup,
  Checkpoint,
  Relay,
  Mission,
] as readonly ComponentType<unknown>[];
