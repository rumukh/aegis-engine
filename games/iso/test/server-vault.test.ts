/**
 * Acceptance test for "The Server Vault" — the isometric showcase, run headless with no pixels.
 *
 * Discovered by the root vitest run (root `vitest.config.ts` globs every game's `test` directory),
 * so the game is exercised by `npm run verify` exactly like every package is. CHARTER §4.3 requires
 * every PoC to complete its scripted playthrough headlessly and assert on gameplay outcomes.
 *
 * Beyond the game's exported `defineGameTest`s it proves what those tests can't cleanly express: a
 * cross-run + `replay()` determinism proof against both goldens, the negative `path.blocked` case
 * from a cold start, that every lower deck is a valid scene, that a deck restart does not let a
 * cache be counted twice, and script parity.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateScene } from '@aegis/content';
import { createSceneContext, runGameTest, runScene } from '@aegis/harness';
import serverVaultTest, {
  deckScene,
  GOLDEN_HASH,
  GOLDEN_TRAJECTORY,
  SERVER_VAULT_SCRIPT,
  SERVER_VAULT_TICKS,
  serverVaultDeathTest,
  serverVaultPlugin,
  serverVaultRebootTest,
  trajectoryDigest,
  VaultStatus,
} from '../src/server-vault.js';
import type { VaultDecksConfig } from '../src/server-vault.js';

const SCENE = 'games/iso/levels/server-vault.scene.json';

/** The bare commands of an input script: comments, blank lines and indentation removed, sorted. */
function commandsOf(script: string): string[] {
  return script
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line.length > 0)
    .sort();
}

describe('game: The Server Vault (iso acceptance)', () => {
  it('passes its exported defineGameTest as specified', async () => {
    const outcome = await runGameTest(serverVaultTest);
    if (!outcome.passed) throw outcome.error;
    expect(outcome.passed).toBe(true);
  });

  it('loses loudly when the operative stands in the Intake guard\u2019s fire', async () => {
    const outcome = await runGameTest(serverVaultDeathTest);
    if (!outcome.passed) throw outcome.error;
    expect(outcome.passed).toBe(true);
  });

  it('spends a backup operative per fall below the Intake, then ends the run', async () => {
    const outcome = await runGameTest(serverVaultRebootTest);
    if (!outcome.passed) throw outcome.error;
    expect(outcome.passed).toBe(true);
  });

  it('is deterministic: identical hash across runs and under replay()', async () => {
    const opts = {
      plugin: serverVaultPlugin,
      ticks: SERVER_VAULT_TICKS,
      seed: serverVaultTest.seed,
      input: serverVaultTest.input,
      captureHistory: true,
    } as const;
    const a = await runScene(SCENE, opts);
    const b = await runScene(SCENE, opts);
    expect(b.hash).toBe(a.hash);

    const replayed = a.replay();
    expect(replayed.hash).toBe(a.hash);
    expect(replayed.tickHashes).toEqual(a.tickHashes);

    expect(a.hash).toBe(GOLDEN_HASH);
    // ...and the whole trajectory, not just the resting state it converges on.
    expect(trajectoryDigest(a.tickHashes)).toBe(GOLDEN_TRAJECTORY);
  });

  it('reports path.blocked (never a silent half-move) for an unreachable target', async () => {
    // The Intake lift (4,7) sits behind the sealed shutter; with the console never keyed there is
    // no route, so an immediate click must honestly fail and the deck must not clear.
    const result = await runScene(SCENE, {
      plugin: serverVaultPlugin,
      ticks: 120,
      seed: serverVaultTest.seed,
      input: 'click 4,7 @5',
      captureHistory: true,
    });
    const blocked = result.events.history().filter((e) => e.type === 'path.blocked');
    expect(blocked.length).toBeGreaterThanOrEqual(1);
    expect(result.events.count('route.denied')).toBe(blocked.length);
    expect(result.events.history().some((e) => e.type === 'deck.cleared')).toBe(false);
  });

  it('authors every lower deck as a valid scene the content loader accepts', () => {
    const scene = JSON.parse(readFileSync(SCENE, 'utf8')) as {
      resources: { 'vault.decks': VaultDecksConfig };
    };
    const decks = scene.resources['vault.decks'].decks;
    expect(decks).toHaveLength(4);
    for (const [i, deck] of decks.entries()) {
      if (i === 0) continue;
      const result = validateScene(
        deckScene(deck, i, 12, 9),
        createSceneContext(serverVaultPlugin),
      );
      expect(result.diagnostics, deck.title).toEqual([]);
      // Every deck keeps the outer wall ring the presentation's rear perimeter stands on.
      expect(deck.walls![0]).toBe('############');
      expect(deck.walls![8]).toBe('############');
      expect(deck.walls!.every((row) => row.startsWith('#') && row.endsWith('#'))).toBe(true);
    }
  });

  it('a reboot restores the deck checkpoint, so caches cannot be banked twice', async () => {
    // Clear the Intake, grab the Cold Aisles' west cache, then stand still until the west patrol
    // drops the operative. The restarted deck must hand the cache back, not count it again.
    const intake = readFileSync('games/iso/play/server-vault.input', 'utf8')
      .split(/\r?\n/)
      .map((line) => line.replace(/#.*$/, '').trim())
      .filter((line) => line.length > 0)
      .slice(0, 9)
      .join('\n');
    const result = await runScene(SCENE, {
      plugin: serverVaultPlugin,
      ticks: 1400,
      seed: serverVaultTest.seed,
      input: `${intake}\nclick 1,3 @791`,
      captureHistory: true,
    });
    const recovered = result.events.history().filter((e) => e.type === 'data.recovered');
    const rebooted = result.events.history().find((e) => e.type === 'operative.rebooted');
    expect(recovered).toHaveLength(3);
    expect(rebooted).toBeDefined();
    const status = result
      .at(rebooted!.tick)
      .query({ has: [VaultStatus] })
      .one()
      .get(VaultStatus);
    expect(status.caches).toBe(2);
    expect(status.reboots).toBe(1);
    expect(
      result
        .at(rebooted!.tick)
        .query({ has: ['Trigger', 'Name'] })
        .views()
        .some((view) => view.get<{ value: string }>('Name').value === 'aisles-cache-west'),
    ).toBe(true);
  });

  it('play/server-vault.input mirrors the script the test actually runs (no drift)', () => {
    // The doc and the playable script live in `play/`, the executed script is the exported
    // constant. They are two copies of one thing, so pin them together.
    const onDisk = readFileSync('games/iso/play/server-vault.input', 'utf8');
    expect(commandsOf(onDisk)).toEqual(commandsOf(SERVER_VAULT_SCRIPT));
  });
});
