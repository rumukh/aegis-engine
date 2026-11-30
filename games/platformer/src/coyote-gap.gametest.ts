/**
 * "Coyote Gap: The Amber Traverse" — the game's acceptance specification, expressed as headless
 * {@link defineGameTest}s (CHARTER principle 7: the game *is* the mode's acceptance test). Running the
 * scene + input scripts under the composed {@link coyoteGapPlugin} must complete the five-sector
 * traverse with a rank-S run, prove every beat event, and demonstrate that carry, coyote time, the
 * jump buffer, springs and the relay/spare-cell rules are load-bearing — with no pixels.
 *
 * ## The composed plugin is the pattern (not a deviation)
 * The design doc's `plugin: platformerPlugin` was shorthand written before the pattern existed. A game
 * always composes the mode plugin into its *own* plugin: `coyoteGapPlugin` = mode systems + content
 * `healthSystem` + game systems (patrol, stomp, springs, cogs, relays, hazard, goal, death-mapping,
 * HUD ledger). Game-semantic events (`enemy.killed`, `cog.collected`, `relay.lit`, `player.died`,
 * `level.completed`, …) are emitted by game systems; the mechanical facts (`player.jumped/landed`,
 * `platform.boarded`) come from the mode. `ModePlugin` stays the single seam through which systems
 * enter the schedule — there is no second injection path. The tuned tick numbers below are the real,
 * measured playthrough; `docs/games/platformer.md` mirrors them.
 *
 * ## Sector 1 is the original course, beat for beat
 * The first 46 columns are the original Coyote Gap level and its tuned 400-tick script still plays it
 * tick for tick: stomp at t103, ferry boarded at t145, coyote jump at t288, buffered jump at t321. The
 * goal flag became Relay 1, lit on the very tick the level used to complete (t328).
 * {@link sectorOneTest} keeps the original trajectory proof; the default export plays the whole
 * traverse.
 *
 * ## Carry is load-bearing
 * The Sector 1 lava gap (cols 20–26, 7 tiles) is wider than the ferry (3 tiles), so it never bridges:
 * the player *cannot* walk across. The script boards the ferry at its left dock, then **releases Right
 * for ticks 152–189** and stands still while the ferry carries it right. The `carried by the ferry`
 * assertion pins two ticks inside that window and requires the player's x to advance with no input —
 * if carry regressed, the ferry would slide out from under a stationary player, it would fall in the
 * lava, and both this assertion and `player.died` would fire.
 * @packageDocumentation
 */
import { defineGameTest, expectSim } from '@aegis/harness';
import type { SimResult } from '@aegis/harness';
import { abs, hashString, Transform } from '@aegis/core';
import type { StateHash } from '@aegis/core';
import { Sprite } from '@aegis/content';
import { BodyState, Velocity } from '@aegis/mode-platformer';
import { Cog } from './components.js';
import { coyoteGapPlugin } from './plugin.js';

/** The original tuned Sector 1 route (the whole level, before the traverse was added). */
const SECTOR_ONE_INPUT = `
    hold Right 0..126
    press Jump @28
    press Jump @74
    hold Right 138..152
    hold Right 190..400
    press Jump @288
    press Jump @317
  `;

/**
 * The rank-S traverse: every cog, every beetle stomped, no spare cell spent. Mirrored, with the
 * beat-by-beat commentary, in `play/coyote-gap.input`.
 */
const TRAVERSE_INPUT = `
    hold Right 0..126
    press Jump @28
    press Jump @74
    hold Right 138..152
    hold Right 190..656
    press Jump @288
    press Jump @317
    press Jump @452
    press Jump @502
    press Jump @566
    press Jump @604
    press Jump @657
    hold Right 682..962
    hold Right 1050..1086
    hold Right 1134..1157
    press Jump @1185
    hold Right 1185..1192
    hold Right 1209..1216
    hold Right 1245..2128
    press Jump @1276
    press Jump @1420
    press Jump @1464
    press Jump @1521
    press Jump @1560
    press Jump @1597
    press Jump @1814
    press Jump @1936
    press Jump @2072
    press Jump @2140
    hold Right 2200..2374
    hold Right 2468..2488
    press Jump @2492
    hold Right 2540..2900
    press Jump @2645
    press Jump @2698
    press Jump @2743
  `;

/** The tick the summit beacon is lit in the rank-S run. */
const SUMMIT_TICK = 2794;
/** The ticks Relays 1–4 are lit in the rank-S run. */
const RELAY_TICKS = [328, 886, 1700, 2294] as const;
/** Every beetle in the scene, in the order the rank-S run stomps them. */
const BEETLES = [
  'critter',
  'critter-2',
  'critter-3',
  'critter-4',
  'critter-5',
  'critter-6',
  'critter-7',
  'critter-8',
  'critter-9',
] as const;
/** Every moving solid in the scene; the rank-S run rides each one. */
const PLATFORMS = ['platform', 'ferry-2', 'ferry-3', 'lift-1', 'ferry-4'] as const;
/** Cogs in the scene. */
const COGS = 34;

/** The payloads of every `type` event in a run, in order. */
function payloads<T>(result: SimResult, type: string): (T & { tick: number })[] {
  return result.events
    .history()
    .filter((e) => e.type === type)
    .map((e) => ({ ...(e.data as T), tick: e.tick }));
}

export default defineGameTest({
  name: 'coyote gap: the full amber traverse, rank S — every cog, every beetle, no spare cell spent',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: false },
  ticks: 2900,
  seed: 'poc-platformer',
  input: TRAVERSE_INPUT,
  expect(result) {
    expectSim(result)
      .eventEmitted('level.completed', 1) // finished, exactly once
      .eventNotEmitted('player.died') // survived the whole run
      .eventNotEmitted('player.respawned') // ...without spending a single spare cell
      .eventEmitted('relay.lit', 4)
      .eventEmitted('sector.1.cleared', 1)
      .eventEmitted('sector.2.cleared', 1)
      .eventEmitted('sector.3.cleared', 1)
      .eventEmitted('sector.4.cleared', 1)
      .eventEmitted('sector.perfect', 4) // every relay lit with its sector's cogs all in hand
      .eventEmitted('cog.collected', COGS)
      .eventEmitted('cogs.all', 1)
      .eventEmitted('cell.gained', 3) // one spare cell per 10 cogs
      .eventEmitted('enemy.killed', BEETLES.length)
      .eventEmitted('stomp.streak', 3) // a triple on the terraces, a double on the cliffs
      .eventEmitted('spring.launched', 4)
      .entityCount({ has: ['Critter', 'Dead', 'Squashed'] }, BEETLES.length)
      .holds('every cog was taken and stopped drawing; every stomped beetle was hidden', (r) => {
        const cogs = r.query({ has: ['Cog', 'Sprite'] }).views();
        const beetles = r.query({ has: ['Critter', 'Sprite'] }).views();
        return (
          cogs.length === COGS &&
          cogs.every((v) => v.get(Cog).taken && v.get(Sprite).visible === false) &&
          beetles.every((v) => v.get(Sprite).visible === false)
        );
      })
      .holds('the summit beacon was lit on its tuned tick with a rank-S ledger', (r) => {
        const [done] = payloads<{ cogs: number; total: number; falls: number; rank: string }>(
          r,
          'level.completed',
        );
        return (
          done !== undefined &&
          done.tick === SUMMIT_TICK &&
          done.cogs === COGS &&
          done.total === COGS &&
          done.falls === 0 &&
          done.rank === 'S'
        );
      })
      .holds('the four relays were lit in order, one per sector', (r) => {
        const lit = payloads<{ relay: number }>(r, 'relay.lit');
        return (
          lit.length === 4 && lit.every((e, i) => e.relay === i + 1 && e.tick === RELAY_TICKS[i])
        );
      })
      .holds('every beetle was stomped, none was walked into', (r) => {
        const killed = payloads<{ name: string }>(r, 'enemy.killed').map((e) => e.name);
        return BEETLES.every((name, i) => killed[i] === name);
      })
      .holds('every ferry and the lift carried the player', (r) => {
        const boarded = new Set(
          payloads<{ name: string }>(r, 'platform.boarded').map((e) => e.name),
        );
        return PLATFORMS.every((name) => boarded.has(name));
      })
      .holds('the triple stomp streak came within the streak window', (r) => {
        const streaks = payloads<{ streak: number }>(r, 'stomp.streak').map((e) => e.streak);
        return streaks.join(',') === '2,3,2';
      })
      .holds('the run ended standing on the summit', (r) => {
        const p = r
          .query({ has: ['Player', 'Transform'] })
          .one()
          .get(Transform).position;
        return p.x >= 309 && p.y === 14.5;
      })
      .holds(
        'the per-tick hash timeline matches the golden trajectory (see GOLDEN_TRAJECTORY)',
        (r) => trajectoryDigest(r.tickHashes) === GOLDEN_TRAJECTORY,
      )
      .hashEquals(GOLDEN_HASH); // cross-commit golden-master pin (see GOLDEN_HASH)
  },
});

/**
 * Sector 1 — the original course and its original 400-tick script, which now ends by lighting
 * Relay 1 instead of the level. Keeps the original whole-timeline invariants and trajectory proof
 * (coyote time, the jump buffer, carry, the critter's patrol wave) under `captureHistory`.
 */
export const sectorOneTest = defineGameTest({
  name: 'coyote gap (sector 1): stomp, ferry across the lava, coyote-jump, buffer onto Relay 1',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: true },
  ticks: 400,
  seed: 'poc-platformer',
  input: SECTOR_ONE_INPUT,
  expect(result) {
    expectSim(result)
      .eventEmitted('relay.lit', 1) // Relay 1 lit, exactly once
      .eventEmitted('sector.1.cleared', 1)
      .eventEmitted('sector.perfect', 1) // all six Sector 1 cogs were on this route
      .eventNotEmitted('level.completed') // the summit is still four sectors away
      .eventNotEmitted('player.died') // survived the whole run
      .eventEmitted('enemy.killed', 1) // the critter was actually stomped
      .eventEmitted('platform.boarded', 1) // the ferry actually carried us
      .entityExists({ has: ['Player'] })
      .holds('Relay 1 was lit on the tick the original level used to complete (t328)', (r) => {
        const [lit] = payloads<{ relay: number; cells: number }>(r, 'relay.lit');
        return lit !== undefined && lit.tick === 328 && lit.relay === 1 && lit.cells === 3;
      })
      .holds(
        'player ended on/past the Relay 1 pillar',
        (r) =>
          r
            .query({ has: ['Player', 'Transform'] })
            .one()
            .get(Transform).position.x >= 36,
      )
      .holds(
        'carried by the ferry while standing still (x advances with Right un-held, ticks 152–189)',
        (r) => {
          const sample = (tick: number) => {
            const v = r
              .at(tick)
              .query({ has: ['Player', 'Transform'] })
              .one();
            return { x: v.get(Transform).position.x, carriedBy: v.get(BodyState).carriedBy };
          };
          const before = sample(158);
          const after = sample(186);
          // On a moving solid (carriedBy != -1) with no horizontal input, only the carry can move x.
          return before.carriedBy !== -1 && after.carriedBy !== -1 && after.x > before.x;
        },
      )
      .hashEquals(SECTOR_ONE_GOLDEN_HASH);

    // Whole-timeline invariants (require captureHistory):
    result.assertInvariant(
      'never fell out of the world',
      (w) =>
        w
          .query({ has: ['Player', 'Transform'] })
          .one()
          .get(Transform).position.y > -4,
    );
    result.assertInvariant(
      'never tunnelled above the ceiling plane',
      (w) =>
        w
          .query({ has: ['Player', 'Transform'] })
          .one()
          .get(Transform).position.y <= 16,
    );

    // --- the trajectory, not just the resting state ------------------------------------------
    // Everything above (and the golden hash) describes where the run *ends*. A platformer
    // regression that changes the route but still parks the player past the pillar would sail
    // through all of it, so the beats and the whole per-tick hash timeline are pinned too.
    expectSim(result)
      .holds(
        'the coyote jump at t288 launched in mid-air (fromGround:false) — coyote time is real',
        (r) => {
          const jump = jumpAt(r, COYOTE_JUMP_TICK);
          return jump !== undefined && jump.fromGround === false;
        },
      )
      .holds(
        `the buffered press at t${BUFFERED_PRESS_TICK} was held and fired on the landing tick (fromGround:true)`,
        (r) => {
          // The press lands while still airborne: no jump on that tick, a landing on t320, and
          // the buffered jump firing from the ground on t321. Without jumpBufferTicks the press
          // is eaten and the player never mounts the relay pillar.
          const landed = r.events
            .history()
            .some((e) => e.type === 'player.landed' && e.tick === BUFFERED_LANDING_TICK);
          const buffered = jumpAt(r, BUFFERED_LANDING_TICK + 1);
          return (
            jumpAt(r, BUFFERED_PRESS_TICK) === undefined &&
            landed &&
            buffered !== undefined &&
            buffered.fromGround === true
          );
        },
      )
      .holds('the run hit its four beat waypoints (see WAYPOINTS)', (r) =>
        WAYPOINTS.every((w) => w.check(playerAt(r, w.tick))),
      )
      .holds(
        'the critter walked its triangle wave before the stomp (x = 15.8 @t16, 16.5 @t30, 16.25 @t55, 15.5 @t70)',
        (r) =>
          CRITTER_WAVE.every(([tick, x]) => {
            const view = r
              .at(tick)
              .query({ has: ['Critter', 'Transform'] })
              .views()[0];
            return view !== undefined && abs(view.get(Transform).position.x - x) < 1e-9;
          }),
      )
      .holds('the stomped critter lay flattened, then stopped drawing at t127', (r) => {
        const critter = (tick: number) =>
          r
            .at(tick)
            .query({ has: ['Critter', 'Squashed', 'Sprite'] })
            .views()
            .map((v) => v.get(Sprite).visible);
        return (
          critter(110).join() === 'true' &&
          critter(126).join() === 'true' &&
          critter(127).join() === 'false'
        );
      })
      .holds(
        'the per-tick hash timeline matches the golden trajectory (see SECTOR_ONE_GOLDEN_TRAJECTORY)',
        (r) => trajectoryDigest(r.tickHashes) === SECTOR_ONE_GOLDEN_TRAJECTORY,
      );
  },
});

// --- golden pins ---------------------------------------------------------------------------

/**
 * The golden final state hash of the rank-S traverse (seed `poc-platformer`, 2900 ticks, the tuned
 * script) — the cross-commit master, measured from built output.
 *
 * Declared here rather than inlined at the call site because it is asserted from **two**
 * directions, as iso and fps already are: once through the `defineGameTest` chain above, and once
 * in `test/coyote-gap.test.ts`'s determinism test. The two fail differently and that is the point —
 * the chain reports through the assertion API, while the determinism test fails alongside the
 * per-tick timeline comparison, which says *when* the run diverged rather than only that it did.
 *
 * A comparison of the run to itself (`hashEquals(result.hash)`) is vacuously true; ESLint rejects
 * that form (`no-restricted-syntax`). Re-derive this from a green run and update it deliberately if
 * the physics, the scene or the script change on purpose.
 */
export const GOLDEN_HASH = 'dbbfb891e25ce957';

/**
 * Golden digest of the traverse's **whole per-tick hash timeline**. The run ends at rest on the
 * summit, so a regression whose route differs but whose resting state converges would be invisible
 * to the final hash; digesting every tick's hash makes any changed trajectory go red.
 */
export const GOLDEN_TRAJECTORY = '05ad0b7409823885';

/** The golden final state hash of {@link sectorOneTest} (400 ticks of the original script). */
export const SECTOR_ONE_GOLDEN_HASH = '4c38efbd3634bd75';

/** Golden digest of {@link sectorOneTest}'s per-tick hash timeline. */
export const SECTOR_ONE_GOLDEN_TRAJECTORY = 'b56521645cf2bde4';

/**
 * Digest a run's per-tick hash timeline into one comparable value, using core's frozen
 * {@link hashString} (the same FNV-1a the world hash uses), so the digest is as portable and as
 * deterministic as the hashes it summarises.
 */
export function trajectoryDigest(tickHashes: readonly StateHash[]): StateHash {
  return hashString(tickHashes.join('|'));
}

/** The scripted coyote press: fired *after* the player has run off the ledge at x=37. */
const COYOTE_JUMP_TICK = 288;
/** The scripted buffered press: made while still airborne, a few ticks before touchdown. */
const BUFFERED_PRESS_TICK = 317;
/** The touchdown the buffered press is waiting for. */
const BUFFERED_LANDING_TICK = 320;

/** The player's position and body state at `tick` (requires `captureHistory`). */
function playerAt(result: SimResult, tick: number): { x: number; y: number; grounded: boolean } {
  const v = result
    .at(tick)
    .query({ has: ['Player', 'Transform'] })
    .one();
  const p = v.get(Transform).position;
  return { x: p.x, y: p.y, grounded: v.get(BodyState).grounded };
}

/** The `player.jumped` emitted on `tick`, if any. */
function jumpAt(result: SimResult, tick: number): { fromGround: boolean } | undefined {
  const ev = result.events.history().find((e) => e.type === 'player.jumped' && e.tick === tick);
  return ev?.data as { fromGround: boolean } | undefined;
}

/**
 * Four sampled points of the critter's `patrolX` triangle wave (15 ⇄ 17 at 3 u/s, period 80
 * ticks), as literal world positions, all before the stomp at t103 (a stomped critter stops
 * walking). Named, readable evidence that the deterministic patrol is actually running — freeze it
 * and this says "the critter stopped walking its wave", not "a hash moved".
 */
const CRITTER_WAVE: readonly (readonly [number, number])[] = [
  [16, 15.8],
  [30, 16.5],
  [55, 16.25],
  [70, 15.5],
];

/**
 * Four mid-run waypoints, one per hard beat. These are what a human reads when the trajectory
 * digest moves: they say *where* the run stopped matching the design, in the level's own terms.
 */
const WAYPOINTS: readonly {
  tick: number;
  check: (p: { x: number; y: number; grounded: boolean }) => boolean;
}[] = [
  // Beat 2: the spike pit is behind us and we are standing on the critter plateau.
  { tick: 60, check: (p) => p.grounded && p.x > 10 && p.x < 12 && p.y === 5.5 },
  // Beat 4a: stopped on the plateau lip, on solid ground, short of the 7-tile lava gap at x=20.
  { tick: 126, check: (p) => p.grounded && p.x > 19 && p.x < 20 && p.y === 5.5 },
  // Beat 4b: mid-lava, riding the ferry (only carry can put us out here at all).
  { tick: 186, check: (p) => p.grounded && p.x > 22 && p.x < 24 && p.y === 5.5 },
  // Beat 5: airborne over the 2-tile coyote gap, past the ledge edge at x=37.
  { tick: 300, check: (p) => !p.grounded && p.x > 38 && p.x < 40 && p.y > 6 },
];
// --- the lose paths, proven ------------------------------------------------------------------
//
// `eventNotEmitted('player.died')` in the winning run proves *nothing* on its own: an event that
// is never emitted anywhere passes it, even if the emitter is deleted outright. These three runs
// are what give it meaning. They are also the only tests of the level's three lethal contacts —
// spikes, the void, and the critter's teeth — all three of which the docs claim and, until now,
// nothing verified. Each is the winning script with one thing taken away, so each also shows
// exactly which capability the win depends on.

/** Read the single `player.died` payload, if the run produced one. */
function deathOf(result: SimResult): { cause: string; tick: number } | undefined {
  const ev = result.events.history().find((e) => e.type === 'player.died');
  return ev?.data as { cause: string; tick: number } | undefined;
}

/**
 * Beat 2, failed: run right and never jump. The player runs off the plateau into the 3-tile
 * spike pit (cols 7–9) and its `hazard` `Trigger` kills it. Deleting the hazard branch of
 * `game.hazard` leaves the winning run green; it turns this one into a silent 120-tick fall.
 */
export const spikePitDeathTest = defineGameTest({
  name: 'coyote gap (lose): run into the spike pit without jumping',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: true },
  ticks: 120,
  seed: 'poc-platformer',
  input: `
    hold Right 0..120
  `,
  expect(result) {
    expectSim(result)
      .eventEmitted('player.died', 1)
      .eventEmitted('damage.taken', 1)
      .eventNotEmitted('level.completed')
      .eventNotEmitted('enemy.killed')
      .holds('player.died reports cause "hazard" on the tick it entered the spikes', (r) => {
        const death = deathOf(r);
        return death?.cause === 'hazard' && death.tick === 43;
      })
      .holds('it died *in the spike pit* (cols 7–10, below the plateau surface at y=5)', (r) => {
        // The hazard volume spans x ∈ [7,10], y ∈ [0,5]. Pinning where the death happened — not
        // just that one happened — is what distinguishes "the spikes killed us" from "something
        // killed us somewhere".
        const p = playerAt(r, 43);
        return p.x > 7 && p.x < 10 && p.y < 5 && !p.grounded;
      })
      .holds('the damage was attributed to the hazard, not the critter', (r) => {
        const dmg = r.events.history().find((e) => e.type === 'damage.taken');
        return (dmg?.data as { source: string } | undefined)?.source === 'hazard';
      });
  },
});

/**
 * Beats 5 and 6, failed: the winning script with **both** jumps at the coyote ledge removed. The
 * player runs off the ledge at x=37 into the 2-tile gap, which has no hazard volume under it, and
 * falls out of the world (`Transform.position.y < -4`).
 *
 * This pins the *other* death cause — the positional one — and doubles as the proof that the
 * coyote and buffer presses are load-bearing: with them the run completes, without them it dies.
 */
export const fellOutOfWorldTest = defineGameTest({
  name: 'coyote gap (lose): miss the coyote jump and fall out of the world',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: true },
  ticks: 360,
  seed: 'poc-platformer',
  input: `
    hold Right 0..126
    press Jump @28
    press Jump @74
    hold Right 138..152
    hold Right 190..400
  `,
  expect(result) {
    expectSim(result)
      // The run gets all the way to the ledge — the ferry still carried us — and only then fails.
      .eventEmitted('platform.boarded', 1)
      .eventEmitted('enemy.killed', 1)
      .eventEmitted('player.died', 1)
      .eventNotEmitted('level.completed')
      .holds('player.died reports cause "fell" once the player is below y = -4', (r) => {
        const death = deathOf(r);
        return death?.cause === 'fell' && death.tick === 319;
      })
      .holds('it really was below the world floor, falling at terminal velocity', (r) => {
        const view = r
          .at(319)
          .query({ has: ['Player', 'Transform'] })
          .one();
        return view.get(Transform).position.y < -4 && view.get(Velocity).dy === -30;
      })
      .holds(
        'no hazard volume was involved — this death is positional',
        (r) => r.events.count('damage.taken') === 0,
      );
  },
});

/**
 * The whole winning route, driven **after the player is already dead**.
 *
 * This is `critterGoreTest`'s script with the ferry and jump beats left in: the player is gored on
 * the plateau at t91, and the corpse is then steered along the exact route that lights Relay 1 (the
 * original level's goal). Before `game.goal` gained its `none: [Dead]` guard this run emitted
 * `player.died` at t91 **and** `level.completed` at t328 — making the doc's win and lose conditions
 * true at the same time. Relays carry the same guard: a corpse lights nothing.
 *
 * It is also the honest record of what a *partially* dead entity still does here. The mode has no
 * `Dead` guard anywhere, so the corpse is still steered, still falls, still boards the ferry and
 * still jumps — `player.jumped` fires **three times after death**, twice from a body with no
 * pilot. Those are `packages/mode-platformer`'s to fix (reported); the assertions below pin the
 * one facet the game owns, and the counts pin the rest so the picture cannot quietly get worse.
 */
export const corpseCannotFinishTest = defineGameTest({
  name: 'coyote gap (lose): a corpse driven to Relay 1 does not light it',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: true },
  ticks: 400,
  seed: 'poc-platformer',
  input: `
    hold Right 0..126
    press Jump @28
    hold Right 138..152
    hold Right 190..400
    press Jump @288
    press Jump @317
  `,
  expect(result) {
    expectSim(result)
      .eventEmitted('player.died', 1)
      // The point of the run: the corpse reaches the relay pillar and lights nothing.
      .eventNotEmitted('relay.lit')
      .eventNotEmitted('level.completed')
      // Reported, not merely asserted: name the dead player so a failure says *what* is dead.
      // `entityCount` prints the matched entities, so this reads as `#0 "player"` in the message.
      .entityCount({ has: ['Player', 'Dead'] }, 1)
      .holds('the player died at the critter, mid-sector, long before the relay', (r) => {
        const death = deathOf(r);
        return death?.cause === 'critter' && death.tick === 91;
      })
      .holds(
        'the corpse really was driven past the relay pillar (x >= 36), it just did not count',
        (r) => {
          const end = playerAt(r, 399);
          return end.x >= 36 && end.grounded;
        },
      );
  },
});

/**
 * Beat 3, failed: the winning script with the stomp press (`@74`) removed. The player runs into
 * the critter on the flat instead of dropping onto it, so `game.stompgore` takes the *gore*
 * branch. The discrimination is the point: this run must emit `player.died{cause:'critter'}` and
 * **no** `enemy.killed`, while the winning run emits `enemy.killed` and no death. Collapse the
 * branch either way and exactly one of the two runs goes red.
 */
export const critterGoreTest = defineGameTest({
  name: 'coyote gap (lose): walk into the critter instead of stomping it',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: true },
  ticks: 140,
  seed: 'poc-platformer',
  input: `
    hold Right 0..126
    press Jump @28
  `,
  expect(result) {
    expectSim(result)
      .eventEmitted('player.died', 1)
      .eventEmitted('damage.taken', 1)
      .eventNotEmitted('level.completed')
      // The critter survives: a side-on hit is a gore, never a stomp.
      .eventNotEmitted('enemy.killed')
      .holds('player.died reports cause "critter" on the tick of contact', (r) => {
        const death = deathOf(r);
        return death?.cause === 'critter' && death.tick === 91;
      })
      .holds(
        'the contact was a side-on hit: the player was grounded with dy = 0, not descending',
        (r) => {
          // This is the gore branch's *input condition*, asserted directly. `game.stompgore` takes
          // the stomp branch only when `Velocity.dy < 0` and the feet clear the critter's centre;
          // here neither holds, so a solver that stomps anyway is caught by the missing death
          // above *and* by this.
          const view = r
            .at(91)
            .query({ has: ['Player', 'Transform'] })
            .one();
          return (
            view.get(BodyState).grounded &&
            view.get(Velocity).dy === 0 &&
            view.get(Transform).position.y === 5.5
          );
        },
      )
      .holds('the damage was attributed to the critter, not a hazard', (r) => {
        const dmg = r.events.history().find((e) => e.type === 'damage.taken');
        return (dmg?.data as { source: string } | undefined)?.source === 'critter';
      });
  },
});

/**
 * Spare cells, spent to the last. The Sector 1 route lights Relay 1 (which charges three spare
 * cells), then the player turns round and runs back off the pillar into the coyote gap, over and
 * over. The first three falls are absorbed: each spends a cell and puts the player back on Relay 1
 * (`player.respawned`). The fourth, with no cell left, is final (`player.died`). This is the only
 * run that proves the respawn rule and the lose condition past the first relay; without it a
 * respawn that silently never happened, or one that never ran out, would leave the win route green.
 */
export const outOfCellsTest = defineGameTest({
  name: 'coyote gap (lose): three falls spend three spare cells, the fourth is final',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  options: { plugin: coyoteGapPlugin, captureHistory: true },
  ticks: 640,
  seed: 'poc-platformer',
  input: `
    hold Right 0..126
    press Jump @28
    press Jump @74
    hold Right 138..152
    hold Right 190..330
    press Jump @288
    press Jump @317
    hold Left 340..640
  `,
  expect(result) {
    expectSim(result)
      .eventEmitted('relay.lit', 1)
      .eventEmitted('player.respawned', 3)
      .eventEmitted('player.died', 1)
      .eventNotEmitted('level.completed')
      .entityCount({ has: ['Player', 'Dead'] }, 1)
      .holds('each fall spent one cell, counting down 2, 1, 0', (r) => {
        const respawns = payloads<{ cause: string; cells: number; relay: number }>(
          r,
          'player.respawned',
        );
        return (
          respawns.map((e) => `${e.tick}:${e.cause}:${e.cells}:${e.relay}`).join(' ') ===
          '399:fell:2:1 469:fell:1:1 539:fell:0:1'
        );
      })
      .holds('every respawn put the player back on Relay 1, at rest', (r) =>
        [399, 469, 539].every((tick) => {
          const p = playerAt(r, tick);
          return p.x === 43.5 && p.y === 6.5;
        }),
      )
      .holds('the fourth fall, with no cell left, was final', (r) => {
        const death = deathOf(r);
        return death?.cause === 'fell' && death.tick === 609;
      });
  },
});
