import { Mesh, MeshBasicMaterial } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent } from '@aegis/core';
import { fpsPlugin } from '@aegis/mode-fps';
import { createFpsAdapter } from '../adapters/fps.js';
import {
  entityNamed,
  modelPart,
  runtimeAssets,
  runtimeManifest,
} from '../presentation/runtime-test-utils.js';
import { validatePresentation } from '../presentation/validate.js';
import { validatePresentationWorld } from '../presentation/world.js';
import { FPS_SCENE } from '../testing/scenes.js';
import { buildTestWorld } from '../testing/world.js';
import { WorldDisplay } from './world-display.js';

const control = defineComponent({
  id: 'Control',
  defaults: () => ({ selection: 0, held: 0, duration: 90, used: false }),
});
const field = (field: string) => ({ entity: 'panel', component: control.id, field });
const spec = {
  entity: 'panel',
  material: 'screen',
  title: 'Route',
  choices: ['A', 'B'],
  selection: field('selection'),
  progress: {
    value: field('held'),
    max: field('duration'),
    completeWhen: { ...field('used'), equals: true },
  },
};
const manifest = runtimeManifest({
  entities: [
    { target: { name: 'panel' }, visual: { kind: 'model', mesh: 'rig' } },
    { target: { name: 'grunt' }, visual: { kind: 'model', mesh: 'rig' } },
  ],
  ui: { displays: [spec] },
});

describe('world displays', () => {
  it('updates an atlas region without modifying sibling instances or uploading unchanged text', async () => {
    const assets = await runtimeAssets(manifest, ({ scene }) => {
      const body = scene.getObjectByName('body');
      if (!(body instanceof Mesh) || Array.isArray(body.material)) throw new Error('Missing body');
      body.material = body.material.clone();
      body.material.name = 'screen';
      const uv = body.geometry.getAttribute('uv');
      for (let i = 0; i < uv.count; i++) uv.setXY(i, 0.5 + uv.getX(i) / 2, 0.25 + uv.getY(i) / 4);
    });
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const panel = entityNamed(world, 'panel');
    world.add(panel, control);
    const data = world.getOrThrow(panel, control);
    const adapter = createFpsAdapter({ presentation: { manifest, assets } });
    const fillText = vi.fn();
    vi.stubGlobal('document', {
      createElement: () => ({ getContext: () => ({ fillText, fillRect: vi.fn() }) }),
    });
    try {
      const display = new WorldDisplay(spec);
      adapter.mount(world);
      const runtime = adapter.presentation!;
      const body = modelPart(runtime, 'panel', 'body');
      const other = modelPart(runtime, 'grunt', 'body');
      const original = body.material;
      display.sync(runtime);
      const material = body.material;
      if (!(material instanceof MeshBasicMaterial) || material.map === null)
        throw new Error('Expected a mapped in-world panel');
      const texture = material.map;
      expect(texture.repeat.toArray()).toEqual([2, 4]);
      expect(texture.offset.toArray()).toEqual([-1, -1]);
      expect(other.material).toBe(original);
      const upload = texture.version;
      adapter.sync(world);
      display.sync(runtime);
      expect(body.material).toBe(material);
      expect(texture.version).toBe(upload);
      data.selection = 1;
      data.held = 72;
      const before = world.hash();
      display.sync(runtime);
      expect(fillText.mock.calls.slice(-3).map(([text]) => text)).toEqual(['Route', 'B', '80%']);
      expect(world.hash()).toBe(before);
      data.held = 0;
      data.used = true;
      display.sync(runtime);
      expect(fillText.mock.calls.at(-1)?.[0]).toBe('100%');
      const release = vi.spyOn(texture, 'dispose');
      display.dispose();
      expect(release).toHaveBeenCalledOnce();
      expect(body.material).toBe(original);
    } finally {
      vi.unstubAllGlobals();
      adapter.dispose();
      assets.dispose();
    }
  });

  it('rejects missing models, duplicate displays and selections outside the label table', () => {
    for (const displays of [
      [spec, spec],
      [{ ...spec, entity: 'missing' }],
      [{ ...spec, choices: [] }],
    ])
      expect(validatePresentation({ ...manifest, ui: { displays } }).ok).toBe(false);
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    expect(validatePresentationWorld(manifest, world).ok).toBe(false);
    const panel = entityNamed(world, 'panel');
    world.add(panel, control);
    expect(validatePresentationWorld(manifest, world).ok).toBe(true);
    world.getOrThrow(panel, control).selection = 2;
    expect(validatePresentationWorld(manifest, world).diagnostics[0]?.message).toMatch(
      /choice index/,
    );
  });
});
