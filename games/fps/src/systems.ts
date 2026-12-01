/**
 * Sector Breach systems: the game-altitude rules that turn mode-level facts (a ray hit a named
 * thing, an entity's `Health` reached zero, the capsule stands somewhere) into the semantic beats
 * of a four-sector incursion — doors, telegraphed sentry fire, critical hits, takedown streaks,
 * pickups, checkpoints and suit reboots, sector clears, the reactor purge and the extraction.
 *
 * Two altitudes, deliberately not collapsed (CHARTER principle 6): the mode emits `hitscan.hit`
 * and `@aegis/content` emits the generic `entity.died`; these systems *read* those and *re-emit*
 * `door.opened`, `enemy.killed`, `player.died`, `level.completed` and the rest. All are pure
 * functions of the world + tick, using only `@aegis/core/math`, so a whole run is bit-reproducible
 * (ADR-0001). HUD text is derived state too: `missionHudSystem` writes it into {@link Mission}
 * every tick, so the presentation only ever reads strings the simulation produced.
 * @packageDocumentation
 */
import { Name, Transform } from '@aegis/core';
import type { Entity, EntityView, System, Vec3, World } from '@aegis/core';
import {
  DEG2RAD,
  abs,
  atan2,
  ceil,
  cos,
  dot3,
  floor,
  length3,
  max,
  min,
  normalize3,
  quatFromEuler,
  sqrt,
  sub3,
} from '@aegis/core/math';
import { ENTITY_DIED, Dead, Health, Trigger, Triggered, pointInTrigger } from '@aegis/content';
import type { EntityDiedEvent, TriggerData } from '@aegis/content';
import {
  CapsuleBody,
  FPS_COLLISION,
  FpsCamera,
  HITSCAN_HIT,
  Hitscan,
  LookState,
  WEAPON_FIRED,
  forwardFromLook,
  raycastGrid,
} from '@aegis/mode-fps';
import type { CollisionGrid, HitscanHitEvent } from '@aegis/mode-fps';
import {
  Checkpoint,
  Door,
  Enemy,
  GruntAi,
  LethalHit,
  Mission,
  Pickup,
  Player,
  Relay,
  Sector,
} from './components.js';
import type { GruntAiData, MissionData, PickupKind } from './components.js';

// --- semantic event vocabulary -------------------------------------------------------------

/** Payload of every door event (`door.opened`, `airlock.opened`, …). */
export interface DoorOpenedEvent {
  /** `Name` of the door that opened. */
  name: string;
}
/** `enemy.alerted` payload: a sentry acquired the player and began its telegraph. */
export interface EnemyAlertedEvent {
  name: string;
}
/** `enemy.damaged` payload. */
export interface EnemyDamagedEvent {
  /** `Name` of the sentry that was hit. */
  name: string;
  /** Damage dealt by this shot (doubled on a critical hit). */
  amount: number;
  /** The sentry's remaining `Health` after the hit. */
  remaining: number;
  /** Whether the round struck the optic crown. */
  critical: boolean;
}
/** `enemy.killed` payload. */
export interface EnemyKilledEvent {
  /** `Name` of the sentry that went down. */
  name: string;
  tick: number;
}
/** `damage.taken` payload (incoming damage to the player). */
export interface DamageTakenEvent {
  /** Damage dealt to the player. */
  amount: number;
  /** Who dealt it (the sentry's `Name`). */
  source: string;
  /** The player's remaining `Health` after the hit. */
  remaining: number;
}
/** `player.downed` payload: lethal damage absorbed by an emergency suit reboot. */
export interface PlayerDownedEvent {
  cause: string;
  /** Reboots left after this one. */
  reboots: number;
  tick: number;
}
/** `player.died` payload. */
export interface PlayerDiedEvent {
  /** Why the player died (`"coolant"`, `"killed"` or `"purge"`). */
  cause: string;
  tick: number;
}
/** Payload of every sector-secured event (`security.cleared`, `cargo.secured`, …). */
export interface SectorSecuredEvent {
  sector: string;
  label: string;
  bonus: number;
  tick: number;
}
/** `score.awarded` payload. */
export interface ScoreAwardedEvent {
  reason: string;
  amount: number;
  total: number;
}
/** `pickup.collected` payload. */
export interface PickupCollectedEvent {
  name: string;
  kind: PickupKind;
  amount: number;
}
/** `checkpoint.reached` payload. */
export interface CheckpointReachedEvent {
  name: string;
  label: string;
}
/** `relay.vented` payload. */
export interface RelayVentedEvent {
  name: string;
  vented: number;
  total: number;
}
/** `relay.shielded` payload: a relay was shot while its guard sector still stands. */
export interface RelayShieldedEvent {
  name: string;
}
/** `reactor.purged` payload. */
export interface ReactorPurgedEvent {
  tick: number;
  /** Seconds the player has to reach extraction. */
  seconds: number;
}
/** `level.completed` payload. */
export interface LevelCompletedEvent {
  tick: number;
}
/** `mission.debrief` payload, emitted with `level.completed`. */
export interface MissionDebriefEvent {
  score: number;
  rank: string;
  seconds: number;
  accuracy: number;
  cores: number;
  coresTotal: number;
  downs: number;
  timeBonus: number;
  vitalityBonus: number;
  accuracyBonus: number;
  coreBonus: number;
}

/** The blast door opens when the breach panel is shot. */
export const DOOR_OPENED = 'door.opened';
/** Airlock 07 opens when the security room is cleared. */
export const AIRLOCK_OPENED = 'airlock.opened';
/** The cargo-spine gate opens when the cargo spine is secured. */
export const CARGO_GATE_OPENED = 'cargo.gate.opened';
/** The gantry gate opens when the coolant gantry is secured. */
export const GANTRY_GATE_OPENED = 'gantry.gate.opened';
/** The extraction gate opens when the reactor is purged. */
export const EXTRACTION_OPENED = 'extraction.opened';
/** Every door event type the level's doors may emit. */
export const DOOR_EVENTS: readonly string[] = [
  DOOR_OPENED,
  AIRLOCK_OPENED,
  CARGO_GATE_OPENED,
  GANTRY_GATE_OPENED,
  EXTRACTION_OPENED,
];

/** K-09's security room is clear. */
export const SECURITY_CLEARED = 'security.cleared';
/** The cargo spine's sentries are down. */
export const CARGO_SECURED = 'cargo.secured';
/** The coolant gantry's sentries are down. */
export const GANTRY_SECURED = 'gantry.secured';
/** The reactor Warden and its escort are down. */
export const WARDEN_DESTROYED = 'warden.destroyed';
/** Every sector-secured event type the level's sectors may emit. */
export const SECTOR_EVENTS: readonly string[] = [
  SECURITY_CLEARED,
  CARGO_SECURED,
  GANTRY_SECURED,
  WARDEN_DESTROYED,
];

/** A sentry acquired the player and began its telegraph. */
export const ENEMY_ALERTED = 'enemy.alerted';
/** A sentry took a player hitscan hit. */
export const ENEMY_DAMAGED = 'enemy.damaged';
/** A sentry's `Health` reached zero. */
export const ENEMY_KILLED = 'enemy.killed';
/** A sentry hit the player. */
export const DAMAGE_TAKEN = 'damage.taken';
/** Lethal damage was absorbed by a suit reboot; the player is back at the last checkpoint. */
export const PLAYER_DOWNED = 'player.downed';
/** The player died for good (pit, lethal fire or purge with no reboot left), emitted once. */
export const PLAYER_DIED = 'player.died';
/** Points were awarded. */
export const SCORE_AWARDED = 'score.awarded';
/** A pickup was collected. */
export const PICKUP_COLLECTED = 'pickup.collected';
/** A checkpoint was reached. */
export const CHECKPOINT_REACHED = 'checkpoint.reached';
/** A reactor relay vented. */
export const RELAY_VENTED = 'relay.vented';
/** A reactor relay deflected a shot because the Warden still stands. */
export const RELAY_SHIELDED = 'relay.shielded';
/** All relays vented: the purge countdown is running. */
export const REACTOR_PURGED = 'reactor.purged';
/** The player reached extraction, emitted once. */
export const LEVEL_COMPLETED = 'level.completed';
/** The final score and rank, emitted with `level.completed`. */
export const MISSION_DEBRIEF = 'mission.debrief';

// --- tuning ---------------------------------------------------------------------------------

/** The eye height reused for line-of-sight rays (matches the FPS camera default). */
const EYE_HEIGHT = 1.6;
/** A takedown inside this many ticks of the previous one extends the streak. */
export const STREAK_WINDOW = 240;
/** How long a score callout stays on screen. */
const CALLOUT_TICKS = 150;
/** Ticks the reactor purge gives the player to reach extraction (20 s). */
export const PURGE_TICKS = 1200;
/** Weapon stats after the Vaultline overcharge. */
export const OVERCHARGE = { damage: 35, cooldownTicks: 8 } as const;
/** Score for venting one relay. */
const RELAY_POINTS = 200;
/** Ticks of each timed sentry pose. */
const FIRING_TICKS = 12;
const STAGGER_TICKS = 10;
const SHUTDOWN_TICKS = 33;
/** Par time for the time bonus (three minutes at 60 Hz). */
const PAR_TICKS = 10800;
/** Final-score thresholds for each rank, best first. */
export const RANKS: readonly (readonly [string, number])[] = [
  ['S', 14000],
  ['A', 10500],
  ['B', 7500],
  ['C', 0],
];

// --- helpers --------------------------------------------------------------------------------

function missionView(world: World): EntityView | undefined {
  return world.query({ has: [Mission] }).views()[0];
}

function missionOf(world: World): MissionData | undefined {
  return missionView(world)?.get(Mission);
}

function livingPlayer(world: World): EntityView | undefined {
  return world.query({ has: [Player, Transform, Health], none: [Dead] }).views()[0];
}

function nameOf(world: World, entity: Entity, fallback: string): string {
  return world.get(entity, Name)?.value ?? fallback;
}

/** Add points, emit `score.awarded`, and flash a callout. */
function award(world: World, tick: number, reason: string, amount: number, label: string): void {
  const mission = missionOf(world);
  if (mission === undefined || amount <= 0) return;
  mission.score += amount;
  world.events.emit<ScoreAwardedEvent>(SCORE_AWARDED, {
    reason,
    amount,
    total: mission.score,
  });
  callout(mission, tick, `${label}  +${amount}`);
}

/** Show `text` as the HUD callout for {@link CALLOUT_TICKS}. */
function callout(mission: MissionData, tick: number, text: string): void {
  mission.subtitle = text;
  mission.subtitleUntil = tick + CALLOUT_TICKS;
}

/** Whether the sentry is out of the fight (killed this tick or earlier). */
function isDown(view: EntityView): boolean {
  return view.has(Dead) || view.get(Health).current <= 0;
}

/** Yaw quaternion that turns a model authored facing `-Z` to face the horizontal `facing`. */
function faceToward(facing: Vec3): ReturnType<typeof quatFromEuler> {
  return quatFromEuler(atan2(-facing.x, -facing.z), 0, 0);
}

// --- sentries -------------------------------------------------------------------------------

/** Advance a timed pose; returns to `idle` (or the telegraph) when it runs out. */
function tickMode(ai: GruntAiData): void {
  if (ai.modeTicks <= 0) return;
  ai.modeTicks -= 1;
  if (ai.modeTicks > 0) return;
  if (ai.mode === 'down') ai.mode = 'offline';
  else if (ai.mode === 'firing' || ai.mode === 'stagger') ai.mode = ai.engaged ? 'alert' : 'idle';
}

/**
 * Sentry targeting and fire. Deterministic and RNG-free: a sentry sees the player when they are
 * within `range`, not occluded by a wall (a `raycastGrid` line-of-sight probe), and either inside
 * its fixed lane (`track: false`, the original K-09 rule) or inside its field of view (`track:
 * true`, which then turns it to follow the player). On acquisition it emits `enemy.alerted` and
 * telegraphs for `windup` ticks before its first shot; each shot costs the player `damage`
 * `Health` and re-arms after `fireInterval` ticks. Runs after the capsule has moved this tick.
 */
export const gruntAiSystem: System = {
  name: 'game.grunt.ai',
  phase: 'physics',
  after: ['fps.integrate'],
  run({ world }) {
    const grid = world.getResource(FPS_COLLISION) as CollisionGrid | undefined;
    if (grid === undefined) return;

    const player = livingPlayer(world);
    const mission = missionOf(world);

    for (const view of world.query({ has: [GruntAi, Transform, Health] }).views()) {
      const ai = view.get(GruntAi);
      if (ai.cooldownRemaining > 0) ai.cooldownRemaining -= 1;
      tickMode(ai);
      if (isDown(view) || player === undefined) continue;

      const playerHp = player.get(Health);
      const playerPos = player.get(Transform).position;
      const playerEye: Vec3 = { x: playerPos.x, y: playerPos.y + EYE_HEIGHT, z: playerPos.z };
      const gruntPos = view.get(Transform).position;
      const gruntEye: Vec3 = { x: gruntPos.x, y: gruntPos.y + EYE_HEIGHT, z: gruntPos.z };

      const toPlayer = sub3(playerEye, gruntEye);
      const dist = length3(toPlayer);
      let sees = dist <= ai.range && dist > 1e-6;
      if (sees && !ai.track) {
        // Lane rule: ahead of `facing` and within `lane` of its axis (|x| for a ±Z facing).
        const lateral = abs(toPlayer.x * ai.facing.z - toPlayer.z * ai.facing.x);
        sees = dot3(toPlayer, ai.facing) > 0 && lateral <= ai.lane;
      }
      const flat = sqrt(toPlayer.x * toPlayer.x + toPlayer.z * toPlayer.z);
      if (sees && ai.track && !ai.engaged && flat > 1e-6) {
        const along = (toPlayer.x * ai.facing.x + toPlayer.z * ai.facing.z) / flat;
        sees = along >= cos(ai.fovDeg * 0.5 * DEG2RAD);
      }
      if (sees) sees = raycastGrid(grid, gruntEye, normalize3(toPlayer), dist) === undefined;

      if (!sees) {
        if (ai.engaged) {
          ai.engaged = false;
          ai.alertRemaining = 0;
          if (ai.mode === 'alert') ai.mode = 'idle';
        }
        continue;
      }

      if (ai.track && flat > 1e-6) {
        ai.facing = { x: toPlayer.x / flat, y: 0, z: toPlayer.z / flat };
        view.get(Transform).rotation = faceToward(ai.facing);
      }
      if (!ai.engaged) {
        ai.engaged = true;
        ai.alertRemaining = ai.windup;
        if (ai.mode === 'idle') ai.mode = 'alert';
        world.events.emit<EnemyAlertedEvent>(ENEMY_ALERTED, {
          name: nameOf(world, view.entity, 'sentry'),
        });
      }
      if (ai.alertRemaining > 0) {
        ai.alertRemaining -= 1;
        continue;
      }
      if (ai.cooldownRemaining > 0) continue;

      playerHp.current -= ai.damage;
      ai.cooldownRemaining = ai.fireInterval;
      ai.mode = 'firing';
      ai.modeTicks = FIRING_TICKS;
      if (mission !== undefined) mission.damageTaken += ai.damage;
      world.events.emit<DamageTakenEvent>(DAMAGE_TAKEN, {
        amount: ai.damage,
        source: nameOf(world, view.entity, 'grunt'),
        remaining: playerHp.current,
      });
    }
  },
};

/**
 * Score the shots and apply critical hits. The mode has already applied the weapon's base damage
 * to whatever the ray struck; a round that struck a live sentry at or above its optic crown
 * (`critY`) deals the base damage again. Emits `enemy.damaged` for every sentry hit, staggers the
 * sentry, and — a sentry that is shot always knows where from — engages it if it was idle.
 * Runs before content's death resolution so a critical killing blow kills on the same tick.
 */
export const enemyDamageSystem: System = {
  name: 'game.enemy.damage',
  phase: 'postUpdate',
  before: ['content.health.death'],
  run({ world }) {
    const mission = missionOf(world);
    const hits = world.events.ofType<HitscanHitEvent>(HITSCAN_HIT);
    if (mission !== undefined) {
      mission.shots += world.events.ofType(WEAPON_FIRED).length;
      // Accuracy counts every round that struck something shootable (sentry, panel or relay).
      mission.hits += hits.filter((e) => e.data.target !== 'wall').length;
    }
    if (hits.length === 0) return;

    const shooter = world.query({ has: [Player, Hitscan, Transform] }).views()[0];
    const amount = shooter?.get(Hitscan).damage ?? 0;
    let eye: Vec3 | undefined;
    let dir: Vec3 | undefined;
    const look = shooter?.tryGet(LookState);
    const camera = shooter?.tryGet(FpsCamera);
    if (shooter !== undefined && look !== undefined && camera !== undefined) {
      const p = shooter.get(Transform).position;
      eye = { x: p.x, y: p.y + camera.eyeHeight, z: p.z };
      dir = forwardFromLook(look.yawDeg, look.pitchDeg);
    }

    const sentries = world.query({ has: [Enemy, Name, Health, GruntAi, Transform] }).views();
    for (const hit of hits) {
      const sentry = sentries.find((v) => v.get(Name).value === hit.data.target);
      if (sentry === undefined) continue;
      const hp = sentry.get(Health);
      const ai = sentry.get(GruntAi);
      let critical = false;
      if (!sentry.has(Dead)) {
        if (eye !== undefined && dir !== undefined) {
          const hitY = eye.y + dir.y * hit.data.distance;
          critical = hitY - sentry.get(Transform).position.y >= ai.critY;
        }
        if (critical) hp.current -= amount;
        ai.lastHitCritical = critical;
        if (mission !== undefined && critical) mission.crits += 1;
        if (hp.current > 0) {
          ai.mode = 'stagger';
          ai.modeTicks = STAGGER_TICKS;
          if (!ai.engaged) {
            ai.engaged = true;
            ai.alertRemaining = ai.windup;
          }
        }
      }
      world.events.emit<EnemyDamagedEvent>(ENEMY_DAMAGED, {
        name: hit.data.target,
        amount: critical ? amount * 2 : amount,
        remaining: hp.current,
        critical,
      });
    }
  },
};

/**
 * The hazards: if the player's feet drop into a `hazard` trigger volume (the coolant), the hit is
 * lethal. Hazards re-arm — a player rebooted at a checkpoint can fall in again — so this does not
 * latch the trigger; it zeroes `Health` and latches {@link LethalHit} with the cause instead, and
 * the reboot or death is resolved downstream exactly as for lethal fire.
 */
export const hazardSystem: System = {
  name: 'game.hazard',
  phase: 'postUpdate',
  before: ['content.health.death'],
  run({ world }) {
    const player = livingPlayer(world);
    if (player === undefined) return;
    const health = player.get(Health);
    if (health.current <= 0) return;
    const feet = player.get(Transform).position;
    for (const view of world.query({ has: [Trigger, Transform] }).views()) {
      const trigger = view.get(Trigger) as TriggerData;
      if (trigger.kind !== 'hazard') continue;
      if (!pointInTrigger(trigger, view.get(Transform).position, feet)) continue;
      const cause = typeof trigger.data?.['cause'] === 'string' ? trigger.data['cause'] : 'coolant';
      health.current = 0;
      world.add(player.entity, LethalHit, { cause });
      return;
    }
  },
};

/**
 * The reactor purge countdown. Once every relay has vented the player has {@link PURGE_TICKS} to
 * reach extraction; when it runs out the purge is lethal, and no suit reboot survives it.
 */
export const purgeSystem: System = {
  name: 'game.purge',
  phase: 'postUpdate',
  before: ['content.health.death'],
  run({ world }) {
    const mission = missionOf(world);
    if (mission === undefined || mission.purgeRemaining <= 0) return;
    mission.purgeRemaining -= 1;
    if (mission.purgeRemaining > 0) return;
    mission.purging = false;
    const player = livingPlayer(world);
    if (player === undefined) return;
    player.get(Health).current = 0;
    world.add(player.entity, LethalHit, { cause: 'purge' });
  },
};

/**
 * Emergency suit reboots. When lethal damage lands and the suit still has a reboot, the player is
 * restored — full health, at the last checkpoint, facing its yaw — instead of dying; the sentries
 * lose their lock. With no reboot left (or against the purge) the damage stands, and content's
 * `healthSystem` turns it into a real death.
 */
export const rebootSystem: System = {
  name: 'game.reboot',
  phase: 'postUpdate',
  after: ['game.hazard', 'game.purge', 'game.enemy.damage'],
  before: ['content.health.death'],
  run({ world, tick }) {
    const player = livingPlayer(world);
    const mission = missionOf(world);
    if (player === undefined || mission === undefined) return;
    const health = player.get(Health);
    if (health.current > 0) return;
    const cause = world.get(player.entity, LethalHit)?.cause ?? 'killed';
    if (cause === 'purge' || mission.reboots <= 0) return;

    mission.reboots -= 1;
    mission.downs += 1;
    health.current = health.max;
    if (world.get(player.entity, LethalHit) !== undefined) world.remove(player.entity, LethalHit);
    const position = player.get(Transform).position;
    position.x = mission.respawn.x;
    position.y = mission.respawn.y;
    position.z = mission.respawn.z;
    const body = player.tryGet(CapsuleBody);
    if (body !== undefined) {
      body.velocity = { x: 0, y: 0, z: 0 };
      body.grounded = true;
    }
    const look = player.tryGet(LookState);
    if (look !== undefined) {
      look.yawDeg = mission.respawnYaw;
      look.pitchDeg = 0;
    }
    for (const view of world.query({ has: [GruntAi] }).views()) {
      const ai = view.get(GruntAi);
      ai.engaged = false;
      ai.alertRemaining = 0;
      if (ai.mode === 'alert') ai.mode = 'idle';
    }
    callout(
      mission,
      tick,
      mission.reboots === 0
        ? 'SUIT REBOOT  -  LAST REBOOT SPENT'
        : `SUIT REBOOT  -  ${mission.reboots} LEFT`,
    );
    world.events.emit<PlayerDownedEvent>(PLAYER_DOWNED, { cause, reboots: mission.reboots, tick });
  },
};

/**
 * Map the generic `entity.died` to the game's semantic deaths: an {@link Enemy} becomes
 * `enemy.killed` (and a scored takedown), the {@link Player} becomes `player.died`. Runs after
 * `@aegis/content`'s `healthSystem` (which fires `entity.died` once and latches `Dead`), so each
 * maps exactly once. The player's `cause` comes from the {@link LethalHit} the killing blow
 * latched — `"coolant"`, `"purge"`, or `"killed"` for lethal sentry fire.
 *
 * Takedowns score the sentry's `points`, half again for a critical killing blow, and a streak
 * bonus for every takedown chained inside {@link STREAK_WINDOW}.
 */
export const deathMappingSystem: System = {
  name: 'game.death.map',
  phase: 'postUpdate',
  after: ['content.health.death'],
  run({ world, tick }) {
    for (const ev of world.events.ofType<EntityDiedEvent>(ENTITY_DIED)) {
      const entity = ev.data.entity as Entity;
      const name = ev.data.name ?? 'unknown';
      if (world.get(entity, Enemy) !== undefined) {
        world.events.emit<EnemyKilledEvent>(ENEMY_KILLED, { name, tick });
        const ai = world.get(entity, GruntAi);
        if (ai !== undefined) {
          ai.mode = 'down';
          ai.modeTicks = SHUTDOWN_TICKS;
          ai.engaged = false;
        }
        const mission = missionOf(world);
        if (mission === undefined || ai === undefined) continue;
        mission.kills += 1;
        mission.streak = tick <= mission.streakUntil ? mission.streak + 1 : 1;
        mission.streakUntil = tick + STREAK_WINDOW;
        const precision = ai.lastHitCritical ? floor(ai.points / 2) : 0;
        const chain = 50 * (mission.streak - 1);
        const label =
          mission.streak >= 4
            ? 'RAMPAGE'
            : mission.streak === 3
              ? 'TRIPLE TAKEDOWN'
              : mission.streak === 2
                ? 'DOUBLE TAKEDOWN'
                : ai.lastHitCritical
                  ? 'PRECISION TAKEDOWN'
                  : 'TAKEDOWN';
        award(world, tick, 'takedown', ai.points + precision + chain, label);
      } else if (world.get(entity, Player) !== undefined) {
        const cause = world.get(entity, LethalHit)?.cause ?? 'killed';
        world.events.emit<PlayerDiedEvent>(PLAYER_DIED, { cause, tick });
      }
    }
  },
};

/**
 * Sector clears. A {@link Sector} is secured the tick its last sentry goes down: it emits its own
 * event (the HUD milestone and, usually, what opens the next door) and pays its bonus.
 */
export const sectorSystem: System = {
  name: 'game.sectors',
  phase: 'postUpdate',
  after: ['game.death.map'],
  run({ world, tick }) {
    const sentries = world.query({ has: [GruntAi, Health] }).views();
    for (const view of world.query({ has: [Sector] }).views()) {
      const sector = view.get(Sector);
      if (sector.secured) continue;
      const guards = sentries.filter((s) => s.get(GruntAi).sector === sector.id);
      if (guards.length === 0 || !guards.every(isDown)) continue;
      sector.secured = true;
      world.events.emit<SectorSecuredEvent>(sector.event, {
        sector: sector.id,
        label: sector.label,
        bonus: sector.bonus,
        tick,
      });
      award(world, tick, 'sector', sector.bonus, `${sector.label} SECURED`);
    }
  },
};

/**
 * The reactor relays. A shot on a {@link Relay} is deflected (`relay.shielded`) while its guard
 * sector stands; afterwards it vents. Venting the last one emits `reactor.purged` and starts the
 * purge countdown.
 */
export const relaySystem: System = {
  name: 'game.relays',
  phase: 'postUpdate',
  after: ['game.sectors'],
  run({ world, tick }) {
    const hits = world.events.ofType<HitscanHitEvent>(HITSCAN_HIT);
    if (hits.length === 0) return;
    const relays = world.query({ has: [Relay, Name] }).views();
    if (relays.length === 0) return;
    const secured = new Set(
      world
        .query({ has: [Sector] })
        .views()
        .filter((v) => v.get(Sector).secured)
        .map((v) => v.get(Sector).id),
    );
    const mission = missionOf(world);
    for (const hit of hits) {
      const relay = relays.find((v) => v.get(Name).value === hit.data.target);
      if (relay === undefined) continue;
      const data = relay.get(Relay);
      if (data.vented) continue;
      if (data.requires !== '' && !secured.has(data.requires)) {
        world.events.emit<RelayShieldedEvent>(RELAY_SHIELDED, { name: hit.data.target });
        if (mission !== undefined)
          callout(mission, tick, 'RELAY SHIELDED  -  DESTROY THE WARDEN FIRST');
        continue;
      }
      data.vented = true;
      const vented = relays.filter((v) => v.get(Relay).vented).length;
      world.events.emit<RelayVentedEvent>(RELAY_VENTED, {
        name: hit.data.target,
        vented,
        total: relays.length,
      });
      award(world, tick, 'relay', RELAY_POINTS, `RELAY ${vented}/${relays.length} VENTED`);
      if (vented === relays.length && mission !== undefined) {
        mission.purgeRemaining = PURGE_TICKS;
        mission.purging = true;
        world.events.emit<ReactorPurgedEvent>(REACTOR_PURGED, {
          tick,
          seconds: PURGE_TICKS / 60,
        });
        callout(mission, tick, 'REACTOR PURGE INITIATED  -  RUN FOR EXTRACTION');
      }
    }
  },
};

/**
 * Doors. A {@link Door} opens the tick its lock is satisfied — a hitscan ray names its button, or
 * its `opensOn` event was emitted this tick — by flipping every `door` cell inside its footprint
 * non-solid (a door opening is deterministic simulation state carried in the hashed grid resource,
 * per the geometry note), then emits its own event exactly once.
 */
export const doorSystem: System = {
  name: 'game.door',
  phase: 'postUpdate',
  after: ['game.relays'],
  run({ world }) {
    const grid = world.getResource(FPS_COLLISION) as CollisionGrid | undefined;
    if (grid === undefined) return;
    const hits = world.events.ofType<HitscanHitEvent>(HITSCAN_HIT).map((e) => e.data.target);

    for (const view of world.query({ has: [Door, Transform] }).views()) {
      const door = view.get(Door);
      if (door.open) continue;
      const unlocked =
        door.lock === 'button'
          ? hits.includes(door.button)
          : door.opensOn !== '' && world.events.ofType(door.opensOn).length > 0;
      if (!unlocked) continue;

      const at = view.get(Transform).position;
      for (let row = 0; row < grid.height; row++) {
        for (let col = 0; col < grid.width; col++) {
          const cell = grid.cells[row * grid.width + col];
          if (cell === undefined || !cell.door) continue;
          const cx = grid.origin.x + col * grid.tileSize;
          const cz = grid.origin.z + (grid.height - 1 - row) * grid.tileSize;
          if (abs(cx - at.x) <= door.half.x && abs(cz - at.z) <= door.half.z) cell.solid = false;
        }
      }
      door.open = true;
      world.events.emit<DoorOpenedEvent>(door.emits, {
        name: nameOf(world, view.entity, 'door'),
      });
    }
  },
};

/**
 * Pickups, collected by walking over them: a med kit restores health (and is left on the floor
 * while the suit is already at full health), a data core scores, and the Vaultline overcharge
 * permanently raises the rifle's damage and rate of fire.
 */
export const pickupSystem: System = {
  name: 'game.pickups',
  phase: 'postUpdate',
  after: ['game.death.map'],
  run({ world, tick }) {
    const player = livingPlayer(world);
    const mission = missionOf(world);
    if (player === undefined || mission === undefined) return;
    const feet = player.get(Transform).position;
    const health = player.get(Health);
    for (const view of world.query({ has: [Pickup, Transform] }).views()) {
      const item = view.get(Pickup);
      if (item.collected) continue;
      const at = view.get(Transform).position;
      const dx = feet.x - at.x;
      const dz = feet.z - at.z;
      if (dx * dx + dz * dz > item.radius * item.radius || abs(feet.y - at.y) > 1.5) continue;
      if (item.kind === 'med' && health.current >= health.max) continue;

      item.collected = true;
      const name = nameOf(world, view.entity, 'pickup');
      world.events.emit<PickupCollectedEvent>(PICKUP_COLLECTED, {
        name,
        kind: item.kind,
        amount: item.amount,
      });
      if (item.kind === 'med') {
        const restored = min(item.amount, health.max - health.current);
        health.current += restored;
        callout(mission, tick, `MED KIT  +${restored} HEALTH`);
      } else if (item.kind === 'core') {
        mission.cores += 1;
        award(world, tick, 'core', item.amount, `DATA CORE ${mission.cores}/${mission.coresTotal}`);
      } else {
        const weapon = player.tryGet(Hitscan);
        if (weapon !== undefined) {
          weapon.damage = OVERCHARGE.damage;
          weapon.cooldownTicks = OVERCHARGE.cooldownTicks;
        }
        mission.overcharged = true;
        award(world, tick, 'overcharge', item.amount, 'VAULTLINE OVERCHARGED');
      }
    }
  },
};

/** Checkpoints: reaching one moves the suit-reboot point there, once. */
export const checkpointSystem: System = {
  name: 'game.checkpoints',
  phase: 'postUpdate',
  after: ['game.death.map'],
  run({ world, tick }) {
    const player = livingPlayer(world);
    const mission = missionOf(world);
    if (player === undefined || mission === undefined) return;
    const feet = player.get(Transform).position;
    for (const view of world.query({ has: [Checkpoint, Transform] }).views()) {
      const point = view.get(Checkpoint);
      if (point.reached) continue;
      const at = view.get(Transform).position;
      if (abs(feet.x - at.x) > point.half.x || abs(feet.z - at.z) > point.half.z) continue;
      point.reached = true;
      mission.respawn = { x: at.x, y: at.y, z: at.z };
      mission.respawnYaw = point.yaw;
      world.events.emit<CheckpointReachedEvent>(CHECKPOINT_REACHED, {
        name: nameOf(world, view.entity, 'checkpoint'),
        label: point.label,
      });
      callout(mission, tick, `CHECKPOINT  -  ${point.label}`);
    }
  },
};

/** Fire `emit` once when the player's feet enter a `once` trigger of `kind`, latching it. */
function detectTriggerOnce(
  world: World,
  kind: string,
  playerFeet: Vec3,
  emit: (data: TriggerData) => void,
): void {
  for (const view of world.query({ has: [Trigger, Transform], none: [Triggered] }).views()) {
    const trigger = view.get(Trigger);
    if (trigger.kind !== kind) continue;
    const center = view.get(Transform).position;
    if (!pointInTrigger(trigger, center, playerFeet)) continue;
    emit(trigger);
    world.add(view.entity, Triggered);
  }
}

/** The rank a final score earns. */
export function rankFor(score: number): string {
  for (const [rank, threshold] of RANKS) if (score >= threshold) return rank;
  return 'C';
}

/**
 * Extraction: reaching the goal trigger completes the level, once — and only for a **living**
 * player. The `none: [Dead]` is load-bearing: `fps.intake` has no dead guard, so a corpse is still
 * steered, and without it a run that kept walking after dying would emit `player.died` and
 * `level.completed` together. Completion stops the purge and settles the debrief: the score plus
 * time, vitality, accuracy and archive bonuses, and the rank they earn.
 */
export const goalSystem: System = {
  name: 'game.goal',
  phase: 'postUpdate',
  run({ world, tick }) {
    const player = livingPlayer(world);
    if (player === undefined) return;
    const feet = player.get(Transform).position;
    detectTriggerOnce(world, 'goal', feet, () => {
      world.events.emit<LevelCompletedEvent>(LEVEL_COMPLETED, { tick });
      const mission = missionOf(world);
      if (mission === undefined) return;
      mission.purgeRemaining = -1;
      mission.purging = false;
      const accuracy = mission.shots === 0 ? 0 : floor((mission.hits * 100) / mission.shots);
      const timeBonus = max(0, floor((PAR_TICKS - tick) / 2));
      const vitalityBonus = player.get(Health).current * 10 + mission.reboots * 750;
      const accuracyBonus = accuracy * 20;
      const coreBonus = mission.coresTotal > 0 && mission.cores === mission.coresTotal ? 1000 : 0;
      mission.finalScore = mission.score + timeBonus + vitalityBonus + accuracyBonus + coreBonus;
      mission.rank = rankFor(mission.finalScore);
      world.events.emit<MissionDebriefEvent>(MISSION_DEBRIEF, {
        score: mission.finalScore,
        rank: mission.rank,
        seconds: floor(tick / 60),
        accuracy,
        cores: mission.cores,
        coresTotal: mission.coresTotal,
        downs: mission.downs,
        timeBonus,
        vitalityBonus,
        accuracyBonus,
        coreBonus,
      });
      callout(mission, tick, `SECTOR 09 SECURED  -  RANK ${mission.rank}`);
      mission.subtitleUntil = tick + 100000;
    });
  },
};

/** `mm:ss` for a tick count at 60 Hz. */
function clock(ticks: number): string {
  const seconds = ceil(max(0, ticks) / 60);
  const mm = floor(seconds / 60);
  const ss = seconds - mm * 60;
  return `${mm}:${ss < 10 ? '0' : ''}${ss}`;
}

/** Remaining/total sentries of a sector, as a fraction string. */
function sectorProgress(world: World, id: string): string {
  const guards = world
    .query({ has: [GruntAi, Health] })
    .views()
    .filter((v) => v.get(GruntAi).sector === id);
  const down = guards.filter(isDown).length;
  return `${down}/${guards.length}`;
}

/**
 * Derive the HUD strings from mission state, last in the tick: the current objective, a
 * contextual prompt, the score line and the callout. Pure presentation state, but written by the
 * simulation so the page never computes gameplay text itself.
 */
export const missionHudSystem: System = {
  name: 'game.mission.hud',
  phase: 'postUpdate',
  after: ['game.goal', 'game.door', 'game.pickups', 'game.checkpoints', 'game.sectors'],
  run({ world, tick }) {
    const mission = missionOf(world);
    if (mission === undefined) return;
    const secured = new Map(
      world
        .query({ has: [Sector] })
        .views()
        .map((v) => [v.get(Sector).id, v.get(Sector).secured] as const),
    );
    const doors = new Map(
      world
        .query({ has: [Door, Name] })
        .views()
        .map((v) => [v.get(Name).value, v.get(Door).open] as const),
    );
    const relays = world.query({ has: [Relay] }).views();
    const vented = relays.filter((v) => v.get(Relay).vented).length;
    const player = world.query({ has: [Player, Transform] }).views()[0];
    const dead = player === undefined || player.has(Dead);
    const z = player?.get(Transform).position.z ?? 0;

    let objective: string;
    let prompt = '';
    if (mission.rank !== '') {
      objective = `Extracted  -  final score ${mission.finalScore}  -  rank ${mission.rank}`;
      prompt = 'Restart to chase a higher rank';
    } else if (dead) {
      objective = 'Suit lost  -  restart from Arrival Bay';
    } else if (mission.purgeRemaining >= 0) {
      objective = `PURGE IN ${clock(mission.purgeRemaining)}  -  reach the extraction pad`;
    } else if (secured.get('D') === true) {
      objective = `Reactor Core: vent the coolant relays (${vented}/${relays.length})`;
      if (vented === 0) prompt = 'Shoot the three amber relays on the reactor walls';
    } else if (secured.get('C') === true) {
      objective = `Reactor Core: destroy the Warden and its escort (${sectorProgress(world, 'D')})`;
      if (z > 66) prompt = 'Use the reactor column as cover  -  crown hits deal double damage';
    } else if (secured.get('B') === true) {
      objective = `Coolant Gantry: cross the gaps, silence the sentries (${sectorProgress(world, 'C')})`;
      if (z > 44 && z < 47) prompt = 'Jump each coolant gap  -  the last one is wider';
    } else if (secured.get('A') === true) {
      objective = `Cargo Spine: neutralize the sentries (${sectorProgress(world, 'B')})`;
      if (z > 20 && z < 25)
        prompt = 'Sentries telegraph before they fire  -  aim for the optic crown';
    } else if (doors.get('blast-door') === true) {
      objective = 'Coolant Transfer: jump the coolant and disable K-09';
      if (z > 8 && z < 12) prompt = 'Jump the coolant gap';
    } else {
      objective = 'Arrival Bay: breach the blast door';
      prompt = 'Shoot the amber breach panel on the east wall';
    }

    const streak =
      mission.streak > 1 && tick <= mission.streakUntil ? `  |  STREAK x${mission.streak}` : '';
    const weapon = mission.overcharged ? '  |  V-7 OVERCHARGED' : '';
    mission.objective = objective;
    mission.prompt = prompt;
    mission.status =
      `SCORE ${mission.score}  |  CORES ${mission.cores}/${mission.coresTotal}` +
      `  |  REBOOTS ${mission.reboots}${weapon}${streak}`;
    if (mission.subtitleUntil <= tick) mission.subtitle = '';
  },
};

/** The game's systems, layered on top of {@link FPS_SYSTEMS} and content's `healthSystem`. */
export const SECTOR_BREACH_SYSTEMS: readonly System[] = [
  gruntAiSystem,
  enemyDamageSystem,
  hazardSystem,
  purgeSystem,
  rebootSystem,
  deathMappingSystem,
  sectorSystem,
  relaySystem,
  doorSystem,
  pickupSystem,
  checkpointSystem,
  goalSystem,
  missionHudSystem,
];
