/**
 * The Server Vault's own component vocabulary, layered on top of `@aegis/mode-iso`'s.
 *
 * Tags mark roles the game's systems query for; the data components carry authored tuning
 * (patrol routes, sentinel senses, door locks) and the run's progress ({@link VaultStatus}).
 * Everything is plain serialisable data, so it snapshots, hashes and replays like the mode's.
 * @packageDocumentation
 */
import { defineComponent, defineTag } from '@aegis/core';
import type { ComponentType, Tag } from '@aegis/core';
import { describeComponent } from '@aegis/content';
import type { Cell } from '@aegis/mode-iso';

/** The single controlled operative (also carries the mode's `Controlled`). */
export const Operative: ComponentType<Tag> = defineTag('Operative');
/** Every security sentinel: patrols, turrets, the Warden and the lockdown reserves. */
export const Guard: ComponentType<Tag> = defineTag('Guard');
/** Marks a sentinel still walking its clockwork {@link PatrolRoute} (removed when it turns hostile). */
export const Patrol: ComponentType<Tag> = defineTag('Patrol');
/** Latch marking a sentinel as hostile: it stops patrolling, closes in and fires on cooldown. */
export const Hostile: ComponentType<Tag> = defineTag('Hostile');
/** A powered-down sentinel: blind until a lockdown or a hit wakes it. */
export const Dormant: ComponentType<Tag> = defineTag('Dormant');
/** A sentinel whose hits are absorbed until every shield pylon on its deck is overloaded. */
export const Shielded: ComponentType<Tag> = defineTag('Shielded');
/** Content that belongs to the current deck and is cleared when the operative descends. */
export const DeckMember: ComponentType<Tag> = defineTag('DeckMember');

/** Data of {@link Stowed}: where a deck entity stands while its deck is not the current one. */
export interface StowedData {
  /** The deck (1-based) the entity belongs to. */
  deck: number;
  /** A recovered cache: stays stowed for good (a reboot re-authors the whole deck instead). */
  consumed: boolean;
  /** Its authored `GridPosition` cell, or `null` for a `Transform`-placed trigger. */
  cell: { x: number; y: number } | null;
  /** Its authored `Transform` position, or `null` for a grid actor or door. */
  position: { x: number; y: number; z: number } | null;
}

/**
 * A deck entity that is off the board: every deck's entities exist from tick 0 — presentation
 * binds them by name before the first mount — but only the current deck's stand on the grid.
 * Stowing removes the entity's `GridPosition` / `Transform`, which takes it out of every mode
 * and game query (sight, pathing, triggers, picking, drawing) without destroying its identity.
 */
export const Stowed: ComponentType<StowedData> = defineComponent<StowedData>({
  id: 'Stowed',
  defaults: () => ({ deck: 1, consumed: false, cell: null, position: null }),
});

/** Data of {@link PatrolRoute}: a clockwork walk that is a pure function of deck time. */
export interface PatrolRouteData {
  /**
   * Corner cells of the walk. Consecutive waypoints must share a row or a column, so the route
   * expands into a chain of 4-adjacent cells.
   */
  waypoints: Cell[];
  /** Ticks spent on each cell. */
  cellTicks: number;
  /** Ticks added to deck time before sampling, so two sentinels on one route can be staggered. */
  offsetTicks: number;
  /** `pingpong` walks there and back; `loop` walks on from the last waypoint to the first. */
  mode: 'pingpong' | 'loop';
}

/** A sentinel's authored patrol route. */
export const PatrolRoute: ComponentType<PatrolRouteData> = defineComponent<PatrolRouteData>({
  id: 'PatrolRoute',
  defaults: () => ({ waypoints: [], cellTicks: 20, offsetTicks: 0, mode: 'pingpong' }),
});
describeComponent(PatrolRoute, { enums: { mode: ['pingpong', 'loop'] } });

/** Data of {@link Sentry}: how a sentinel notices the operative and what it unlocks when it falls. */
export interface SentryData {
  /** Detection radius in cells (Chebyshev), with clear line of sight. */
  detect: number;
  /** Score awarded for neutralizing it. */
  bounty: number;
  /** Name of a sealed door that loses one lock when this sentinel falls, or `''`. */
  unlocks: string;
  /** The deck's boss: its fall is a milestone of its own. */
  boss: boolean;
}

/** A sentinel's senses and stakes. */
export const Sentry: ComponentType<SentryData> = defineComponent<SentryData>({
  id: 'Sentry',
  defaults: () => ({ detect: 3, bounty: 300, unlocks: '', boss: false }),
});

/** Data of {@link SealedDoor}: how many keys a `Blocking` door still needs. */
export interface SealedDoorData {
  /** Locks remaining; the door opens when the last one is released. */
  locks: number;
}

/** A door that opens after `locks` key events (consoles, a fallen Warden, the vault core). */
export const SealedDoor: ComponentType<SealedDoorData> = defineComponent<SealedDoorData>({
  id: 'SealedDoor',
  defaults: () => ({ locks: 1 }),
});

/** The run's phase. */
export type VaultPhase =
  | 'infiltrate'
  | 'descending'
  | 'lockdown'
  | 'rebooting'
  | 'extracted'
  | 'failed';

/** Data of {@link VaultStatus}: the whole run's progress, read by systems, the HUD and tests. */
export interface VaultStatusData {
  /** Current deck, 1-based. */
  deck: number;
  /** Number of decks in the vault. */
  decks: number;
  /** Display title of the current deck. */
  deckTitle: string;
  /** Tick the current deck was entered; deck time (patrol clocks) counts from here. */
  deckStartTick: number;
  /** Run phase. */
  phase: VaultPhase;
  /** Tick the next deck loads while descending, else `-1`. */
  descendAt: number;
  /** Backup operatives left; from deck 2 down one restarts the current deck instead of ending the run. */
  reboots: number;
  /** Tick the deck restarts while rebooting, else `-1`. */
  rebootAt: number;
  /** The run as it stood on entering this deck, restored by a reboot. */
  checkpoint: { caches: number; sentinelsDown: number; score: number; health: number };
  /** Data caches recovered so far / in the whole vault. */
  caches: number;
  cachesTotal: number;
  /** Sentinels neutralized so far / in the whole vault. */
  sentinelsDown: number;
  sentinelsTotal: number;
  /** Damage the operative has absorbed over the run. */
  damageTaken: number;
  /** Running score; finalized with bonuses on extraction. */
  score: number;
  /** Final rank letter once extracted, else `''`. */
  rank: string;
  /** What to do next, as shown on the HUD. */
  objective: string;
  /** One-line run readout shown on the HUD. */
  status: string;
}

/** The run's progress. Lives on the persistent `vault-status` entity. */
export const VaultStatus: ComponentType<VaultStatusData> = defineComponent<VaultStatusData>({
  id: 'VaultStatus',
  defaults: () => ({
    deck: 1,
    decks: 1,
    deckTitle: '',
    deckStartTick: 0,
    phase: 'infiltrate',
    descendAt: -1,
    reboots: 2,
    rebootAt: -1,
    checkpoint: { caches: 0, sentinelsDown: 0, score: 0, health: 0 },
    caches: 0,
    cachesTotal: 0,
    sentinelsDown: 0,
    sentinelsTotal: 0,
    damageTaken: 0,
    score: 0,
    rank: '',
    objective: '',
    status: '',
  }),
});
describeComponent(VaultStatus, {
  enums: { phase: ['infiltrate', 'descending', 'lockdown', 'rebooting', 'extracted', 'failed'] },
});

/** Components this game contributes on top of the mode's. */
export const GAME_COMPONENTS: readonly ComponentType<unknown>[] = [
  Operative,
  Guard,
  Patrol,
  Hostile,
  Dormant,
  Shielded,
  DeckMember,
  Stowed,
  PatrolRoute,
  Sentry,
  SealedDoor,
  VaultStatus,
] as readonly ComponentType<unknown>[];
