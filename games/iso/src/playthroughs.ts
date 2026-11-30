/**
 * The Server Vault's shipped playthroughs (ADR-0004 DSL) and the game tests that pin them.
 * @packageDocumentation
 */
import { hashString } from '@aegis/core';
import type { StateHash } from '@aegis/core';
import { Health } from '@aegis/content';
import { defineGameTest, expectSim } from '@aegis/harness';
import type { SimResult } from '@aegis/harness';
import { Attacker, GridPosition, IsoGrid } from '@aegis/mode-iso';
import { VaultStatus } from './components.js';
import type { MissionCompletedEvent, PlayerDiedEvent } from './events.js';
import { patrolCell } from './patrol.js';
import { serverVaultPlugin } from './plugin.js';
import { DESCENT_TICKS, REBOOT_TICKS } from './systems.js';

// ---------------------------------------------------------------------------
// The scripted playthrough. Tuned so the golden outcome holds.
// ---------------------------------------------------------------------------

/**
 * The tuned click script for a perfect, rank-S run: every data cache, every sentinel, all four
 * decks. `click x,y @tick` at grid cells: click empty ground = move, click a sentinel's cell =
 * attack-move. `play/server-vault.input` is the commented copy of the same commands.
 *
 * ## Deck 1 keeps the original PoC's proofs
 * The operative holds its spawn (1,1) for 40 ticks so the clockwork patrol really walks, chases
 * it up the corridor, wins the firefight (shots on t178/195/218/225), and clicks the lift at
 * **t300 while the shutter is still sealed** — the pathfinder must refuse that order
 * (`path.blocked`). The re-click at t308 resumes to the key console, which unseals the shutter at
 * t322; the *same* lift cell then resolves against the mutated grid. Both Intake caches are
 * collected before riding down.
 *
 * ## Decks 2–4
 * Cold Aisles: ambush each patrol as it rounds a corner, key the far console, repair, ride down.
 * Turret Gallery: ambush the patrol, then flank the turret from the hidden south-west diagonal so
 * the operative fires first; key both consoles. Core Vault: overload both pylons while the
 * shielded Warden gives chase, break it, take the core, and fight the lockdown reserve to the
 * uplink.
 */
export const SERVER_VAULT_SCRIPT = `
  click 1,5 @40
  click 7,5 @102
  click 9,5 @195
  click 9,1 @232
  click 4,7 @300
  click 9,1 @308
  click 6,1 @323
  click 10,4 @429
  click 4,7 @565
  click 1,3 @791
  click 5,4 @988
  click 10,1 @1049
  click 9,4 @1360
  click 9,7 @1427
  click 3,7 @1533
  click 1,7 @1624
  click 2,5 @2132
  click 7,4 @2181
  click 6,6 @2314
  click 10,7 @2345
  click 10,4 @2421
  click 10,1 @2467
  click 3,1 @2513
  click 1,1 @2649
  click 3,5 @2830
  click 1,1 @2891
  click 10,1 @2982
  click 5,1 @3160
  click 9,1 @3296
  click 5,7 @3344
  click 10,4 @3495
  click 8,5 @3655
  click 10,7 @3680
`;

/** Simulation budget for the scripted run (~67 s); the run extracts at t3785. */
export const SERVER_VAULT_TICKS = 4020;

// ---------------------------------------------------------------------------
// Goldens.
// ---------------------------------------------------------------------------

/** The golden state hash, pinned from the built output (determinism proof). */
export const GOLDEN_HASH = '671a31ac1f22e068';

/**
 * Golden digest of the **whole per-tick hash timeline**, not just the resting state.
 *
 * A final-state hash is nearly blind to dynamics because the run ends at rest — the operative
 * parked on the uplink, every order resolved. Two runs whose trajectories differ can converge on
 * the identical final state (measured on the original single-deck level: moving its last click
 * from t340 to t420 left the final hash byte-identical). Digesting every tick's hash makes any
 * changed trajectory go red.
 *
 * Re-pinned when the vault grew from one level to four decks; re-derived from built output, not
 * carried across the edit.
 */
export const GOLDEN_TRAJECTORY = 'a6f322e27fd49e1a';

/**
 * Digest a run's per-tick hash timeline into one comparable value, using core's frozen
 * {@link hashString} (the same FNV-1a the world hash uses).
 */
export function trajectoryDigest(tickHashes: readonly StateHash[]): StateHash {
  return hashString(tickHashes.join('|'));
}

// ---------------------------------------------------------------------------
// Deck 1 pins, carried over from the original single-level PoC.
// ---------------------------------------------------------------------------

/**
 * Six literal points of the Intake guard's patrol, as sampled cells rather than as a call back
 * into {@link patrolCell}: the independent pin of what the level design says the sweep is.
 */
const PATROL_WAYPOINTS: readonly (readonly [number, number])[] = [
  [0, 1],
  [20, 2],
  [60, 4],
  [100, 6],
  [140, 8],
  [177, 9],
];

/** The tick the Intake guard turned hostile in the golden run; before it the patrol is clockwork. */
const ALERT_TICK = 178;
/** The cell the guard had patrolled to by the time it alerted (8 legs from its spawn). */
const ALERT_CELL = { x: 9, y: 5 } as const;
/** Every Intake `attack.fired` tick: guard (40-tick cadence) and operative (30-tick cadence). */
const INTAKE_FIREFIGHT_TICKS: readonly number[] = [178, 195, 218, 225];

/** A named actor's logical cell in the world captured at `tick`. */
function cellAt(result: SimResult, tick: number, name: string): { x: number; y: number } {
  const view = result
    .at(tick)
    .query({ has: ['Guard', 'GridPosition', 'Name'] })
    .views()
    .find((v) => v.get<{ value: string }>('Name').value === name);
  if (view === undefined) throw new Error(`No sentinel named ${name} at tick ${tick}`);
  const g = view.get(GridPosition);
  return { x: g.cellX, y: g.cellY };
}

/** The ascending ticks on which `type` was emitted. */
function ticksOf(result: SimResult, type: string): number[] {
  return result.events
    .history()
    .filter((e) => e.type === type)
    .map((e) => e.tick);
}

/** Payloads of `type`, in emission order. */
function payloadsOf<T>(result: SimResult, type: string): T[] {
  return result.events
    .history()
    .filter((e) => e.type === type)
    .map((e) => e.data as T);
}

export default defineGameTest({
  name: 'server vault: crack all four decks with a perfect rank-S run',
  scene: 'games/iso/levels/server-vault.scene.json',
  options: { plugin: serverVaultPlugin, captureHistory: true },
  ticks: SERVER_VAULT_TICKS,
  seed: 'poc-iso',
  input: SERVER_VAULT_SCRIPT,
  expect(result) {
    // Order matters: the *mechanism* assertions come first so a broken capability names itself
    // instead of surfacing as a downstream symptom, let alone as a hash mismatch (CHARTER §8).
    const deck1Cleared = ticksOf(result, 'deck1.cleared')[0] ?? Infinity;
    expectSim(result)
      // --- Deck 1: the clockwork patrol actually walks ------------------------------------
      .holds(
        'the Intake guard swept row 5 eastward at 1 cell / 20 ticks (x = 1 @t0 … 9 @t177)',
        (r) =>
          PATROL_WAYPOINTS.every(([tick, x]) => {
            const at = cellAt(r, tick, 'guard');
            return at.x === x && at.y === 5;
          }),
      )
      .holds(
        `the Intake guard walks patrolCell(t) on every tick before it alerts (t < ${ALERT_TICK})`,
        (r) => {
          for (let t = 0; t < ALERT_TICK; t++) {
            const want = patrolCell(t);
            const got = cellAt(r, t, 'guard');
            if (got.x !== want.x || got.y !== want.y) return false;
          }
          return true;
        },
      )
      .holds('a hostile Intake guard holds its ground at (9,5) until the deck is cleared', (r) => {
        for (const t of [ALERT_TICK, 200, 224, 400, deck1Cleared]) {
          const at = cellAt(r, t, 'guard');
          if (at.x !== ALERT_CELL.x || at.y !== ALERT_CELL.y) return false;
        }
        return true;
      })
      .holds(
        `the Intake firefight ran on its golden cadence (shots on ticks ${INTAKE_FIREFIGHT_TICKS.join(', ')})`,
        (r) => {
          const fired = ticksOf(r, 'attack.fired').filter((t) => t <= deck1Cleared);
          return (
            fired.length === INTAKE_FIREFIGHT_TICKS.length &&
            fired.every((t, i) => t === INTAKE_FIREFIGHT_TICKS[i])
          );
        },
      )
      .holds(
        'the Intake lift was unreachable while the shutter was sealed, and reachable only after',
        (r) => {
          const blocked = ticksOf(r, 'path.blocked')[0];
          const opened = ticksOf(r, 'door.opened')[0];
          return (
            blocked === 300 &&
            opened !== undefined &&
            blocked < opened &&
            opened < deck1Cleared &&
            ticksOf(r, 'path.resolved').some((t) => t > opened && t < deck1Cleared)
          );
        },
      )
      .eventEmitted('path.blocked', 1)
      .eventEmitted('route.denied', 1)
      // --- the descent: four decks in order, an upgrade on each arrival --------------------
      .holds('the decks were cleared in order, each lower one entered as the lift arrived', (r) => {
        const cleared = [1, 2, 3, 4].map((d) => ticksOf(r, `deck${d}.cleared`)[0] ?? -1);
        const entered = [2, 3, 4].map((d) => ticksOf(r, `deck${d}.entered`)[0] ?? -1);
        return (
          cleared.every((t) => t > 0) &&
          entered.every((t, i) => t === cleared[i]! + DESCENT_TICKS && cleared[i + 1]! > t)
        );
      })
      .eventEmitted('deck.cleared', 3)
      .eventEmitted('deck.entered', 3)
      .eventEmitted('upgrade.installed', 3)
      .holds(
        'each upgrade really changed the operative (45 integrity, 24-tick cooldown, 15 damage)',
        (r) => {
          const op = r.query({ has: ['Operative', 'Health', 'Attacker'] }).one();
          const weapon = op.get(Attacker);
          return op.get(Health).max === 45 && weapon.cooldownTicks === 24 && weapon.damage === 15;
        },
      )
      // --- every objective type pulled its weight ------------------------------------------
      .eventEmitted('data.recovered', 8)
      .eventEmitted('sentinel.down', 8)
      .eventEmitted('enemy.killed', 8)
      .eventEmitted('operative.repaired', 3)
      .eventEmitted('door.keyed', 1)
      .eventEmitted('switch.activated', 4)
      .eventEmitted('door.opened', 5)
      .holds('the gallery turret never left its post', (r) =>
        [2000, 2240, 2312].every((t) => {
          const at = cellAt(r, t, 'gallery-turret');
          return at.x === 7 && at.y === 4;
        }),
      )
      .eventEmitted('pylon.overloaded', 2)
      .eventEmitted('warden.exposed', 1)
      .holds('the Warden could only be hurt after both pylons fell', (r) => {
        const exposed = ticksOf(r, 'warden.exposed')[0]!;
        const struck = ticksOf(r, 'sentinel.warden.struck');
        return struck.length === 6 && struck.every((t) => t > exposed);
      })
      .eventEmitted('warden.destroyed', 1)
      .holds('the Warden’s fall opened the core cage, and the core started the lockdown', (r) => {
        const fell = ticksOf(r, 'warden.destroyed')[0];
        const core = ticksOf(r, 'core.secured')[0];
        const opened = payloadsOf<{ name: string }>(r, 'door.opened').map((d) => d.name);
        return (
          fell !== undefined &&
          core !== undefined &&
          fell < core &&
          opened.includes('core-cage') &&
          opened.includes('uplink-door') &&
          ticksOf(r, 'sentinel.reserve-south.alerted')[0] === core
        );
      })
      .eventEmitted('lockdown.started', 1)
      // --- the payoff ----------------------------------------------------------------------
      .eventEmitted('mission.completed', 1)
      .eventNotEmitted('player.died')
      .eventNotEmitted('operative.downed')
      .holds('the run extracted with every cache and sentinel for rank S', (r) => {
        const done = payloadsOf<MissionCompletedEvent>(r, 'mission.completed')[0];
        return (
          done !== undefined &&
          done.rank === 'S' &&
          done.caches === 8 &&
          done.cachesTotal === 8 &&
          done.sentinelsDown === 8 &&
          done.sentinelsTotal === 8
        );
      })
      .entityExists({ has: ['Operative'] })
      .holds('operative ended on the uplink (10,7)', (r) => {
        const g = r
          .query({ has: ['Operative', 'GridPosition'] })
          .one()
          .get(GridPosition);
        return g.cellX === 10 && g.cellY === 7;
      })
      // --- the whole trajectory, not just the resting state -------------------------------
      // Last on purpose: this is the safety net under the named assertions above, not the
      // diagnosis. If it is the only thing that fails, something changed that no beat describes.
      .holds(
        'the per-tick hash timeline matches the golden trajectory (see GOLDEN_TRAJECTORY)',
        (r) => trajectoryDigest(r.tickHashes) === GOLDEN_TRAJECTORY,
      )
      .hashEquals(GOLDEN_HASH);

    result.assertInvariant('operative is always on a passable cell of the current deck', (w) => {
      const g = w
        .query({ has: ['Operative', 'GridPosition'] })
        .one()
        .get(GridPosition);
      // Check authored floor directly, independently of the pathfinder's baked bitmap.
      return w.getResource(IsoGrid)?.walls[g.cellY]?.[g.cellX] === '.';
    });

    result.assertInvariant(
      'the perfect run never lets the operative go down',
      (w) =>
        w
          .query({ has: ['Operative', 'Health'] })
          .one()
          .get(Health).current > 0,
    );
  },
});

// ---------------------------------------------------------------------------
// The negative playthroughs — the lose paths, proven.
// ---------------------------------------------------------------------------

/**
 * Walk into the Intake guard's field of fire and never shoot back.
 *
 * The operative steps to (1,2) at t2 — three cells straight up the column from the guard's spawn,
 * so it is detected at t18 — and is then given no further orders. The guard lands its 5-damage
 * shot every 40 ticks (t18, 58, 98, 138, 178, 218) until the operative's 30 HP is gone. The Intake
 * has no backup operatives, so this ends the run.
 *
 * This exists because `eventNotEmitted('player.died')` in the winning run proves *nothing* on its
 * own: an event that is never emitted anywhere passes that assertion even if the emitter is
 * deleted.
 */
export const SERVER_VAULT_DEATH_SCRIPT = `
  click 1,2 @2
`;

export const serverVaultDeathTest = defineGameTest({
  name: 'server vault (lose): stand in the Intake guard\u2019s fire and die',
  scene: 'games/iso/levels/server-vault.scene.json',
  options: { plugin: serverVaultPlugin, captureHistory: false },
  ticks: 300,
  seed: 'poc-iso',
  input: SERVER_VAULT_DEATH_SCRIPT,
  expect(result) {
    expectSim(result)
      .eventEmitted('guard.alerted', 1)
      // Six 5-damage shots drain 30 HP; the cadence is clockwork, so the count is exact.
      .eventEmitted('damage.taken', 6)
      .eventEmitted('player.died', 1)
      .eventNotEmitted('operative.downed')
      // The deck is not cleared, and we never fired back, so nothing died but us.
      .eventNotEmitted('deck.cleared')
      .eventNotEmitted('mission.completed')
      .eventNotEmitted('enemy.killed')
      .holds('player.died reports cause "guard" on the tick the last shot lands', (r) => {
        const died = r.events.history().find((e) => e.type === 'player.died');
        const data = died?.data as PlayerDiedEvent | undefined;
        return data?.cause === 'guard' && died?.tick === 218;
      })
      .holds(
        'the operative was actually reduced to zero health',
        (r) =>
          r
            .query({ has: ['Operative', 'Health'] })
            .one()
            .get(Health).current === 0,
      );
  },
});

/**
 * Clear the Intake exactly as the original PoC did, then stand still in the Cold Aisles' arrival
 * bay. The west patrol finds the idle operative three times: the first two falls each cost a
 * backup operative and restart the deck from its checkpoint; the third ends the run.
 */
export const SERVER_VAULT_REBOOT_SCRIPT = `
  click 1,5 @40
  click 7,5 @102
  click 9,5 @195
  click 9,1 @232
  click 4,7 @300
  click 9,1 @308
  click 4,7 @340
`;

export const serverVaultRebootTest = defineGameTest({
  name: 'server vault (reboot): two backups restart the Cold Aisles, the third fall ends the run',
  scene: 'games/iso/levels/server-vault.scene.json',
  options: { plugin: serverVaultPlugin, captureHistory: true },
  ticks: 2200,
  seed: 'poc-iso',
  input: SERVER_VAULT_REBOOT_SCRIPT,
  expect(result) {
    expectSim(result)
      .eventEmitted('deck1.cleared', 1)
      .eventEmitted('operative.downed', 2)
      .eventEmitted('operative.rebooted', 2)
      .eventEmitted('player.died', 1)
      .holds(
        `each reboot restarts deck 2 from its checkpoint, ${REBOOT_TICKS} ticks after the fall`,
        (r) => {
          const downed = ticksOf(r, 'operative.downed');
          const rebooted = ticksOf(r, 'operative.rebooted');
          return (
            downed.length === 2 &&
            rebooted.every((t, i) => t === downed[i]! + REBOOT_TICKS) &&
            rebooted.every((t) => {
              const op = r
                .at(t)
                .query({ has: ['Operative', 'Health', 'GridPosition'] })
                .one();
              const g = op.get(GridPosition);
              return op.get(Health).current === 35 && g.cellX === 1 && g.cellY === 5;
            })
          );
        },
      )
      .holds('the run ends on the Cold Aisles, felled by the west patrol', (r) => {
        const died = payloadsOf<PlayerDiedEvent>(r, 'player.died')[0];
        const status = r
          .query({ has: ['VaultStatus'] })
          .one()
          .get(VaultStatus);
        return (
          died?.cause === 'aisle-west' &&
          status.deck === 2 &&
          status.phase === 'failed' &&
          status.reboots === 0
        );
      });
  },
});
