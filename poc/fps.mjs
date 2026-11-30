import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sectorBreachPlugin } from '@aegis/game-fps';

const provenance = {
  author: 'Aegis contributors',
  license: 'MIT',
  source: 'games/fps/assets/generate.mjs',
};

// The level is the source of truth for where things are and what they are called. Every sentry,
// door, relay, pickup and checkpoint binding below is derived from it, so moving an entity in the
// scene moves its visual and a renamed entity cannot leave a dangling binding behind.
const scene = JSON.parse(
  readFileSync(new URL('../games/fps/levels/sector-breach.scene.json', import.meta.url), 'utf8'),
);
const having = (component) => scene.entities.filter((e) => e.components?.[component]);
const position = (entity) => {
  const p = entity.components.Transform.position;
  return [p.x, p.y, p.z];
};
const state = (entity, component, field, equals) => ({ entity, component, field, equals });

const PICKUP_MESH = { core: 'data-core', med: 'med-kit', overcharge: 'overcharge-module' };

/** One sentry: K-series model, sized by its hit box, posed from its own `GruntAi.mode`. */
function sentryBinding(entity) {
  const scale = entity.components.HitBox.half.y;
  const mode = (value, clip, extra = {}) => ({
    when: state(entity.id, 'GruntAi', 'mode', value),
    clip,
    ...extra,
  });
  return {
    target: { name: entity.id },
    fit: 'authored',
    ...(scale === 1 ? {} : { pose: { scale: [scale, scale, scale] } }),
    visual: {
      kind: 'model',
      mesh: 'sentry',
      animations: { idle: 'SentinelIdle', dead: 'Offline' },
      stateClips: [
        mode('down', 'Shutdown'),
        mode('stagger', 'Stagger'),
        mode('firing', 'ReturnFire'),
        mode('alert', 'Alert', { blendTicks: 6 }),
      ],
    },
  };
}

/** @type {import('@aegis/render-three/presentation/schema').PresentationSource} */
const presentation = {
  assetRoot: fileURLToPath(new URL('../games/fps/assets/generated/', import.meta.url)),
  manifest: {
    aegis: 'presentation/1',
    assets: [
      { id: 'facility', kind: 'gltf', src: 'orbital-facility.glb', provenance },
      { id: 'sentry', kind: 'gltf', src: 'kestrel-security.glb', provenance },
      { id: 'rifle', kind: 'gltf', src: 'vaultline-rifle.glb', provenance },
      { id: 'pressure-door', kind: 'gltf', src: 'blast-door.glb', provenance },
      { id: 'lock-panel', kind: 'gltf', src: 'breach-panel.glb', provenance },
      { id: 'extraction', kind: 'gltf', src: 'extraction-pad.glb', provenance },
      { id: 'data-core', kind: 'gltf', src: 'data-core.glb', provenance },
      { id: 'med-kit', kind: 'gltf', src: 'med-kit.glb', provenance },
      { id: 'overcharge-module', kind: 'gltf', src: 'overcharge-module.glb', provenance },
      { id: 'beacon', kind: 'gltf', src: 'checkpoint-beacon.glb', provenance },
      { id: 'ending', kind: 'gltf', src: 'extraction-ending.glb', provenance },
      { id: 'station-air', kind: 'audio', src: 'station-air.wav', provenance },
      { id: 'coil-shot', kind: 'audio', src: 'coil-shot.wav', provenance },
      { id: 'pressure-open', kind: 'audio', src: 'pressure-open.wav', provenance },
      { id: 'armor-impact', kind: 'audio', src: 'armor-impact.wav', provenance },
      { id: 'suit-impact', kind: 'audio', src: 'suit-impact.wav', provenance },
      { id: 'sentry-shutdown', kind: 'audio', src: 'sentry-shutdown.wav', provenance },
      { id: 'airlock-ready', kind: 'audio', src: 'airlock-ready.wav', provenance },
      { id: 'alert-ping', kind: 'audio', src: 'alert-ping.wav', provenance },
      { id: 'critical-hit', kind: 'audio', src: 'critical-hit.wav', provenance },
      { id: 'pickup-chime', kind: 'audio', src: 'pickup-chime.wav', provenance },
      { id: 'sector-secured', kind: 'audio', src: 'sector-secured.wav', provenance },
      { id: 'reboot', kind: 'audio', src: 'reboot.wav', provenance },
      { id: 'purge-alarm', kind: 'audio', src: 'purge-alarm.wav', provenance },
      { id: 'mission-complete', kind: 'audio', src: 'mission-complete.wav', provenance },
    ],
    // The asset guard probes every floor/wall boundary; diagnostic collision meshes stay retained.
    legacy: { level: false, triggers: false },
    entities: [
      ...having('GruntAi').map(sentryBinding),
      {
        target: { name: 'button' },
        fit: 'authored',
        visual: { kind: 'model', mesh: 'lock-panel' },
      },
      ...having('Relay').map((relay) => ({
        target: { name: relay.id },
        fit: 'authored',
        visual: {
          kind: 'model',
          mesh: 'lock-panel',
          stateClips: [{ when: state(relay.id, 'Relay', 'vented', true), clip: 'Vented' }],
        },
      })),
      {
        target: { name: 'exit' },
        fit: 'authored',
        visual: { kind: 'model', mesh: 'extraction' },
      },
    ],
    objects: [
      { id: 'station', visual: { kind: 'model', mesh: 'facility' } },
      ...having('Door').map((door) => ({
        id: door.id,
        visual: { kind: 'model', mesh: 'pressure-door' },
        pose: { position: position(door) },
      })),
      ...having('Pickup').map((pickup) => ({
        id: pickup.id,
        visual: { kind: 'model', mesh: PICKUP_MESH[pickup.components.Pickup.kind] },
        pose: { position: position(pickup) },
        motion: { kind: 'spin', axis: 'y', amplitude: 360, periodTicks: 180 },
        visibleWhen: state(pickup.id, 'Pickup', 'collected', false),
      })),
      ...having('Checkpoint').map((point) => ({
        id: point.id,
        visual: {
          kind: 'model',
          mesh: 'beacon',
          clip: 'Waiting',
          stateClips: [{ when: state(point.id, 'Checkpoint', 'reached', true), clip: 'Online' }],
        },
        pose: { position: position(point) },
      })),
      {
        id: 'weapon',
        anchor: 'camera',
        visual: { kind: 'model', mesh: 'rifle' },
        pose: { position: [0.31, -0.31, -0.9], scale: [0.85, 0.85, 0.85] },
      },
    ],
    environment: {
      background: '#0c1824',
      ambient: { color: '#9ebed3', intensity: 0.52 },
      directional: { color: '#e4e9db', intensity: 1.1, position: [-3, 5, -4] },
      points: [
        { color: '#ffd0a0', intensity: 10, position: [0, 3.35, 2], distance: 8 },
        { color: '#b8d7f0', intensity: 7, position: [0, 3.3, 8], distance: 6 },
        { color: '#41dcf2', intensity: 10, position: [0, 0.2, 12.5], distance: 5 },
        { color: '#ffc079', intensity: 12, position: [-1.8, 3.3, 17], distance: 9 },
        { color: '#d6e4ef', intensity: 16, position: [0, 3.4, 32], distance: 16 },
        { color: '#41dcf2', intensity: 14, position: [0, 0.2, 53.5], distance: 12 },
        { color: '#ff8a5c', intensity: 18, position: [0, 3.5, 76], distance: 16 },
        { color: '#9dffd0', intensity: 10, position: [0, 3.2, 88], distance: 7 },
      ],
      fog: { color: '#0c1824', near: 9, far: 34 },
    },
    effects: [
      {
        event: 'weapon.fired',
        kind: 'clip',
        target: { object: 'weapon' },
        clip: 'Fire',
        durationTicks: 11,
      },
      {
        event: 'weapon.fired',
        kind: 'recoil',
        target: { object: 'weapon' },
        amount: 0.035,
        durationTicks: 8,
      },
      {
        event: 'weapon.fired',
        kind: 'burst',
        target: { object: 'weapon', node: 'Muzzle' },
        color: '#ffe7a3',
        count: 6,
        amount: 0.16,
        durationTicks: 4,
      },
      // Each door lifts on its own event; sentry poses are state clips, not per-name effects.
      ...having('Door').map((door) => ({
        event: door.components.Door.emits,
        kind: 'clip',
        target: { object: door.id },
        clip: 'Open',
        durationTicks: 48,
        holdLast: true,
      })),
      {
        event: 'door.opened',
        kind: 'clip',
        target: { entity: 'button' },
        clip: 'Unlock',
        durationTicks: 12,
        holdLast: true,
      },
      {
        event: 'extraction.opened',
        kind: 'pulse',
        target: { entity: 'exit' },
        color: '#b3ffe0',
        amount: 0,
        durationTicks: 90,
      },
      {
        event: 'level.completed',
        kind: 'pulse',
        target: { entity: 'exit' },
        color: '#b3ffe0',
        amount: 0,
        durationTicks: 36,
      },
    ],
    audio: {
      volume: 0.65,
      ambient: { asset: 'station-air', volume: 0.25 },
      layers: [
        {
          id: 'purge-alarm',
          asset: 'purge-alarm',
          volume: 0.32,
          fadeSeconds: 0.4,
          enabledWhen: state('mission', 'Mission', 'purging', true),
        },
      ],
      cues: [
        { event: 'weapon.fired', asset: 'coil-shot', volume: 0.7, cooldownTicks: 6 },
        ...[
          'door.opened',
          'airlock.opened',
          'cargo.gate.opened',
          'gantry.gate.opened',
          'extraction.opened',
        ].map((event) => ({ event, asset: 'pressure-open', volume: 0.65 })),
        { event: 'enemy.alerted', asset: 'alert-ping', volume: 0.45, cooldownTicks: 8 },
        { event: 'enemy.damaged', asset: 'armor-impact', volume: 0.55 },
        {
          event: 'enemy.damaged',
          when: { field: 'critical', equals: true },
          asset: 'critical-hit',
          volume: 0.6,
        },
        { event: 'damage.taken', asset: 'suit-impact', volume: 0.7 },
        { event: 'enemy.killed', asset: 'sentry-shutdown', volume: 0.6 },
        ...['security.cleared', 'cargo.secured', 'gantry.secured', 'warden.destroyed'].map(
          (event) => ({ event, asset: 'sector-secured', volume: 0.6 }),
        ),
        { event: 'pickup.collected', asset: 'pickup-chime', volume: 0.6 },
        { event: 'checkpoint.reached', asset: 'airlock-ready', volume: 0.5 },
        { event: 'relay.vented', asset: 'airlock-ready', volume: 0.55 },
        { event: 'relay.shielded', asset: 'armor-impact', volume: 0.45 },
        { event: 'reactor.purged', asset: 'reboot', volume: 0.6 },
        { event: 'player.downed', asset: 'reboot', volume: 0.65 },
        { event: 'player.died', asset: 'suit-impact', volume: 0.65 },
        { event: 'level.completed', asset: 'mission-complete', volume: 0.6 },
        { event: 'presentation.sector09.purge', asset: 'sector-secured', volume: 0.6 },
      ],
    },
    ui: {
      accent: '#65dce2',
      eyebrow: 'Sector 09 / Orbital transfer',
      winEnding: {
        model: 'ending',
        clip: 'Departure',
        camera: { eye: 'ending-eye', target: 'ending-target', fov: 50 },
        title: 'SECTOR 09 SECURED',
        message:
          'Ten sentries down, the Warden silenced, the reactor vented. Your score and rank are ' +
          'on the HUD - restart to beat them.',
        fadeSeconds: 1.5,
        captions: [
          { startSeconds: 0.3, endSeconds: 3.8, text: 'EX-09 / Clear of the docking spine.' },
          { startSeconds: 4.2, endSeconds: 6.4, text: 'Reactor purge venting.' },
          { startSeconds: 7, endSeconds: 9.8, text: 'Sector 09 vented. Station secure.' },
        ],
        cues: [{ atSeconds: 6.6, event: 'presentation.sector09.purge' }],
      },
    },
    hud: {
      playerName: 'player',
      winEvent: 'level.completed',
      loseEvents: ['player.died'],
      bindings: {
        objective: { entity: 'mission', component: 'Mission', field: 'objective' },
        prompt: { entity: 'mission', component: 'Mission', field: 'prompt' },
        subtitle: { entity: 'mission', component: 'Mission', field: 'subtitle' },
        subtitleUntil: { entity: 'mission', component: 'Mission', field: 'subtitleUntil' },
        status: { entity: 'mission', component: 'Mission', field: 'status' },
      },
      steps: [
        { id: 'door', label: 'Shoot the amber breach panel', event: 'door.opened' },
        { id: 'security', label: 'Jump coolant; disable K-09', event: 'security.cleared' },
        { id: 'cargo', label: 'Clear the cargo spine', event: 'cargo.secured' },
        { id: 'gantry', label: 'Cross the coolant gantry', event: 'gantry.secured' },
        { id: 'warden', label: 'Destroy the Warden', event: 'warden.destroyed' },
        { id: 'purge', label: 'Vent the three reactor relays', event: 'reactor.purged' },
        { id: 'exit', label: 'Extract before the purge', event: 'level.completed' },
      ],
    },
    quality: 'standard',
  },
};

export const fps = {
  id: 'fps',
  title: 'Sector Breach',
  blurb:
    'An orbital-facility incursion across four sectors: sentries, coolant jumps, a reactor ' +
    'Warden and a purge countdown.',
  objective:
    'Breach Sector 09: clear four sectors, destroy the Warden, vent the reactor and extract ' +
    'before the purge. Crown shots deal double damage.',
  plugin: sectorBreachPlugin,
  pluginModule: '@aegis/game-fps',
  pluginExport: 'sectorBreachPlugin',
  packageDir: 'games/fps',
  scene: 'games/fps/levels/sector-breach.scene.json',
  script: 'games/fps/play/sector-breach.input',
  scriptTicks: 1900,
  acceptance: {
    winEvent: 'level.completed',
    playerName: 'player',
    photoEvent: 'enemy.damaged',
  },
  presentation,
};
