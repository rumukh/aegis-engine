/**
 * "Sector Breach" — the game's acceptance specification, expressed as headless
 * {@link defineGameTest}s (CHARTER principle 7: the game *is* the mode's acceptance test).
 *
 * ## Why this file is named `*.gametest.ts`
 * `aegis test` discovers, by default, any compiled module matching `*.gametest.js` / `.mjs` /
 * `.cjs` and runs **every** `GameTest` it exports. These blocks used to live inside the vitest
 * file in `test/`, which `tsconfig.json` excludes from the build — so they were never compiled,
 * never discovered, and `aegis test` reported a green summary covering the platformer alone.
 * Living here, in `src/`, under the shared convention, fixes that; `test/` keeps the vitest runner
 * plus the checks that are about the *repository* rather than the playthrough (determinism across
 * runs, floorplan drift, script drift, assets).
 *
 * Deliberately **not** re-exported from `index.ts`: `@aegis/game-fps`'s entry point is imported by
 * the browser renderer, and the game tests pull in the harness. Same arrangement as the platformer.
 *
 * ## The playthroughs
 * - {@link sectorBreach} — the completing run through all four sectors: breach, the security
 *   room, the cargo spine, the coolant gantry and the reactor, then extraction under the purge.
 *   It also carries the two shots that make `raycastGrid` and pitch load-bearing.
 * - {@link sectorBreachPitDeath} — the lose path from the start: three falls into the first
 *   coolant pit, two absorbed by suit reboots at the spawn point, the third a real death.
 * - {@link sectorBreachCheckpointReboot} — a fall on the gantry restores the player at the gantry
 *   checkpoint, not the spawn, and hazards re-arm.
 * - {@link sectorBreachPurge} — vent the reactor and dawdle: the purge kills, reboots or not.
 * - {@link sectorBreachWallSlide} — a collision probe, because the winning run never grinds a
 *   wall.
 * @packageDocumentation
 */
import { defineGameTest, expectSim } from '@aegis/harness';
import type { SimResult } from '@aegis/harness';
import { Health } from '@aegis/content';
import { hashString, Transform } from '@aegis/core';
import { clamp, round, sqrt } from '@aegis/core/math';
import type { StateHash, World } from '@aegis/core';
import { CapsuleBody, FPS_COLLISION, Hitscan } from '@aegis/mode-fps';
import type { CollisionGrid } from '@aegis/mode-fps';
import { Mission } from './components.js';
import { sectorBreachPlugin } from './plugin.js';
import { OVERCHARGE, PURGE_TICKS } from './systems.js';

/** The scene every playthrough runs, relative to the repository root. */
export const SCENE = 'games/fps/levels/sector-breach.scene.json';
/** The seed every Sector Breach run uses. */
export const SEED = 'poc-fps';
/** Tick budget of the completing run: `level.completed` lands at t1759; the tail exercises the invariants. */
export const TICKS = 1900;

/**
 * Arrival Bay through the gantry sniper: the breach, K-09, the cargo spine, and the first shot
 * across the coolant. Shared by the winning run and the gantry-reboot probe.
 */
const ARRIVAL_TO_GANTRY = `
  press Fire @4
  aim 90 0 @8
  press Fire @20
  aim -90 0 @24
  axis Forward 1 24..64
  aim 0 0 @64
  axis Forward 1 64..84
  aim 90 0 @84
  axis Forward 1 84..124
  aim 0 0 @124
  axis Forward 1 124..188
  aim 0 -40 @160
  press Fire @164
  aim 0 0 @172
  press Jump @188
  axis Forward 1 188..234
  aim 0 8 @236
  press Fire @240
  aim 0 0 @248
  axis Forward 1 250..346
  axis Forward 1 346..365
  aim -42.71 1.7 @365
  press Fire @366
  aim 42.71 1.7 @372
  press Fire @378
  aim -90 0 @380
  axis Forward 1 380..455
  aim 90 0 @455
  axis Forward 1 455..500
  aim 0 0 @500
  axis Forward 1 500..510
  aim 14.6 2.6 @511
  press Fire @512
  press Fire @524
  aim 49.2 1.0 @530
  press Fire @536
  aim 0 0 @540
  axis Forward 1 540..665
  aim -90 0 @665
  axis Forward 1 665..697
  aim 90 0 @697
  axis Forward 1 697..759
  aim 0 0 @759
  axis Forward 1 759..804
  axis Forward 1 804..823
  aim 7.3 0.9 @823
  press Fire @824
`;

/** The gantry jumps through the last relay: shared by the winning run and the purge probe. */
const GANTRY_TO_RELAYS = `
  aim 0 0 @826
  press Jump @826
  axis Forward 1 826..866
  aim -10.7 1.4 @867
  press Fire @868
  aim -90 0 @870
  axis Forward 1 870..895
  aim 0 0 @895
  press Jump @905
  axis Forward 1 895..951
  aim 90 0 @951
  axis Forward 1 951..1006
  aim 0 0 @1006
  press Jump @1006
  axis Forward 1 1006..1056
  aim -90 0 @1056
  axis Forward 1 1056..1086
  aim 0 0 @1086
  axis Forward 1 1086..1141
  axis Forward 1 1141..1146
  aim 16.39 0 @1146
  press Fire @1147
  aim 90 0 @1150
  axis Forward 1 1150..1180
  aim 0 0 @1180
  axis Forward 1 1180..1240
  aim -20.56 8.6 @1241
  press Fire @1242
  press Fire @1250
  press Fire @1258
  press Fire @1266
  press Fire @1274
  press Fire @1282
  press Fire @1290
  press Fire @1298
  press Fire @1306
  aim 0 0 @1308
  axis Forward 1 1308..1358
  aim 36.87 3 @1359
  press Fire @1360
  aim -66.04 1.5 @1364
  press Fire @1368
  aim 101.3 0 @1372
  press Fire @1376
  aim -95.2 0 @1380
  press Fire @1384
  aim 18.43 0 @1388
  press Fire @1392
`;

/** Under the purge: the last data core, then the extraction pad. */
const EXTRACTION = `
  aim 153.43 0 @1394
  axis Forward 1 1394..1499
  aim 0 0 @1499
  axis Forward 1 1499..1653
  aim -90 0 @1653
  axis Forward 1 1653..1730
  aim 0 0 @1730
  axis Forward 1 1730..1770
`;

/**
 * The tuned playthrough (ADR-0004 DSL), mirrored by `play/sector-breach.input`.
 *
 * Inlined rather than `readFileSync`-ed, so importing this module — which `aegis test` does, from
 * whatever directory it was invoked in — never touches the filesystem. The two copies are pinned
 * together by a drift test in `test/sector-breach.test.ts`, exactly as iso and the platformer do.
 */
export const SECTOR_BREACH_SCRIPT = ARRIVAL_TO_GANTRY + GANTRY_TO_RELAYS + EXTRACTION;

/**
 * The golden state hash of the completing run (seed `poc-fps`, {@link TICKS} ticks, the tuned
 * script). Pinned as a literal — not `result.hash`, which is self-referential and can never fail —
 * so an accidental change to the mode's physics, the sentry AI, the scoring, the scene, or the
 * script is caught as a hash drift. If you change the design on purpose, re-derive this from a run
 * and update it deliberately.
 */
export const GOLDEN_HASH = '506203ad3b4c5fec';

/**
 * Golden digest of the **whole per-tick hash timeline**.
 *
 * `GOLDEN_HASH` alone is nearly blind to dynamics, because the run ends at rest — player parked on
 * the extraction pad, sentries down, weapon cooled — so two runs whose trajectories differ can
 * converge on an identical final state. Measured on the original one-room level: adding two
 * occlusion shots changed four ticks' worth of weapon cooldown and look state and left
 * `GOLDEN_HASH` **byte-identical**. Digesting every tick's hash is what makes a changed trajectory
 * go red.
 */
export const GOLDEN_TRAJECTORY = 'acad4435bf78ca7e';

/**
 * Digest a run's per-tick hash timeline into one comparable value using core's frozen
 * {@link hashString} (the same FNV-1a the world hash uses).
 */
export function trajectoryDigest(tickHashes: readonly StateHash[]): StateHash {
  return hashString(tickHashes.join('|'));
}

/** The `hitscan.hit` emitted on `tick`, if any. */
function hitOn(result: SimResult, tick: number): { target: string; distance: number } | undefined {
  const ev = result.events.history().find((e) => e.type === 'hitscan.hit' && e.tick === tick);
  return ev?.data as { target: string; distance: number } | undefined;
}

/** Payloads of every event of `type`, in order. */
function payloads<T>(result: SimResult, type: string): (T & { tick: number })[] {
  return result.events
    .history()
    .filter((e) => e.type === type)
    .map((e) => ({ ...(e.data as T), tick: e.tick }));
}

/** The final player view. */
function player(result: SimResult) {
  return result.query({ has: ['Player', 'Transform'] }).one();
}

/** The final mission state. */
function mission(result: SimResult) {
  return result
    .query({ has: ['Mission'] })
    .one()
    .get(Mission);
}

// --- capsule-vs-geometry, checked independently of the mode's own solver -------------------

/**
 * How deep the player capsule is inside the nearest solid cell, in world units (0 when clear).
 *
 * Deliberately **re-derived** rather than delegated to the mode's `circleHitsSolid`: a test that
 * asks the collision solver whether the collision solver was right proves nothing. This walks the
 * grid's cell data — the extruded `solid` flags, which are level *data* — and does its own
 * point-to-AABB clamp, against the grid of the tick being checked, so each door counts as solid
 * before it opens and passable afterwards. Only cells within two tiles of the capsule are visited.
 */
function wallPenetration(world: World): number {
  const grid = world.getResource(FPS_COLLISION) as CollisionGrid | undefined;
  if (grid === undefined) return 0;
  const view = world.query({ has: ['Player', 'Transform'] }).one();
  const p = view.get(Transform).position;
  const r = view.get(CapsuleBody).radius;
  const half = grid.tileSize * 0.5;
  const col0 = round((p.x - grid.origin.x) / grid.tileSize);
  const zi0 = round((p.z - grid.origin.z) / grid.tileSize);
  let worst = 0;
  for (let zi = zi0 - 2; zi <= zi0 + 2; zi++) {
    for (let col = col0 - 2; col <= col0 + 2; col++) {
      const row = grid.height - 1 - zi;
      if (row < 0 || row >= grid.height || col < 0 || col >= grid.width) continue;
      const cell = grid.cells[row * grid.width + col];
      if (cell === undefined || !cell.solid) continue;
      const cx = grid.origin.x + col * grid.tileSize;
      const cz = grid.origin.z + zi * grid.tileSize;
      // Closest point of this cell's footprint to the capsule centre.
      const nx = clamp(p.x, cx - half, cx + half);
      const nz = clamp(p.z, cz - half, cz + half);
      const dx = p.x - nx;
      const dz = p.z - nz;
      const gap = sqrt(dx * dx + dz * dz);
      if (r - gap > worst) worst = r - gap;
    }
  }
  return worst;
}

/** The player's world position at `tick` (requires `captureHistory`). */
function playerAt(result: SimResult, tick: number): { x: number; y: number; z: number } {
  const p = result
    .at(tick)
    .query({ has: ['Player', 'Transform'] })
    .one()
    .get(Transform).position;
  return { x: p.x, y: p.y, z: p.z };
}

/**
 * Live, every-tick invariants for the long runs. They are checked as the run executes instead of
 * through `assertInvariant`, which would need `captureHistory` — a snapshot of a 21x91 collision
 * grid on every one of 1,900 ticks.
 */
const ALIVE_AND_CLEAR = [
  {
    name: 'player capsule never overlapped a solid wall cell',
    check: (w: World) => wallPenetration(w) <= 1e-9,
  },
  {
    name: 'player feet never dropped into the coolant',
    check: (w: World) =>
      w
        .query({ has: ['Player', 'Transform'] })
        .one()
        .get(Transform).position.y > -1,
  },
  {
    name: 'player health stayed above the safe floor',
    check: (w: World) =>
      w
        .query({ has: ['Player', 'Health'] })
        .one()
        .get(Health).current >= 70,
  },
];

/**
 * The completing run, beat by beat (`play/sector-breach.input` narrates each):
 *  - **Arrival Bay** — the occlusion proof, the breach panel, the first data core.
 *  - **Coolant Transfer** — the pitch-down proof, the jump, a crown shot that one-shots K-09; the
 *    security room is secured and Airlock 07 opens.
 *  - **Cargo Spine** — both flank sentries telegraph together and fall inside the window (a double
 *    takedown), two cores, the heavy, the lane sentry shot from outside its lane; the gate opens.
 *  - **Gantry** — checkpoint and Vaultline overcharge, the sniper, three coolant jumps, a core and
 *    a med kit.
 *  - **Reactor** — a relay shot deflected by its shield, nine crown shots into the Warden, both
 *    escorts, three relays vented; the purge starts and the extraction gate opens.
 *  - **Extraction** — the last core under the purge, then the pad: rank S.
 */
export const sectorBreach = defineGameTest({
  name: 'sector breach: four sectors, the Warden, the relays and extraction under the purge',
  scene: SCENE,
  options: { plugin: sectorBreachPlugin, invariants: ALIVE_AND_CLEAR },
  ticks: TICKS,
  seed: SEED,
  input: SECTOR_BREACH_SCRIPT,
  expect(result) {
    expectSim(result)
      // Every door, sector and objective beat lands exactly once, in the order the level gates them.
      .eventEmitted('door.opened', 1)
      .eventEmitted('security.cleared', 1)
      .eventEmitted('airlock.opened', 1)
      .eventEmitted('cargo.secured', 1)
      .eventEmitted('cargo.gate.opened', 1)
      .eventEmitted('gantry.secured', 1)
      .eventEmitted('gantry.gate.opened', 1)
      .eventEmitted('warden.destroyed', 1)
      .eventEmitted('reactor.purged', 1)
      .eventEmitted('extraction.opened', 1)
      .eventEmitted('level.completed', 1)
      .eventEmitted('mission.debrief', 1)
      .eventEmitted('checkpoint.reached', 3)
      .eventEmitted('relay.shielded', 1)
      .eventEmitted('relay.vented', 3)
      // Ten sentries down. Eight acquired us and telegraphed first; the lane sentry (shot from
      // outside its lane) and the near gantry sentry (shot from beyond its range) never saw us.
      .eventEmitted('enemy.killed', 10)
      .eventEmitted('enemy.alerted', 8)
      // Three rounds landed on us: K-09 mid-jump, the Warden once, an escort once.
      .eventEmitted('damage.taken', 3)
      .eventNotEmitted('player.downed')
      .eventNotEmitted('player.died')
      .entityExists({ has: ['Player'] })
      // 26 shots leave the barrel. 19 strike a sentry; the rest are the breach panel, four relay
      // shots and the two occlusion proofs below — so a ray that stops being blocked by geometry
      // shows up here as an extra `enemy.damaged`.
      .eventEmitted('weapon.fired', 26)
      .eventEmitted('enemy.damaged', 19)
      // All five cores, the overcharge and one med kit; the other two kits are left for a player
      // who needs them (they are not picked up at full health).
      .eventEmitted('pickup.collected', 7)
      .holds(
        'the opening shot stopped at the sealed blast door instead of reaching K-09 behind it',
        (r) => {
          const hit = hitOn(r, 4);
          // The player spawns at z=2 facing +Z; the door wall's south face is at z=7.5.
          return hit?.target === 'wall' && hit.distance > 5.4 && hit.distance < 5.6;
        },
      )
      .holds('the 40°-down shot at t164 passed under K-09 rather than through it', (r) => {
        const fired = r.events.history().some((e) => e.type === 'weapon.fired' && e.tick === 164);
        return fired && hitOn(r, 164)?.target !== 'grunt';
      })
      .holds('every round that struck a sentry hit its optic crown (a perfect run)', (r) =>
        payloads<{ critical: boolean }>(r, 'enemy.damaged').every((e) => e.critical),
      )
      .holds('the flank sentries fell inside their shared telegraph: a double takedown', (r) => {
        const alerts = payloads<{ name: string }>(r, 'enemy.alerted');
        const kills = payloads<{ name: string }>(r, 'enemy.killed');
        const alerted = alerts.find((e) => e.name === 'sentry-b1')?.tick ?? -1;
        return (
          alerts.find((e) => e.name === 'sentry-b2')?.tick === alerted &&
          kills.filter((e) => e.name.startsWith('sentry-b') && e.tick <= alerted + 30).length ===
            2 &&
          !r.events
            .history()
            .some((e) => e.type === 'damage.taken' && e.tick > alerted && e.tick < 400)
        );
      })
      .holds('the relay shot before the Warden fell was deflected, and vented nothing', (r) => {
        const shielded = payloads<{ name: string }>(r, 'relay.shielded')[0];
        const firstVent = payloads<{ name: string }>(r, 'relay.vented')[0];
        const sectorD = payloads<{ tick: number }>(r, 'warden.destroyed')[0];
        return (
          shielded?.name === 'relay-north' &&
          sectorD !== undefined &&
          shielded.tick < sectorD.tick &&
          (firstVent?.tick ?? 0) > sectorD.tick
        );
      })
      .holds('the overcharge raised the rifle to its tuned damage and rate of fire', (r) => {
        const weapon = player(r).get(Hitscan);
        return (
          weapon.damage === OVERCHARGE.damage && weapon.cooldownTicks === OVERCHARGE.cooldownTicks
        );
      })
      .holds('extraction beat the purge: completed before the countdown ran out', (r) => {
        const purged = payloads<{ tick: number }>(r, 'reactor.purged')[0]?.tick ?? Infinity;
        const done = payloads<{ tick: number }>(r, 'level.completed')[0]?.tick ?? Infinity;
        return done > purged && done < purged + PURGE_TICKS && mission(r).purgeRemaining === -1;
      })
      .holds('player ended on the extraction pad', (r) => player(r).get(Transform).position.z >= 87)
      // Exact final health (not a bound): 100 − 10 (K-09) + 10 (med kit) − 12 (Warden) − 10 (escort).
      .holds(
        'player took exactly the three pinned hits — final Health is 78',
        (r) => player(r).get(Health).current === 78,
      )
      .holds('the debrief scored all five cores, no downs, and rank S', (r) => {
        const debrief = payloads<{
          rank: string;
          cores: number;
          downs: number;
          score: number;
          accuracy: number;
        }>(r, 'mission.debrief')[0];
        const m = mission(r);
        return (
          debrief?.rank === 'S' &&
          debrief.cores === 5 &&
          debrief.downs === 0 &&
          debrief.accuracy === 92 &&
          debrief.score === m.finalScore &&
          m.rank === 'S'
        );
      })
      .holds(
        'the per-tick hash timeline matches the golden trajectory (see GOLDEN_TRAJECTORY)',
        (r) => {
          const actual = trajectoryDigest(r.tickHashes);
          return { ok: actual === GOLDEN_TRAJECTORY, actual, expected: GOLDEN_TRAJECTORY };
        },
      )
      .hashEquals(GOLDEN_HASH); // golden-master regression pin (see GOLDEN_HASH)
  },
});

/**
 * The lose path from the start: open the blast door, jog north, and never jump. The player walks
 * off the south lip of the coolant pit, drops to its floor at `y = -3`, and the `hazard` `Trigger`
 * makes the hit lethal — at t146, the same tick the original single-room game died on.
 *
 * Twice, an emergency suit reboot absorbs it: no checkpoint has been reached, so the player is
 * restored at the spawn point facing north, with full health — and, still holding Forward, walks
 * straight back into the re-armed pit. The third fall finds no reboot left and is a real death.
 *
 * It also exists because `eventNotEmitted('player.died')` in the winning run proves nothing on its
 * own: it passes even with the hazard system deleted, since no other run would emit a death.
 */
export const sectorBreachPitDeath = defineGameTest({
  name: 'sector breach (lose): fall into the coolant three times without jumping',
  scene: SCENE,
  options: { plugin: sectorBreachPlugin, captureHistory: true, captureTickHashes: false },
  ticks: 420,
  seed: SEED,
  input: `
    aim 90 0 @8
    press Fire @20
    aim 0 0 @32
    axis Forward 1 40..400
  `,
  expect(result) {
    expectSim(result)
      // The run legitimately got as far as the corridor: the door really did open.
      .eventEmitted('door.opened', 1)
      .eventEmitted('player.downed', 2)
      .eventEmitted('player.died', 1)
      .eventNotEmitted('level.completed')
      .eventNotEmitted('enemy.killed')
      .eventNotEmitted('checkpoint.reached')
      // Reported, not merely asserted: `entityCount` prints the matched entities, so a failure
      // names the entity that is (or is not) dead rather than just a number.
      .entityCount({ has: ['Player', 'Dead'] }, 1)
      .holds('the first fall is lethal at t146, inside the pit, and costs one reboot', (r) => {
        const first = payloads<{ cause: string; reboots: number }>(r, 'player.downed')[0];
        const at = playerAt(r, 145);
        return (
          first?.tick === 146 &&
          first.cause === 'coolant' &&
          first.reboots === 1 &&
          at.y < 0 &&
          at.z > 11.5 &&
          at.z < 13.5
        );
      })
      .holds('each reboot restores the player at the spawn point with full health', (r) =>
        payloads<{ tick: number }>(r, 'player.downed').every(({ tick }) => {
          const at = playerAt(r, tick);
          const hp = r
            .at(tick)
            .query({ has: ['Player', 'Health'] })
            .one()
            .get(Health).current;
          return at.x === 0 && at.y === 0 && at.z === 2 && hp === 100;
        }),
      )
      .holds(
        'the hazard re-armed: the third fall, with no reboot left, is a coolant death',
        (r) => {
          const downs = payloads<{ reboots: number }>(r, 'player.downed');
          const death = payloads<{ cause: string }>(r, 'player.died')[0];
          return (
            downs[1]?.reboots === 0 &&
            death?.cause === 'coolant' &&
            death.tick > (downs[1]?.tick ?? Infinity) &&
            mission(r).reboots === 0
          );
        },
      );
  },
});

/**
 * A fall on the coolant gantry, after the gantry checkpoint: the suit reboots the player **at that
 * checkpoint**, not at the spawn — and the gantry hazards re-arm, so the same mistake twice more
 * ends the run. A live invariant checks the restore on the exact tick of every reboot.
 */
export const sectorBreachCheckpointReboot = defineGameTest({
  name: 'sector breach (probe): a gantry fall reboots the suit at the gantry checkpoint',
  scene: SCENE,
  options: {
    plugin: sectorBreachPlugin,
    captureTickHashes: false,
    invariants: [
      {
        name: 'every reboot restores the player, full health and facing north, at GANTRY ACCESS',
        check: (w: World) => {
          if (w.events.ofType('player.downed').length === 0) return true;
          const view = w.query({ has: ['Player', 'Transform'] }).one();
          const p = view.get(Transform).position;
          const look = view.get('LookState') as { yawDeg: number; pitchDeg: number };
          return (
            p.x === 0 &&
            p.y === 0 &&
            p.z === 43 &&
            view.get(Health).current === 100 &&
            look.yawDeg === 0 &&
            look.pitchDeg === 0
          );
        },
      },
    ],
  },
  ticks: 1000,
  seed: SEED,
  input: `${ARRIVAL_TO_GANTRY}
    aim 0 0 @826
    axis Forward 1 826..980
  `,
  expect(result) {
    expectSim(result)
      .eventEmitted('checkpoint.reached', 2)
      .eventEmitted('player.downed', 2)
      .eventEmitted('player.died', 1)
      .eventNotEmitted('gantry.secured')
      .holds('the reboot point is the gantry checkpoint, reached before the falls', (r) => {
        const reached = payloads<{ name: string }>(r, 'checkpoint.reached').at(-1);
        const down = payloads<{ cause: string }>(r, 'player.downed')[0];
        return (
          reached?.name === 'cp-gantry' &&
          down !== undefined &&
          down.cause === 'coolant' &&
          reached.tick < down.tick &&
          mission(r).respawn.z === 43
        );
      });
  },
});

/**
 * Vent the reactor, then stand still. The purge is not a hazard a reboot can absorb: with both
 * reboots unspent, the countdown expiring is a death with cause `"purge"`, exactly
 * {@link PURGE_TICKS} after the last relay vented.
 */
export const sectorBreachPurge = defineGameTest({
  name: 'sector breach (lose): the purge kills a player who does not extract',
  scene: SCENE,
  options: { plugin: sectorBreachPlugin, captureTickHashes: false },
  ticks: 2600,
  seed: SEED,
  input: ARRIVAL_TO_GANTRY + GANTRY_TO_RELAYS,
  expect(result) {
    expectSim(result)
      .eventEmitted('reactor.purged', 1)
      .eventEmitted('extraction.opened', 1)
      .eventEmitted('player.died', 1)
      .eventNotEmitted('player.downed')
      .eventNotEmitted('level.completed')
      .holds('the purge killed on its last tick, and no reboot was spent on it', (r) => {
        const purged = payloads<{ tick: number }>(r, 'reactor.purged')[0];
        const death = payloads<{ cause: string }>(r, 'player.died')[0];
        return (
          purged !== undefined &&
          death?.cause === 'purge' &&
          death.tick === purged.tick + PURGE_TICKS &&
          mission(r).reboots === 2
        );
      });
  },
});

/**
 * A playthrough whose only job is to make **capsule-vs-wall collision, axis-separated wall
 * sliding and the capsule radius** fail by name.
 *
 * The winning run walks the middle of corridors and never grinds a wall, so all three of those
 * capabilities could only ever surface as golden-hash drift — the least actionable signal the
 * engine can produce (CHARTER principle 8). Here the player faces 45° and holds Forward into the
 * north-east corner of the Arrival Bay, which forces all three:
 *
 *  - it must be **stopped** by the north wall (`z` face at 5.5) and the east wall (`x` face at 4.5);
 *  - between those two contacts it must keep sliding **east** while already pinned **north** —
 *    that is exactly what axis-separated resolution buys, and a solver that stops both axes on any
 *    contact freezes `x` at ~3.3 instead of reaching ~4.03;
 *  - each stop must land one **capsule radius** short of the wall face, not on it.
 */
export const sectorBreachWallSlide = defineGameTest({
  name: 'sector breach (probe): the capsule is stopped by walls and slides along them',
  scene: SCENE,
  options: { plugin: sectorBreachPlugin, captureHistory: true },
  ticks: 200,
  seed: SEED,
  input: `
    aim 45 0 @4
    axis Forward 1 10..160
  `,
  expect(result) {
    // Faces of the two walls the capsule runs into, and the tick-step it travels per axis.
    const NORTH_FACE = 5.5;
    const EAST_FACE = 4.5;
    const RADIUS = 0.4;
    const STEP = 0.0708; // 6 u/s * sin(45°) / 60 — one tick of travel on each axis

    expectSim(result)
      .holds(
        'the capsule was stopped by the north wall, one radius short of its face — not walked through it',
        (r) => {
          const end = playerAt(r, 199);
          return end.z <= NORTH_FACE - RADIUS && end.z > NORTH_FACE - RADIUS - STEP;
        },
      )
      .holds('the capsule was stopped by the east wall, one radius short of its face', (r) => {
        const end = playerAt(r, 199);
        return end.x <= EAST_FACE - RADIUS && end.x > EAST_FACE - RADIUS - STEP;
      })
      .holds(
        'it slid east along the north wall instead of sticking on first contact (axis-separated resolution)',
        (r) => {
          // t56 is after the north contact (z is already pinned) and well before the east contact.
          const early = playerAt(r, 56);
          const late = playerAt(r, 70);
          return early.z === late.z && late.x - early.x > 0.6;
        },
      )
      .eventNotEmitted('player.died')
      .eventNotEmitted('level.completed');

    result.assertInvariant(
      'player capsule never overlapped a solid wall cell',
      (w) => wallPenetration(w) <= 1e-9,
    );
  },
});
