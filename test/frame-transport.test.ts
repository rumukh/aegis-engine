import { expect, it } from 'vitest';
import { createWorld } from '@aegis/core';
import { parseInputScript } from '@aegis/harness';
import { startDevServer } from '../packages/render-three/src/dev-server.js';
import { frameSnapshot } from '../packages/render-three/src/frame-resources.js';
import type { FrameResourceBase } from '../packages/render-three/src/frame-resources.js';
import type { FrameResponse, FrameWireResponse } from '../packages/render-three/src/protocol.js';
import { pocGames } from '../poc/poc-games.mjs';
import { horror } from '../poc/horror.mjs';
import { fps } from '../poc/fps.mjs';
import { iso } from '../poc/iso.mjs';
import { platformer } from '../poc/platformer.mjs';

// Pairs are the first snapshot after each door change and the number of changed cells.
it.each([
  {
    game: horror,
    changes: [
      [1730, 3],
      [2478, 9],
      [6086, 3],
      [7333, 3],
    ],
    fraction: 0.12,
  },
  {
    game: fps,
    changes: [
      [21, 1],
      [241, 1],
      [537, 1],
      [869, 1],
      [1531, 1],
    ],
    fraction: 0.15,
  },
  { game: platformer, changes: [], fraction: 0.35 },
  { game: iso, changes: [], fraction: 0.7 },
] as const)(
  'ships smaller frames without changing $game.title on its winning route',
  async ({ game, changes, fraction }) => {
    const [definition] = await pocGames(undefined, [game]);
    if (!definition) throw new Error(`Missing shipped game ${game.id}`);
    const parsed = parseInputScript(definition.script);
    if (!parsed.ok || !parsed.value) throw new Error(`Invalid shipped input for ${game.id}`);
    const frames = parsed.value.frames(game.scriptTicks);
    const server = await startDevServer({
      port: 0,
      clock: () => 0,
      // Keep real event sequencing and payloads, without presentation asset IO.
      games: [{ ...definition, presentation: { manifest: { aegis: 'presentation/1' } } }],
      replayInputs: new Map([[game.id, { frameFor: (tick) => frames[tick]! }]]),
    });
    const endpoint = `${server.url}/api/${game.id}`;
    const post = async (path: string, body: unknown) => {
      const reply = await fetch(`${endpoint}/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      expect(reply.status).toBe(200);
      return reply.text();
    };
    try {
      const mirror = createWorld({ seed: 0 });
      const edits = new Map<number, number>(changes);
      const sampleTicks = [
        0,
        1,
        ...changes.flatMap(([tick]) => [tick - 1, tick, tick + 1]),
        game.scriptTicks,
      ];
      let base: FrameResourceBase | undefined;
      let wins = 0;
      let maxPatchBytes = 0;
      for (const [seq, tick] of sampleTicks.entries()) {
        const control = JSON.parse(
          await post('control', { command: 'step', ticks: tick - mirror.tick }),
        ) as FrameResponse;
        expect(control.tick).toBe(tick);
        expect(control.hash).toBeDefined();
        expect(control).not.toHaveProperty('resourceVersion');
        const generation = seq === 0 ? null : 0;
        const poll = (id: string, resourceBase?: string | null) =>
          post('frame', {
            client: { id, generation, claim: false, resourceBase },
            input: { seq },
            presentationGeneration: generation,
          });
        // Independent named cursors, identical simulation tick and event batch.
        const [fullText, wireText] = await Promise.all([
          poll('full'),
          poll('live', base?.version ?? null),
        ]);
        const { snapshot: expected, ...feedback } = JSON.parse(fullText) as FrameResponse;
        const wire = JSON.parse(wireText) as FrameWireResponse;
        expect(feedback).not.toHaveProperty('resourceVersion');
        expect(wire).toMatchObject(feedback);
        expect(wire).not.toHaveProperty('hash');
        const snapshot = frameSnapshot(wire, base, seq);
        mirror.restore(snapshot);
        expect(JSON.stringify(mirror.snapshot())).toBe(JSON.stringify(expected));
        expect(mirror.hash()).toBe(control.hash);
        wins += wire.events.filter((event) => event.type === game.acceptance.winEvent).length;
        if (wire.resourceVersion === undefined || wire.generation === undefined)
          throw new Error(`No resource version at ${game.id}:${tick}`);
        base = {
          version: wire.resourceVersion,
          generation: wire.generation,
          resources: snapshot.resources,
        };

        const bytes = Buffer.byteLength(wireText);
        const fullBytes = Buffer.byteLength(fullText);
        if (tick === 0) expect(wire).toHaveProperty('snapshot');
        if (tick === 1 || edits.has(tick)) {
          if (!('snapshotDelta' in wire)) throw new Error(`Expected a delta at ${game.id}:${tick}`);
          expect(wire.snapshotDelta).not.toHaveProperty('resources');
          expect(bytes).toBeLessThan(fullBytes * fraction);
          if (tick === 1) {
            expect(wire.resourcePatch).toBeUndefined();
            console.info(`[frame] ${game.id} tick 1: ${fullBytes} -> ${bytes} response bytes`);
          } else {
            expect(wire.resourcePatch).toMatchObject({ resource: 'fps.collision', field: 'cells' });
            expect(wire.resourcePatch!.entries).toHaveLength(edits.get(tick)!);
            maxPatchBytes = Math.max(maxPatchBytes, bytes);
          }
        }
      }
      expect(wins).toBe(1);
      if (changes.length)
        console.info(`[frame] ${game.id} largest door response: ${maxPatchBytes} bytes`);
    } finally {
      await server.close();
    }
  },
);
