/**
 * End-to-end command tests: every command is *actually executed* against real fixtures (a scene,
 * an input script, and the package's own fake mode), and we assert on real output — not just
 * arg-parsing. This is how we prove the CLI runs, exactly as the harness proved its runner before
 * any mode existed. Cross-package `@aegis/*` specifiers resolve to built `dist`, so these tests
 * assume `npm run build` has run (as `npm run verify` does).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { main } from './cli.js';
import type { CliDeps } from './cli.js';
import { createModeResolver, defaultModeResolver } from './modes.js';
import { fakeMode } from './testing/fake-mode.js';

import {
  makeFixtureDir,
  PACKAGE_ROOT,
  removeFixtureDir,
  sweepStaleFixtures,
} from './testing/fixtures.js';

sweepStaleFixtures();
const FAKE_MODE_DIST = pathToFileURL(join(PACKAGE_ROOT, 'dist', 'testing', 'fake-mode.js')).href;

const deps: CliDeps = { modes: createModeResolver([fakeMode]) };

/** A captured CLI invocation. */
interface Run {
  code: number;
  out: string;
  err: string;
}

/** Run the CLI with a fixed cwd, capturing stdout/stderr and the exit code. */
async function cli(argv: readonly string[], cwd: string): Promise<Run> {
  let out = '';
  let err = '';
  const code = await main({ argv, cwd, out: (t) => (out += t), err: (t) => (err += t) }, deps);
  return { code, out, err };
}

/** The package's canonical fake-mode scene: a player, an enemy, and a goal volume. */
const SCENE = {
  aegis: 'scene/1',
  name: 'fixture-level',
  mode: 'platformer',
  seed: 'fixture-seed',
  entities: [
    {
      id: 'hero',
      tags: ['Player'],
      components: {
        Transform: { position: { x: 0, y: 0, z: 0 } },
        Velocity: { x: 0, y: 0, z: 0 },
        Health: { current: 1, max: 1 },
      },
    },
    {
      id: 'critter',
      tags: ['Enemy'],
      components: {
        Transform: { position: { x: 2, y: 0, z: 0 } },
        Health: { current: 1, max: 1 },
      },
    },
    {
      id: 'flag',
      components: {
        Transform: { position: { x: 5, y: 0, z: 0 } },
        Trigger: { kind: 'goal', shape: 'box', half: { x: 0.6, y: 1.5, z: 1 }, once: true },
      },
    },
  ],
};

const INPUT = 'hold Right 0..30\npress Fire @1';

const createdDirs: string[] = [];

/** Make a throwaway working directory seeded with the scene + input fixtures. */
function makeDir(): string {
  const dir = makeFixtureDir();
  createdDirs.push(dir);
  writeFileSync(join(dir, 'level.scene.json'), JSON.stringify(SCENE, null, 2), 'utf8');
  writeFileSync(join(dir, 'walk.input'), INPUT, 'utf8');
  return dir;
}

afterEach(() => {
  while (createdDirs.length > 0) {
    const dir = createdDirs.pop();
    if (dir) removeFixtureDir(dir);
  }
});

describe('aegis run', () => {
  it('simulates the scene and reports hash, entities and events as greppable text', async () => {
    const dir = makeDir();
    const r = await cli(['run', 'level.scene.json', '--ticks', '30', '--input', 'walk.input'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^scene\s+: level\.scene\.json$/m);
    expect(r.out).toMatch(/^mode\s+: platformer$/m);
    expect(r.out).toMatch(/^ticks\s+: 30$/m);
    expect(r.out).toMatch(/^hash\s+: \S+$/m);
    expect(r.out).toMatch(/^entities\s+: 4$/m);
    expect(r.out).toContain('events:');
  });

  it('--hash prints only the bare hash, and it is stable across runs', async () => {
    const dir = makeDir();
    const a = await cli(
      ['run', 'level.scene.json', '--ticks', '30', '--input', 'walk.input', '--hash'],
      dir,
    );
    const b = await cli(
      ['run', 'level.scene.json', '--ticks', '30', '--input', 'walk.input', '--hash'],
      dir,
    );
    expect(a.code).toBe(0);
    expect(a.out.trim()).toMatch(/^[0-9a-f]+$/);
    expect(a.out).toBe(b.out);
  });

  it('--json emits a machine-readable result with seed and hash exposed', async () => {
    const dir = makeDir();
    const r = await cli(['run', 'level.scene.json', '--ticks', '30', '--json'], dir);
    expect(r.code).toBe(0);
    const data = JSON.parse(r.out) as Record<string, unknown>;
    expect(data['mode']).toBe('platformer');
    expect(data['ticks']).toBe(30);
    expect(typeof data['hash']).toBe('string');
    expect(data['seed']).toBe('fixture-seed');
    expect(data['entities']).toBe(4);
  });

  it('--ascii renders the player glyph without a GPU', async () => {
    const dir = makeDir();
    const r = await cli(['run', 'level.scene.json', '--ticks', '0', '--ascii'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain('# ascii');
    expect(r.out).toContain('@');
  });
});

describe('aegis inspect', () => {
  it('dumps world state with component data an agent can read', async () => {
    const dir = makeDir();
    const r = await cli(['inspect', 'level.scene.json', '--tick', '0'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^tick\s+: 0$/m);
    expect(r.out).toContain('Transform = ');
    expect(r.out).toContain('Velocity = ');
    // Entity handles are decomposed: hero is slot index 0, generation 1 -> "#0".
    expect(r.out).toContain('#0 "hero"');
    expect(r.out).not.toContain('#4294967296');
  });

  it('--query filters the world dump and exposes packed + decomposed handles in JSON', async () => {
    const dir = makeDir();
    const r = await cli(['inspect', 'level.scene.json', '--query', 'has:Enemy', '--json'], dir);
    expect(r.code).toBe(0);
    const data = JSON.parse(r.out) as {
      matched: number;
      total: number;
      entities: { id: string; index: number; generation: number }[];
    };
    expect(data.matched).toBe(1);
    expect(data.total).toBe(4);
    const enemy = data.entities[0];
    expect(enemy).toBeDefined();
    expect(enemy!.index).toBe(1);
    expect(enemy!.generation).toBe(1);
    expect(enemy!.id).toBe('4294967297'); // raw packed handle preserved for tools
  });

  it('--view frame prints the structured semantic frame', async () => {
    const dir = makeDir();
    const r = await cli(['inspect', 'level.scene.json', '--view', 'frame'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain('# frame');
    expect(r.out).toContain('mode=platformer');
    expect(r.out).toContain('#0'); // decomposed handle, not the packed 4294967296
    expect(r.out).not.toContain('#4294967296');
  });

  /**
   * A frame lists only what the camera sees, so `entities=3` for a 6-entity world reads as "the
   * world holds 3 entities" — i.e. "the mission objective does not exist". The header now carries
   * the census the harness already computed, and the advice under it is **measured** by
   * re-projecting with `includeOffscreen` rather than asserted, because a provider that filters by
   * component recovers nothing and must not be told to pass a flag that changes nothing.
   *
   * The fake mode's `init` spawns a `platform` at x = 20, off-screen — so the plain fixture
   * already has one excluded entity, and these tests are written against that.
   */
  describe('--view frame reports what it left out', () => {
    /** The fixture scene plus an entity with no `Transform`, which no projection can ever place. */
    function dirWithUnprojectableEntity(): string {
      const dir = makeDir();
      const scene = structuredClone(SCENE) as typeof SCENE;
      scene.entities.push({
        id: 'ghost',
        components: { Health: { current: 1, max: 1 } },
      } as (typeof SCENE)['entities'][number]);
      writeFileSync(join(dir, 'level.scene.json'), JSON.stringify(scene, null, 2), 'utf8');
      return dir;
    }

    it('says how many entities are missing, and how many --offscreen recovers', async () => {
      const dir = makeDir();
      const r = await cli(['inspect', 'level.scene.json', '--view', 'frame'], dir);
      expect(r.code).toBe(0);
      expect(r.out).toContain('entities=3 of 4');
      expect(r.out).toContain('1 entity is NOT in this frame');
      expect(r.out).toContain('--offscreen recovers 1 of them');
    });

    // Negative control for the block itself: it is conditional, not boilerplate on every frame.
    // Without this, the assertions above would pass just as well if the lines were unconditional.
    it('--offscreen recovers it, and then says nothing about exclusions', async () => {
      const dir = makeDir();
      const r = await cli(['inspect', 'level.scene.json', '--view', 'frame', '--offscreen'], dir);
      expect(r.code).toBe(0);
      expect(r.out).toContain('entities=4 of 4');
      expect(r.out).toContain('platform');
      expect(r.out).not.toContain('NOT in this frame');
      expect(r.out).not.toContain('--offscreen');
    });

    // The branch that makes the advice worth measuring: an entity the provider never projects at
    // all is not recoverable, and saying "pass --offscreen" would be false.
    it('says so when --offscreen cannot recover what is missing', async () => {
      const dir = dirWithUnprojectableEntity();
      const withFlag = await cli(
        ['inspect', 'level.scene.json', '--view', 'frame', '--offscreen'],
        dir,
      );
      expect(withFlag.code).toBe(0);
      expect(withFlag.out).toContain('entities=4 of 5');
      expect(withFlag.out).toContain('1 entity is NOT in this frame');
      expect(withFlag.out).toContain('--offscreen is already on');

      // …and without the flag the count it quotes is still only what the flag really recovers.
      const without = await cli(['inspect', 'level.scene.json', '--view', 'frame'], dir);
      expect(without.out).toContain('entities=3 of 5');
      expect(without.out).toContain('--offscreen recovers 1 of them');
    });
  });

  it('--view ascii prints the ASCII raster', async () => {
    const dir = makeDir();
    const r = await cli(['inspect', 'level.scene.json', '--view', 'ascii'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain('# ascii');
    expect(r.out).toContain('@');
  });

  describe('--view shot', () => {
    const shot = ['inspect', 'level.scene.json', '--view', 'shot', '--subject', 'hero'];
    const event = ['--event', 'enemy.killed', '--ticks', '4', '--input', 'walk.input'];

    it('handles signed offsets at both boundaries and does not invent 2D occlusion', async () => {
      const dir = makeDir();
      for (const [offset, tick] of [
        ['-1', 0],
        ['0', 1],
        ['3', 4],
      ] as const) {
        const result = await cli([...shot, ...event, '--event-offset', offset, '--json'], dir);
        expect(result.code, result.err).toBe(0);
        const direct = await cli(
          [
            'inspect',
            'level.scene.json',
            '--input',
            'walk.input',
            '--tick',
            String(tick),
            '--json',
          ],
          dir,
        );
        expect(JSON.parse(result.out)).toMatchObject({
          tick,
          hash: JSON.parse(direct.out).hash,
          status: 'visible',
          projection: { occluded: null, visibleFraction: null, renderScreen: null },
          event: { type: 'enemy.killed', tick: 1, offset: Number(offset) },
        });
      }
      const text = await cli([...shot, ...event], dir);
      expect(text.out).toContain('enemy.killed tick=1 offset=0');
      expect(text.out).toContain('visible (semantic frame; pixels not checked)');
    });

    it('distinguishes an absent subject from a duplicate runtime name', async () => {
      const dir = makeDir();
      // The fake plugin also spawns a "platform" in init.
      writeFileSync(
        join(dir, 'level.scene.json'),
        JSON.stringify({
          ...SCENE,
          entities: [...SCENE.entities, { id: 'platform', components: { Transform: {} } }],
        }),
      );
      for (const [subject, matched] of [
        ['nobody', 0],
        ['platform', 2],
      ] as const) {
        const result = await cli(
          ['inspect', 'level.scene.json', '--view', 'shot', '--subject', subject, '--json'],
          dir,
        );
        expect(result.code).toBe(1);
        expect(result.out).toBe('');
        expect(JSON.parse(result.err)).toMatchObject({
          error: { code: 'AEG-CLI-0011', data: { subject, matched } },
        });
      }
    });

    it('refuses an unobserved event and offsets outside the replay window', async () => {
      const dir = makeDir();
      const absent = await cli([...shot, '--event', 'enemy.killed', '--ticks', '4', '--json'], dir);
      expect(absent.code).toBe(1);
      expect(JSON.parse(absent.err).error.message).toContain('No "enemy.killed" event in 4 ticks');
      for (const offset of ['-2', '4']) {
        const result = await cli([...shot, ...event, '--event-offset', offset, '--json'], dir);
        expect(result.code).toBe(1);
        expect(result.out).toBe('');
        expect(JSON.parse(result.err).error.message).toContain('outside [0, 4]');
      }
    });

    it('rejects incompatible or unbounded selectors before opening the scene', async () => {
      const dir = makeDir();
      const target = ['--view', 'shot', '--subject', 'hero'];
      for (const flags of [
        ['--view', 'shot'],
        ['--view', 'frame', '--subject', 'hero'],
        [...target, '--offscreen'],
        [...target, '--query', 'has:Player'],
        [...target, '--tick='],
        [...target, '--event-offset', '1'],
        [...target, '--ticks', '20'],
        [...target, '--event', 'enemy.killed'],
        [...target, ...event, '--tick', '0'],
        [...target, ...event, '--max-ticks', '3'],
        [...target, ...event, '--event-offset='],
        [...target, ...event, '--event-offset', '1.5'],
        [...target, ...event, '--event-offset', '9007199254740992'],
      ]) {
        const result = await cli(['inspect', 'absent.scene.json', ...flags, '--json'], dir);
        expect(result.code, flags.join(' ')).toBe(1);
        expect(result.out).toBe('');
        expect(JSON.parse(result.err).error.code).toMatch(/^AEG-CLI-(0001|0002|0019)$/);
      }
    });
  });
});

describe('aegis validate', () => {
  it('accepts a good scene and exits 0', async () => {
    const dir = makeDir();
    const r = await cli(['validate', 'level.scene.json'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain('no problems found');
  });

  it('reports an unknown component with a stable code and exits 2', async () => {
    const dir = makeDir();
    const bad = {
      aegis: 'scene/1',
      name: 'bad',
      mode: 'platformer',
      entities: [{ id: 'x', components: { Nonexistent: {} } }],
    };
    writeFileSync(join(dir, 'bad.scene.json'), JSON.stringify(bad), 'utf8');
    const r = await cli(['validate', 'bad.scene.json'], dir);
    expect(r.code).toBe(2);
    expect(r.out).toContain('AEG-CONTENT');
    expect(r.out).toContain('unknown component');
  });

  it('--json reports ok:false for a bad document', async () => {
    const dir = makeDir();
    writeFileSync(join(dir, 'bad.scene.json'), '{ not json', 'utf8');
    const r = await cli(['validate', 'bad.scene.json', '--json'], dir);
    expect(r.code).toBe(2);
    const data = JSON.parse(r.out) as { ok: boolean };
    expect(data.ok).toBe(false);
  });
});

describe('aegis record / replay', () => {
  it('verifies opt-in evidence and rejects a missing event even when every state hash matched', async () => {
    const dir = makeDir();
    expect(
      (
        await cli(
          ['record', 'level.scene.json', '--out', 'detail.json', '--ticks', '4', '--explain'],
          dir,
        )
      ).code,
    ).toBe(0);
    const replay = () => cli(['replay', 'detail.json', '--json'], dir);
    expect(JSON.parse((await replay()).out)).toMatchObject({
      verified: true,
      details: { status: 'matched' },
    });
    const path = join(dir, 'detail.json');
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    saved.evidence.frames[2].events.push({ tick: 1, type: 'missing', data: { alarm: true } });
    writeFileSync(path, JSON.stringify(saved));
    const failure = await replay();
    expect(failure.code).toBe(1);
    expect(JSON.parse(failure.out)).toMatchObject({
      match: true,
      verified: false,
      firstDivergentTick: 1,
      details: {
        status: 'diverged',
        fields: { total: 0 },
        events: { expected: { entries: [{ type: 'missing' }] } },
      },
    });
    const diagnostic = await cli(['replay', 'detail.json', '--no-verify'], dir);
    expect(diagnostic.code).toBe(0);
    expect(diagnostic.out).toContain('First divergence at tick 1');
    expect(diagnostic.out).toContain('"missing"@1');
    delete saved.evidence;
    writeFileSync(path, JSON.stringify(saved));
    expect(JSON.parse((await replay()).out)).toMatchObject({
      verified: true,
      details: { reason: 'hash-only-recording' },
    });
  });

  it('reproduces the three-tick Coyote Gap recording at 30 Hz with no replay override', async () => {
    const dir = makeDir();
    const coyote = join(
      PACKAGE_ROOT,
      '..',
      '..',
      'games',
      'platformer',
      'levels',
      'coyote-gap.scene.json',
    );
    writeFileSync(join(dir, 'level.scene.json'), readFileSync(coyote, 'utf8'));
    writeFileSync(join(dir, 'walk.input'), 'hold Right 0..3');
    const recorded = await cli(
      [
        'record',
        'level.scene.json',
        '--out',
        'rate.replay.json',
        '--ticks',
        '3',
        '--tick-rate',
        '30',
        '--input',
        'walk.input',
        '--plugin',
        '@aegis/game-platformer#coyoteGapPlugin',
        '--json',
      ],
      dir,
    );
    expect(recorded.code).toBe(0);
    const file = JSON.parse(readFileSync(join(dir, 'rate.replay.json'), 'utf8')) as {
      tickRate: number;
      finalHash: string;
    };
    expect(file.tickRate).toBe(30);
    // A 30 Hz run of the live scene, recaptured when Coyote Gap became the five-sector traverse;
    // replay used to default to a different 60 Hz hash.
    expect(file.finalHash).toBe('242172e230ec5f57');
    const replayed = await cli(['replay', 'rate.replay.json', '--json'], dir);
    expect(replayed.code).toBe(0);
    expect(JSON.parse(replayed.out)).toMatchObject({
      tickRate: 30,
      tickRateSource: 'recording',
      verified: true,
      actualHash: '242172e230ec5f57',
      problems: [],
      unverified: [],
    });
    const overridden = await cli(
      ['replay', 'rate.replay.json', '--tick-rate', '60', '--no-verify', '--json'],
      dir,
    );
    expect(overridden.code).toBe(0);
    expect(JSON.parse(overridden.out)).toMatchObject({
      tickRate: 60,
      tickRateSource: 'flag',
      verified: false,
      problems: expect.arrayContaining(['tick rate: recorded 30 Hz, replayed 60 Hz']),
    });
  });

  it('replays legacy files at 60 Hz and reports that the original rate was not pinned', async () => {
    const dir = makeDir();
    expect(
      (await cli(['record', 'level.scene.json', '--out', 'old.replay.json', '--ticks', '3'], dir))
        .code,
    ).toBe(0);
    const file = join(dir, 'old.replay.json');
    const legacy = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    delete legacy.tickRate;
    writeFileSync(file, JSON.stringify(legacy));
    const replayed = await cli(['replay', 'old.replay.json', '--json'], dir);
    expect(replayed.code).toBe(0);
    const data = JSON.parse(replayed.out) as {
      tickRate: number;
      tickRateSource: string;
      verified: boolean;
      unverified: string[];
    };
    expect(data.tickRate).toBe(60);
    expect(data.tickRateSource).toBe('legacy-default');
    expect(data.verified).toBe(true);
    expect(data.unverified.some((message) => message.includes('original tick rate'))).toBe(true);
  });

  it.each(['0', '-1', 'Infinity', 'NaN', '1e-324', ''])(
    'rejects invalid --tick-rate %j before recording a file',
    async (rate) => {
      const dir = makeDir();
      const result = await cli(
        [
          'record',
          'level.scene.json',
          '--out',
          'invalid.replay.json',
          '--ticks',
          '1',
          '--tick-rate',
          rate,
        ],
        dir,
      );
      expect(result.code).toBe(1);
      expect(result.err).toContain('tick-rate');
      expect(existsSync(join(dir, 'invalid.replay.json'))).toBe(false);
    },
  );

  it('refuses invalid rate metadata instead of treating it as a legacy recording', async () => {
    const dir = makeDir();
    expect(
      (
        await cli(
          ['record', 'level.scene.json', '--out', 'invalid.replay.json', '--ticks', '3'],
          dir,
        )
      ).code,
    ).toBe(0);
    const file = join(dir, 'invalid.replay.json');
    const recording = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    for (const tickRate of [null, 0, -1, '30']) {
      writeFileSync(file, JSON.stringify({ ...recording, tickRate }));
      const result = await cli(['replay', 'invalid.replay.json', '--tick-rate', '60'], dir);
      expect(result.code).toBe(1);
      expect(result.err).toContain('tickRate');
    }
  });

  it('records a run and replays it to an identical hash', async () => {
    const dir = makeDir();
    const rec = await cli(
      [
        'record',
        'level.scene.json',
        '--out',
        'run.replay.json',
        '--ticks',
        '30',
        '--input',
        'walk.input',
      ],
      dir,
    );
    expect(rec.code).toBe(0);
    expect(existsSync(join(dir, 'run.replay.json'))).toBe(true);

    const replay = await cli(['replay', 'run.replay.json'], dir);
    expect(replay.code).toBe(0);
    expect(replay.out).toMatch(/^match\s+: yes$/m);

    const asJson = await cli(['replay', 'run.replay.json', '--json'], dir);
    const data = JSON.parse(asJson.out) as {
      match: boolean;
      expectedHash: string;
      actualHash: string;
    };
    expect(data.match).toBe(true);
    expect(data.actualHash).toBe(data.expectedHash);
  });

  it('detects a tampered recording and exits 1 with a determinism error', async () => {
    const dir = makeDir();
    await cli(['record', 'level.scene.json', '--out', 'run.replay.json', '--ticks', '30'], dir);
    const recPath = join(dir, 'run.replay.json');
    const rec = JSON.parse(readFileSync(recPath, 'utf8')) as { finalHash: string };
    rec.finalHash = 'deadbeefdeadbeef';
    writeFileSync(recPath, JSON.stringify(rec), 'utf8');

    const replay = await cli(['replay', 'run.replay.json'], dir);
    expect(replay.code).toBe(1);
    expect(replay.err).toContain('AEG-CLI-0007');
    expect(replay.err).toContain('final state hash');
  });

  /**
   * F4: replay compared the **final hash alone**, and read `tickHashes` only once that comparison
   * had already failed. So a recording whose entire per-tick timeline had been rewritten replayed
   * with `match: yes` and exit 0 — and the timeline is precisely the half that catches a *timing*
   * change, since two runs that end at rest in the same place share a final hash.
   *
   * Measured on a 120-tick platformer recording before the fix: of twelve single-field edits,
   * four were rejected; zeroing every tick hash, truncating the list to 3 of 120, and corrupting
   * one mid-run entry were all accepted.
   */
  describe('a recording that no longer describes its run', () => {
    /** Record a run, apply `mutate` to the file, replay it, and return the CLI outcome. */
    async function replayMutated(mutate: (doc: Record<string, unknown>) => void): Promise<Run> {
      const dir = makeDir();
      await cli(['record', 'level.scene.json', '--out', 'run.replay.json', '--ticks', '30'], dir);
      const recPath = join(dir, 'run.replay.json');
      const doc = JSON.parse(readFileSync(recPath, 'utf8')) as Record<string, unknown>;
      mutate(doc);
      writeFileSync(recPath, JSON.stringify(doc, null, 2), 'utf8');
      return cli(['replay', 'run.replay.json'], dir);
    }

    // Negative control: an untouched recording must still replay clean, or every rejection below
    // proves only that the check rejects everything.
    it('accepts an untouched recording', async () => {
      const r = await replayMutated(() => {});
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/^verified\s+: yes$/m);
      expect(r.out).not.toContain('does not match the recording');
    });

    it('rejects a timeline whose hashes were all rewritten, final hash intact', async () => {
      const r = await replayMutated((doc) => {
        doc.tickHashes = (doc.tickHashes as string[]).map(() => '0000000000000000');
      });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/^match\s+: yes$/m); // the final state really does still match
      expect(r.out).toMatch(/^verified\s+: no$/m);
      expect(r.err).toContain('per-tick hash at tick 0');
    });

    it('rejects a timeline corrupted at a single mid-run tick', async () => {
      const r = await replayMutated((doc) => {
        (doc.tickHashes as string[])[15] = 'ffffffffffffffff';
      });
      expect(r.code).toBe(1);
      expect(r.err).toContain('per-tick hash at tick 15');
    });

    it('rejects a timeline shorter than the tick count it claims', async () => {
      const r = await replayMutated((doc) => {
        doc.tickHashes = (doc.tickHashes as string[]).slice(0, 3);
      });
      expect(r.code).toBe(1);
      expect(r.err).toContain('claims 30 ticks but pins 3 per-tick hashes');
    });

    // Truncating to *zero* is the same corruption as truncating to three, and it used to be the
    // one length that replayed clean: an empty array was routed to the "this recording pins none"
    // branch, which skipped the length check entirely.
    it('rejects a timeline truncated all the way to an empty array', async () => {
      const r = await replayMutated((doc) => {
        doc.tickHashes = [];
      });
      expect(r.code).toBe(1);
      expect(r.err).toContain('claims 30 ticks but pins 0 per-tick hashes');
    });

    // Omitting `tickHashes` is legal — the field is optional. What must not happen is a green
    // result that reads identically to one where the timeline was checked and agreed.
    it('accepts a recording with no timeline, but says it could not check one', async () => {
      const r = await replayMutated((doc) => {
        delete doc.tickHashes;
      });
      expect(r.code).toBe(0);
      expect(r.out).toContain('not verified by this replay');
      expect(r.out).toContain('per-tick hash timeline');
    });

    // An edit that genuinely changes nothing must NOT be called a mismatch — but it must not be
    // invisible either. The hash is right; the statement that evaporated is reported.
    it('reports an input statement the tick window swallows, without failing the replay', async () => {
      const r = await replayMutated((doc) => {
        doc.input = `${doc.input as string}\npress Fire @900`;
      });
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/^verified\s+: yes$/m);
      expect(r.out).toContain('AEG-HARNESS-0009');
      expect(r.out).toContain('press Fire @900');
    });
  });
});

describe('aegis test', () => {
  /** Write a self-locating gametest module into `dir`. */
  function writeGameTest(
    dir: string,
    file: string,
    name: string,
    query: string,
    assertion = `entityExists(${query})`,
  ): void {
    const scene = join(dir, 'level.scene.json').split('\\').join('\\\\');
    const src = [
      `import { defineGameTest, expectSim } from '@aegis/harness';`,
      `import { fakeMode } from '${FAKE_MODE_DIST}';`,
      `export default defineGameTest({`,
      `  name: '${name}',`,
      `  scene: '${scene}',`,
      `  ticks: 30,`,
      `  options: { plugin: fakeMode },`,
      `  input: 'hold Right 0..30',`,
      `  expect(result) { expectSim(result).${assertion}; },`,
      `});`,
      ``,
    ].join('\n');
    writeFileSync(join(dir, file), src, 'utf8');
  }

  it('runs a passing gametest and exits 0', async () => {
    const dir = makeDir();
    writeGameTest(dir, 'pass.gametest.mjs', 'player spawns', `{ has: ['Player'] }`);
    const r = await cli(['test'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain('PASS player spawns');
    expect(r.out).toContain('1 passed, 0 failed');
  });

  it('runs a failing gametest, prints the harness message, and exits 1', async () => {
    const dir = makeDir();
    writeGameTest(dir, 'fail.gametest.mjs', 'dragon exists', `{ has: ['Dragon'] }`);
    const r = await cli(['test'], dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('FAIL dragon exists');
    expect(r.out).toContain('Expected at least one entity matching has:[Dragon]');
  });

  it('renders decomposed handles in harness failure messages (pretty + json)', async () => {
    const dir = makeDir();
    // entityCount fails while the Player DOES match, so the harness samples it as `#<handle> "name"`.
    writeGameTest(
      dir,
      'count.gametest.mjs',
      'one player only',
      `{ has: ['Player'] }`,
      `entityCount({ has: ['Player'] }, 5)`,
    );
    const r = await cli(['test'], dir);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Matched entities:');
    // The CLI passes harness text through verbatim; the handle is decomposed at the source
    // (@aegis/harness describeEntity), NOT patched by the CLI. Packed form must be absent.
    expect(r.out).toContain('#0 "hero"');
    expect(r.out).not.toContain('#4294967296');

    const j = await cli(['test', '--json'], dir);
    const data = JSON.parse(j.out) as { tests: { error?: string }[] };
    expect(data.tests[0]!.error).toContain('#0 "hero"');
    expect(data.tests[0]!.error).not.toContain('#4294967296');
  });

  it('--reporter tap emits TAP', async () => {
    const dir = makeDir();
    writeGameTest(dir, 'pass.gametest.mjs', 'player spawns', `{ has: ['Player'] }`);
    const r = await cli(['test', '--reporter', 'tap'], dir);
    expect(r.code).toBe(0);
    expect(r.out).toContain('TAP version 13');
    expect(r.out).toContain('ok 1 - player spawns');
  });

  it('--json summarises pass/fail counts', async () => {
    const dir = makeDir();
    writeGameTest(dir, 'fail.gametest.mjs', 'dragon exists', `{ has: ['Dragon'] }`);
    const r = await cli(['test', '--json'], dir);
    expect(r.code).toBe(1);
    const data = JSON.parse(r.out) as { passed: number; failed: number; total: number };
    expect(data).toMatchObject({ passed: 0, failed: 1, total: 1 });
  });

  it('exits 1 with a stable code when no tests are discovered', async () => {
    const dir = makeDir();
    const r = await cli(['test'], dir);
    expect(r.code).toBe(1);
    expect(r.err).toContain('AEG-CLI-0008');
  });
});

describe('aegis scaffold', () => {
  it('scaffolds a game whose generated scene validates against the real mode', async () => {
    const dir = makeDir();
    const r = await cli(['scaffold', 'game', 'demo', '--mode', 'platformer'], dir);
    expect(r.code).toBe(0);
    expect(existsSync(join(dir, 'demo', 'demo.scene.json'))).toBe(true);
    expect(existsSync(join(dir, 'demo', 'demo.gametest.mjs'))).toBe(true);
    // No standalone tilemap: nothing loads a sibling `*.tilemap.json`, so emitting one gave every
    // new game a file it could edit with no effect on the run. The scene inlines it instead.
    expect(existsSync(join(dir, 'demo', 'demo.tilemap.json'))).toBe(false);

    // The scaffolded scene uses the real platformer mode's components, so it must be validated
    // against the real resolver — the CLI's fake mode does not provide them.
    let out = '';
    const code = await main(
      {
        argv: ['validate', 'demo/demo.scene.json'],
        cwd: dir,
        out: (t) => (out += t),
        err: () => {},
      },
      { modes: defaultModeResolver() },
    );
    expect(code).toBe(0);
    expect(out).toContain('no problems found');
  });

  it('prints next steps that work from where it was called, also with --out', async () => {
    const dir = makeDir();
    const plain = await cli(['scaffold', 'game', 'demo'], dir);
    expect(plain.out).toContain('  aegis play demo\n');
    for (const [out, play] of [
      ['games', 'aegis play games/demo'],
      ['my games/', 'aegis play "my games/demo"'],
    ] as const) {
      const r = await cli(['scaffold', 'game', 'demo', '--out', out], dir);
      expect(r.out).toContain(`  ${play}\n`);
      const files = r.out.match(/\S*(?:my )?games\/demo\/demo\.\w+(?:\.\w+)?/g)!;
      expect(files.length).toBeGreaterThan(6);
      for (const file of files)
        expect(existsSync(join(dir, file.replace(/^"/, ''))), file).toBe(true);
    }
  });

  it('--json lists the written files', async () => {
    const dir = makeDir();
    const r = await cli(['scaffold', 'scene', 'lvl2', '--json'], dir);
    expect(r.code).toBe(0);
    const data = JSON.parse(r.out) as { kind: string; files: string[] };
    expect(data.kind).toBe('scene');
    expect(data.files).toContain('lvl2.scene.json');
  });

  it('refuses to overwrite without --force, then succeeds with it', async () => {
    const dir = makeDir();
    const first = await cli(['scaffold', 'scene', 'dup'], dir);
    expect(first.code).toBe(0);
    const clash = await cli(['scaffold', 'scene', 'dup'], dir);
    expect(clash.code).toBe(1);
    expect(clash.err).toContain('AEG-CLI-0006');
    const forced = await cli(['scaffold', 'scene', 'dup', '--force'], dir);
    expect(forced.code).toBe(0);
  });
});

describe('actionable errors', () => {
  it('teaches the user when a mode is unknown', async () => {
    const dir = makeDir();
    const r = await cli(['run', 'level.scene.json', '--ticks', '10', '--mode', 'nope'], dir);
    expect(r.code).toBe(1);
    expect(r.err).toContain('AEG-CLI-0003');
    expect(r.err).toContain('fix:');
  });

  it('teaches the user when a required flag is missing', async () => {
    const dir = makeDir();
    const r = await cli(['run', 'level.scene.json'], dir);
    expect(r.code).toBe(1);
    expect(r.err).toContain('AEG-CLI-0001');
  });
});
