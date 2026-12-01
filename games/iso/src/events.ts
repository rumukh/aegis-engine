/**
 * The Server Vault's semantic event vocabulary (the game's altitude, ADR-0007). The mode emits
 * the generic order/path/combat facts; the game's systems re-emit what they *mean*.
 * @packageDocumentation
 */
import type { ValueSchema } from '@aegis/content';

/** A sentinel saw the operative (or was shot) and turned hostile. */
export const GUARD_ALERTED = 'guard.alerted';
/** The operative entered a key-console trigger. */
export const SWITCH_ACTIVATED = 'switch.activated';
/** A sealed door accepted a key but still has locks left. */
export const DOOR_KEYED = 'door.keyed';
/** A sealed door's `Blocking` tag was removed. */
export const DOOR_OPENED = 'door.opened';
/** The operative reached the final uplink and extracted (once). */
export const MISSION_COMPLETED = 'mission.completed';
/** The operative's `Health` reached zero (once). */
export const PLAYER_DIED = 'player.died';
/** One of the operative's own orders was refused or dropped: no route exists. */
export const ROUTE_DENIED = 'route.denied';
/** A data cache was recovered. */
export const DATA_RECOVERED = 'data.recovered';
/** A repair dock restored the operative. */
export const OPERATIVE_REPAIRED = 'operative.repaired';
/** A sentinel was neutralized by the operative. */
export const SENTINEL_DOWN = 'sentinel.down';
/** A shield pylon was overloaded. */
export const PYLON_OVERLOADED = 'pylon.overloaded';
/** The last pylon fell: shielded sentinels can now be hurt. */
export const WARDEN_EXPOSED = 'warden.exposed';
/** A shielded sentinel absorbed a hit. */
export const SHIELD_DEFLECTED = 'shield.deflected';
/** The Warden fell. */
export const WARDEN_DESTROYED = 'warden.destroyed';
/** The vault core was downloaded. */
export const CORE_SECURED = 'core.secured';
/** The core's download tripped the lockdown: dormant reserves wake and hunt. */
export const LOCKDOWN_STARTED = 'lockdown.started';
/** The operative rode a deck's lift: the deck is cleared. */
export const DECK_CLEARED = 'deck.cleared';
/** The operative arrived on a new deck. */
export const DECK_ENTERED = 'deck.entered';
/** An operative upgrade was installed between decks. */
export const UPGRADE_INSTALLED = 'upgrade.installed';

/** The operative went down on a deck with a reboot to spare. */
export const OPERATIVE_DOWNED = 'operative.downed';
/** A backup operative restarted the current deck. */
export const OPERATIVE_REBOOTED = 'operative.rebooted';

/** How many decks the vault has. Per-deck milestone events are declared for each. */
export const DECK_COUNT = 4;

/** `deck<N>.cleared`: the per-deck milestone the HUD's objective steps follow. */
export function deckClearedEvent(deck: number): string {
  return `deck${deck}.cleared`;
}
/** `deck<N>.entered`: a per-deck arrival beat, so each arrival can carry its own caption. */
export function deckEnteredEvent(deck: number): string {
  return `deck${deck}.entered`;
}

/**
 * Every sentinel the vault's decks may spawn. Presentation effects are bound to fixed targets,
 * so each sentinel gets its own `sentinel.<name>.*` beats; the deck loader refuses a sentinel
 * that is not listed here rather than letting its shots go silently unpresented.
 */
export const SENTINEL_ROSTER = [
  'guard',
  'aisle-west',
  'aisle-east',
  'gallery-turret',
  'gallery-sentinel',
  'warden',
  'reserve-north',
  'reserve-south',
] as const;

/** Per-sentinel beats: it noticed the operative, fired, was struck, or fell. */
export type SentinelBeat = 'alerted' | 'fired' | 'struck' | 'down';
/** `sentinel.<name>.<beat>`. */
export function sentinelEvent(name: string, beat: SentinelBeat): string {
  return `sentinel.${name}.${beat}`;
}

/**
 * Every console, shutter, lift, dock, pylon and core the decks may hold. Each gets one
 * `prop.<name>` beat the moment it does its job (keyed, opened, reached, spent, overloaded,
 * downloaded), so its own model can play its own one-shot clip. The deck loader refuses a prop
 * that is not listed here.
 */
export const PROP_ROSTER = [
  'security-switch',
  'vault-door',
  'vault-exit',
  'aisles-console',
  'aisles-door',
  'aisles-lift',
  'aisles-dock',
  'gallery-console-north',
  'gallery-console-south',
  'gallery-door',
  'gallery-lift',
  'gallery-dock',
  'pylon-west',
  'pylon-east',
  'core-cage',
  'vault-core',
  'uplink-door',
  'vault-uplink',
  'core-dock',
] as const;

/** `prop.<name>`: the named prop just did its job. */
export function propEvent(name: string): string {
  return `prop.${name}`;
}

/** Payload of {@link GUARD_ALERTED}. */
export interface GuardAlertedEvent {
  /** The tick the sentinel turned hostile. */
  tick: number;
  /** The sentinel's `Name`. */
  name: string | null;
}
/** Payload of {@link SWITCH_ACTIVATED} / {@link DOOR_OPENED}. */
export interface NamedEvent {
  /** The `Name` of the console / door entity. */
  name: string | null;
}
/** Payload of {@link MISSION_COMPLETED}. */
export interface MissionCompletedEvent {
  /** The tick the operative extracted. */
  tick: number;
  /** Final score, bonuses included. */
  score: number;
  /** Final rank letter. */
  rank: string;
  /** Data caches recovered / in the vault. */
  caches: number;
  cachesTotal: number;
  /** Sentinels neutralized / in the vault. */
  sentinelsDown: number;
  sentinelsTotal: number;
}
/** Payload of {@link PLAYER_DIED}. */
export interface PlayerDiedEvent {
  /** What felled the operative. */
  cause: string;
  /** The tick of death. */
  tick: number;
}

const tick = { fields: { tick: 'number' } } as const;
const named = { fields: { name: { nullable: 'string' } } } as const;

/** Payload declarations for every event this game emits. */
export function vaultEventDeclarations(): Record<string, ValueSchema> {
  const declarations: Record<string, ValueSchema> = {
    [GUARD_ALERTED]: { fields: { tick: 'number', name: { nullable: 'string' } } },
    [SWITCH_ACTIVATED]: named,
    [DOOR_KEYED]: { fields: { name: { nullable: 'string' }, locks: 'number' } },
    [DOOR_OPENED]: named,
    [MISSION_COMPLETED]: {
      fields: {
        tick: 'number',
        score: 'number',
        rank: 'string',
        caches: 'number',
        cachesTotal: 'number',
        sentinelsDown: 'number',
        sentinelsTotal: 'number',
      },
    },
    [PLAYER_DIED]: { fields: { cause: 'string', tick: 'number' } },
    [ROUTE_DENIED]: { fields: { x: 'number', y: 'number', tick: 'number' } },
    [DATA_RECOVERED]: {
      fields: { name: { nullable: 'string' }, caches: 'number', cachesTotal: 'number' },
    },
    [OPERATIVE_REPAIRED]: { fields: { amount: 'number', health: 'number' } },
    [SENTINEL_DOWN]: {
      fields: { name: { nullable: 'string' }, bounty: 'number', sentinelsDown: 'number' },
    },
    [PYLON_OVERLOADED]: { fields: { name: { nullable: 'string' }, remaining: 'number' } },
    [WARDEN_EXPOSED]: named,
    [SHIELD_DEFLECTED]: named,
    [WARDEN_DESTROYED]: tick,
    [CORE_SECURED]: tick,
    [LOCKDOWN_STARTED]: { fields: { tick: 'number', reserves: 'number' } },
    [DECK_CLEARED]: {
      fields: {
        deck: 'number',
        title: 'string',
        tick: 'number',
        caches: 'number',
        score: 'number',
      },
    },
    [DECK_ENTERED]: {
      fields: { deck: 'number', title: 'string', tick: 'number', upgrade: 'string' },
    },
    [UPGRADE_INSTALLED]: { fields: { label: 'string' } },
    [OPERATIVE_DOWNED]: { fields: { tick: 'number', reboots: 'number' } },
    [OPERATIVE_REBOOTED]: { fields: { deck: 'number', reboots: 'number', tick: 'number' } },
  };
  for (let deck = 1; deck <= DECK_COUNT; deck++) {
    declarations[deckClearedEvent(deck)] = tick;
    declarations[deckEnteredEvent(deck)] = tick;
  }
  for (const name of SENTINEL_ROSTER) {
    for (const beat of ['alerted', 'fired', 'struck', 'down'] as const)
      declarations[sentinelEvent(name, beat)] = tick;
  }
  for (const name of PROP_ROSTER) declarations[propEvent(name)] = tick;
  return declarations;
}
