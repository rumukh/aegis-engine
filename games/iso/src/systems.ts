/**
 * The Server Vault's semantic systems (ADR-0006/0007, two altitudes). They read the mode's
 * generic facts — `trigger.entered`, `attack.fired`, `enemy.killed`, `entity.died` — and drive
 * the game: clockwork patrols, detection, pursuit, shields, locks, decks, score and rank.
 * Every system is a pure function of world + tick (CHARTER §3).
 * @packageDocumentation
 */
import { Name } from '@aegis/core';
import type { Entity, System, TickContext, World } from '@aegis/core';
import { Health, Trigger, Triggered } from '@aegis/content';
import type { EntityDiedEvent, TriggerData } from '@aegis/content';
import {
  ATTACK_FIRED,
  Attacker,
  AttackOrder,
  Blocking,
  chebyshev,
  Controlled,
  DAMAGE_TAKEN,
  ENEMY_DAMAGED,
  ENEMY_KILLED,
  findPath,
  GridPosition,
  IsoActor,
  lineOfSight,
  MoveOrder,
  NavGrid,
  PATH_BLOCKED,
  TRIGGER_ENTERED_EVENT,
} from '@aegis/mode-iso';
import type {
  AttackFiredEvent,
  Cell,
  DamageTakenEvent,
  EnemyDamagedEvent,
  EnemyKilledEvent,
  NavGridData,
  PathBlockedEvent,
  TriggerEnteredEvent,
} from '@aegis/mode-iso';
import {
  Dormant,
  Guard,
  Hostile,
  Patrol,
  PatrolRoute,
  SealedDoor,
  Sentry,
  Shielded,
  Stowed,
} from './components.js';
import type { VaultStatusData } from './components.js';
import { loadDeck, namedEntity, operativeOf, statusOf, stow } from './decks.js';
import {
  CORE_SECURED,
  DATA_RECOVERED,
  DECK_CLEARED,
  DECK_ENTERED,
  deckClearedEvent,
  deckEnteredEvent,
  DOOR_KEYED,
  DOOR_OPENED,
  GUARD_ALERTED,
  LOCKDOWN_STARTED,
  MISSION_COMPLETED,
  OPERATIVE_DOWNED,
  OPERATIVE_REBOOTED,
  OPERATIVE_REPAIRED,
  PLAYER_DIED,
  propEvent,
  PYLON_OVERLOADED,
  ROUTE_DENIED,
  SENTINEL_DOWN,
  sentinelEvent,
  SHIELD_DEFLECTED,
  SWITCH_ACTIVATED,
  UPGRADE_INSTALLED,
  WARDEN_DESTROYED,
  WARDEN_EXPOSED,
} from './events.js';
import type {
  GuardAlertedEvent,
  MissionCompletedEvent,
  NamedEvent,
  PlayerDiedEvent,
} from './events.js';
import { routeCell } from './patrol.js';

/** Detection radius of a sentinel authored without a {@link Sentry}. */
export const DEFAULT_DETECT = 3;
/** Ticks the lift takes between a cleared deck and the next one. */
export const DESCENT_TICKS = 90;
/** Ticks between the operative going down and a backup restarting the deck. */
export const REBOOT_TICKS = 120;
/** Score forfeited by each reboot. */
export const REBOOT_PENALTY = 1000;
/** Score for each recovered data cache. */
export const CACHE_SCORE = 500;
/** Score for clearing a deck. */
export const DECK_SCORE = 1000;
/** Score for downloading the vault core. */
export const CORE_SCORE = 2000;
/** Score per point of integrity left at extraction. */
export const INTEGRITY_SCORE = 25;
/** Extracting before this tick earns one point per tick to spare. */
export const PAR_TICKS = 9000;
/** Minimum final scores for each rank, best first. */
export const RANKS: readonly (readonly [string, number])[] = [
  ['S', 16000],
  ['A', 13000],
  ['B', 9000],
  ['C', 0],
];

// ---------------------------------------------------------------------------
// Small world helpers.
// ---------------------------------------------------------------------------

function nameOf(world: World, entity: Entity): string | null {
  const n = world.get(entity, Name);
  return n !== undefined && typeof n.value === 'string' ? n.value : null;
}

function alive(world: World, entity: Entity): boolean {
  const hp = world.get(entity, Health);
  return world.isAlive(entity) && (hp === undefined || hp.current > 0);
}

function cellOf(world: World, entity: Entity): Cell {
  const gp = world.getOrThrow(entity, GridPosition);
  return { x: gp.cellX, y: gp.cellY };
}

function navOf(world: World): NavGridData | undefined {
  const nav = world.getResource(NavGrid);
  return nav !== undefined && nav.width > 0 ? nav : undefined;
}

/** Whether the run is live: AI acts, triggers count. A bare scene with no campaign is always live. */
function active(status: VaultStatusData | undefined): boolean {
  return status === undefined || status.phase === 'infiltrate' || status.phase === 'lockdown';
}

/** Cells holding a live `Blocking` entity (sealed doors). */
function doorCells(world: World, nav: NavGridData): Set<number> {
  const cells = new Set<number>();
  for (const view of world.query({ has: [Blocking, GridPosition] }).views()) {
    const gp = view.get(GridPosition);
    cells.add(gp.cellY * nav.width + gp.cellX);
  }
  return cells;
}

/**
 * Line of sight that a sealed door also interrupts. The mode's sight test reads static walls only;
 * a sentinel must not notice — or chase — an operative through a shutter it cannot pass.
 */
export function clearSight(world: World, nav: NavGridData, from: Cell, to: Cell): boolean {
  const doors = doorCells(world, nav);
  if (doors.size === 0) return lineOfSight(nav, from, to);
  const blocked = nav.blocked.map((wall, i) => wall || doors.has(i));
  return lineOfSight({ ...nav, blocked }, from, to);
}

/** Turn a sentinel hostile: it stops patrolling, wakes and starts hunting. */
function alert(world: World, guard: Entity, tick: number): void {
  world.add(guard, Hostile);
  world.remove(guard, Patrol);
  world.remove(guard, Dormant);
  const name = nameOf(world, guard);
  const payload: GuardAlertedEvent = { tick, name };
  world.events.emit(GUARD_ALERTED, payload);
  if (name !== null) world.events.emit(sentinelEvent(name, 'alerted'), { tick });
}

/** Release one lock on the named door; open it when none remain. */
function releaseLock(world: World, doorName: string): void {
  const door = namedEntity(world, doorName);
  if (door === undefined || !world.has(door, Blocking)) return;
  const seal = world.get(door, SealedDoor);
  if (seal !== undefined && seal.locks > 1) {
    seal.locks -= 1;
    world.events.emit(DOOR_KEYED, { name: doorName, locks: seal.locks });
    return;
  }
  if (seal !== undefined) seal.locks = 0;
  world.remove(door, Blocking);
  const opened: NamedEvent = { name: doorName };
  world.events.emit(DOOR_OPENED, opened);
  world.events.emit(propEvent(doorName), { tick: world.tick });
}

/** Untriggered triggers of `kind` on the current deck. */
function pending(world: World, kind: string): number {
  return world
    .query({ has: [Trigger], none: [Triggered, Stowed] })
    .views()
    .filter((view) => (view.get(Trigger) as TriggerData).kind === kind).length;
}

/** Whether a trigger of `kind` exists on the deck at all. */
function exists(world: World, kind: string): boolean {
  return world
    .query({ has: [Trigger], none: [Stowed] })
    .views()
    .some((view) => (view.get(Trigger) as TriggerData).kind === kind);
}

// ---------------------------------------------------------------------------
// preUpdate: decks, patrols, detection, pursuit.
// ---------------------------------------------------------------------------

/** When the lift arrives, load the next deck before anything else this tick looks at the grid. */
export const deckSystem: System = {
  name: 'game.deck',
  phase: 'preUpdate',
  before: ['game.patrol', 'iso.pathfind'],
  run({ world, tick }: TickContext): void {
    const status = statusOf(world);
    if (status?.phase === 'rebooting' && tick >= status.rebootAt) {
      status.reboots -= 1;
      status.checkpoint.score = Math.max(0, status.checkpoint.score - REBOOT_PENALTY);
      loadDeck(world, status.deck, tick, true);
      world.events.emit(OPERATIVE_REBOOTED, { deck: status.deck, reboots: status.reboots, tick });
      return;
    }
    if (status?.phase !== 'descending' || tick < status.descendAt) return;
    const deck = status.deck + 1;
    const upgrade = loadDeck(world, deck, tick);
    world.events.emit(DECK_ENTERED, {
      deck,
      title: status.deckTitle,
      tick,
      upgrade: upgrade?.label ?? '',
    });
    world.events.emit(deckEnteredEvent(deck), { tick });
    if (upgrade !== undefined) world.events.emit(UPGRADE_INSTALLED, { label: upgrade.label });
  },
};

/**
 * Drive every patrolling sentinel along its clockwork route — a pure function of deck time.
 * Hostile and dormant sentinels are skipped: once one sees the operative it fights instead.
 */
export const patrolSystem: System = {
  name: 'game.patrol',
  phase: 'preUpdate',
  before: ['iso.pathfind'],
  run({ world, tick }: TickContext): void {
    const status = statusOf(world);
    const start = status?.deckStartTick ?? 0;
    for (const view of world
      .query({ has: [Guard, Patrol, PatrolRoute, GridPosition], none: [Hostile, Dormant] })
      .views()) {
      if (!alive(world, view.entity)) continue;
      const gp = view.get(GridPosition);
      const cell = routeCell(view.get(PatrolRoute), tick - start);
      gp.cellX = cell.x;
      gp.cellY = cell.y;
      gp.progress = 0;
    }
  },
};

/**
 * Detection: a watchful sentinel with the operative inside its `Sentry.detect` radius (Chebyshev)
 * **and** in clear sight turns hostile. Runs after patrol, before pathfinding.
 */
export const detectSystem: System = {
  name: 'game.detect',
  phase: 'preUpdate',
  after: ['game.patrol'],
  before: ['iso.pathfind'],
  run({ world, tick }: TickContext): void {
    if (!active(statusOf(world))) return;
    const op = operativeOf(world);
    const nav = navOf(world);
    if (op === undefined || nav === undefined || !alive(world, op)) return;
    const to = cellOf(world, op);
    for (const view of world
      .query({ has: [Guard, GridPosition], none: [Hostile, Dormant] })
      .views()) {
      if (!alive(world, view.entity)) continue;
      const from = cellOf(world, view.entity);
      if (chebyshev(from, to) > (view.tryGet(Sentry)?.detect ?? DEFAULT_DETECT)) continue;
      if (!clearSight(world, nav, from, to)) continue;
      alert(world, view.entity, tick);
    }
  },
};

/**
 * Pursuit: a hostile sentinel fires when the operative is in weapon range and clear sight;
 * otherwise a mobile one walks toward the operative's cell and a fixed turret holds its fire.
 * Orders are only replaced when they would change, so a held engagement stays byte-stable.
 */
export const engageSystem: System = {
  name: 'game.engage',
  phase: 'preUpdate',
  after: ['game.detect'],
  before: ['iso.pathfind'],
  run({ world }: TickContext): void {
    const status = statusOf(world);
    const op = operativeOf(world);
    const nav = navOf(world);
    const live = active(status) && op !== undefined && nav !== undefined && alive(world, op);
    const target = live ? cellOf(world, op) : undefined;
    for (const view of world.query({ has: [Guard, Hostile, GridPosition, Attacker] }).views()) {
      const guard = view.entity;
      if (!live || !alive(world, guard)) {
        world.remove(guard, AttackOrder);
        world.remove(guard, MoveOrder);
        continue;
      }
      const from = cellOf(world, guard);
      const inRange =
        chebyshev(from, target!) <= view.get(Attacker).rangeCells &&
        clearSight(world, nav!, from, target!);
      if (inRange) {
        world.remove(guard, MoveOrder);
        if (world.get(guard, AttackOrder)?.target !== op)
          world.add(guard, AttackOrder, { target: op!, path: [], resolved: false });
        continue;
      }
      world.remove(guard, AttackOrder);
      if (!world.has(guard, IsoActor)) continue;
      const order = world.get(guard, MoveOrder);
      if (order !== undefined && order.target.x === target!.x && order.target.y === target!.y)
        continue;
      const doors = doorCells(world, nav!);
      const blocked = (x: number, y: number): boolean =>
        x < 0 ||
        y < 0 ||
        x >= nav!.width ||
        y >= nav!.height ||
        nav!.blocked[y * nav!.width + x] === true ||
        doors.has(y * nav!.width + x);
      if (findPath(nav!, blocked, from, target!) === null) world.remove(guard, MoveOrder);
      else world.add(guard, MoveOrder, { target: { ...target! }, path: [], resolved: false });
    }
  },
};

// ---------------------------------------------------------------------------
// update: shields.
// ---------------------------------------------------------------------------

/** A shielded sentinel shrugs off every hit until its deck's pylons are overloaded. */
export const shieldSystem: System = {
  name: 'game.shield',
  phase: 'update',
  after: ['iso.combat'],
  run({ world }: TickContext): void {
    for (const view of world.query({ has: [Shielded, Health] }).views()) {
      const hp = view.get(Health);
      if (hp.current >= hp.max || hp.current <= 0) continue;
      hp.current = hp.max;
      world.events.emit(SHIELD_DEFLECTED, { name: nameOf(world, view.entity) });
    }
  },
};

// ---------------------------------------------------------------------------
// events: combat meaning, objectives, death and the HUD readout.
// ---------------------------------------------------------------------------

/** Give the mode's perspective-phrased combat facts their per-sentinel and scoring meaning. */
export const combatFeedbackSystem: System = {
  name: 'game.combat',
  phase: 'events',
  run({ world, tick }: TickContext): void {
    const status = statusOf(world);
    const op = operativeOf(world);
    for (const ev of world.events.ofType<AttackFiredEvent>(ATTACK_FIRED)) {
      const shooter = ev.data.attacker as Entity;
      if (!world.isAlive(shooter) || !world.has(shooter, Guard)) continue;
      const name = nameOf(world, shooter);
      if (name !== null) world.events.emit(sentinelEvent(name, 'fired'), { tick });
    }
    for (const ev of world.events.ofType<EnemyDamagedEvent>(ENEMY_DAMAGED)) {
      const name = ev.data.name;
      const guard = name === null ? undefined : namedEntity(world, name);
      if (guard === undefined || !world.has(guard, Guard)) continue;
      if (!world.has(guard, Shielded)) world.events.emit(sentinelEvent(name!, 'struck'), { tick });
      if (!world.has(guard, Hostile) && alive(world, guard)) alert(world, guard, tick);
    }
    for (const ev of world.events.ofType<EnemyKilledEvent>(ENEMY_KILLED)) {
      const name = ev.data.name;
      const guard = name === null ? undefined : namedEntity(world, name);
      if (guard === undefined || !world.has(guard, Guard)) continue;
      const sentry = world.get(guard, Sentry);
      const bounty = sentry?.bounty ?? 0;
      if (status !== undefined) {
        status.sentinelsDown += 1;
        status.score += bounty;
      }
      if (name !== null) world.events.emit(sentinelEvent(name, 'down'), { tick });
      world.events.emit(SENTINEL_DOWN, {
        name,
        bounty,
        sentinelsDown: status?.sentinelsDown ?? 0,
      });
      world.remove(guard, AttackOrder);
      world.remove(guard, MoveOrder);
      if (sentry?.boss === true)
        world.events.emit(WARDEN_DESTROYED, { tick });
      if (sentry !== undefined && sentry.unlocks !== '') releaseLock(world, sentry.unlocks);
    }
    for (const ev of world.events.ofType<DamageTakenEvent>(DAMAGE_TAKEN)) {
      if (status !== undefined) status.damageTaken += ev.data.amount;
    }
    for (const ev of world.events.ofType<PathBlockedEvent>(PATH_BLOCKED)) {
      if (op === undefined || ev.data.entity !== op) continue;
      world.events.emit(ROUTE_DENIED, { x: ev.data.target.x, y: ev.data.target.y, tick });
    }
  },
};

/** The final score and rank, folded in at extraction. */
function finalize(world: World, status: VaultStatusData, tick: number): MissionCompletedEvent {
  const op = operativeOf(world);
  const integrity = op === undefined ? 0 : (world.get(op, Health)?.current ?? 0);
  status.score += integrity * INTEGRITY_SCORE + Math.max(0, PAR_TICKS - tick);
  status.rank = RANKS.find(([, min]) => status.score >= min)![0];
  status.phase = 'extracted';
  return {
    tick,
    score: status.score,
    rank: status.rank,
    caches: status.caches,
    cachesTotal: status.cachesTotal,
    sentinelsDown: status.sentinelsDown,
    sentinelsTotal: status.sentinelsTotal,
  };
}

/**
 * Map the mode's generic `trigger.entered` onto the vault's objectives: key consoles, data caches,
 * repair docks, shield pylons, the vault core, each deck's lift and the final uplink. Runs in the
 * `events` phase, after the mode's trigger system has emitted for this tick.
 */
export const objectiveSystem: System = {
  name: 'game.objectives',
  phase: 'events',
  after: ['game.combat'],
  run({ world, tick }: TickContext): void {
    const status = statusOf(world);
    if (status === undefined || !active(status)) return;
    const op = operativeOf(world);
    for (const ev of world.events.ofType<TriggerEnteredEvent>(TRIGGER_ENTERED_EVENT)) {
      const { kind, name } = ev.data;
      const trigger = ev.data.entity as Entity;
      const door = typeof ev.data.data?.['door'] === 'string' ? ev.data.data['door'] : '';
      if (name !== null && kind !== 'cache' && kind !== 'repair')
        world.events.emit(propEvent(name), { tick });
      if (kind === 'switch') {
        world.events.emit(SWITCH_ACTIVATED, { name });
        if (door !== '') releaseLock(world, door);
      } else if (kind === 'cache') {
        status!.caches += 1;
        status!.score += CACHE_SCORE;
        world.events.emit(DATA_RECOVERED, {
          name,
          caches: status!.caches,
          cachesTotal: status!.cachesTotal,
        });
        stow(world, [trigger], status.deck, true);
      } else if (kind === 'repair') {
        const hp = op === undefined ? undefined : world.get(op, Health);
        if (hp === undefined || hp.current >= hp.max) continue;
        const amount = hp.max - hp.current;
        hp.current = hp.max;
        world.add(trigger, Triggered);
        world.events.emit(OPERATIVE_REPAIRED, { amount, health: hp.current });
        if (name !== null) world.events.emit(propEvent(name), { tick });
      } else if (kind === 'pylon') {
        const remaining = pending(world, 'pylon');
        world.events.emit(PYLON_OVERLOADED, { name, remaining });
        if (remaining === 0) {
          for (const view of world.query({ has: [Shielded], none: [Stowed] }).views()) {
            world.remove(view.entity, Shielded);
            world.events.emit(WARDEN_EXPOSED, { name: nameOf(world, view.entity) });
          }
        }
      } else if (kind === 'core') {
        status!.score += CORE_SCORE;
        status!.phase = 'lockdown';
        world.events.emit(CORE_SECURED, { tick });
        if (door !== '') releaseLock(world, door);
        let reserves = 0;
        for (const view of world.query({ has: [Guard, Dormant], none: [Stowed] }).views()) {
          if (!alive(world, view.entity)) continue;
          alert(world, view.entity, tick);
          reserves++;
        }
        world.events.emit(LOCKDOWN_STARTED, { tick, reserves });
      } else if (kind === 'lift' && status!.deck < status!.decks) {
        status!.score += DECK_SCORE;
        status!.phase = 'descending';
        status!.descendAt = tick + DESCENT_TICKS;
        world.events.emit(DECK_CLEARED, {
          deck: status!.deck,
          title: status!.deckTitle,
          tick,
          caches: status!.caches,
          score: status!.score,
        });
        world.events.emit(deckClearedEvent(status!.deck), { tick });
      } else if (kind === 'exit' || kind === 'lift') {
        status!.score += DECK_SCORE;
        world.events.emit(deckClearedEvent(status!.deck), { tick });
        world.events.emit(MISSION_COMPLETED, finalize(world, status!, tick));
      }
    }
  },
};

/**
 * Map the generic `entity.died` onto the operative's fate, naming the sentinel whose shot landed
 * last. On the Intake a death ends the run (`player.died`). From deck 2 down a spare backup
 * operative turns it into `operative.downed`: the deck restarts from its checkpoint after
 * {@link REBOOT_TICKS}. With no reboots left the run ends. Runs in the `events` phase.
 */
export const deathSystem: System = {
  name: 'game.death',
  phase: 'events',
  run({ world, tick }: TickContext): void {
    for (const ev of world.events.ofType<EntityDiedEvent>('entity.died')) {
      const e = ev.data.entity;
      if (!world.isAlive(e) || !world.has(e, Controlled)) continue;
      let cause = 'guard';
      for (const hit of world.events.ofType<DamageTakenEvent>(DAMAGE_TAKEN)) {
        const shooter = hit.data.source as Entity;
        cause = (world.isAlive(shooter) ? nameOf(world, shooter) : null) ?? cause;
      }
      const status = statusOf(world);
      if (status !== undefined && status.deck > 1 && status.reboots > 0) {
        status.phase = 'rebooting';
        status.rebootAt = tick + REBOOT_TICKS;
        world.events.emit(OPERATIVE_DOWNED, { tick, reboots: status.reboots - 1 });
        continue;
      }
      if (status !== undefined) status.phase = 'failed';
      const payload: PlayerDiedEvent = { cause, tick };
      world.events.emit(PLAYER_DIED, payload);
    }
  },
};

/** What the operative should do next, read off the deck's live state. */
function objectiveFor(world: World, status: VaultStatusData): string {
  if (status.phase === 'failed') return 'Signal lost. Restart to try again.';
  if (status.phase === 'extracted')
    return `Vault cracked with rank ${status.rank}. Restart to chase a higher rank.`;
  if (status.phase === 'descending') return `Lift descending to deck ${status.deck + 1}…`;
  if (status.phase === 'rebooting')
    return `Operative down. A backup is rerouting to deck ${status.deck}…`;
  const pylons = pending(world, 'pylon');
  const shielded = world.query({ has: [Shielded, Guard], none: [Stowed] }).count() > 0;
  if (shielded && pylons > 0)
    return `The Warden is shielded: overload the pylons (${pylons} left).`;
  const warden = world
    .query({ has: [Guard, Sentry], none: [Stowed] })
    .views()
    .find((view) => view.get(Sentry).boss && alive(world, view.entity));
  if (warden !== undefined) return 'Destroy the Warden.';
  if (pending(world, 'core') > 0) return 'Download the vault core.';
  if (status.phase === 'lockdown') return 'LOCKDOWN: fight through to the uplink!';
  const sealed = world
    .query({ has: [SealedDoor, Blocking], none: [Stowed] })
    .views()
    .some((view) => view.get(SealedDoor).locks > 0);
  const consoles = pending(world, 'switch');
  if (sealed && consoles > 0)
    return consoles > 1
      ? `Authorize the key consoles (${consoles} left).`
      : 'Authorize the key console.';
  if (exists(world, 'lift')) return 'Ride the lift down.';
  return 'Reach the uplink.';
}

/** Keep the HUD's objective and readout in step with the run. Runs last. */
export const statusSystem: System = {
  name: 'game.status',
  phase: 'events',
  after: ['game.objectives', 'game.death', 'game.combat'],
  run({ world }: TickContext): void {
    const status = statusOf(world);
    if (status === undefined) return;
    const objective = objectiveFor(world, status);
    const readout =
      status.phase === 'extracted'
        ? `VAULT CRACKED · Rank ${status.rank} · ${status.score} pts · Data ${status.caches}/${status.cachesTotal} · Sentinels ${status.sentinelsDown}/${status.sentinelsTotal}`
        : `Deck ${status.deck}/${status.decks} · ${status.deckTitle} · Data ${status.caches}/${status.cachesTotal} · ${status.score} pts` +
          (status.deck > 1 ? ` · Backups ${status.reboots}` : '');
    if (status.objective !== objective) status.objective = objective;
    if (status.status !== readout) status.status = readout;
  },
};

/** The game's systems (semantic layer) in stable registration order. */
export const SERVER_VAULT_SYSTEMS: readonly System[] = [
  deckSystem,
  patrolSystem,
  detectSystem,
  engageSystem,
  shieldSystem,
  combatFeedbackSystem,
  objectiveSystem,
  deathSystem,
  statusSystem,
];
