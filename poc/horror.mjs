import { nullMeridianPlugin, SELECTIONS } from '@aegis/game-horror';
import { BINDINGS } from '@aegis/render-three/input';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

/** @type {import('@aegis/render-three/input').ModeBindings} */
export const horrorBindings = {
  ...BINDINGS.fps,
  actions: [
    { code: 'KeyE', action: 'Interact' },
    { code: 'KeyQ', action: 'Select' },
    { code: 'KeyF', action: 'Flashlight' },
    { code: 'KeyC', action: 'Crouch' },
    { code: 'ShiftLeft', action: 'Sprint' },
  ],
  primaryButtonAction: 'Interact',
  gamepad: {
    ...BINDINGS.fps.gamepad,
    bindings: {
      sticks: BINDINGS.fps.gamepad.bindings.sticks,
      buttons: [
        { button: 0, action: 'Interact', label: 'A' },
        { button: 1, action: 'Crouch', label: 'B' },
        { button: 2, action: 'Select', label: 'X' },
        { button: 3, action: 'Flashlight', label: 'Y' },
        { button: 4, action: 'Sprint', label: 'LB' },
        { button: 9, action: 'SessionPause', label: 'Menu' },
        { button: 8, action: 'SessionRestart', label: 'View' },
      ],
    },
  },
  help: [
    { keys: 'W A S D / left stick', does: 'move; no weapons' },
    { keys: 'mouse / right stick', does: 'look' },
    { keys: 'E / A (hold at machinery)', does: 'interact' },
    { keys: 'Q / X at a selector', does: 'choose a labeled circuit or evacuation authority' },
    { keys: 'C / B (hold)', does: 'crouch and move quietly' },
    { keys: 'Shift / LB (hold)', does: 'sprint; louder, limited stamina' },
    { keys: 'F / Y', does: 'toggle flashlight; darkness reduces detection' },
  ],
};

const visuals = JSON.parse(
  readFileSync(new URL('../games/horror/assets/generated/inventory.json', import.meta.url), 'utf8'),
);
const sound = JSON.parse(
  readFileSync(
    new URL('../games/horror/assets/audio/voices.presentation-fragment.json', import.meta.url),
    'utf8',
  ),
);
const foley = JSON.parse(
  readFileSync(
    new URL('../games/horror/assets/audio/foley.presentation-fragment.json', import.meta.url),
    'utf8',
  ),
);
const horrorSound = JSON.parse(
  readFileSync(
    new URL(
      '../games/horror/assets/audio/horror-layers.presentation-fragment.json',
      import.meta.url,
    ),
    'utf8',
  ),
);
const emitters = {
  'horror.service.opened': 'service-door',
  'horror.uplink.transmitted': 'evac-door',
  'horror.power.restored': 'power-console',
  'horror.coolant.isolated': 'coolant-valve',
};
const provenance = {
  author: 'Aegis contributors / original authored station and rescue responder',
  license: 'Original generated media; provenance.json records sources and human concept approval',
  source: 'games/horror/assets/generate.mjs',
};
const infestationProvenance = {
  author: 'Aegis contributors / original alien infestation and struggle evidence',
  license:
    'Original project-authored geometry and procedural maps; source/horror-pass.recipe.json records production provenance. Current approval context: docs/games/horror.md.',
  source: 'games/horror/assets/source/horror-pass.recipe.json',
};
const trellisMonsterProvenance = {
  commercialUse: 'restricted',
  author:
    'Aegis contributors using local Microsoft TRELLIS and asset-specific Blender character production',
  license:
    'Research/evaluation use; TRELLIS Gaussian export dependencies have restricted terms. No whole-toolchain MIT or commercial output clearance is claimed.',
  source: 'games/horror/assets/source/trellis-monster/recipe.json',
};
const aftermathProvenance = {
  author: 'Aegis contributors / original localized station aftermath',
  license: 'Original project-authored geometry using unchanged existing material maps.',
  source: 'games/horror/assets/source/aftermath-three.recipe.json',
};
const modelId = (file) => file.replace(/\.glb$/, '');
const missionFlag = (field, equals = true) => ({
  entity: 'mission',
  component: 'HorrorMission',
  field,
  equals,
});
const powered = missionFlag('power');
const stateField = (field) => ({ entity: 'player', component: 'HorrorStatus', field });
const wardenStride = {
  steps: { entity: 'responder', component: 'HorrorThreat', field: 'footstep' },
  distance: { entity: 'responder', component: 'HorrorThreat', field: 'footDistance' },
  stepLength: 0.8,
};
function controlProgress(entity) {
  const control = { entity, component: 'HorrorInteractable' };
  return {
    value: { ...control, field: 'progress' },
    max: { ...control, field: 'holdTicks' },
    completeWhen: { ...control, field: 'used', equals: true },
  };
}
function turnAnimation(entity) {
  return ['service-wheel', 'bus-isolator', 'coolant-valve'].includes(entity)
    ? { clip: 'Turn', clipProgress: controlProgress(entity) }
    : {};
}
function display(entity, title, choices) {
  return {
    entity,
    title,
    choices,
    material: 'panel',
    selection: { entity, component: 'HorrorInteractable', field: 'selection' },
    progress: controlProgress(entity),
  };
}

const strip = (material) => ({ kind: 'primitive', shape: 'box', material });
const rail = (x, y, z, width, height, depth) => ({
  position: [x, y, z],
  scale: [width, height, depth],
});
// Follow the energized feeder from the gallery through the spine to the infirmary.
const feeder = [
  ...Array.from({ length: 7 }, (_, i) => [
    rail(3.6 + i * 1.8, 3.37, 29.5, 1.35, 0.025, 0.07),
    rail(3.6 + i * 1.8, 0.006, 28.6, 1.35, 0.01, 0.04),
  ]),
  ...Array.from({ length: 7 }, (_, i) => [rail(16.45, 0.006, 28 - i * 2.5, 0.04, 0.01, 1.6)]),
  ...Array.from({ length: 6 }, (_, i) => [rail(17.5 + i * 2, 0.006, 11, 1.25, 0.01, 0.04)]),
];

function stationLight({ id, color, intensity, position, target, distance, angle }) {
  const spot = {
    id,
    color,
    position,
    target,
    distance,
    angle,
    intensity: intensity * 2,
    penumbra: 0.55,
  };
  // Spend the fixed shadow slot at the crossing instead of in the empty power room.
  if (id === 'infirmary-practical')
    return {
      ...spot,
      enabledWhen: powered,
      color: '#7ddedc',
      intensity: 74,
      position: [25.3, 3.28, 18.65],
      target: [22.4, 0.65, 22.1],
      angle: 48,
      distance: 12,
      penumbra: 0.8,
      shadow: { mapSize: 2048, bias: -0.0001, normalBias: 0.018 },
    };
  if (id === 'archive-practical')
    return { ...spot, enabledWhen: powered, color: '#ffb373', target: [21.8, 0, 24.5] };
  if (id === 'observation-practical')
    return { ...spot, enabledWhen: powered, color: '#b5daff', target: [11, 0, 37] };
  return spot;
}

/** @type {import('@aegis/render-three/presentation/schema').PresentationSource} */
export const horrorPresentation = {
  assetRoot: fileURLToPath(new URL('../games/horror/assets/', import.meta.url)),
  manifest: {
    aegis: 'presentation/1',
    quality: 'high',
    pipeline: {
      toneMapping: 'aces',
      stableSpotLights: true,
      exposure: 1.1,
      saturation: 0.94,
      bloom: { strength: 0.12, radius: 0.3, threshold: 1 },
    },
    assets: [
      ...sound.assets,
      ...foley.assets,
      ...horrorSound.assets,
      {
        id: 'evacuation-ending',
        kind: 'gltf',
        deduplicateFaces: true,
        src: 'generated/evacuation-ending.glb',
        provenance: {
          author: 'Aegis contributors / original evacuation set and animation',
          license:
            'Original authored geometry; reused material provenance in assets/provenance.json',
          source: 'games/horror/assets/build-ending.mjs',
        },
      },
      ...visuals.models.map((model) => ({
        id: modelId(model.file),
        kind: 'gltf',
        ...(model.file === 'facility.glb' ? { deduplicateFaces: true } : {}),
        src:
          model.file === 'responder.glb'
            ? 'imported/responder-trellis/model/responder.glb'
            : `generated/${model.file}`,
        provenance:
          model.file === 'responder.glb'
            ? trellisMonsterProvenance
            : model.file === 'struggle.glb'
              ? infestationProvenance
              : model.file === 'aftermath-sites.glb'
                ? aftermathProvenance
                : provenance,
      })),
      {
        id: 'station-reflection',
        kind: 'texture',
        src: 'generated/station-reflection.png',
        colorSpace: 'srgb',
        provenance,
      },
    ],
    audio: {
      volume: 1,
      headroom: 0.65,
      layers: [
        ...foley.audio.layers.map((layer) => ({
          ...layer,
          ...(['amb-room', 'amb-hull'].includes(layer.id)
            ? {
                enabledWhen: {
                  entity: 'player',
                  component: 'HorrorStatus',
                  field: 'ended',
                  equals: false,
                },
              }
            : {}),
          ...(layer.id === 'amb-vent'
            ? { spatial: { ...layer.spatial, target: { entity: 'power-console' } } }
            : {}),
        })),
        ...horrorSound.audio.layers,
      ],
      cues: [
        ...sound.audio.cues.map((cue) =>
          cue.asset === 'vo-exit' ? { ...cue, event: 'presentation.evacuation.separated' } : cue,
        ),
        ...foley.audio.cues.map((cue) => ({
          ...cue,
          ...(cue.event === 'horror.threat.step'
            ? { spatial: { ...cue.spatial, occludedLowpassHz: 950 } }
            : {}),
          ...(emitters[cue.event]
            ? { spatial: { ...cue.spatial, target: { entity: emitters[cue.event] } } }
            : {}),
        })),
      ],
    },
    legacy: { level: false, triggers: false },
    materials: [
      {
        id: 'feeder',
        shading: 'standard',
        color: '#16443f',
        emissive: '#59e4cc',
        emissiveIntensity: 1.8,
      },
      {
        id: 'return',
        shading: 'standard',
        color: '#9b562b',
        emissive: '#ff9b32',
        emissiveIntensity: 2.2,
      },
      { id: 'channel', shading: 'standard', color: '#22323b', roughness: 0.55, metalness: 0.55 },
    ],
    objects: [
      { id: 'facility', visual: { kind: 'model', mesh: 'facility' } },
      { id: 'orbital-exterior', visual: { kind: 'model', mesh: 'orbital-exterior' } },
      {
        id: 'power-trunk',
        visual: strip('channel'),
        instances: [rail(9, 3.49, 29.5, 12.8, 0.22, 0.18), rail(25.3, 3.5, 18.65, 1.8, 0.2, 0.3)],
      },
      ...feeder.map((instances, index) => ({
        id: `feeder-${index}`,
        visual: strip('feeder'),
        revealAfter: { event: 'horror.power.restored', delayTicks: 5 * index },
        visibleWhen: missionFlag('visitorToken', false),
        instances,
      })),
      {
        id: 'infirmary-threshold',
        visual: strip('feeder'),
        visibleWhen: powered,
        instances: [
          rail(25.3, 3.386, 18.65, 1.56, 0.024, 0.22),
          ...[22.42, 25.58].map((x) => rail(x, 1.58, 20.514, 0.035, 2.92, 0.02)),
        ],
      },
      {
        id: 'coolant-return-route',
        visual: strip('return'),
        revealAfter: { event: 'horror.recorder.recovered', delayTicks: 0 },
        visibleWhen: missionFlag('coolant', false),
        instances: [
          ...[19.7, 20.1].flatMap((x) =>
            [-1, 1].map((side) => ({
              ...rail(x, 1.39 + side * 0.09, 20.515, 0.335, 0.05, 0.016),
              rotation: [0, 0, side * 35],
            })),
          ),
          ...[19.3, 17.1, 14.9, 12.7, 10.5, 8.3, 6.1, 3.9].map((x) =>
            rail(x, 0.006, 21, 1.45, 0.01, 0.055),
          ),
        ],
      },
      {
        id: 'observation-sill',
        visual: strip('feeder'),
        visibleWhen: missionFlag('coolant'),
        instances: [
          rail(14.5, 0.09, 39.478, 13.9, 0.03, 0.02),
          ...[5.35, 6.65].map((x) => rail(x, 1.38, 39.48, 0.026, 1.48, 0.02)),
        ],
      },
      {
        id: 'struggle',
        visual: { kind: 'model', mesh: 'struggle' },
        pose: { position: [0, 0, 0] },
      },
      {
        id: 'aftermath-sites',
        visual: { kind: 'model', mesh: 'aftermath-sites' },
        pose: { position: [0, 0, 0] },
      },
    ],
    entities: [
      ...visuals.placement.props.map((prop) => ({
        target: { name: prop.entity },
        visual: { kind: 'model', mesh: modelId(prop.model), ...turnAnimation(prop.entity) },
        pose: { rotation: prop.rotation },
        fit: 'authored',
      })),
      ...visuals.placement.doors.map((door) => ({
        target: { name: door.entity },
        visual: { kind: 'model', mesh: 'pressure-door' },
        pose: { rotation: door.rotation },
        fit: 'authored',
      })),
      {
        target: { name: 'responder' },
        fit: 'authored',
        visual: {
          kind: 'model',
          mesh: 'responder',
          clip: 'Idle',
          stateClips: [
            {
              when: { entity: 'player', component: 'HorrorStatus', field: 'ended', equals: true },
              clip: 'Idle',
            },
            {
              when: {
                entity: 'responder',
                component: 'HorrorThreat',
                field: 'mode',
                equals: 'dormant',
              },
              clip: 'Idle',
            },
            {
              when: { motion: 'stationary' },
              clip: 'Search',
              blendTicks: 8,
            },
            {
              when: {
                entity: 'responder',
                component: 'HorrorThreat',
                field: 'mode',
                equals: 'patrol',
              },
              clip: 'Stalk',
              stride: wardenStride,
              timeScale: 1.58125,
            },
            {
              when: {
                entity: 'responder',
                component: 'HorrorThreat',
                field: 'mode',
                equals: 'chase',
              },
              clip: 'Stalk',
              stride: wardenStride,
              timeScale: 3.64375,
            },
            {
              when: {
                entity: 'responder',
                component: 'HorrorThreat',
                field: 'mode',
                equals: 'search',
              },
              clip: 'Stalk',
              stride: {
                ...wardenStride,
                settleWhen: {
                  entity: 'responder',
                  component: 'HorrorThreat',
                  field: 'path.length',
                  equals: 0,
                },
              },
              timeScale: 2.0625,
            },
          ],
        },
      },
    ],
    effects: [
      ...visuals.placement.doors.map((door) => ({
        event: door.event,
        kind: 'clip',
        target: { entity: door.entity },
        clip: 'Open',
        durationTicks: 42,
        holdLast: true,
      })),
      {
        event: 'horror.threat.warning',
        kind: 'clip',
        target: { entity: 'responder' },
        clip: 'Lunge',
        durationTicks: 48,
      },
    ],
    environment: {
      background: '#030509',
      ambient: { color: '#7c9292', intensity: 0.2 },
      reflections: { texture: 'station-reflection', intensity: 0.32 },
      // Local emergency-fixture bounce, not a global brightness lift or claimed GI.
      points: [
        { color: '#dfc39a', intensity: 10, position: [15, 2.9, 4], distance: 8 },
        { color: '#c9b18f', intensity: 8, position: [5, 2.9, 17], distance: 12 },
        { color: '#e4cca3', intensity: 10, position: [6, 2.9, 29], distance: 10 },
        { color: '#9ee0d8', intensity: 13, position: [26, 2.9, 14], distance: 11 },
        { color: '#ffd0a3', intensity: 14, position: [21.6, 2.65, 23.1], distance: 10 },
        { color: '#acc2c2', intensity: 8, position: [15, 2.9, 21], distance: 16 },
        { color: '#b1d7ed', intensity: 15, position: [8, 2.72, 37], distance: 12 },
        { color: '#c5d6cd', intensity: 6, position: [27, 2.9, 37], distance: 8 },
      ],
      spots: [
        ...visuals.suggestedLighting.spots.map(stationLight),
        {
          id: 'suit-flashlight',
          anchor: 'camera',
          color: '#dce8ee',
          intensity: 7.5,
          decay: 1.35,
          position: [0.18, -0.12, 0],
          target: [0.18, -0.12, -10],
          distance: 23,
          angle: 32,
          penumbra: 0.85,
          shadow: { mapSize: 2048, bias: -0.0001, normalBias: 0.02 },
          enabledWhen: {
            entity: 'player',
            component: 'HorrorPlayer',
            field: 'flashlight',
            equals: true,
          },
        },
      ],
    },
    ui: {
      layout: 'cinematic',
      displays: [
        display('power-console', 'AUXILIARY POWER', SELECTIONS.power),
        display('uplink-console', 'TRANSMIT TO', SELECTIONS.uplink),
        display('archive-recorder', 'RECORDER DOCK', ['CREW ARCHIVE']),
        display('evac-control', 'EVACUATION', ['CAPSULE SEAL']),
      ],
      accent: '#c5d8c8',
      eyebrow: 'NULL MERIDIAN / survival protocol',
      lossEnding: {
        title: 'YOU WERE CAUGHT',
        message: 'The responder caught you. Restart from the docking airlock.',
        fadeSeconds: 1,
      },
      winEnding: {
        model: 'evacuation-ending',
        clip: 'Departure',
        camera: { eye: 'ending-eye', target: 'ending-target', fov: 50 },
        sun: {
          color: '#ffdfb9',
          intensity: 5.6,
          position: [-23, 16, 14],
          target: [27, 1.8, 37],
          shadowRadius: 37,
        },
        title: 'CLEAR OF NULL MERIDIAN',
        message:
          'The crew archive is safe. The rescue network is behind you. You are free to leave.',
        fadeSeconds: 1.5,
        captions: [
          { startSeconds: 0, endSeconds: 3.6, text: 'INDEPENDENT CAPSULE / Hatch sealing.' },
          {
            startSeconds: 4,
            endSeconds: 8.5,
            text: 'Station: Separation confirmed. You are clear of the station.',
          },
          {
            startSeconds: 10.5,
            endSeconds: 14.5,
            text: 'CREW ARCHIVE / Receipt verified. Evidence preserved.',
          },
          {
            startSeconds: 14.5,
            endSeconds: 18,
            text: 'Your departure is not a medical emergency.',
          },
        ],
        cues: [{ atSeconds: 4, event: 'presentation.evacuation.separated' }],
      },
    },
    hud: {
      playerName: 'player',
      alertWhen: { ...stateField('musicPhase'), equals: 'threat' },
      winEvent: 'level.completed',
      loseEvents: ['player.died'],
      bindings: {
        objective: stateField('objective'),
        prompt: stateField('prompt'),
        subtitle: stateField('subtitle'),
        subtitleUntil: stateField('subtitleUntil'),
        status: stateField('threat'),
      },
      steps: [
        { id: 'fuse', label: 'Find the auxiliary fuse', event: 'horror.fuse.taken' },
        { id: 'power', label: 'Restore auxiliary power', event: 'horror.power.restored' },
        {
          id: 'recorder',
          label: 'Recover the archive recorder',
          event: 'horror.recorder.recovered',
        },
        { id: 'coolant', label: 'Isolate coolant return', event: 'horror.coolant.isolated' },
        { id: 'uplink', label: 'Transmit from observation', event: 'horror.uplink.transmitted' },
        { id: 'escape', label: 'Seal the evacuation capsule', event: 'level.completed' },
      ],
    },
  },
};

export const horror = {
  id: 'horror',
  rights: JSON.parse(
    readFileSync(new URL('../games/horror/assets/asset-rights.json', import.meta.url), 'utf8'),
  ),
  title: 'NULL MERIDIAN',
  blurb: 'An abandoned orbital facility. A rescue signal that should have stopped.',
  objective:
    'Find auxiliary power, recover the crew evidence, evade the responder, and escape. No weapons.',
  plugin: nullMeridianPlugin,
  pluginModule: '@aegis/game-horror',
  pluginExport: 'nullMeridianPlugin',
  packageDir: 'games/horror',
  scene: 'games/horror/levels/null-meridian.scene.json',
  script: 'games/horror/play/null-meridian.input',
  scriptTicks: 8217,
  acceptance: {
    winEvent: 'level.completed',
    playerName: 'player',
    photoEvent: 'horror.recorder.recovered',
  },
  bindings: horrorBindings,
  presentation: horrorPresentation,
};
