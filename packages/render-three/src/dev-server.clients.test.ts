import { afterEach, describe, expect, it, vi } from 'vitest';
import { FPS_COLLISION, FPS_FLOORPLAN, fpsPlugin } from '@aegis/mode-fps';
import { parseInputScript, runScene } from '@aegis/harness';
import { BINDINGS } from './bindings.js';
import { startDevServer } from './dev-server.js';
import type { DevServer } from './dev-server.js';
import { frameSnapshot } from './frame-resources.js';
import type { FrameResourceBase } from './frame-resources.js';
import type { FrameResponse, FrameWireResponse } from './protocol.js';
import { FPS_SCENE } from './testing/scenes.js';

let server: DevServer | undefined;
let now = 0;
afterEach(async () => {
  await server?.close();
  server = undefined;
});
async function start() {
  now = 0;
  server = await startDevServer({
    port: 0,
    clock: () => now,
    games: [
      {
        id: 'test',
        title: 'Shared input fixture',
        blurb: '',
        objective: '',
        mode: 'fps',
        plugin: fpsPlugin,
        scene: FPS_SCENE,
        bindings: BINDINGS.fps,
        presentation: { manifest: { aegis: 'presentation/1' } },
      },
    ],
  });
  return server;
}
async function request(body: unknown): Promise<Response> {
  return fetch(`${server!.url}/api/test/frame`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
async function frame(
  id: string,
  seq: number,
  claim = false,
  axes = {},
  generation: number | null = 0,
  extra = {},
): Promise<FrameResponse> {
  const result = await request({
    client: { id, claim, generation },
    input: { seq, axes, ...extra },
    presentationGeneration: generation,
  });
  expect(result.status).toBe(200);
  return result.json() as Promise<FrameResponse>;
}

describe('named resource frame transport', () => {
  async function poll(
    id: string,
    seq: number,
    resourceBase: string | null,
    generation: number | null = 0,
  ): Promise<FrameWireResponse> {
    const reply = await request({
      client: { id, claim: false, generation, resourceBase },
      input: { seq },
      presentationGeneration: generation,
    });
    expect(reply.status).toBe(200);
    return reply.json();
  }

  function check(
    reply: FrameWireResponse,
    seq: number,
    base?: FrameResourceBase,
  ): FrameResourceBase {
    if (reply.resourceVersion === undefined || reply.generation === undefined)
      throw new Error('Expected a negotiated frame');
    const snapshot = frameSnapshot(reply, base, seq);
    expect(snapshot).toEqual(server!.session('test')!.snapshot());
    return {
      generation: reply.generation,
      version: reply.resourceVersion,
      resources: snapshot.resources,
    };
  }

  it('detects same-tick replacement and nested cell edits, falling back for changes outside the array', async () => {
    const host = await start();
    const first = check(await poll('page', 1, null, null), 1);
    const world = host.session('test')!.world;
    const grid = world.getResource(FPS_COLLISION)!;
    const index = grid.cells.findIndex((cell) => !cell.solid);
    const cell = { ...grid.cells[index]!, spans: [{ bottom: 2, top: 2.5 }] };
    grid.cells[index] = cell;
    const replaced = await poll('page', 2, first.version);
    expect(replaced).toMatchObject({ tick: 0, resourcePatch: { entries: [[index, cell]] } });
    const second = check(replaced, 2, first);
    cell.spans[0]!.top = 3;
    const nested = await poll('page', 3, second.version);
    expect(nested).toMatchObject({ tick: 0, resourcePatch: { entries: [[index, cell]] } });
    const third = check(nested, 3, second);
    expect(second.resources).not.toEqual(third.resources);

    cell.floor = -1;
    Object.assign(world.getResource(FPS_FLOORPLAN)!.legend['.']!, { spans: cell.spans });
    const multiple = await poll('page', 4, third.version);
    expect(multiple).toHaveProperty('snapshot');
    const fourth = check(multiple, 4, third);
    grid.cells.push(cell);
    const resized = await poll('page', 5, fourth.version);
    expect(resized).toHaveProperty('snapshot');
    check(resized, 5, fourth);
  });

  it('resynchronizes lost changes, foreign bases, evictions and restarts without perturbing other pages', async () => {
    const host = await start();
    const a = check(await poll('a', 1, null, null), 1);
    const foreign = await poll('b', 1, a.version);
    expect(foreign).toHaveProperty('snapshot');
    const b = check(foreign, 1);
    const session = host.session('test')!;
    session.world.getResource(FPS_COLLISION)!.cells.find((cell) => cell.door)!.solid = false;
    const dropped = await poll('a', 2, a.version);
    expect(dropped).toHaveProperty('resourcePatch');
    const recovered = await poll('a', 3, a.version);
    expect(recovered).toHaveProperty('snapshot');
    const latest = check(recovered, 3);
    const other = await poll('b', 2, b.version);
    expect(other).toHaveProperty('resourcePatch');
    check(other, 2, b);
    session.world.events.emit('opened', {});
    expect(await poll('a', 2, a.version)).toMatchObject({
      inputStatus: { reason: 'stale' },
      events: [],
    });
    const warm = await poll('a', 4, latest.version);
    expect(warm).toHaveProperty('snapshotDelta');
    expect(warm.events).toMatchObject([{ type: 'opened', sequence: 0 }]);
    check(warm, 4, latest);

    now = 61;
    const renewed = await poll('a', 5, latest.version);
    expect(renewed).toHaveProperty('snapshot');
    const beforeRestart = check(renewed, 5);
    const restart = await fetch(`${host.url}/api/test/control`, {
      method: 'POST',
      body: JSON.stringify({ command: 'restart' }),
    });
    expect(await restart.json()).toMatchObject({
      snapshot: session.snapshot(),
      hash: session.hash(),
    });
    const reset = await poll('a', 6, beforeRestart.version);
    expect(reset).toMatchObject({ snapshot: { tick: 0 }, generation: 1, eventHistory: [] });
    check(reset, 6);
    expect(await frame('a', 7, false, {}, 1)).not.toHaveProperty('resourceVersion');
  });

  it('rejects malformed negotiation before stepping and retains invalid-live-state diagnostics on a warm poll', async () => {
    const host = await start();
    const base = check(await poll('page', 1, null), 1);
    now = 0.1;
    for (const resourceBase of ['', 'a'.repeat(65), 1, {}]) {
      const reply = await request({
        input: { seq: 2 },
        client: { id: 'page', generation: 0, claim: true, resourceBase },
      });
      expect(reply.status).toBe(400);
      expect(await reply.text()).toContain('resourceBase');
    }
    const session = host.session('test')!;
    expect(session.tick).toBe(0);
    expect((await poll('page', 2, base.version)).inputStatus?.reason).toBe('observing');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      session.world.getResource(FPS_COLLISION)!.cells[0]!.floor = NaN;
      const bad = await request({
        input: { seq: 3 },
        client: { id: 'page', generation: 0, claim: false, resourceBase: base.version },
      });
      expect(bad.status).toBe(500);
      expect(await bad.text()).toContain('fps.collision.cells[0].floor');
      expect(error).toHaveBeenCalled();
    } finally {
      error.mockRestore();
    }
  });
});

describe('shared live host browser clients', () => {
  it.each([false, true])(
    'keeps the accepted paused turn through HTTP expiry with same-owner reacquisition=%s',
    async (reacquire) => {
      const host = await start();
      const control = async (command: string): Promise<FrameResponse> => {
        const result = await fetch(`${host.url}/api/test/control`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command }),
        });
        expect(result.status).toBe(200);
        return result.json() as Promise<FrameResponse>;
      };
      await control('pause');
      const accepted = await frame('driver', 1, true, { Forward: 1 }, 0, {
        look: { dx: 90.02, dy: 0 },
        pressed: ['Use'],
        released: ['Use'],
      });
      expect(accepted).toMatchObject({ tick: 0, inputStatus: { accepted: true } });
      now = 3.1158;
      await frame('observer', 900, false, {}, 0, { reset: true });
      const next = await frame('driver', 2, reacquire, { Forward: 1 });
      expect(next.inputStatus?.accepted).toBe(reacquire);
      const stepped = await control('step');
      const player = stepped.snapshot.entities.find((entity) => entity.name === 'player')!;
      expect(player.components['LookState']).toMatchObject({ yawDeg: 90.02 });
      expect(stepped.paused).toBe(true);
      const repeated = await control('step');
      expect(
        repeated.snapshot.entities.find((entity) => entity.name === 'player')!.components[
          'LookState'
        ],
      ).toMatchObject({ yawDeg: 90.02 });
      if (!reacquire)
        expect(
          repeated.snapshot.entities.find((entity) => entity.name === 'player')!.components[
            'Transform'
          ],
        ).toEqual(
          stepped.snapshot.entities.find((entity) => entity.name === 'player')!.components[
            'Transform'
          ],
        );
    },
  );

  it.each(['focus-reset', 'new-owner', 'restart', 'resume'] as const)(
    'cancels a paused pending turn across the HTTP %s boundary',
    async (boundary) => {
      const host = await start();
      const control = (command: string) =>
        fetch(`${host.url}/api/test/control`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command }),
        });
      expect((await control('pause')).ok).toBe(true);
      await frame('driver', 1, true, {}, 0, { look: { dx: 90.02, dy: 0 } });
      now = 3;
      if (boundary === 'focus-reset') await frame('driver', 2, false, {}, 0, { reset: true });
      if (boundary === 'new-owner') await frame('new', 1, true);
      if (boundary === 'restart') expect((await control('restart')).ok).toBe(true);
      if (boundary === 'resume') expect((await control('resume')).ok).toBe(true);
      const result = await control('step');
      expect(result.ok).toBe(true);
      const state = (await result.json()) as FrameResponse;
      expect(
        state.snapshot.entities.find((entity) => entity.name === 'player')!.components['LookState'],
      ).toMatchObject({ yawDeg: 0 });
      if (boundary === 'restart') expect(state).toMatchObject({ generation: 1, paused: true });
    },
  );

  it('preserves the complete single-player trajectory with legacy or named input and a neutral observer', async () => {
    const script = 'axis Strafe 0.5 0..12\nlook 6 0 0..12\npress Jump @3';
    const parsed = parseInputScript(script);
    if (!parsed.ok || parsed.value === undefined) throw new Error('Invalid test input script');
    const frames = parsed.value.frames(24);
    const expected = await runScene(FPS_SCENE, { plugin: fpsPlugin, ticks: 24, input: script });
    for (const named of [false, true]) {
      const host = await start();
      await fetch(`${host.url}/api/test/control`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command: 'pause' }),
      });
      const hashes: string[] = [];
      for (const [index, input] of frames.entries()) {
        const result = await request({
          input: {
            seq: index + 1,
            held: Object.keys(input.actions).filter((action) => input.actions[action]),
            pressed: input.pressed,
            released: input.released,
            axes: input.axes,
            look: input.look,
            pointer: input.pointer,
          },
          ...(named ? { client: { id: 'driver', claim: index === 0, generation: 0 } } : {}),
        });
        expect(result.status).toBe(200);
        await frame('neutral-observer', 1000 + index);
        const step = await fetch(`${host.url}/api/test/control`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ command: 'step' }),
        });
        const state = (await step.json()) as FrameResponse;
        hashes.push(state.hash!);
      }
      expect(hashes).toEqual(expected.tickHashes);
      await host.close();
      server = undefined;
    }
  });

  it('accepts a later page from seq1 and keeps old neutral/reset polls from cancelling movement or look', async () => {
    await start();
    await frame('old', 1057, false, {}, null);
    const claimed = await frame('new', 1, true, { Forward: 1 }, 0, { look: { dx: 5, dy: 0 } });
    expect(claimed.inputStatus).toMatchObject({ accepted: true, role: 'controlling', lastSeq: 1 });
    const before = claimed.snapshot.entities.find((entity) => entity.name === 'player')!.components[
      'Transform'
    ];
    now += 0.1;
    const observed = await frame('old', 1058, false, {}, 0, { reset: true });
    expect(observed.inputStatus).toMatchObject({ accepted: false, role: 'observing' });
    const player = observed.snapshot.entities.find((entity) => entity.name === 'player')!;
    expect(player.components['Transform']).not.toEqual(before);
    expect(player.components['LookState']).toMatchObject({ yawDeg: expect.closeTo(5, 12) });
    const released = await frame('new', 2, false, {});
    now += 0.1;
    const stopped = await frame('old', 1059);
    expect(
      stopped.snapshot.entities.find((entity) => entity.name === 'player')!.components['Transform'],
    ).toEqual(
      released.snapshot.entities.find((entity) => entity.name === 'player')!.components[
        'Transform'
      ],
    );
  });

  it('delivers event history to both pages, never drained by another observer', async () => {
    const host = await start();
    await frame('one', 1);
    await frame('two', 1);
    host.session('test')!.world.events.emit('fixture.sound', { source: 'player' });
    const first = await frame('one', 2);
    const second = await frame('two', 2);
    expect(first.events).toEqual(second.events);
    expect(first.events.map((event) => event.type)).toContain('fixture.sound');
    expect((await frame('one', 3)).events).toEqual([]);
    expect((await frame('two', 3)).events).toEqual([]);
  });

  it('restores a cold page and independent named cursors across a generation change', async () => {
    const host = await start();
    await frame('one', 1);
    const reader = host.session('test')!.world.events;
    reader.emit('open', { id: 1 });
    reader.emit('open', { id: 2 });
    const batch = (await frame('one', 2)).events;
    expect(batch.map((e) => e.sequence)).toEqual([0, 1]);
    const cold = await frame('reconnected', 1, false, {}, null);
    expect(cold.eventHistory).toEqual(batch);
    expect(cold.events).toEqual(batch);
    expect((await frame('one', 3)).events).toEqual([]);
    await fetch(`${host.url}/api/test/control`, {
      method: 'POST',
      body: JSON.stringify({ command: 'restart' }),
    });
    host.session('test')!.world.events.emit('new', null);
    for (const id of ['one', 'reconnected']) {
      const changed = await frame(id, 4);
      expect(changed.generation).toBe(1);
      expect(changed.eventHistory).toEqual([{ sequence: 0, type: 'new', tick: 0, data: null }]);
      expect(changed.events).toEqual(changed.eventHistory);
      const warm = await frame(id, 5, false, {}, 1);
      expect(warm.events).toEqual([]);
      expect(warm.eventHistory).toBeUndefined();
    }
  });

  it('rejects stale and cross-generation claims and preserves paused restart', async () => {
    const host = await start();
    await frame('one', 10, true, { Forward: 1 });
    expect((await frame('one', 9, true, { Forward: -1 })).inputStatus?.reason).toBe('stale');
    const post = (command: string) =>
      fetch(`${host.url}/api/test/control`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command }),
      });
    await post('pause');
    await post('restart');
    const stale = await frame('one', 11, true, { Forward: 1 }, 0);
    expect(stale).toMatchObject({
      tick: 0,
      paused: true,
      generation: 1,
      inputStatus: { accepted: false, reason: 'generation' },
    });
    expect((await frame('one', 12, false, { Forward: 1 }, 1)).inputStatus?.role).toBe('observing');
    expect((await frame('one', 13, true, { Forward: 1 }, 1)).inputStatus?.accepted).toBe(true);
    expect(host.session('test')!.tick).toBe(0);
  });

  it('bounds page records and rejects invalid identities/sequences with explicit HTTP errors', async () => {
    await start();
    for (const body of [
      { client: { id: '../bad', claim: true, generation: 0 }, input: { seq: 1 } },
      { client: { id: 'ok', claim: true, generation: 0 }, input: { seq: null } },
      { client: { id: 'ok', claim: 'yes', generation: 0 }, input: { seq: 1 } },
      { input: { seq: 1.5 } },
      { input: null },
      { input: 'not a packet' },
    ]) {
      const result = await request(body);
      expect(result.status).toBe(400);
      expect(await result.json()).toHaveProperty('error');
    }
    for (let index = 0; index < 32; index++) await frame(`page-${index}`, 1);
    const rejected = await request({
      client: { id: 'overflow', claim: false, generation: 0 },
      input: { seq: 1 },
    });
    expect(rejected.status).toBe(429);
    expect(await rejected.json()).toMatchObject({
      error: expect.stringContaining('32 recent browser clients'),
    });
    now = 61;
    expect((await frame('fresh', 1, true)).inputStatus?.accepted).toBe(true);
  });
});
