import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DiagnosticError } from '@aegis/core';
import { parseScene, parseTilemap } from '@aegis/content';
import { coyoteGapPlugin } from '@aegis/game-platformer';

const assetRoot = new URL('../games/platformer/assets/', import.meta.url);
const atlas = JSON.parse(readFileSync(new URL('atlas.json', assetRoot), 'utf8'));
const sceneResult = parseScene(
  readFileSync(
    new URL('../games/platformer/levels/coyote-gap.scene.json', import.meta.url),
    'utf8',
  ),
);
if (!sceneResult.ok || sceneResult.value === undefined)
  throw new DiagnosticError(sceneResult.diagnostics);
const tilemapResult = parseTilemap(
  JSON.stringify(sceneResult.value.resources?.['platformer.tilemap']),
);
if (!tilemapResult.ok || tilemapResult.value === undefined)
  throw new DiagnosticError(tilemapResult.diagnostics);
const tilemap = tilemapResult.value;
const collision = tilemap.layers.find((layer) => layer.name === 'collision');
if (collision === undefined) throw new Error('[coyote-gap] The collision layer is required.');

const original = {
  author: 'Aegis / original Coyote Gap art',
  license: 'MIT',
  source: 'source/generate.mjs; provenance.json',
};

/** @returns {import('@aegis/render-three/presentation/schema').AssetSpec} */
function sheet(id) {
  const source = atlas.textures[id];
  if (source === undefined) throw new Error(`[coyote-gap] Missing original atlas "${id}".`);
  return {
    id,
    kind: 'texture',
    src: source.file,
    provenance: original,
    ...(source.frames === undefined
      ? {}
      : {
          frames: Object.fromEntries(
            Object.entries(source.frames).map(([name, rect]) => [
              name,
              [
                rect.x / source.width,
                rect.y / source.height,
                (rect.x + rect.width) / source.width,
                (rect.y + rect.height) / source.height,
              ],
            ]),
          ),
        }),
  };
}

/** @returns {import('@aegis/render-three/presentation/schema').AssetSpec} */
function terrainAsset(name) {
  return {
    id: `terrain-${name}`,
    kind: 'texture',
    src: atlas.textures.terrain.standalone[name],
    provenance: original,
  };
}

/** @returns {import('@aegis/render-three/presentation/schema').AssetSpec} */
function audioAsset(name) {
  return {
    id: name,
    kind: 'audio',
    src: `${name}.wav`,
    provenance: { ...original, source: 'source/generate-audio.mjs; provenance.json' },
  };
}

const terrainNames = [
  'rock-0',
  'rock-1',
  'rock-2',
  'rock-3',
  'edge',
  'girder',
  'panel',
  'warning',
  'grating',
  'spikes',
  'lava',
];
const entities = sceneResult.value.entities ?? [];
const named = (id) => entities.find((entity) => entity.id === id);
const withComponent = (component) =>
  entities.filter((entity) => entity.components?.[component] !== undefined);
const critters = entities.filter((entity) => entity.tags?.includes('Critter'));
const platforms = withComponent('KinematicPlatform');
const ferries = platforms.filter((entity) => entity.components.KinematicPlatform.axis === 'x');
const relays = withComponent('Relay');
const cogs = withComponent('Cog');
const springs = withComponent('Spring');
const hazards = entities.filter(
  (entity) => entity.components?.Trigger?.kind === 'hazard' && entity.id.startsWith('hazard-'),
);
const goal = named('goal');
if (goal === undefined) throw new Error('[coyote-gap] The summit goal is required.');

/** @type {Map<string, import('@aegis/render-three/presentation/schema').Pose[]>} */
const terrainInstances = new Map();
const solid = (col, row) => tilemap.legend[collision.data[row]?.[col]]?.solid === true;

// Dock girders frame every ferry crossing: three cells of shore on each side of the track.
const girderCells = new Set();
for (const ferry of ferries) {
  const body = ferry.components.KinematicPlatform;
  const left = Math.floor(body.min - body.halfWidth);
  const right = Math.floor(body.max + body.halfWidth);
  for (let col = left - 3; col < left; col++) girderCells.add(col);
  for (let col = right; col < right + 3; col++) girderCells.add(col);
}

// Find contiguous faces *in the collision grid*. A stratum spans a cliff rather than
// repeating once per physics cell. Industrial panels and dock girders keep their true pitch.
function faceAt(col, row) {
  if (!solid(col, row)) return null;
  if (col === tilemap.width - 1) return 'panel';
  if (solid(col, row - 1)) return 'rock';
  return girderCells.has(col) ? 'girder' : 'edge';
}
const painted = new Set();
const key = (col, row) => row * tilemap.width + col;
for (let row = 0; row < tilemap.height; row++) {
  for (let col = 0; col < tilemap.width; col++) {
    const face = faceAt(col, row);
    if (face === null || painted.has(key(col, row))) continue;
    const free = (x, y) =>
      x < tilemap.width && y < tilemap.height && !painted.has(key(x, y)) && faceAt(x, y) === face;
    let w = 1,
      h = 1;
    if (face === 'rock' || face === 'edge') {
      const maxWidth = face === 'rock' ? 6 + (col % 3) : 3;
      while (w < maxWidth && free(col + w, row)) w++;
      if (face === 'rock') {
        while (Array.from({ length: w }, (_, dx) => free(col + dx, row + h)).every(Boolean)) h++;
      }
    }
    for (let dy = 0; dy < h; dy++)
      for (let dx = 0; dx < w; dx++) painted.add(key(col + dx, row + dy));
    const material = face === 'rock' ? `rock-${(col + row) % 4}` : face;
    const instances = terrainInstances.get(material) ?? [];
    instances.push({
      position: [
        (col + w / 2) * tilemap.tileSize,
        (tilemap.height - row - h / 2) * tilemap.tileSize,
        0.1,
      ],
      scale: [w * tilemap.tileSize, h * tilemap.tileSize, 1],
    });
    terrainInstances.set(material, instances);
  }
}

/** World y of the walkable top of column `col`, or `null` over a gap. */
function surfaceAt(col) {
  for (let row = 0; row < tilemap.height; row++) if (solid(col, row)) return tilemap.height - row;
  return null;
}

// Warning posts mark every ledge that drops away into a gap or onto lower ground.
const ledgeMarks = [];
for (let col = 0; col < tilemap.width - 1; col++) {
  const here = surfaceAt(col);
  const next = surfaceAt(col + 1);
  if (here !== null && (next === null || next < here - 1))
    ledgeMarks.push({ position: [col + 1 - 0.08, here - 0.32, 0.2], scale: [0.16, 0.64, 1] });
  if (next !== null && (here === null || here < next - 1))
    ledgeMarks.push({ position: [col + 1 + 0.08, next - 0.32, 0.2], scale: [0.16, 0.64, 1] });
}

/** @returns {import('@aegis/render-three/presentation/schema').Decoration} */
function prop(id, frame, position, height) {
  return {
    id,
    visual: { kind: 'sprite', texture: 'machinery', frame },
    pose: { position, scale: [height * 0.75, height, 1] },
  };
}
/** A machinery prop standing on the ground at `x`, at the column's own surface height. */
function standing(id, frame, x, height, depth = -0.2) {
  const surface = surfaceAt(Math.floor(x));
  if (surface === null) throw new Error(`[coyote-gap] Prop "${id}" has no ground at x=${x}.`);
  return prop(id, frame, [x, surface + height / 2 - 0.12, depth], height);
}

const heroPixel = 0.008;
const beetlePixel = 0.009;
const deckPixel = (halfWidth) =>
  (2 * halfWidth) / (atlas.textures.ferry.deck.right - atlas.textures.ferry.deck.left);
const beaconPose = (height) => ({
  position: [0, (329 / 352 - 0.5) * height - 1, 0.4],
  scale: [(256 / 352) * height, height, 1],
});
const relayLit = (relay) => ({
  entity: relay.id,
  component: 'Relay',
  field: 'lit',
  equals: true,
});
const run = (field) => ({ entity: 'player', component: 'CoyoteRun', field });
const relayTitle = (relay) => relay.components.Relay.title;
const relayPosition = (entity) => entity.components.Transform.position;

// The parallax layers repeat along the traverse so the camera never runs off their painted edge.
// A layer with parallax p sits centred on screen at camera x = C when its pose x = (1 - p)C + 2.5p.
const along = (parallax, cameras) =>
  cameras.map((camera) => (1 - parallax) * camera + 2.5 * parallax);

/** @type {import('@aegis/render-three/presentation/schema').PresentationSource} */
export const coyotePresentation = {
  assetRoot: fileURLToPath(assetRoot),
  manifest: {
    aegis: 'presentation/1',
    assets: [
      {
        id: 'canyon',
        kind: 'texture',
        src: 'canyon-vista.jpg',
        provenance: {
          ...original,
          source:
            'Original gpt-image-2 background; source/canyon-vista.prompt.txt; provenance.json',
        },
      },
      ...[
        'engineer',
        'critter',
        'ferry',
        'beacon',
        'machinery',
        'midground',
        'foreground',
        'effects',
      ].map(sheet),
      ...terrainNames.map(terrainAsset),
      ...[
        'jump',
        'landing',
        'stomp',
        'ferry',
        'beacon',
        'fall',
        'cog',
        'cell',
        'spring',
        'streak',
        'fanfare',
        'canyon-air',
      ].map((name) => ({
        ...audioAsset(name),
        id: `sound-${name}`,
      })),
    ],
    materials: [
      ...terrainNames.map((name) => ({
        id: `surface-${name}`,
        shading: /** @type {'unlit'} */ ('unlit'),
        map: `terrain-${name}`,
        alphaTest: 0.01,
        doubleSided: true,
      })),
      { id: 'haze', shading: 'unlit', opacity: 0.38 },
      { id: 'dust', shading: 'unlit', opacity: 0.8 },
      { id: 'signal', shading: 'unlit', opacity: 0.65 },
      { id: 'track', shading: 'unlit', color: '#74908b' },
    ],
    surfaces: { wall: 'surface-rock-0', hazard: 'surface-warning' },
    legacy: { level: false, triggers: false },
    environment: { background: '#243e4c' },
    entities: [
      {
        target: { name: 'player' },
        visual: {
          kind: 'sprite',
          texture: 'engineer',
          frame: 'idle-0',
          animations: {
            idle: { frames: ['idle-0', 'idle-1'], frameTicks: 32 },
            move: { frames: ['run-0', 'run-1', 'run-2', 'run-3', 'run-4', 'run-5'], frameTicks: 5 },
            rise: { frames: ['jump'], frameTicks: 1 },
            fall: { frames: ['fall'], frameTicks: 1 },
            dead: { frames: ['hurt'], frameTicks: 1 },
          },
        },
        fit: 'authored',
        pose: {
          position: [0, (atlas.textures.engineer.anchor.y - 96) * heroPixel - 0.5, 0.65],
          scale: [160 * heroPixel, 192 * heroPixel, 1],
        },
      },
      ...critters.map((critter) => ({
        target: { name: critter.id },
        visual: {
          kind: /** @type {'sprite'} */ ('sprite'),
          texture: 'critter',
          frame: 'walk-0',
          animations: {
            idle: { frames: ['walk-0'], frameTicks: 1 },
            move: { frames: ['walk-0', 'walk-1', 'walk-2', 'walk-3'], frameTicks: 6 },
            dead: { frames: ['stomped'], frameTicks: 1 },
          },
        },
        fit: /** @type {'authored'} */ ('authored'),
        pose: {
          position: [0, (atlas.textures.critter.anchor.y - 64) * beetlePixel - 0.4, 0.65],
          scale: [128 * beetlePixel, 128 * beetlePixel, 1],
        },
      })),
      ...platforms.map((platform) => {
        const pixel = deckPixel(platform.components.KinematicPlatform.halfWidth);
        return {
          target: { name: platform.id },
          visual: { kind: /** @type {'sprite'} */ ('sprite'), texture: 'ferry' },
          fit: /** @type {'authored'} */ ('authored'),
          pose: {
            position: [0, 0.5 - (96 - atlas.textures.ferry.deck.top) * pixel, 0.65],
            scale: [512 * pixel, 192 * pixel, 1],
          },
        };
      }),
      ...relays.map((relay) => ({
        target: { name: relay.id },
        visual: { kind: /** @type {'sprite'} */ ('sprite'), texture: 'beacon', frame: 'idle' },
        fit: /** @type {'authored'} */ ('authored'),
        pose: beaconPose(3),
      })),
      {
        target: { name: 'goal' },
        visual: { kind: 'sprite', texture: 'beacon', frame: 'idle' },
        fit: 'authored',
        pose: { ...beaconPose(4), position: [0, (329 / 352 - 0.5) * 4 - 1, 0.4] },
      },
      ...cogs.map((cog) => ({
        target: { name: cog.id },
        visual: {
          kind: /** @type {'sprite'} */ ('sprite'),
          texture: 'effects',
          frame: 'cog',
        },
        fit: /** @type {'authored'} */ ('authored'),
        pose: { position: [0, 0, 0.55], scale: [0.78, 0.78, 1] },
      })),
      ...springs.map((spring) => ({
        target: { name: spring.id },
        visual: {
          kind: /** @type {'sprite'} */ ('sprite'),
          texture: 'effects',
          frame: 'spring',
        },
        fit: /** @type {'authored'} */ ('authored'),
        // Pixel 118 of the 128 px cell is the base plate, which sits on the surface 0.4 below.
        pose: { position: [0, (118 / 128 - 0.5) * 1.2 - 0.4, 0.5], scale: [1.2, 1.2, 1] },
      })),
      // These paintings fill the actual lethal volumes up to the deck, not just the bottom tiles.
      ...hazards.map((hazard) => ({
        target: { name: hazard.id },
        visual: {
          kind: /** @type {'sprite'} */ ('sprite'),
          texture: hazard.id.startsWith('hazard-lava') ? 'terrain-lava' : 'terrain-spikes',
        },
        fit: /** @type {'bounds'} */ ('bounds'),
        pose: { position: /** @type {[number, number, number]} */ ([0, 0, -0.85]) },
      })),
    ],
    objects: [
      {
        id: 'canyon-vista',
        visual: { kind: 'sprite', texture: 'canyon' },
        anchor: 'camera',
        pose: { position: [0, 1, -70], scale: [36, 24, 1] },
      },
      ...along(0.35, [33.6, 160, 290]).map((x, index) => ({
        id: index === 0 ? 'distant-works' : `distant-works-${index + 1}`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'sprite',
          texture: 'midground',
        }),
        parallax: 0.35,
        pose: { position: [Math.round(x * 10) / 10, -3, -14], scale: [84, 35, 1] },
      })),
      {
        id: 'sunlit-air',
        visual: { kind: 'sprite', texture: 'effects', frame: 'ember-glow', material: 'haze' },
        anchor: 'camera',
        pose: { position: [7, 6, -46], scale: [22, 18, 1] },
      },
      ...[...terrainInstances].map(([name, instances]) => ({
        id: `cliff-${name}`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'primitive',
          shape: 'plane',
          material: `surface-${name}`,
        }),
        instances,
      })),
      // Sector 1 · Amber Gate
      prop('departure-turbine', 'turbine', [0.8, 6.85, -0.4], 4),
      prop('departure-route', 'direction', [5.7, 6.05, -0.2], 2.3),
      prop('plateau-compressor', 'compressor', [12.5, 6.65, -0.2], 3.5),
      prop('left-ferry-gantry', 'gantry', [18.7, 7.12, -0.4], 4.5),
      {
        ...prop('right-ferry-gantry', 'gantry', [28.2, 7.12, -0.4], 4.5),
        pose: { position: [28.2, 7.12, -0.4], rotation: [0, 180, 0], scale: [3.375, 4.5, 1] },
      },
      prop('far-route', 'direction', [35.6, 6.05, -0.2], 2.3),
      prop('beacon-works', 'compressor', [44.6, 7.4, -0.3], 3),
      // Sector 2 · Beetle Terraces
      standing('terrace-turbine', 'turbine', 50.5, 4, -0.4),
      standing('terrace-route', 'direction', 62, 2.3),
      standing('duo-compressor', 'compressor', 78.5, 3.5),
      standing('spring-route', 'direction', 87.6, 2.3),
      standing('terraces-relay-works', 'compressor', 113, 3),
      // Sector 3 · Lava Works
      standing('lake-gantry', 'gantry', 118.2, 4.5, -0.4),
      standing('island-route', 'direction', 132, 2.3),
      {
        ...standing('far-lake-gantry', 'gantry', 146.3, 4.5, -0.4),
        pose: { position: [146.3, 10.13, -0.4], rotation: [0, 180, 0], scale: [3.375, 4.5, 1] },
      },
      standing('lift-turbine', 'turbine', 151.5, 4, -0.4),
      standing('cliff-compressor', 'compressor', 161, 3.5),
      standing('works-relay-turbine', 'turbine', 195.2, 4, -0.4),
      // Sector 4 · Spring Cliffs
      standing('cliffs-route', 'direction', 198, 2.3),
      standing('plateau-turbine', 'turbine', 227, 4, -0.4),
      standing('ledge-compressor', 'compressor', 246.5, 3.5),
      standing('cliffs-relay-works', 'compressor', 259.5, 3),
      // Sector 5 · Summit Run
      standing('summit-lake-gantry', 'gantry', 262.5, 4.5, -0.4),
      standing('summit-route', 'direction', 282.6, 2.3),
      standing('summit-turbine', 'turbine', 310.2, 4, -0.4),
      standing('summit-works', 'compressor', 317.2, 3, -0.3),
      ...ferries.map((ferry, index) => {
        const body = ferry.components.KinematicPlatform;
        const deck = ferry.components.Transform.position.y + body.halfHeight;
        return {
          id: index === 0 ? 'ferry-rail' : `ferry-rail-${index + 1}`,
          visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
            kind: 'primitive',
            shape: 'plane',
            material: 'track',
          }),
          pose: {
            position: [(body.min + body.max) / 2, deck - 0.69, 0.25],
            scale: [body.max - body.min + 2 * body.halfWidth, 0.035, 1],
          },
        };
      }),
      {
        id: 'dock-markings',
        visual: { kind: 'primitive', shape: 'plane', material: 'surface-warning' },
        instances: ledgeMarks,
      },
      {
        id: 'beacon-deck',
        visual: { kind: 'primitive', shape: 'plane', material: 'surface-grating' },
        instances: [...relays, goal].map((entity) => ({
          position: [relayPosition(entity).x, relayPosition(entity).y - 1.12, 0.2],
          scale: [3, 0.24, 1],
        })),
      },
      ...relays.map((relay) => ({
        id: `${relay.id}-halo`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'sprite',
          texture: 'effects',
          frame: 'signal-glow',
          material: 'signal',
        }),
        pose: {
          position: [relayPosition(relay).x, relayPosition(relay).y + 1, 0.3],
          scale: [2.8, 2.8, 1],
        },
        motion: {
          kind: /** @type {'pulse'} */ ('pulse'),
          axis: 'x',
          amplitude: 0.07,
          periodTicks: 110,
        },
        visibleWhen: relayLit(relay),
      })),
      {
        id: 'signal-halo',
        visual: { kind: 'sprite', texture: 'effects', frame: 'signal-glow', material: 'signal' },
        pose: {
          position: [relayPosition(goal).x, relayPosition(goal).y + 1.5, 0.3],
          scale: [3.8, 3.8, 1],
        },
        motion: { kind: 'pulse', axis: 'x', amplitude: 0.07, periodTicks: 110 },
      },
      // Four sky points over the summit that the finale bursts from.
      ...[
        [-5, 4.5],
        [-2, 6.5],
        [2, 6],
        [5, 4],
      ].map(([dx, dy], index) => ({
        id: `summit-flare-${index + 1}`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'sprite',
          texture: 'effects',
          frame: 'clear',
        }),
        pose: {
          position: [relayPosition(goal).x + dx, relayPosition(goal).y + dy, 0.6],
          scale: [1, 1, 1],
        },
      })),
      ...cogs.map((cog) => ({
        id: `${cog.id}-glow`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'sprite',
          texture: 'effects',
          frame: 'ember-glow',
          material: 'haze',
        }),
        anchor: { entity: cog.id },
        pose: { position: [0, 0, 0.5], scale: [1.3, 1.3, 1] },
        motion: {
          kind: /** @type {'pulse'} */ ('pulse'),
          axis: 'y',
          amplitude: 0.12,
          periodTicks: 48,
        },
      })),
      {
        id: 'landing-dust',
        visual: { kind: 'sprite', texture: 'effects', frame: 'clear', material: 'dust' },
        anchor: { entity: 'player' },
        pose: { position: [0, -0.72, 0.8], scale: [1.4, 0.65, 1] },
      },
      {
        id: 'stomp-flash',
        visual: { kind: 'sprite', texture: 'effects', frame: 'clear' },
        anchor: { entity: 'player' },
        pose: { position: [0, -0.62, 0.8], scale: [1.4, 1.4, 1] },
      },
      {
        id: 'pickup-spark',
        visual: { kind: 'sprite', texture: 'effects', frame: 'clear' },
        anchor: { entity: 'player' },
        pose: { position: [0, 0.2, 0.85], scale: [1.1, 1.1, 1] },
      },
      ...platforms.map((platform, index) => ({
        id: index === 0 ? 'ferry-lamp' : `ferry-lamp-${index + 1}`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'sprite',
          texture: 'effects',
          frame: 'signal-glow',
          material: 'signal',
        }),
        anchor: { entity: platform.id },
        pose: { position: [0, -0.03, 0.7], scale: [1.25, 0.5, 1] },
      })),
      ...along(0.1, [25.2, 125, 225, 320]).map((x, index) => ({
        id: index === 0 ? 'near-canyon' : `near-canyon-${index + 1}`,
        visual: /** @type {import('@aegis/render-three/presentation/schema').VisualSpec} */ ({
          kind: 'sprite',
          texture: 'foreground',
        }),
        parallax: 0.1,
        pose: { position: [Math.round(x * 10) / 10, 8, 0.95], scale: [90, 30, 1] },
      })),
    ],
    effects: [
      {
        event: 'player.jumped',
        kind: 'burst',
        target: { object: 'landing-dust' },
        color: '#f4d3a1',
        count: 4,
        amount: 0.12,
        durationTicks: 12,
      },
      {
        event: 'player.landed',
        kind: 'frames',
        target: { object: 'landing-dust' },
        frames: ['dust-0', 'dust-1', 'dust-2', 'dust-3', 'clear'],
        frameTicks: 2,
        durationTicks: 10,
      },
      {
        event: 'enemy.killed',
        kind: 'frames',
        target: { object: 'stomp-flash' },
        frames: ['impact', 'spark', 'clear'],
        frameTicks: 3,
        durationTicks: 9,
      },
      {
        event: 'stomp.streak',
        kind: 'burst',
        target: { object: 'stomp-flash' },
        color: '#ffd58b',
        count: 16,
        amount: 0.2,
        durationTicks: 30,
      },
      ...platforms.map((platform, index) => ({
        event: 'platform.boarded',
        kind: /** @type {'pulse'} */ ('pulse'),
        target: { object: index === 0 ? 'ferry-lamp' : `ferry-lamp-${index + 1}` },
        color: '#c9ffe7',
        amount: 0.4,
        durationTicks: 24,
      })),
      {
        event: 'cog.collected',
        kind: 'frames',
        target: { object: 'pickup-spark' },
        frames: ['cog', 'spark', 'clear'],
        frameTicks: 3,
        durationTicks: 9,
      },
      {
        event: 'cog.collected',
        kind: 'burst',
        target: { object: 'pickup-spark' },
        color: '#ffcf7a',
        count: 6,
        amount: 0.1,
        durationTicks: 18,
      },
      {
        event: 'cell.gained',
        kind: 'burst',
        target: { object: 'pickup-spark' },
        color: '#a5f3e0',
        count: 20,
        amount: 0.22,
        durationTicks: 40,
      },
      {
        event: 'cogs.all',
        kind: 'burst',
        target: { object: 'pickup-spark' },
        color: '#fff1c8',
        count: 28,
        amount: 0.24,
        durationTicks: 50,
      },
      {
        event: 'spring.launched',
        kind: 'burst',
        target: { object: 'landing-dust' },
        color: '#a5f3e0',
        count: 8,
        amount: 0.16,
        durationTicks: 18,
      },
      {
        event: 'player.respawned',
        kind: 'burst',
        target: { object: 'pickup-spark' },
        color: '#e76448',
        count: 12,
        amount: 0.16,
        durationTicks: 24,
      },
      ...relays.flatMap((relay) => {
        const event = `sector.${relay.components.Relay.index}.cleared`;
        return [
          {
            event,
            kind: /** @type {'frames'} */ ('frames'),
            target: { entity: relay.id },
            frames: ['active'],
            frameTicks: 1,
            durationTicks: 1,
            holdLast: true,
          },
          {
            event,
            kind: /** @type {'burst'} */ ('burst'),
            target: { object: `${relay.id}-halo` },
            color: '#b5f3d4',
            count: 14,
            amount: 0.18,
            durationTicks: 56,
          },
        ];
      }),
      {
        event: 'level.completed',
        kind: 'frames',
        target: { entity: 'goal' },
        frames: ['active'],
        frameTicks: 1,
        durationTicks: 1,
        holdLast: true,
      },
      {
        event: 'level.completed',
        kind: 'frames',
        target: { entity: 'player' },
        frames: ['win-0', 'win-1', 'win-2'],
        frameTicks: 8,
        durationTicks: 24,
        holdLast: true,
      },
      {
        event: 'level.completed',
        kind: 'burst',
        target: { object: 'signal-halo' },
        color: '#b5f3d4',
        count: 24,
        amount: 0.22,
        durationTicks: 70,
      },
      ...['#ffd58b', '#a5f3e0', '#e76448', '#fff1c8'].map((color, index) => ({
        event: 'level.completed',
        kind: /** @type {'burst'} */ ('burst'),
        target: { object: `summit-flare-${index + 1}` },
        color,
        count: 18,
        amount: 0.24,
        durationTicks: 80,
      })),
      {
        event: 'player.died',
        kind: 'frames',
        target: { entity: 'player' },
        frames: ['hurt'],
        frameTicks: 1,
        durationTicks: 1,
        holdLast: true,
      },
    ],
    audio: {
      volume: 0.7,
      ambient: { asset: 'sound-canyon-air', volume: 0.42 },
      cues: [
        { event: 'player.jumped', asset: 'sound-jump', volume: 0.5, cooldownTicks: 4 },
        { event: 'player.landed', asset: 'sound-landing', volume: 0.52, cooldownTicks: 5 },
        { event: 'enemy.killed', asset: 'sound-stomp', volume: 0.64 },
        { event: 'platform.boarded', asset: 'sound-ferry', volume: 0.7 },
        { event: 'level.completed', asset: 'sound-fanfare', volume: 0.85 },
        { event: 'player.died', asset: 'sound-fall', volume: 0.7 },
        {
          event: 'cog.collected',
          asset: 'sound-cog',
          volume: 0.55,
          cooldownTicks: 2,
          maxVoices: 3,
        },
        { event: 'cell.gained', asset: 'sound-cell', volume: 0.75 },
        { event: 'cogs.all', asset: 'sound-cell', volume: 0.8 },
        { event: 'relay.lit', asset: 'sound-beacon', volume: 0.8 },
        { event: 'sector.perfect', asset: 'sound-streak', volume: 0.6 },
        { event: 'spring.launched', asset: 'sound-spring', volume: 0.6 },
        { event: 'stomp.streak', asset: 'sound-streak', volume: 0.7 },
        { event: 'player.respawned', asset: 'sound-fall', volume: 0.55 },
      ],
    },
    ui: {
      accent: '#efb86a',
      eyebrow: 'The Amber Traverse',
      cover: 'canyon',
      lossEnding: {
        title: 'OUT OF SPARE CELLS',
        message:
          'The traverse claimed your last cell. Cogs earn cells and every relay recharges them — restart and go again.',
        fadeSeconds: 1,
      },
    },
    hud: {
      playerName: 'player',
      winEvent: 'level.completed',
      loseEvents: ['player.died'],
      bindings: {
        objective: run('objective'),
        status: run('status'),
        subtitle: run('toast'),
        subtitleUntil: run('toastUntil'),
      },
      steps: [
        ...relays.map((relay) => ({
          id: relay.id,
          label: `Light Relay ${relay.components.Relay.index} · ${relayTitle(relay)}`,
          event: `sector.${relay.components.Relay.index}.cleared`,
        })),
        { id: 'beacon', label: 'Light the summit beacon', event: 'level.completed' },
        { id: 'cogs', label: `Recover all ${cogs.length} brass cogs`, event: 'cogs.all' },
      ],
    },
  },
};

/** Game-owned composition. Asset URLs and visual mappings never enter the simulation scene. */
export const platformer = {
  id: 'platformer',
  title: 'Coyote Gap',
  blurb:
    'An engineer, furnace beetles, rail ferries and spring pads across five sectors of a sunlit industrial canyon.',
  objective:
    'Light four relays, recover every brass cog and leap to the summit beacon. Every 10 cogs earns a spare cell.',
  plugin: coyoteGapPlugin,
  pluginModule: '@aegis/game-platformer',
  pluginExport: 'coyoteGapPlugin',
  packageDir: 'games/platformer',
  scene: 'games/platformer/levels/coyote-gap.scene.json',
  script: 'games/platformer/play/coyote-gap.input',
  scriptTicks: 2900,
  acceptance: { winEvent: 'level.completed', playerName: 'player' },
  presentation: coyotePresentation,
};
