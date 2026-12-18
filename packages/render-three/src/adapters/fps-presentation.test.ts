import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import type { Mesh } from 'three';
import { createSchedule, createSimulation, Transform } from '@aegis/core';
import { Model } from '@aegis/content';
import { FPS_COLLISION, fpsPlugin } from '@aegis/mode-fps';
import { buildTestWorld } from '../testing/world.js';
import { FPS_SCENE } from '../testing/scenes.js';
import {
  entityNamed,
  modelPart,
  presentationFrame,
  runtimeAssets,
  runtimeManifest,
} from '../presentation/runtime-test-utils.js';
import { applyCinematicShadow } from '../presentation/shadows.js';
import { createFpsAdapter } from './fps.js';

describe('fps presentation bindings', () => {
  it('keeps cinematic casters across repeated syncs, respecting material changes and opt-outs', async () => {
    const manifest = runtimeManifest({
      pipeline: { toneMapping: 'aces' },
      entities: [{ target: { name: 'panel' }, visual: { kind: 'model', mesh: 'rig' } }],
      materials: [
        { id: 'glass', shading: 'standard', opacity: 0.3 },
        { id: 'grate', shading: 'standard', opacity: 0.9, alphaTest: 0.5 },
      ],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      adapter.mount(world);
      const mesh = modelPart(adapter.presentation!, 'panel', 'body');
      const draw = () => {
        adapter.sync(world);
        adapter.present(presentationFrame(0));
        adapter.scene.traverseVisible(applyCinematicShadow);
        expect(mesh.receiveShadow).toBe(true);
        return mesh.castShadow;
      };
      expect(draw()).toBe(true);
      expect(draw()).toBe(true);
      const panel = entityNamed(world, 'panel');
      world.add(panel, Model, { mesh: '', castShadow: false });
      expect(draw()).toBe(false);
      const model = world.getOrThrow(panel, Model);
      model.castShadow = true;
      model.material = 'glass';
      expect(draw()).toBe(false);
      model.material = 'grate';
      expect(draw()).toBe(true);
      model.castShadow = false;
      expect(draw()).toBe(false);
      world.remove(panel, Model);
      expect(draw()).toBe(true);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });

  it('preserves authored origin/metres/orientation independently of a raised HitBox', async () => {
    const manifest = runtimeManifest({
      entities: [
        {
          target: { name: 'panel' },
          fit: 'authored',
          visual: { kind: 'model', mesh: 'rig' },
          pose: { position: [0, 0.2, 0], scale: [2, 2, 2] },
        },
      ],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      const panel = entityNamed(world, 'panel');
      const transform = world.getOrThrow(panel, Transform);
      const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
      Object.assign(transform.rotation, {
        x: rotation.x,
        y: rotation.y,
        z: rotation.z,
        w: rotation.w,
      });
      const before = world.snapshot();
      adapter.mount(world);
      const hitbox = adapter.scene.getObjectByName(`hitbox:${panel}`) as Mesh;
      expect(hitbox.position.toArray()).toEqual([1, 1.5, 1]);
      expect(hitbox.scale.toArray()).toEqual([0.6, 1, 1]);
      const visual = adapter.presentation!.entity('panel')!;
      expect(visual.root.position.toArray()).toEqual([1, 0, 1]);
      expect(visual.root.quaternion.toArray()).toEqual(rotation.toArray());
      expect(visual.root.getObjectByName('presentation:fit')!.scale.toArray()).toEqual([1, 1, 1]);
      expect(visual.root.getObjectByName('presentation:pose')!.scale.toArray()).toEqual([2, 2, 2]);
      expect(world.snapshot()).toEqual(before);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });

  it('recoils a named view-object node without moving the camera, hitbox, or any projected hit point', async () => {
    const manifest = runtimeManifest({
      objects: [
        {
          id: 'view-tool',
          anchor: 'camera',
          visual: { kind: 'model', mesh: 'rig' },
          pose: { position: [0.2, -0.2, -2] },
        },
      ],
      effects: [
        {
          event: 'fire',
          kind: 'recoil',
          target: { object: 'view-tool', node: 'fin' },
          durationTicks: 20,
          amount: 0.3,
        },
      ],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      adapter.mount(world);
      const runtime = adapter.presentation!;
      const fin = runtime.object('view-tool')!.object.getObjectByName('fin')!;
      const hitbox = adapter.scene.getObjectByName(`hitbox:${entityNamed(world, 'panel')}`)!;
      const position = hitbox.position.toArray();
      const projected = hitbox.position.clone().project(adapter.camera).toArray();
      const camera = adapter.camera.matrixWorld.toArray();
      const before = world.snapshot();
      runtime.present(presentationFrame(0, { events: [{ type: 'fire', tick: 0, sequence: 0 }] }));
      expect(fin.position.z).toBeCloseTo(0.3);
      adapter.sync(world);
      expect(fin.position.z).toBeCloseTo(0.3);
      expect(adapter.camera.matrixWorld.toArray()).toEqual(camera);
      expect(hitbox.position.toArray()).toEqual(position);
      expect(hitbox.position.clone().project(adapter.camera).toArray()).toEqual(projected);
      runtime.present(presentationFrame(10));
      expect(fin.position.z).toBeCloseTo(0.15);
      runtime.present(presentationFrame(100, { paused: true }));
      expect(fin.position.z).toBeCloseTo(0.15);
      runtime.present(presentationFrame(20));
      expect(fin.position.z).toBe(0);
      expect(world.snapshot()).toEqual(before);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });

  it('rejects recoil on a world object rather than silently approximating camera shake', async () => {
    const manifest = runtimeManifest({
      objects: [{ id: 'world-tool', visual: { kind: 'primitive', shape: 'box' } }],
      effects: [
        { event: 'fire', kind: 'recoil', target: { object: 'world-tool' }, durationTicks: 10 },
      ],
    });
    const assets = await runtimeAssets(manifest);
    try {
      expect(() => createFpsAdapter({ presentation: { manifest, assets } })).toThrow(
        /camera-anchored presentation object, never the camera/,
      );
    } finally {
      assets.dispose();
    }
  });

  it('builds the hidden grid only on demand without losing live door acoustics', async () => {
    const manifest = runtimeManifest({
      legacy: { level: false },
      objects: [{ id: 'environment', visual: { kind: 'model', mesh: 'rig' } }],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({
      deferHiddenLevel: true,
      presentation: { manifest, assets },
    });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      adapter.mount(world);
      const level = adapter.scene.getObjectByName('level')!;
      expect(level.children).toHaveLength(0);
      expect(adapter.audioOccluded([0, 1.6, 2])).toBe(false);
      expect(adapter.audioOccluded([0, 1.6, 5])).toBe(true);
      const grid = world.getResource(FPS_COLLISION)!;
      grid.cells[3 * grid.width + 2]!.solid = false;
      adapter.sync(world);
      expect(adapter.audioOccluded([0, 1.6, 5])).toBe(false);
      expect(level.children).toHaveLength(0);
      adapter.presentation!.setDebugGeometry(true);
      adapter.sync(world);
      expect(level.getObjectByName('ground:2:3')).toBeDefined();
      expect(level.getObjectByName('wall:2:3')).toBeUndefined();
      adapter.presentation!.setDebugGeometry(false);
      adapter.sync(world);
      expect(level.children).toHaveLength(0);
      adapter.mount(buildTestWorld(FPS_SCENE, fpsPlugin));
      expect(adapter.audioOccluded([0, 1.6, 5])).toBe(true);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });

  it('stages guide lights from the first event tick across late frames, reload and restart', async () => {
    const manifest = runtimeManifest({
      objects: [
        {
          id: 'strip',
          visual: { kind: 'primitive', shape: 'box' },
          visibleWhen: { entity: 'player', component: 'Health', field: 'current', equals: 100 },
          revealAfter: { event: 'power', delayTicks: 6 },
          instances: [{ position: [1, 3, 4] }, { position: [2, 3, 4] }],
        },
      ],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      const runtime = adapter.presentation!;
      runtime.setReducedMotion(true);
      adapter.mount(world);
      const strip = runtime.object('strip')!.root;
      const events = [{ type: 'power', tick: 10, sequence: 0 }];
      expect(strip.visible).toBe(false);
      runtime.setReducedMotion(false);
      runtime.present(presentationFrame(15, { events }));
      expect(strip.visible).toBe(false);
      runtime.present(
        presentationFrame(16, { events: [{ type: 'power', tick: 14, sequence: 1 }] }),
      );
      expect(strip.visible).toBe(true);
      runtime.present(presentationFrame(0, { generation: 1 }));
      expect(strip.visible).toBe(false);
      runtime.hydrate(presentationFrame(90, { generation: 1, events }));
      expect(strip.visible).toBe(true);
      runtime.setReducedMotion(true);
      runtime.present(presentationFrame(11, { generation: 2, events }));
      expect(strip.visible).toBe(true);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });

  it('keeps replaced floorplan and trigger geometry available at its authoritative debug bounds', async () => {
    const manifest = runtimeManifest({
      legacy: { level: false, triggers: false },
      entities: [
        {
          target: { name: 'panel' },
          fit: 'authored',
          visual: { kind: 'model', mesh: 'rig' },
        },
      ],
      objects: [{ id: 'environment', visual: { kind: 'model', mesh: 'rig' } }],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      adapter.mount(world);
      const runtime = adapter.presentation!;
      const level = adapter.scene.getObjectByName('level')!;
      const panel = adapter.scene.getObjectByName(`hitbox:${entityNamed(world, 'panel')}`)!;
      const position = panel.position.toArray();
      const size = panel.scale.toArray();
      expect(level.visible).toBe(false);
      expect(panel.visible).toBe(false);
      expect(runtime.stats().legacy.retainedMeshes).toBeGreaterThan(0);

      const grid = world.getResource(FPS_COLLISION)!;
      grid.cells[3 * grid.width + 2]!.solid = false;
      const before = world.snapshot();
      adapter.sync(world);
      expect(adapter.scene.getObjectByName('wall:2:3')).toBeUndefined();
      expect(adapter.scene.getObjectByName('ground:2:3')).toBeDefined();
      expect(level.visible).toBe(false);

      runtime.setDebugGeometry(true);
      adapter.sync(world);
      expect(level.visible).toBe(true);
      expect(panel.visible).toBe(true);
      expect(panel.position.toArray()).toEqual(position);
      expect(panel.scale.toArray()).toEqual(size);
      expect(runtime.stats().legacy.visibleMeshes).toBe(runtime.stats().legacy.retainedMeshes);
      runtime.setDebugGeometry(false);
      expect(level.visible).toBe(false);
      expect(panel.visible).toBe(false);
      expect(world.snapshot()).toEqual(before);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });

  it('advances door clips when an explicit simulation step changes a paused world', async () => {
    const manifest = runtimeManifest({
      objects: [{ id: 'gate', visual: { kind: 'model', mesh: 'rig' } }],
      effects: [
        {
          event: 'open',
          kind: 'clip',
          target: { object: 'gate' },
          clip: 'lift',
          durationTicks: 30,
          holdLast: true,
        },
      ],
    });
    const assets = await runtimeAssets(manifest);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    try {
      const world = buildTestWorld(FPS_SCENE, fpsPlugin);
      const simulation = createSimulation({ world, schedule: createSchedule(), tickRate: 60 });
      adapter.mount(world);
      adapter.present(presentationFrame(0, { paused: true }));
      const fin = adapter.presentation!.object('gate')!.object.getObjectByName('fin')!;

      simulation.run(11);
      adapter.sync(world);
      adapter.present(
        presentationFrame(world.tick, {
          paused: true,
          events: [{ type: 'open', tick: 10, sequence: 0 }],
        }),
      );
      expect(fin.position.y).toBeCloseTo(1.1 + 1 / 30);

      simulation.run(30);
      adapter.sync(world);
      const before = world.snapshot();
      adapter.present(presentationFrame(world.tick, { paused: true }));
      expect(fin.position.y).toBeCloseTo(2.1);
      expect(adapter.presentation!.stats().effects.active).toBe(0);
      expect(world.snapshot()).toEqual(before);
    } finally {
      adapter.dispose();
      assets.dispose();
    }
  });
});
