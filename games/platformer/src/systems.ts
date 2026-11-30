/**
 * Coyote Gap's game-owned systems: the deterministic critter patrol, stomp-vs-gore
 * discrimination with stomp streaks, springs, cogs and spare cells, relay checkpoints with
 * respawn, hazard/fall death, the two-altitude death mapping, the summit goal and the HUD ledger.
 * All are pure functions of world state + tick (no wall-clock, no RNG) and read the mode's generic
 * facts to emit the game's semantic events.
 *
 * ## Lives, relays and the lose condition
 * The player has one hit point. Until the first relay is lit there is no respawn point, so any
 * lethal contact is final (`player.died`) — Sector 1 plays exactly like the original one-life
 * course. Lighting a relay records it as the respawn point and recharges the player's spare
 * cells to {@link RELAY_RECHARGE}; every {@link COGS_PER_CELL} cogs earns one more. While a relay
 * is lit and a cell remains, a lethal contact spends the cell instead: the player is put back on
 * the relay (`player.respawned`). With no cell left the contact is final.
 * @packageDocumentation
 */
import { abs, floor, Name, Transform } from '@aegis/core';
import type { Entity, EntityView, System, TickContext, World } from '@aegis/core';
import {
  Dead,
  ENTITY_DIED,
  Health,
  pointInTrigger,
  Sprite,
  Trigger,
  Triggered,
} from '@aegis/content';
import type { EntityDiedEvent } from '@aegis/content';
import { BodyState, TileCollider, Velocity } from '@aegis/mode-platformer';
import {
  Cog,
  CoyoteRun,
  Critter,
  LethalHit,
  Patrol,
  Player,
  Relay,
  Spring,
  Squashed,
} from './components.js';
import type { CoyoteRunData, LethalHitData } from './components.js';
import {
  CELL_GAINED,
  COG_COLLECTED,
  COGS_ALL,
  COGS_PER_CELL,
  DAMAGE_TAKEN,
  ENEMY_KILLED,
  LEVEL_COMPLETED,
  PLAYER_DIED,
  PLAYER_RESPAWNED,
  RELAY_LIT,
  SECTOR_CLEARED,
  SECTOR_PERFECT,
  SPRING_LAUNCHED,
  STOMP_STREAK,
} from './events.js';

/** Bounce velocity imparted to the player on a successful stomp, world units per second. */
const STOMP_BOUNCE = 10;
/** Below this world-y the player has fallen out of the level. */
const FELL_OUT_Y = -4;
/** Ticks a stomped critter lies flattened before it is hidden. */
const SQUASH_TICKS = 24;
/** A stomp within this many ticks of the previous one extends the streak. */
export const STREAK_WINDOW = 150;
/** Horizontal / vertical reach from the player's centre within which a cog is collected. */
const COG_REACH_X = 0.75;
const COG_REACH_Y = 0.9;
/** Spare cells a newly lit relay tops the player up to. */
export const RELAY_RECHARGE = 3;
/** Most spare cells the player can bank. */
export const MAX_CELLS = 9;
/** How long an ordinary toast stays on screen, in ticks. */
const TOAST_TICKS = 150;
/** Relays before the summit beacon. */
export const RELAY_COUNT = 4;

/** Per-relay HUD objective: index = relays lit so far. */
const OBJECTIVES = [
  'Sector 1 · Amber Gate — clear the spike pit, stomp the beetle, ride the ferry to Relay 1.',
  'Sector 2 · Beetle Terraces — climb the terraces, chain your stomps, spring over the spike field.',
  'Sector 3 · Lava Works — ferry across the lake, ride the lift, leap the broken gantries.',
  'Sector 4 · Spring Cliffs — bounce pad to pad over the spikes and storm the high plateau.',
  'Sector 5 · Summit Run — one last ferry, one last spring, then the leap to the summit beacon.',
] as const;

/** Deterministic patrol centre along x at `tick`: a triangle wave between `minX` and `maxX`. */
export function patrolX(
  p: { minX: number; maxX: number; speed: number; phase: number },
  tick: number,
  dt: number,
): number {
  const range = p.maxX - p.minX;
  if (range <= 0) return p.minX;
  const cycle = 2 * range;
  const dist = p.speed * dt * tick + p.phase * cycle;
  const d = dist - floor(dist / cycle) * cycle;
  const tri = d <= range ? d : cycle - d;
  return p.minX + tri;
}

/** Rank a finished run: every cog and no spent cell is S. */
export function rankRun(cogs: number, total: number, falls: number): 'S' | 'A' | 'B' | 'C' {
  if (cogs >= total && falls === 0) return 'S';
  if (cogs * 5 >= total * 4 && falls <= 2) return 'A';
  if (cogs * 2 >= total) return 'B';
  return 'C';
}

function toast(run: CoyoteRunData, tick: number, text: string, ticks = TOAST_TICKS): void {
  run.toast = text;
  run.toastUntil = tick + ticks;
}

/** The living player, if any. */
function livingPlayer(world: World): EntityView | undefined {
  return world.query({ has: [Player, Transform, Health], none: [Dead] }).first();
}

/**
 * Deliver a lethal contact to the player. With a lit relay and a spare cell the cell absorbs it
 * and the player is put back on the relay; otherwise the player's `Health` drops to zero and the
 * content health system turns that into `entity.died` → `player.died`.
 * @returns `true` if the player respawned rather than died.
 */
function strike(
  world: World,
  player: Entity,
  cause: LethalHitData['cause'],
  tick: number,
): boolean {
  const run = world.get(player, CoyoteRun);
  if (run !== undefined && run.relay > 0 && run.cells > 0) {
    if (cause !== 'fell') world.events.emit(DAMAGE_TAKEN, { amount: 1, source: cause });
    run.cells -= 1;
    run.falls += 1;
    run.streak = 0;
    const position = world.get(player, Transform)!.position;
    position.x = run.respawnX;
    position.y = run.respawnY;
    const velocity = world.get(player, Velocity);
    if (velocity !== undefined) {
      velocity.dx = 0;
      velocity.dy = 0;
    }
    const body = world.get(player, BodyState);
    if (body !== undefined) {
      body.grounded = false;
      body.airborneTicks = 0;
      body.coyoteRemaining = 0;
      body.jumpBufferRemaining = 0;
      body.carriedBy = -1;
    }
    toast(
      run,
      tick,
      run.cells === 0
        ? `Last spare cell spent — back to Relay ${run.relay}. No more mistakes!`
        : `Spare cell spent — back to Relay ${run.relay}. ${run.cells} left.`,
    );
    world.events.emit(PLAYER_RESPAWNED, { cause, cells: run.cells, relay: run.relay, tick });
    return true;
  }
  world.get(player, Health)!.current = 0;
  world.add(player, LethalHit, { cause });
  if (cause !== 'fell') world.events.emit(DAMAGE_TAKEN, { amount: 1, source: cause });
  return false;
}

/** Move each living critter to its deterministic patrol position for this tick. */
const patrolSystem: System = {
  name: 'game.patrol',
  phase: 'update',
  run({ world, tick, dt }: TickContext): void {
    for (const view of world
      .query({ has: [Critter, Patrol, Transform], none: [Squashed] })
      .views()) {
      view.get(Transform).position.x = patrolX(view.get(Patrol), tick, dt);
    }
  },
};

/**
 * Stomp vs gore. Runs after the mode has integrated positions (so overlaps reflect where bodies
 * actually are this tick). A descending player whose feet clear the critter's centre stomps it
 * (→ the critter's `Health` drops to 0, which `healthSystem` turns into `entity.died` →
 * `enemy.killed`), gets a bounce and extends the stomp streak; any other overlap gores the player.
 */
const stompGoreSystem: System = {
  name: 'game.stompgore',
  phase: 'physics',
  after: ['platformer.integrate'],
  run({ world, tick }: TickContext): void {
    const pv = world
      .query({ has: [Player, Transform, Velocity, TileCollider, Health], none: [Dead] })
      .first();
    if (!pv) return;
    const pt = pv.get(Transform).position;
    const pc = pv.get(TileCollider);
    const pvel = pv.get(Velocity);
    const phealth = pv.get(Health);
    if (phealth.current <= 0) return;

    for (const cv of world
      .query({ has: [Critter, Transform, TileCollider, Health], none: [Dead] })
      .views()) {
      const ch = cv.get(Health);
      if (ch.current <= 0) continue;
      const ct = cv.get(Transform).position;
      const cc = cv.get(TileCollider);

      const overlapX = abs(pt.x - ct.x) < pc.halfWidth + cc.halfWidth;
      const overlapY = abs(pt.y - ct.y) < pc.halfHeight + cc.halfHeight;
      if (!overlapX || !overlapY) continue;

      const feet = pt.y - pc.halfHeight;
      const descending = pvel.dy < 0;
      if (descending && feet >= ct.y - cc.halfHeight) {
        // Stomp: kill the critter (healthSystem → entity.died → enemy.killed) and bounce.
        ch.current = 0;
        pvel.dy = STOMP_BOUNCE;
        world.add(cv.entity, Squashed, { until: tick + SQUASH_TICKS });
        const run = pv.tryGet(CoyoteRun);
        if (run !== undefined) {
          run.stomps += 1;
          run.streak = tick - run.lastStompTick <= STREAK_WINDOW ? run.streak + 1 : 1;
          run.lastStompTick = tick;
          if (run.streak > run.bestStreak) run.bestStreak = run.streak;
          if (run.streak >= 2) {
            const label = ['DOUBLE', 'TRIPLE', 'QUADRUPLE'][run.streak - 2] ?? 'UNSTOPPABLE';
            toast(run, tick, `${label} STOMP! ×${run.streak}`);
            world.events.emit(STOMP_STREAK, { streak: run.streak, tick });
          }
        }
      } else {
        // Gore: a lethal hit (absorbed by a spare cell once a relay is lit).
        strike(world, pv.entity, 'critter', tick);
        return;
      }
    }
  },
};

/** Spring pads: a living player touching one while not rising is launched upward. */
const springSystem: System = {
  name: 'game.spring',
  phase: 'physics',
  after: ['platformer.integrate'],
  run({ world, tick }: TickContext): void {
    const pv = world
      .query({ has: [Player, Transform, Velocity, BodyState, Health], none: [Dead] })
      .first();
    if (!pv || pv.get(Health).current <= 0) return;
    const velocity = pv.get(Velocity);
    if (velocity.dy > 0) return;
    const p = pv.get(Transform).position;
    for (const sv of world.query({ has: [Spring, Trigger, Transform] }).views()) {
      if (!pointInTrigger(sv.get(Trigger), sv.get(Transform).position, p)) continue;
      velocity.dy = sv.get(Spring).power;
      const body = pv.get(BodyState);
      body.grounded = false;
      body.coyoteRemaining = 0;
      body.jumpBufferRemaining = 0;
      world.events.emit(SPRING_LAUNCHED, { name: sv.tryGet(Name)?.value ?? null, tick });
      return;
    }
  },
};

/**
 * Hazard and fall death. Runs in `postUpdate` before `content.health.death` so a lethal touch is
 * reflected in `Health` the same tick it happens. A player inside any `hazard` {@link Trigger}
 * volume, or fallen below {@link FELL_OUT_Y}, takes a lethal hit with a labelled cause.
 */
const hazardSystem: System = {
  name: 'game.hazard',
  phase: 'postUpdate',
  before: ['content.health.death'],
  run({ world, tick }: TickContext): void {
    const pv = livingPlayer(world);
    if (!pv) return;
    const health = pv.get(Health);
    if (health.current <= 0) return;
    const p = pv.get(Transform).position;

    if (p.y < FELL_OUT_Y) {
      strike(world, pv.entity, 'fell', tick);
      return;
    }

    for (const hv of world.query({ has: [Trigger, Transform] }).views()) {
      const trig = hv.get(Trigger);
      if (trig.kind !== 'hazard') continue;
      const center = hv.get(Transform).position;
      if (pointInTrigger(trig, center, p)) {
        strike(world, pv.entity, 'hazard', tick);
        return;
      }
    }
  },
};

/**
 * Cogs: the living player collects every cog within reach. Every {@link COGS_PER_CELL} cogs earns
 * a spare cell, and the last cog of the level emits `cogs.all`. A taken cog is never despawned —
 * presentation binds cogs by name and re-validates those names when it remounts mid-run — it is
 * marked `taken` and its `Sprite` (if any) is hidden.
 */
const cogSystem: System = {
  name: 'game.cogs',
  phase: 'postUpdate',
  after: ['game.hazard'],
  run({ world, tick }: TickContext): void {
    const pv = livingPlayer(world);
    if (!pv || pv.get(Health).current <= 0) return;
    const run = pv.tryGet(CoyoteRun);
    if (run === undefined) return;
    const p = pv.get(Transform).position;
    const cogs = world.query({ has: [Cog, Transform] }).views();
    const total = cogs.length;
    let collected = false;
    for (const cv of cogs) {
      const cog = cv.get(Cog);
      if (cog.taken) continue;
      const c = cv.get(Transform).position;
      if (abs(c.x - p.x) > COG_REACH_X || abs(c.y - p.y) > COG_REACH_Y) continue;
      const entity = cv.entity;
      cog.taken = true;
      const sprite = cv.tryGet(Sprite);
      if (sprite !== undefined) sprite.visible = false;
      collected = true;
      run.cogs += 1;
      world.events.emit(COG_COLLECTED, {
        name: world.get(entity, Name)?.value ?? null,
        cogs: run.cogs,
        total,
        tick,
      });
      if (run.cogs % COGS_PER_CELL === 0 && run.cells < MAX_CELLS) {
        run.cells += 1;
        toast(run, tick, `+1 SPARE CELL! ${run.cogs} cogs banked · ${run.cells} spare`);
        world.events.emit(CELL_GAINED, { cells: run.cells, tick });
      }
    }
    if (collected && run.cogs === total) {
      toast(run, tick, `EVERY COG RECOVERED! ${total}/${total}`, TOAST_TICKS * 2);
      world.events.emit(COGS_ALL, { total, tick });
    }
  },
};

/**
 * Relays: the living player's first touch lights a relay, makes it the respawn point and
 * recharges spare cells. Lighting it with every cog of its sector collected is a perfect sector.
 */
const relaySystem: System = {
  name: 'game.relay',
  phase: 'postUpdate',
  after: ['game.cogs'],
  run({ world, tick }: TickContext): void {
    const pv = livingPlayer(world);
    if (!pv || pv.get(Health).current <= 0) return;
    const run = pv.tryGet(CoyoteRun);
    if (run === undefined) return;
    const p = pv.get(Transform).position;
    for (const rv of world.query({ has: [Relay, Trigger, Transform] }).views()) {
      const relay = rv.get(Relay);
      if (relay.lit) continue;
      const center = rv.get(Transform).position;
      if (!pointInTrigger(rv.get(Trigger), center, p)) continue;
      relay.lit = true;
      if (relay.index > run.relay) {
        run.relay = relay.index;
        run.respawnX = center.x;
        run.respawnY = center.y - 0.5;
      }
      if (run.cells < RELAY_RECHARGE) run.cells = RELAY_RECHARGE;
      let missing = 0;
      for (const cv of world.query({ has: [Cog] }).views()) {
        const cog = cv.get(Cog);
        if (cog.sector === relay.index && !cog.taken) missing += 1;
      }
      toast(
        run,
        tick,
        missing === 0
          ? `RELAY ${relay.index} LIT · ${relay.title} PERFECT — every cog found!`
          : `RELAY ${relay.index} LIT · ${relay.title} cleared · spare cells recharged`,
        TOAST_TICKS + 30,
      );
      world.events.emit(RELAY_LIT, {
        relay: relay.index,
        title: relay.title,
        cells: run.cells,
        tick,
      });
      const cleared = SECTOR_CLEARED[relay.index - 1];
      if (cleared !== undefined) world.events.emit(cleared, { tick });
      if (missing === 0) world.events.emit(SECTOR_PERFECT, { sector: relay.index, tick });
    }
  },
};

/**
 * The two-altitude death mapping: translate this tick's generic `entity.died` facts into the
 * game's semantic vocabulary — `player.died { cause }` for the player, `enemy.killed { name }`
 * for a critter. Runs in `events`, after `healthSystem` has emitted `entity.died` in `postUpdate`.
 */
const deathMapSystem: System = {
  name: 'game.deathmap',
  phase: 'events',
  run({ world, tick }: TickContext): void {
    for (const ev of world.events.ofType<EntityDiedEvent>(ENTITY_DIED)) {
      const entity = ev.data.entity;
      if (world.has(entity, Player)) {
        const cause = world.get(entity, LethalHit)?.cause ?? 'unknown';
        world.events.emit(PLAYER_DIED, { cause, tick });
      } else if (world.has(entity, Critter)) {
        world.events.emit(ENEMY_KILLED, { name: ev.data.name, tick });
      }
    }
  },
};

/**
 * Whether the **living** player's collider centre is inside a goal trigger.
 *
 * The `none: [Dead]` is load-bearing, not defensive: without it a corpse still finishes the level.
 * Nothing in the mode stops driving a dead body — `platformer.intake` keeps steering it and
 * `platformer.gravity` keeps integrating it (both reported to the PM) — so a run that goes on
 * holding Right after a gore death rides the ferry, coyote-jumps and buffers onto the first relay
 * pillar. The game cannot stop the mode moving the corpse, but it can refuse to let it light a
 * relay or the beacon. Proven by `corpseCannotFinishTest`.
 *
 * A discriminated union rather than a `{ hit, entity }` pair: the miss branch has no `entity`
 * field at all, so there is nowhere to park a fake handle and nothing invalid can reach
 * `world.add`.
 */
function playerInGoal(world: World): { hit: true; entity: Entity } | { hit: false } {
  const pv = world.query({ has: [Player, Transform], none: [Dead] }).first();
  if (!pv) return { hit: false };
  const p = pv.get(Transform).position;
  for (const gv of world.query({ has: [Trigger, Transform], none: [Triggered] }).views()) {
    const trig = gv.get(Trigger);
    if (trig.kind !== 'goal') continue;
    if (pointInTrigger(trig, gv.get(Transform).position, p))
      return { hit: true, entity: gv.entity };
  }
  return { hit: false };
}

/** Emit `level.completed` exactly once, the tick the player enters the summit goal volume. */
const goalSystem: System = {
  name: 'game.goal',
  phase: 'postUpdate',
  run({ world, tick }: TickContext): void {
    const goal = playerInGoal(world);
    if (!goal.hit) return;
    const run = livingPlayer(world)?.tryGet(CoyoteRun);
    if (run === undefined) {
      world.events.emit(LEVEL_COMPLETED, { tick, cogs: 0, total: 0, falls: 0, rank: '' });
    } else {
      const total = world.query({ has: [Cog] }).count();
      run.finished = true;
      run.rank = rankRun(run.cogs, total, run.falls);
      toast(
        run,
        tick,
        `SUMMIT BEACON LIT! ${run.cogs}/${total} cogs · ${run.falls} spare cells spent · best streak ×${run.bestStreak} · RANK ${run.rank}`,
        1_000_000,
      );
      world.events.emit(LEVEL_COMPLETED, {
        tick,
        cogs: run.cogs,
        total,
        falls: run.falls,
        rank: run.rank,
      });
    }
    world.add(goal.entity, Triggered);
  },
};

/**
 * Hide stomped critters once their flattened frame has been seen. Like cogs, they are never despawned:
 * the dead critter stays in the world (`Dead`, `Squashed`) and only its `Sprite` stops drawing.
 */
const squashCleanupSystem: System = {
  name: 'game.squash',
  phase: 'cleanup',
  run({ world, tick }: TickContext): void {
    for (const view of world.query({ has: [Squashed, Sprite] }).views()) {
      const sprite = view.get(Sprite);
      if (sprite.visible !== false && view.get(Squashed).until <= tick) sprite.visible = false;
    }
  },
};

/** Derive the HUD strings from the run ledger. Pure presentation data; no gameplay reads them. */
const ledgerSystem: System = {
  name: 'game.ledger',
  phase: 'cleanup',
  run({ world }: TickContext): void {
    const pv = world.query({ has: [Player, CoyoteRun] }).first();
    if (!pv) return;
    const run = pv.get(CoyoteRun);
    run.cogsTotal = world.query({ has: [Cog] }).count();
    const dead = pv.has(Dead);
    run.objective = run.finished
      ? `The Amber Traverse is lit. Rank ${run.rank} — restart and chase every cog with no spare cell spent for rank S.`
      : dead
        ? 'Out of spare cells. Restart to take the traverse from the top.'
        : (OBJECTIVES[run.relay] ?? OBJECTIVES[OBJECTIVES.length - 1]!);
    run.status =
      `Cogs ${run.cogs}/${run.cogsTotal} · Spare cells ${run.cells} · ` +
      `Relays ${run.relay}/${RELAY_COUNT}` +
      (run.streak >= 2 ? ` · Streak ×${run.streak}` : '');
  },
};

/** All game-owned systems, in registration order (the scheduler resolves final order by phase). */
export const COYOTE_GAP_GAME_SYSTEMS: readonly System[] = [
  patrolSystem,
  stompGoreSystem,
  springSystem,
  hazardSystem,
  cogSystem,
  relaySystem,
  deathMapSystem,
  goalSystem,
  squashCleanupSystem,
  ledgerSystem,
];
