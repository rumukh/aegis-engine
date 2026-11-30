/**
 * Game-owned components for "Coyote Gap". These are the vocabulary the *game* adds on top of the
 * mode: marker tags the assertions query by (`Player`, `Critter`), the deterministic critter
 * patrol descriptor, a transient record of what dealt the killing blow (so the game can emit
 * `player.died { cause }`), the traverse's pickups, checkpoints and spring pads (`Cog`, `Relay`,
 * `Spring`), the stomped-critter marker (`Squashed`) and the player's run ledger (`CoyoteRun`),
 * whose strings the HUD binds. Physics/collision components come from `@aegis/mode-platformer`;
 * `Health` and `Trigger` come from `@aegis/content`.
 * @packageDocumentation
 */
import { defineComponent, defineTag } from '@aegis/core';
import type { ComponentType } from '@aegis/core';

/** Marker: the player-controlled character. Queried by the gameplay assertions (`has: ['Player']`). */
export const Player: ComponentType<Record<string, never>> = defineTag('Player');

/** Marker: a patrolling critter enemy. */
export const Critter: ComponentType<Record<string, never>> = defineTag('Critter');

/** Data of {@link Patrol}: a deterministic left–right patrol along x, a pure function of the tick. */
export interface PatrolData {
  /** Minimum patrol centre x, world units. */
  minX: number;
  /** Maximum patrol centre x, world units. */
  maxX: number;
  /** Patrol speed, world units per second. */
  speed: number;
  /** Phase in `[0, 1)` along the triangle-wave cycle (`0` starts at `minX` heading right). */
  phase: number;
}

/** A deterministic horizontal patrol; the {@link PatrolSystem} makes position a pure fn of tick. */
export const Patrol: ComponentType<PatrolData> = defineComponent<PatrolData>({
  id: 'Patrol',
  defaults: () => ({ minX: 0, maxX: 0, speed: 3, phase: 0 }),
});

/** Data of {@link LethalHit}: why the player died, set by whichever system delivered the blow. */
export interface LethalHitData {
  /** Cause label, surfaced on the `player.died` event. */
  cause: 'hazard' | 'critter' | 'fell' | 'unknown';
}

/**
 * Transient marker added to the player on the tick a lethal hit lands, carrying the cause so the
 * death-mapping system can label `player.died`. Separate from `Health` so the generic
 * `entity.died` altitude stays game-agnostic.
 */
export const LethalHit: ComponentType<LethalHitData> = defineComponent<LethalHitData>({
  id: 'LethalHit',
  defaults: () => ({ cause: 'unknown' }),
});

/** Data of {@link Cog}: a brass cog pickup and the sector whose relay tallies it. */
export interface CogData {
  /** Sector number (1-based) the cog belongs to; a relay reports a perfect sector from these. */
  sector: number;
  /** Whether the player has picked it up. */
  taken: boolean;
}

/**
 * A collectible brass cog, taken when the living player's centre comes within reach. A taken cog
 * stays in the world (presentation may still name it) and hides its `Sprite`, if it has one.
 */
export const Cog: ComponentType<CogData> = defineComponent<CogData>({
  id: 'Cog',
  defaults: () => ({ sector: 1, taken: false }),
});

/** Data of {@link Relay}: one checkpoint beacon along the traverse. */
export interface RelayData {
  /** 1-based relay number; also the sector it closes. */
  index: number;
  /** Short display name of the sector the relay closes. */
  title: string;
  /** Whether the living player has lit it. */
  lit: boolean;
}

/**
 * A checkpoint relay. Paired with a `Trigger` volume; the first living touch lights it, records
 * it as the respawn point and recharges the player's spare cells.
 */
export const Relay: ComponentType<RelayData> = defineComponent<RelayData>({
  id: 'Relay',
  defaults: () => ({ index: 1, title: '', lit: false }),
});

/** Data of {@link Spring}: a launch pad. */
export interface SpringData {
  /** Upward speed imparted on contact, world units per second. */
  power: number;
}

/** A spring pad. Paired with a `Trigger` volume; a living player touching it is launched upward. */
export const Spring: ComponentType<SpringData> = defineComponent<SpringData>({
  id: 'Spring',
  defaults: () => ({ power: 22 }),
});

/** Data of {@link Squashed}: when a stomped critter stops drawing. */
export interface SquashedData {
  /** Tick at which the flattened critter is hidden. */
  until: number;
}

/** Marker on a stomped critter: it stops patrolling and its `Sprite` is hidden at `until`. */
export const Squashed: ComponentType<SquashedData> = defineComponent<SquashedData>({
  id: 'Squashed',
  defaults: () => ({ until: 0 }),
});

/** Data of {@link CoyoteRun}: the player's run ledger and the HUD strings derived from it. */
export interface CoyoteRunData {
  /** Cogs collected. */
  cogs: number;
  /** Cogs in the level (collected + remaining), refreshed every tick. */
  cogsTotal: number;
  /** Spare cells: each absorbs one lethal hit once a relay is lit. */
  cells: number;
  /** Highest relay lit so far (`0` = none; no respawn point yet). */
  relay: number;
  /** Respawn point x, set by the last relay lit. */
  respawnX: number;
  /** Respawn point y, set by the last relay lit. */
  respawnY: number;
  /** Lethal hits absorbed by a spare cell. */
  falls: number;
  /** Critters stomped. */
  stomps: number;
  /** Current stomp streak (consecutive stomps, each within the streak window). */
  streak: number;
  /** Longest stomp streak of the run. */
  bestStreak: number;
  /** Tick of the latest stomp, for the streak window. */
  lastStompTick: number;
  /** Whether the summit beacon is lit. */
  finished: boolean;
  /** Final rank (`S`/`A`/`B`/`C`), set on completion. */
  rank: string;
  /** HUD: what to do next. */
  objective: string;
  /** HUD: the one-line run readout. */
  status: string;
  /** HUD: the latest toast. */
  toast: string;
  /** HUD: tick until which {@link CoyoteRunData.toast} shows. */
  toastUntil: number;
}

/** The run ledger, authored on the player so presentation can bind its HUD strings. */
export const CoyoteRun: ComponentType<CoyoteRunData> = defineComponent<CoyoteRunData>({
  id: 'CoyoteRun',
  defaults: () => ({
    cogs: 0,
    cogsTotal: 0,
    cells: 0,
    relay: 0,
    respawnX: 0,
    respawnY: 0,
    falls: 0,
    stomps: 0,
    streak: 0,
    bestStreak: 0,
    lastStompTick: -1000,
    finished: false,
    rank: '',
    objective: '',
    status: '',
    toast: '',
    toastUntil: 0,
  }),
});

/** All game-owned component types, registered via the plugin so scenes can author/query them. */
export const COYOTE_GAP_COMPONENTS: readonly ComponentType<unknown>[] = [
  Player,
  Critter,
  Patrol,
  LethalHit,
  Cog,
  Relay,
  Spring,
  Squashed,
  CoyoteRun,
] as readonly ComponentType<unknown>[];
