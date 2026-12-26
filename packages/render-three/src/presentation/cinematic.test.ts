import { afterEach, describe, expect, it } from 'vitest';
import {
  AnimationClip,
  Group,
  Mesh,
  MeshStandardMaterial,
  NumberKeyframeTrack,
  PointLight,
  SpotLight,
  Vector3,
  WebGLRenderTarget,
} from 'three';
import type { Object3D } from 'three';
import { createSchedule, createSimulation, defineComponent, Transform } from '@aegis/core';
import { fpsPlugin } from '@aegis/mode-fps';
import { createRenderAdapter } from '../adapters/index.js';
import { FPS_SCENE } from '../testing/scenes.js';
import { buildTestWorld } from '../testing/world.js';
import { cinematicSize } from './pipeline.js';
import { reveal } from './reveal.js';
import { readDataPath } from './state.js';
import { validatePresentation } from './validate.js';
import { validatePresentationWorld } from './world.js';
import {
  entityNamed,
  modelPart,
  presentationFrame,
  runtimeAssets,
  runtimeManifest,
} from './runtime-test-utils.js';
import type { PresentationManifest } from './schema.js';

const Status = defineComponent({
  id: 'FixtureStatus',
  defaults: () => ({ enabled: true, mode: 'idle', prompt: '', progress: 0, total: 4, steps: 0 }),
});
const when = { entity: 'player', component: 'FixtureStatus', field: 'enabled', equals: true };
const progress = { entity: 'player', component: 'FixtureStatus', field: 'progress' };
const total = { ...progress, field: 'total' };
const owned: { dispose(): void }[] = [];
function own<T extends { dispose(): void }>(value: T): T {
  owned.push(value);
  return value;
}
afterEach(() => {
  for (const value of owned.reverse()) value.dispose();
  owned.length = 0;
});
function manifest(): PresentationManifest {
  return runtimeManifest({
    quality: 'high',
    pipeline: {
      toneMapping: 'aces',
      exposure: 1,
      bloom: { strength: 0.15, radius: 0.3, threshold: 1 },
      ambientOcclusion: { radius: 4, minDistance: 0.002, maxDistance: 0.04 },
    },
    environment: {
      spots: [
        {
          id: 'flashlight',
          color: '#ffffff',
          intensity: 18,
          position: [0.1, -0.1, 0],
          target: [0.1, -0.1, -6],
          distance: 20,
          angle: 24,
          anchor: 'camera',
          enabledWhen: { ...when },
          shadow: { mapSize: 2048 },
        },
      ],
    },
    objects: [
      { id: 'powered', visual: { kind: 'primitive', shape: 'box' }, visibleWhen: { ...when } },
    ],
  });
}

describe('opt-in cinematic presentation', () => {
  it('uses literal backing-pixel budgets, including high-DPR and non-16:9 viewports', () => {
    expect(cinematicSize(2560, 1440, 1, 'high')).toEqual({ width: 2560, height: 1440 });
    expect(cinematicSize(2560, 1440, 2, 'high')).toEqual({ width: 2560, height: 1440 });
    expect(cinematicSize(3840, 2160, 2, 'photo')).toEqual({ width: 3840, height: 2160 });
    expect(cinematicSize(3840, 2160, 1, 'low')).toEqual({ width: 1280, height: 720 });
    const tall = cinematicSize(1000, 3000, 3, 'high');
    expect(tall.width * tall.height).toBeLessThanOrEqual(3686400);
    expect(tall.width / tall.height).toBeCloseTo(1 / 3, 3);
    for (const invalid of [0, -1, Infinity, NaN])
      expect(() => cinematicSize(invalid, 100, 1, 'high')).toThrow(/positive/);
  });

  it('projects a gated camera flashlight, preserves world hashes and caps/disposes shadow sizes', async () => {
    const spec = manifest();
    const assets = own(await runtimeAssets(spec));
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const player = entityNamed(world, 'player');
    world.add(player, Status);
    const hash = world.hash();
    const adapter = own(createRenderAdapter('fps', { presentation: { manifest: spec, assets } }));
    adapter.mount(world);
    const light = adapter.scene.getObjectByName('presentation:spot:flashlight');
    expect(light).toBeInstanceOf(SpotLight);
    if (!(light instanceof SpotLight)) throw new Error('missing spotlight');
    expect(light.castShadow).toBe(true);
    expect(light.shadow.mapSize.toArray()).toEqual([1024, 1024]);
    expect(light.position.toArray()).toEqual(
      new Vector3(0.1, -0.1, 0).applyMatrix4(adapter.camera.matrixWorld).toArray(),
    );
    expect(light.target.position.toArray()).toEqual(
      new Vector3(0.1, -0.1, -6).applyMatrix4(adapter.camera.matrixWorld).toArray(),
    );
    for (let tick = 0; tick < 20; tick++) {
      adapter.sync(world);
      adapter.present?.(presentationFrame(tick));
    }
    expect(world.hash()).toBe(hash);
    world.getOrThrow(player, Status).enabled = false;
    adapter.sync(world);
    expect(light.visible).toBe(false);
    expect(adapter.presentation?.object('powered')?.root.visible).toBe(false);
    adapter.presentation?.setQuality('photo');
    expect(light.shadow.mapSize.toArray()).toEqual([2048, 2048]);
    adapter.presentation?.setQuality('low');
    expect(light.shadow.mapSize.toArray()).toEqual([512, 512]);
    adapter.resetPresentation?.();
    world.getOrThrow(player, Status).enabled = true;
    adapter.sync(world);
    expect(light.visible).toBe(true);
  });

  it('refuses missing and mistyped binding subjects instead of silently disabling a light', () => {
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    expect(validatePresentationWorld(manifest(), world).ok).toBe(false);
    world.add(entityNamed(world, 'player'), Status);
    const bad = manifest();
    bad.environment!.spots![0]!.enabledWhen!.equals = 'true';
    expect(validatePresentationWorld(bad, world).diagnostics[0]?.message).toMatch(
      /different scalar types/,
    );
    expect(readDataPath({ nested: { value: 7 } }, 'nested.value')).toBe(7);
    expect(readDataPath({}, '__proto__.value')).toBeUndefined();
  });

  it('keeps a fixed shader layout without submitting shadows for a disabled spot', async () => {
    const spec = manifest();
    spec.pipeline!.stableSpotLights = true;
    const assets = own(await runtimeAssets(spec));
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const player = entityNamed(world, 'player');
    world.add(player, Status);
    const state = world.getOrThrow(player, Status);
    state.enabled = false;
    const adapter = own(createRenderAdapter('fps', { presentation: { manifest: spec, assets } }));
    adapter.mount(world);
    const slots = () => {
      const spots: SpotLight[] = [];
      adapter.scene.traverseVisible((node) => {
        if (node instanceof SpotLight) spots.push(node);
      });
      expect(spots).toHaveLength(1);
      expect(spots[0]!.castShadow).toBe(true);
      return spots[0]!;
    };
    const light = slots();
    expect(light.intensity).toBe(0);
    adapter.presentation!.setQuality('photo');
    expect(light.shadow).toMatchObject({ autoUpdate: false, needsUpdate: false, map: null });
    state.enabled = true;
    adapter.sync(world);
    expect(slots()).toBe(light);
    expect(light.intensity).toBe(18);
    expect(light.shadow.autoUpdate).toBe(true);
    state.enabled = false;
    adapter.sync(world);
    expect(slots()).toBe(light);
    expect(light.intensity).toBe(0);
    expect(light.shadow).toMatchObject({ autoUpdate: false, needsUpdate: false });
  });

  it('rehearses what is hidden, dark or still to come, and leaves no trace of it', async () => {
    const spec = manifest();
    spec.pipeline!.stableSpotLights = true;
    spec.objects = [
      ...spec.objects!,
      {
        id: 'handheld',
        anchor: 'camera',
        visual: { kind: 'primitive', shape: 'box' },
        visibleWhen: { ...when },
      },
    ];
    // No entity plays this role yet.
    spec.entities = [{ target: { role: 'dead' }, visual: { kind: 'model', mesh: 'rig' } }];
    spec.effects = [
      { event: 'signal', kind: 'burst', target: { object: 'handheld' }, durationTicks: 10 },
    ];
    const assets = own(await runtimeAssets(spec));
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    world.add(entityNamed(world, 'player'), Status, { enabled: false });
    const adapter = own(createRenderAdapter('fps', { presentation: { manifest: spec, assets } }));
    adapter.mount(world);
    const runtime = adapter.presentation!;
    const { shadow } = adapter.scene.getObjectByName('presentation:spot:flashlight') as SpotLight;
    const graph = () => {
      const nodes: string[] = [];
      for (const scene of [adapter.scene, adapter.foreground!.scene])
        scene.traverse(({ uuid, visible, frustumCulled }) =>
          nodes.push(`${uuid} ${visible} ${frustumCulled}`),
        );
      return nodes;
    };
    /** What a draw would show: the object or effect each mesh belongs to. */
    const drawn = (scene: Object3D) => {
      const owners = new Set<string>();
      scene.traverseVisible((node) => {
        if (!(node instanceof Mesh)) return;
        let owner: Object3D = node;
        while (!/^(object|effect|presentation:entities)/.test(owner.name) && owner.parent)
          owner = owner.parent;
        owners.add(owner.name || node.type);
      });
      return [...owners].sort();
    };
    const before = graph();
    const { runtimeMaterials: _created, ...resources } = runtime.stats().resources;
    expect(drawn(adapter.foreground!.scene)).toEqual([]);

    runtime.rehearse(() => {
      expect(drawn(adapter.scene)).toEqual(
        expect.arrayContaining(['object:powered', 'presentation:entities']),
      );
      expect(drawn(adapter.foreground!.scene)).toEqual(['foreground', 'object:handheld']);
      // The only shadow light is dark. It gets a shadow pass all the same.
      expect(shadow.autoUpdate).toBe(true);
      shadow.map = new WebGLRenderTarget(1, 1);
    });
    expect(graph()).toEqual(before);
    expect([shadow.autoUpdate, shadow.needsUpdate, shadow.map]).toEqual([false, false, null]);
    expect(runtime.stats().resources).toMatchObject(resources);

    expect(() =>
      runtime.rehearse(() => {
        throw new Error('context lost');
      }),
    ).toThrow('context lost');
    expect(graph()).toEqual(before);
  });

  it('adds no light by revealing the group it is in', () => {
    const root = new Group();
    const lamp = new Group();
    lamp.visible = false;
    lamp.add(new PointLight(), new Mesh());
    root.add(lamp);
    const seen = (): string[] => {
      const types: string[] = [];
      root.traverseVisible((node) => types.push(node.type));
      return types;
    };
    const restore = reveal(root);
    expect(seen()).toEqual(['Group', 'Group', 'Mesh']);
    restore();
    expect(seen()).toEqual(['Group']);
    lamp.visible = true;
    expect(seen()).toEqual(['Group', 'Group', 'PointLight', 'Mesh']);
  });

  it('supports independent PBR texture maps through the shared material loader', async () => {
    const spec = runtimeManifest({
      assets: [
        {
          id: 'data',
          src: 'data.png',
          kind: 'texture',
          colorSpace: 'linear',
          provenance: { author: 'fixture', license: 'MIT', source: 'fixture' },
        },
      ],
      materials: [
        {
          id: 'pbr',
          shading: 'standard',
          roughnessMap: 'data',
          metalnessMap: 'data',
          aoMap: 'data',
          normalMap: 'data',
          normalScale: 0.6,
          aoIntensity: 0.5,
          envMapIntensity: 0.8,
          repeat: [2, 3],
        },
      ],
    });
    const assets = own(await runtimeAssets(spec));
    const material = assets.material('pbr');
    expect(material).toBeInstanceOf(MeshStandardMaterial);
    if (!(material instanceof MeshStandardMaterial)) throw new Error('wrong material');
    expect(material.roughnessMap?.repeat.toArray()).toEqual([2, 3]);
    expect(material.roughnessMap).toBe(material.metalnessMap);
    expect(material.aoMap).toBe(material.roughnessMap);
    expect(material.normalScale.toArray()).toEqual([0.6, 0.6]);
    expect(material.aoMapIntensity).toBe(0.5);
    expect(material.envMapIntensity).toBe(0.8);
    const invalid = structuredClone(spec);
    if (invalid.assets?.[0]?.kind === 'texture') invalid.assets[0].colorSpace = 'srgb';
    expect(
      validatePresentation(invalid).diagnostics.filter((v) => v.message.includes('Scalar PBR')),
    ).toHaveLength(3);
  });

  it('loops condition-selected model clips and gives one-shot effects priority without fake physics', async () => {
    const spec = manifest();
    spec.entities = [
      {
        target: { name: 'grunt' },
        visual: {
          kind: 'model',
          mesh: 'rig',
          stateClips: [
            { when: { ...when, field: 'mode', equals: 'idle' }, clip: 'lift', timeScale: 0 },
            { when: { ...when, field: 'mode', equals: 'move' }, clip: 'lift' },
          ],
        },
      },
    ];
    spec.effects = [
      {
        event: 'signal',
        kind: 'clip',
        target: { entity: 'grunt' },
        clip: 'lift',
        durationTicks: 60,
      },
    ];
    const assets = own(await runtimeAssets(spec));
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const player = entityNamed(world, 'player');
    world.add(player, Status);
    const adapter = own(createRenderAdapter('fps', { presentation: { manifest: spec, assets } }));
    adapter.mount(world);
    const runtime = adapter.presentation!;
    adapter.present?.(presentationFrame(30));
    expect(modelPart(runtime, 'grunt').position.y).toBeCloseTo(1.1);
    world.getOrThrow(player, Status).mode = 'move';
    adapter.sync(world);
    adapter.present?.(presentationFrame(60));
    adapter.present?.(presentationFrame(90));
    expect(modelPart(runtime, 'grunt').position.y).toBeCloseTo(1.6);
    adapter.present?.(presentationFrame(150));
    expect(modelPart(runtime, 'grunt').position.y).toBeCloseTo(1.6);
    world.getOrThrow(player, Status).mode = 'idle';
    adapter.sync(world);
    adapter.present?.(
      presentationFrame(150, { events: [{ type: 'signal', tick: 150, sequence: 0 }] }),
    );
    adapter.present?.(presentationFrame(180));
    expect(modelPart(runtime, 'grunt').position.y).toBeCloseTo(1.6);
    adapter.present?.(presentationFrame(211));
    expect(modelPart(runtime, 'grunt').position.y).toBeCloseTo(1.1);
  });

  it('seeks a model clip from scalar state, clamps both ends and resumes after event overrides', async () => {
    const visual = { kind: 'model', mesh: 'rig', clip: 'lift' } as const;
    const spec = runtimeManifest({
      entities: [
        {
          target: { name: 'grunt' },
          visual: { ...visual, clipProgress: { value: progress, max: total, completeWhen: when } },
        },
      ],
      objects: [{ id: 'meter', visual: { ...visual, clipProgress: { value: progress } } }],
      effects: [
        {
          event: 'signal',
          kind: 'clip',
          target: { entity: 'grunt' },
          clip: 'lift',
          durationTicks: 60,
        },
      ],
    });
    const assets = own(await runtimeAssets(spec));
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const player = entityNamed(world, 'player');
    world.add(player, Status, { enabled: false, progress: 0.5 });
    const status = world.getOrThrow(player, Status);
    const adapter = own(createRenderAdapter('fps', { presentation: { manifest: spec, assets } }));
    adapter.mount(world);
    const runtime = adapter.presentation!;
    const fin = modelPart(runtime, 'grunt');
    const meter = runtime.object('meter')!.object.getObjectByName('fin')!;
    runtime.present(presentationFrame(37));
    expect(fin.position.y).toBeCloseTo(1.225, 5);
    expect(meter.position.y).toBeCloseTo(1.6, 5);
    runtime.present(presentationFrame(60, { events: [{ type: 'signal', tick: 60 }] }));
    status.progress = 3;
    adapter.sync(world);
    runtime.present(presentationFrame(90));
    expect(fin.position.y).toBeCloseTo(1.6, 5);
    expect(meter.position.y).toBeCloseTo(2.1, 5);
    runtime.present(presentationFrame(120));
    expect(fin.position.y).toBeCloseTo(1.85, 5);
    status.progress = -1;
    status.enabled = true;
    adapter.sync(world);
    runtime.present(presentationFrame(121));
    expect(fin.position.y).toBeCloseTo(2.1, 5);
    expect(meter.position.y).toBeCloseTo(1.1, 5);
  });

  it('rejects malformed clip drivers and invalid numeric state, even while latched or inactive', () => {
    const model = { kind: 'model', mesh: 'rig', clip: 'lift' } as const;
    const driven = { ...model, clipProgress: { value: progress, max: total, completeWhen: when } };
    const stride = { steps: { ...progress, field: 'steps' }, distance: progress, stepLength: 1 };
    const rule = { when: { ...when, equals: false }, clip: 'lift', stride };
    const bound = (visual: unknown) => ({
      ...runtimeManifest(),
      entities: [{ target: { name: 'grunt' }, visual }],
    });
    for (const invalid of [
      { ...driven, clip: undefined },
      { ...driven, animations: { idle: 'lift' } },
      { ...driven, stateClips: [rule] },
      { kind: 'primitive', shape: 'box', clipProgress: driven.clipProgress },
      { ...model, clipProgress: { value: progress, completeWhen: total } },
      { ...model, clipProgress: { value: { ...progress, field: 'prototype.value' } } },
      { ...model, clipProgress: { value: progress, max: 0 } },
      { ...model, clipProgress: { value: progress, max: Infinity } },
      { ...model, stateClips: [{ ...rule, stride: { ...stride, stepLength: 0 } }] },
      { ...model, stateClips: [{ ...rule, stride: { ...stride, steps: 'count' } }] },
    ])
      expect(validatePresentation(bound(invalid)).ok).toBe(false);

    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const player = entityNamed(world, 'player');
    world.add(player, Status);
    const status = world.getOrThrow(player, Status);
    const spec = runtimeManifest({
      entities: [{ target: { name: 'grunt' }, visual: driven }],
      objects: [{ id: 'walker', visual: { ...model, stateClips: [rule] } }],
    });
    expect(validatePresentationWorld(spec, world).ok).toBe(true);
    for (const [field, value] of [
      ['total', 0],
      ['steps', 0.5],
      ['progress', 2],
    ] as const) {
      const original = status[field];
      status[field] = value;
      expect(validatePresentationWorld(spec, world).diagnostics[0]?.location?.path).toBe(
        `player.FixtureStatus.${field}`,
      );
      status[field] = original;
    }
    for (const field of ['enabled', 'prompt', 'absent']) {
      driven.clipProgress.value = { ...progress, field };
      expect(validatePresentationWorld(spec, world).ok).toBe(false);
    }
  });

  it('mixes two advancing poses on a real stop, freezes on pause and forgets the fade on restart', async () => {
    const spec = runtimeManifest({
      entities: [
        {
          target: { name: 'grunt' },
          visual: {
            kind: 'model',
            mesh: 'rig',
            stateClips: [
              { when: { motion: 'moving' }, clip: 'lift', timeScale: 2 },
              { when: { motion: 'stationary' }, clip: 'scan', blendTicks: 4 },
            ],
          },
        },
      ],
    });
    const assets = own(
      await runtimeAssets(spec, (gltf) => {
        gltf.animations.push(
          new AnimationClip('scan', 1, [
            new NumberKeyframeTrack('fin.position[y]', [0, 1], [3.1, 5.1]),
          ]),
        );
      }),
    );
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const spawn = world.snapshot();
    const sim = createSimulation({ world, schedule: createSchedule(), tickRate: 60 });
    const grunt = entityNamed(world, 'grunt');
    const adapter = own(createRenderAdapter('fps', { presentation: { manifest: spec, assets } }));
    adapter.mount(world);
    const runtime = adapter.presentation!;
    const fin = modelPart(runtime, 'grunt');
    let generation = 0;
    const show = (displayTick = world.tick) => {
      adapter.sync(world);
      adapter.sync(world);
      runtime.present(presentationFrame(displayTick, { paused: true, generation }));
      return fin.position.y;
    };
    const step = (dx: number) => {
      sim.step();
      world.getOrThrow(grunt, Transform).position.x += dx;
      return show();
    };
    const walking = (age: number) => 1.1 + (2 * age) / 60;
    const searching = (age: number) => 3.1 + (2 * age) / 60;
    expect(show()).toBeCloseTo(searching(0), 5);
    expect(step(0.1)).toBeCloseTo(walking(0), 5);
    expect(step(0.1)).toBeCloseTo(walking(1), 5);
    expect(show(100)).toBeCloseTo(walking(1), 5); // more paints, no simulation step
    expect(step(0)).toBeCloseTo(walking(2), 5);
    expect(step(0.1)).toBeCloseTo(walking(3), 5); // a waypoint tick didn't restart the gait
    expect(step(0)).toBeCloseTo(walking(4), 5);
    for (let age = 1; age <= 4; age++) {
      const expected = walking(4 + age) * (1 - age / 4) + (searching(age) * age) / 4;
      expect(step(0)).toBeCloseTo(expected, 5);
      expect(show(100)).toBeCloseTo(expected, 5);
    }
    expect(step(0)).toBeCloseTo(searching(5), 5);
    expect(step(0.1)).toBeCloseTo(walking(0), 5);
    step(0);
    step(0); // restart from inside another crossfade
    world.restore(spawn);
    generation++;
    expect(show()).toBeCloseTo(searching(0), 5);
    expect(step(0.1)).toBeCloseTo(walking(0), 5);
  });

  it('rejects invalid motion predicates, unbound motion and invalid crossfade lengths', () => {
    const model = {
      kind: 'model',
      mesh: 'rig',
      stateClips: [{ when: { motion: 'moving' }, clip: 'lift', blendTicks: 8 }],
    };
    const bound = (visual: unknown) => ({
      ...runtimeManifest(),
      entities: [{ target: { name: 'grunt' }, visual }],
    });
    expect(validatePresentation(bound(model)).ok).toBe(true);
    for (const when of [{ motion: 'walking' }, { motion: 'moving', field: 'speed' }])
      expect(
        validatePresentation(bound({ ...model, stateClips: [{ when, clip: 'lift' }] })).ok,
      ).toBe(false);
    for (const blendTicks of [-1, 0.5, 601, NaN])
      expect(
        validatePresentation(bound({ ...model, stateClips: [{ when, clip: 'lift', blendTicks }] }))
          .ok,
      ).toBe(false);
    expect(
      validatePresentation({ ...runtimeManifest(), objects: [{ id: 'unbound', visual: model }] })
        .ok,
    ).toBe(false);
  });

  it('rejects unbounded lights, missing pipeline, invalid scalar paths, spatial and caption mistakes', () => {
    const cases: unknown[] = [
      { ...manifest(), pipeline: undefined },
      {
        ...manifest(),
        environment: {
          spots: Array.from({ length: 5 }, (_, i) => ({
            ...manifest().environment!.spots![0],
            id: `light-${i}`,
          })),
        },
      },
      {
        ...manifest(),
        objects: [
          {
            id: 'bad',
            visual: { kind: 'primitive', shape: 'box' },
            visibleWhen: { ...when, field: '__proto__.enabled' },
          },
        ],
      },
      { aegis: 'presentation/1', audio: { cues: [{ event: 'x' }] } },
      {
        aegis: 'presentation/1',
        audio: {
          cues: [{ event: 'x', caption: { text: 'text' }, when: { field: 'variant', equals: {} } }],
        },
      },
      {
        ...manifest(),
        audio: {
          layers: [
            { id: 'x', asset: 'tone', spatial: { target: { entity: 'player' }, maxDistance: 1 } },
          ],
        },
      },
    ];
    for (const value of cases) expect(validatePresentation(value).ok).toBe(false);
    expect(
      validatePresentation({
        aegis: 'presentation/1',
        audio: {
          cues: [
            {
              event: 'x',
              caption: { text: 'Caption only' },
              when: { field: 'variant', equals: 2 },
            },
          ],
        },
      }).ok,
    ).toBe(true);
  });

  it('rejects spatial targets without Transform during world initialization', () => {
    const world = buildTestWorld(FPS_SCENE, fpsPlugin);
    const player = entityNamed(world, 'player');
    world.remove(player, Transform);
    const spec = runtimeManifest({
      audio: { layers: [{ id: 'room', asset: 'tone', spatial: { target: { entity: 'player' } } }] },
    });
    expect(validatePresentationWorld(spec, world).diagnostics[0]?.message).toMatch(/no Transform/);
  });
});
