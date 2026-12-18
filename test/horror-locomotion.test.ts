import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Quaternion, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createSimulation, Transform } from '@aegis/core';
import { parseScene } from '@aegis/content';
import { bootstrapScene, parseInputScript } from '@aegis/harness';
import { HorrorInteractable, HorrorThreat, nullMeridianPlugin } from '../games/horror/src/index.js';
import { horror } from '../poc/horror.mjs';
import { createRenderAdapter } from '../packages/render-three/src/adapters/index.js';
import { loadPresentationAssets } from '../packages/render-three/src/presentation/assets.js';
import type { PresentationManifest } from '../packages/render-three/src/presentation/schema.js';
import {
  approachHashes,
  clipRotation,
  expectApproachPose,
  loadStationModel,
  loadWarden,
  wardenJoints,
  wardenModel,
} from './support/warden-approach.js';

const controls = [
  { name: 'service-wheel', joint: 'manual-wheel', start: 1610, direction: -1 },
  { name: 'bus-isolator', joint: 'isolator-lever', start: 2133, direction: 1 },
  { name: 'coolant-valve', joint: 'manual-wheel', start: 5936, direction: -1 },
] as const;

async function mission(file: string, ticks: number) {
  const scene = parseScene(readFileSync(horror.scene, 'utf8')).value;
  const script = parseInputScript(readFileSync(file, 'utf8')).value;
  assert.ok(scene && script);
  const frames = script.frames(ticks);
  const { world, entities } = bootstrapScene(scene, { plugin: nullMeridianPlugin });
  const simulation = createSimulation({
    world,
    tickRate: 60,
    schedule: nullMeridianPlugin.systems(),
    input: { frameFor: (t) => frames[t]! },
  });
  // Keep the shipping animation bindings; skip unrelated scenery and sound IO.
  const shipped = horror.presentation.manifest;
  const models = new Set(['responder', ...controls.map(({ name }) => name)]);
  const manifest: PresentationManifest = {
    aegis: 'presentation/1',
    assets: shipped.assets?.filter((a) => models.has(a.id)),
    entities: shipped.entities?.filter(({ target }) => 'name' in target && models.has(target.name)),
    effects: shipped.effects?.filter((e) => e.event === 'horror.threat.warning'),
  };
  const model = await loadWarden();
  const assets = await loadPresentationAssets(
    { manifest, baseUrl: './' },
    {
      loaders: {
        model: async (url) => {
          const path = new URL(url).pathname.slice(1);
          if (controls.some(({ name }) => path === `generated/${name}.glb`))
            return loadStationModel(path);
          expect(path).toBe(wardenModel);
          return model;
        },
        texture: () => {
          throw new Error('Unexpected external texture');
        },
        audio: () => {
          throw new Error('Unexpected external sound');
        },
      },
    },
  );
  const adapters: ReturnType<typeof createRenderAdapter>[] = [];
  const observe = () => {
    const adapter = createRenderAdapter('fps', { presentation: { manifest, assets } });
    adapters.push(adapter);
    adapter.mount(world);
    const runtime = adapter.presentation!;
    const actor = runtime.entity('responder')!;
    const show = (generation = 0, mirror = world) => {
      adapter.sync(mirror);
      runtime.present({
        tick: mirror.tick,
        generation,
        tickRate: 60,
        paused: true,
        events: mirror.events.thisTick(),
      });
      return wardenJoints.map((joint) => actor.object.getObjectByName(joint)!.quaternion.toArray());
    };
    return { actor, runtime, show, sync: () => adapter.sync(world) };
  };
  return {
    world,
    entities,
    simulation,
    ...observe(),
    observe,
    clips: model.animations,
    responder: entities['responder']!,
    dispose() {
      for (const adapter of adapters) adapter.dispose();
      assets.dispose();
    },
  };
}

describe('Cable Warden in the running station (headless)', () => {
  it('poses identically at 60, 30 and 10 Hz through turns, the final stop and resumed patrol', async () => {
    const run = await mission(horror.script, 5682);
    try {
      const half = [run.observe(), run.observe()];
      const sparse = run.observe();
      const pick = run.observe();
      run.simulation.run(5036);
      while (run.world.tick < 5682) {
        const full = run.show();
        const tick = run.world.tick;
        expect(half[tick % 2]!.show(), `joints at tick ${tick}`).toEqual(full);
        // The 5346 -> 5352 interval includes two moving ticks and four at rest.
        if (tick % 6 === 0) expect(sparse.show(), `sparse joints at tick ${tick}`).toEqual(full);
        if (tick === 5348) pick.sync();
        else if (tick >= 5347 && tick <= 5357) expect(pick.show()).toEqual(full);
        if (tick === 5040 || tick === 5233 || tick === 5257)
          expectApproachPose(
            run.clips,
            tick,
            full,
            run.world.getOrThrow(run.responder, HorrorThreat),
          );
        run.simulation.step();
      }
    } finally {
      run.dispose();
    }
  });

  it('turns in pursuit, strides 0.025 units per tick on the empty path through 5348, and blends from the 5349 stop', async () => {
    const run = await mission(horror.script, 5358);
    try {
      const { world, simulation, responder, actor } = run;
      const spawn = world.snapshot();
      run.show();
      simulation.run(5118);
      run.show();
      const beforeTurn = actor.root.quaternion.clone();
      simulation.step();
      run.show();
      expect(beforeTurn.angleTo(actor.root.quaternion)).toBeGreaterThan(1);
      simulation.run(5318 - world.tick);
      run.show();
      const previous = actor.root.position.clone();
      for (let tick = 5319; tick <= 5358; tick++) {
        simulation.step();
        const rotations = run.show();
        const ai = world.getOrThrow(responder, HorrorThreat);
        const { position, rotation } = world.getOrThrow(responder, Transform);
        expect(ai.mode).toBe('search');
        expect(actor.root.position.toArray()).toEqual([position.x, position.y, position.z]);
        expect(actor.root.quaternion.toArray()).toEqual([
          rotation.x,
          rotation.y,
          rotation.z,
          rotation.w,
        ]);
        expect(ai.path).toHaveLength(0);
        const distance = actor.root.position.distanceTo(previous);
        if (tick <= 5348) expect(distance).toBeCloseTo(0.025, 10);
        else expect(distance).toBe(0);
        previous.copy(actor.root.position);
        expectApproachPose(run.clips, tick, rotations, ai);
        expect(run.show()).toEqual(rotations);
        if (tick === 5348 || tick === 5349) expect(world.hash()).toBe(approachHashes[tick]);
      }
      world.restore(spawn);
      const restarted = run.show(1);
      for (const [i, joint] of wardenJoints.entries())
        expect(
          new Quaternion()
            .fromArray(restarted[i]!)
            .normalize()
            .angleTo(clipRotation(run.clips, 'Idle', joint, 0)),
        ).toBeLessThan(1e-5);
    } finally {
      run.dispose();
    }
  });

  it('lets the real 48-tick catch warning override the stationary loop with Lunge', async () => {
    const run = await mission('games/horror/play/caught.input', 3229);
    try {
      run.simulation.run(3180);
      run.show();
      const at = new Vector3();
      while (run.world.tick < 3229) {
        run.simulation.step();
        const rotations = run.show();
        const tick = run.world.tick;
        if (tick === 3182) at.copy(run.actor.root.position);
        if (tick >= 3182 && tick <= 3228) {
          expect(run.actor.root.position.distanceTo(at)).toBe(0);
          const expected = clipRotation(run.clips, 'Lunge', 'helmet', (tick - 3181) / 60);
          expect(
            new Quaternion().fromArray(rotations[2]!).normalize().angleTo(expected),
          ).toBeLessThan(1e-5);
        }
      }
      const events = run.world.events.history();
      expect(events.filter((e) => e.type === 'horror.threat.warning').map((e) => e.tick)).toEqual([
        3181,
      ]);
      expect(events.filter((e) => e.type === 'player.died').map((e) => e.tick)).toEqual([3228]);
    } finally {
      run.dispose();
    }
  });
});

it('seeks each shipped Turn clip through holds, interruptions, completion and silent reload', async () => {
  const run = await mission(horror.script, 6087);
  try {
    const { world, simulation, runtime } = run;
    const spawn = world.snapshot();
    const axis = new Vector3(0, 0, 1);
    for (const { name, joint, start, direction } of controls) {
      const control = world.getOrThrow(run.entities[name]!, HorrorInteractable);
      const check = (fraction: number, view = runtime) => {
        const rotation = view.entity(name)!.object.getObjectByName(joint)!.quaternion;
        const expected = new Quaternion().setFromAxisAngle(axis, direction * fraction * Math.PI);
        expect(
          rotation.clone().normalize().angleTo(expected),
          `${name} at ${fraction}`,
        ).toBeLessThan(1e-5);
      };
      simulation.run(start - world.tick);
      run.show();
      check(0);
      simulation.run(control.holdTicks / 2);
      run.show();
      check(0.5);
      runtime.present({
        tick: world.tick + 300,
        tickRate: 60,
        generation: 0,
        paused: true,
        events: [],
      });
      check(0.5);

      // Release on a branch so the original input and winning trajectory remain intact.
      const released = world.clone();
      createSimulation({
        world: released,
        tickRate: 60,
        schedule: nullMeridianPlugin.systems(),
      }).step();
      run.show(0, released);
      check(0);
      simulation.run(control.holdTicks / 2);
      run.show();
      check(1);
      simulation.step();
      expect(control).toMatchObject({ used: true, progress: 0 });
      const hash = world.hash();
      const events = world.events.digest();
      run.show();
      check(1);
      const fresh = run.observe();
      fresh.runtime.hydrate({
        tick: world.tick,
        tickRate: 60,
        generation: 0,
        paused: true,
        events: world.events.history().map((event, sequence) => ({ ...event, sequence })),
      });
      check(1, fresh.runtime);
      expect(world.hash()).toBe(hash);
      expect(world.events.digest()).toBe(events);
    }
    world.restore(spawn);
    run.show(1);
    for (const { name, joint } of controls)
      expect(
        runtime.entity(name)!.object.getObjectByName(joint)!.quaternion.angleTo(new Quaternion()),
      ).toBeLessThan(1e-5);
  } finally {
    run.dispose();
  }
});
