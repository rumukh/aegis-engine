/**
 * The game's *semantic* event vocabulary — the second altitude on top of the engine's generic
 * facts (CHARTER principle 6). The mode emits generic movement facts (`player.jumped`,
 * `player.landed`, `platform.boarded`) and `@aegis/content` emits `entity.died`; the game's
 * systems read those and re-emit these game-meaningful events, which the assertions check.
 * @packageDocumentation
 */

/** The player stomped a critter. Payload `{ name, tick }`. */
export const ENEMY_KILLED = 'enemy.killed';

/** The player took damage (gore or hazard). Payload `{ amount, source: 'critter' | 'hazard' }`. */
export const DAMAGE_TAKEN = 'damage.taken';

/** The player died (emitted once). Payload `{ cause, tick }`. */
export const PLAYER_DIED = 'player.died';

/** The player reached the summit beacon (emitted once). Payload `{ tick, cogs, total, falls, rank }`. */
export const LEVEL_COMPLETED = 'level.completed';

/** A cog was picked up. Payload `{ name, cogs, total, tick }`. */
export const COG_COLLECTED = 'cog.collected';

/** The last cog of the level was picked up (emitted once). Payload `{ total, tick }`. */
export const COGS_ALL = 'cogs.all';

/** A spare cell was earned (every {@link COGS_PER_CELL} cogs). Payload `{ cells, tick }`. */
export const CELL_GAINED = 'cell.gained';

/** A relay checkpoint was lit. Payload `{ relay, title, cells, tick }`. */
export const RELAY_LIT = 'relay.lit';

/**
 * Per-sector completion facts, one event type per relay so the HUD's objective steps (which match
 * on event type) can tick each sector off individually.
 */
export const SECTOR_CLEARED = [
  'sector.1.cleared',
  'sector.2.cleared',
  'sector.3.cleared',
  'sector.4.cleared',
] as const;

/** A relay was lit with every cog of its sector collected. Payload `{ sector, tick }`. */
export const SECTOR_PERFECT = 'sector.perfect';

/** A spare cell absorbed a lethal hit and the player respawned. Payload `{ cause, cells, relay, tick }`. */
export const PLAYER_RESPAWNED = 'player.respawned';

/** A spring pad launched the player. Payload `{ name, tick }`. */
export const SPRING_LAUNCHED = 'spring.launched';

/** Two or more stomps landed inside the streak window. Payload `{ streak, tick }`. */
export const STOMP_STREAK = 'stomp.streak';

/** Cogs needed for each spare cell. */
export const COGS_PER_CELL = 10;
