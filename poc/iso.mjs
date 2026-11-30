import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { serverVaultPlugin, SERVER_VAULT_TICKS } from '@aegis/game-iso';
import { buildNavGrid } from '@aegis/mode-iso';

const provenance = {
  author: 'Aegis contributors',
  license: 'MIT',
  source: 'source/generate.mjs; LICENSE.txt; provenance.json',
};
const rearRacks = [
  ...[1, 2, 3, 5, 6, 7, 9, 10].map((x) => ({ position: [x, 0.425, 0] })),
  ...[2, 3, 5, 6].map((z) => ({ position: [0, 0.425, z], rotation: [0, 90, 0] })),
];
const characterMotion = { idle: 'idle', move: 'walk', dead: 'death' };
/** The persistent run status every deck-bound object and HUD readout reads. */
const status = (field) => ({ entity: 'vault-status', component: 'VaultStatus', field });
const onDeck = (deck) => ({ ...status('deck'), equals: deck });

/** What each named deck entity looks like, keyed by its role in the simulation. */
function visualFor(entity) {
  const tags = entity.tags ?? [];
  const trigger = entity.components?.Trigger?.kind;
  if (tags.includes('Guard')) {
    const scale = tags.includes('Shielded') ? 1.32 : 1;
    return {
      visual: { kind: 'model', mesh: 'sentinel', animations: characterMotion },
      ...(scale === 1 ? {} : { pose: { scale: [scale, scale, scale] } }),
    };
  }
  if (tags.includes('Blocking')) return { visual: { kind: 'model', mesh: 'vault-door' } };
  const mesh = {
    switch: 'access-console',
    lift: 'extraction-pad',
    exit: 'extraction-pad',
    cache: 'data-cache',
    repair: 'repair-dock',
    pylon: 'shield-pylon',
    core: 'vault-core',
  }[trigger];
  if (mesh === undefined) return undefined;
  return { visual: { kind: 'model', mesh, ...(trigger === 'cache' ? { clip: 'hover' } : {}) } };
}

/** One-shot clips for each prop's `prop.<name>` beat, by trigger kind or door. */
function propEffects(entity) {
  const event = `prop.${entity.id}`;
  const target = { entity: entity.id };
  const trigger = entity.components?.Trigger?.kind;
  if ((entity.tags ?? []).includes('Blocking'))
    return [{ event, kind: 'clip', target, clip: 'unseal', durationTicks: 50, holdLast: true }];
  if (trigger === 'switch')
    return [
      { event, kind: 'clip', target, clip: 'activate', durationTicks: 24, holdLast: true },
      {
        event,
        kind: 'pulse',
        target: { ...target, node: 'key-marker' },
        amount: 0.18,
        color: '#b5fff0',
        durationTicks: 28,
      },
    ];
  if (trigger === 'lift' || trigger === 'exit')
    return [
      { event, kind: 'clip', target, clip: 'extract', durationTicks: 66, holdLast: true },
      {
        event,
        kind: 'pulse',
        target: { ...target, node: 'uplink-marker' },
        amount: 0.3,
        color: '#c9fff1',
        durationTicks: 50,
      },
    ];
  if (trigger === 'repair')
    return [{ event, kind: 'clip', target, clip: 'spent', durationTicks: 36, holdLast: true }];
  if (trigger === 'pylon')
    return [{ event, kind: 'clip', target, clip: 'overload', durationTicks: 42, holdLast: true }];
  if (trigger === 'core')
    return [{ event, kind: 'clip', target, clip: 'download', durationTicks: 60, holdLast: true }];
  return [];
}

/** Per-sentinel beats: alert flare, muzzle flash, hit flash and a held fall. */
function sentinelEffects(name) {
  const beat = (suffix) => `sentinel.${name}.${suffix}`;
  return [
    {
      event: beat('fired'),
      kind: 'clip',
      target: { entity: name },
      clip: 'attack',
      durationTicks: 17,
    },
    {
      event: beat('fired'),
      kind: 'burst',
      target: { entity: name, node: 'weapon' },
      count: 4,
      amount: 0.09,
      color: '#ffd692',
      durationTicks: 9,
    },
    {
      event: beat('struck'),
      kind: 'pulse',
      target: { entity: name, node: 'torso' },
      amount: 0,
      color: '#fff1c9',
      durationTicks: 12,
    },
    {
      event: beat('alerted'),
      kind: 'pulse',
      target: { entity: name, node: 'head' },
      amount: 0.07,
      color: '#ffcc83',
      durationTicks: 26,
    },
    {
      event: beat('down'),
      kind: 'clip',
      target: { entity: name },
      clip: 'death',
      durationTicks: 36,
      holdLast: true,
    },
  ];
}

const caption = (event, text, extra = {}) => ({
  event,
  caption: { text, durationTicks: extra.durationTicks ?? 180 },
  ...(extra.when === undefined ? {} : { when: extra.when }),
  ...(extra.cooldownTicks === undefined ? {} : { cooldownTicks: extra.cooldownTicks }),
});

/** Every deck's layout and named entities: deck 1 is the scene itself, the rest are authored data. */
export function vaultDecksOf(scene) {
  const grid = scene.resources?.IsoGrid;
  if (!grid || !Array.isArray(grid.walls))
    throw new Error('Server Vault requires resources.IsoGrid.walls.');
  const authored = scene.resources?.['vault.decks']?.decks ?? [{ title: scene.name }];
  return authored.map((deck, index) => ({
    title: deck.title,
    upgrade: deck.upgrade?.label,
    walls: index === 0 ? grid.walls : deck.walls,
    entities:
      index === 0
        ? scene.entities.filter((entity) => (entity.tags ?? []).includes('DeckMember'))
        : (deck.entities ?? []),
  }));
}

/** @returns {import('@aegis/render-three/presentation/schema').PresentationSource} */
export function vaultPresentationFor(scene) {
  const grid = scene.resources.IsoGrid;
  const decks = vaultDecksOf(scene);
  const deckEntities = decks.flatMap((deck) => deck.entities);
  const sentinels = deckEntities.filter((entity) => (entity.tags ?? []).includes('Guard'));
  const layouts = decks.map((deck, index) => {
    const nav = buildNavGrid({ ...grid, walls: deck.walls });
    const cells = nav.blocked.map((blocked, i) => ({
      blocked,
      x: i % nav.width,
      z: Math.floor(i / nav.width),
    }));
    const n = index + 1;
    const visibleWhen = decks.length > 1 ? { visibleWhen: onDeck(n) } : {};
    // Both batches derive from the collision source, never from a decorative floorplan.
    return [
      {
        id: n === 1 ? 'walkable-deck' : `walkable-deck-${n}`,
        visual: { kind: 'primitive', shape: 'box', material: 'deck' },
        instances: cells
          .filter(({ blocked }) => !blocked)
          .map(({ x, z }) => ({ position: [x, -0.04, z], scale: [0.94, 0.08, 0.94] })),
        ...visibleWhen,
      },
      {
        id: n === 1 ? 'service-partitions' : `service-partitions-${n}`,
        visual: { kind: 'model', mesh: 'service-partition' },
        instances: cells
          .filter(({ blocked }) => blocked)
          .map(({ x, z }) => ({ position: [x, 0, z] })),
        ...visibleWhen,
      },
    ];
  });
  const intakeOnly = decks.length > 1 ? { visibleWhen: onDeck(1) } : {};
  const landmarks = deckEntities
    .filter((entity) =>
      ['switch', 'lift', 'exit', 'core'].includes(entity.components?.Trigger?.kind),
    )
    .map((entity) => entity.id);
  return {
    assetRoot: fileURLToPath(new URL('../games/iso/assets/', import.meta.url)),
    manifest: {
      aegis: 'presentation/1',
      camera: {
        framing: 'level',
        padding: 1.1,
        focus: { height: 7.2, landmarks: ['guard', ...landmarks] },
      },
      assets: [
        ...[
          'operative',
          'sentinel',
          'service-partition',
          'server-rack',
          'access-console',
          'vault-door',
          'extraction-pad',
          'vault-plinth',
          'data-cache',
          'repair-dock',
          'shield-pylon',
          'vault-core',
        ].map((id) => ({ id, kind: 'gltf', src: `${id}.gltf`, provenance })),
        { id: 'deck-panel', kind: 'texture', src: 'deck-panel.png', provenance },
        { id: 'vault-mark', kind: 'texture', src: 'vault-mark.png', provenance },
        {
          id: 'vault-icons',
          kind: 'texture',
          src: 'vault-icons.svg',
          provenance,
          frames: {
            operative: [0, 0, 0.25, 1],
            lock: [0.25, 0, 0.5, 1],
            console: [0.5, 0, 0.75, 1],
            extraction: [0.75, 0, 1, 1],
          },
        },
        ...[
          'vault-air',
          'pulse-shot',
          'armor-hit',
          'guard-alert',
          'access-granted',
          'vault-unseal',
          'route-denied',
          'extraction',
          'data-chime',
          'repair-hum',
          'deck-clear',
          'lockdown',
          'shield-down',
          'vault-cracked',
        ].map((id) => ({ id, kind: 'audio', src: `${id}.wav`, provenance })),
      ],
      materials: [
        {
          id: 'deck',
          shading: 'standard',
          map: 'deck-panel',
          roughness: 0.8,
          metalness: 0.22,
        },
        {
          id: 'service-metal',
          shading: 'standard',
          color: '#4a6879',
          roughness: 0.6,
          metalness: 0.4,
        },
        { id: 'cool-trim', shading: 'unlit', color: '#55bfc5' },
        { id: 'warm-trim', shading: 'unlit', color: '#dbaa62' },
        { id: 'operative-signal', shading: 'unlit', color: '#78e7dc' },
        { id: 'sentinel-signal', shading: 'unlit', color: '#e6a36a' },
        { id: 'spent-signal', shading: 'unlit', color: '#344552' },
      ],
      surfaces: {
        floor: 'deck',
        player: 'operative-signal',
        enemy: 'sentinel-signal',
        dead: 'spent-signal',
      },
      entities: [
        {
          target: { name: 'operative' },
          visual: { kind: 'model', mesh: 'operative', animations: characterMotion },
          fit: 'authored',
        },
        ...deckEntities.flatMap((entity) => {
          const look = visualFor(entity);
          return look === undefined
            ? []
            : [{ target: { name: entity.id }, ...look, fit: 'authored' }];
        }),
      ],
      legacy: { level: false },
      objects: [
        ...layouts.flat(),
        {
          id: 'structural-plinth',
          visual: { kind: 'model', mesh: 'vault-plinth' },
          pose: { position: [5.5, 0, 4] },
        },
        {
          id: 'rear-server-banks',
          visual: { kind: 'model', mesh: 'server-rack' },
          instances: rearRacks,
        },
        {
          id: 'rear-service-header',
          visual: { kind: 'primitive', shape: 'box', material: 'service-metal' },
          instances: [
            { position: [5.5, 2.27, -0.24], scale: [11.4, 0.11, 0.16] },
            { position: [-0.24, 2.27, 4], scale: [0.16, 0.11, 7.8] },
          ],
        },
        {
          id: 'rear-power-conduits',
          visual: { kind: 'primitive', shape: 'box', material: 'cool-trim' },
          instances: [
            { position: [5.5, 2.31, -0.145], scale: [11.2, 0.024, 0.016] },
            { position: [-0.145, 2.31, 4], scale: [0.016, 0.024, 7.6] },
            ...[4, 8].map((x) => ({ position: [x, 1.36, -0.33], scale: [0.05, 1.76, 0.05] })),
          ],
        },
        {
          id: 'cutaway-edge-light',
          visual: { kind: 'primitive', shape: 'box', material: 'cool-trim' },
          instances: [
            { position: [5.5, 0.437, 8.32], scale: [11.4, 0.014, 0.022] },
            { position: [11.32, 0.437, 4], scale: [0.022, 0.014, 7.5] },
          ],
        },
        {
          id: 'patrol-aisle-edge',
          visual: { kind: 'primitive', shape: 'box', material: 'cool-trim' },
          instances: [
            { position: [5.5, 0.006, 5.42], scale: [9.82, 0.01, 0.018] },
            { position: [1.42, 0.006, 3], scale: [0.018, 0.01, 3.8] },
          ],
          ...intakeOnly,
        },
        {
          id: 'vault-approach-stripes',
          visual: { kind: 'primitive', shape: 'box', material: 'warm-trim' },
          instances: [3.7, 3.85, 4, 4.15, 4.3].map((x) => ({
            position: [x, 0.012, 5.39],
            rotation: [0, 35, 0],
            scale: [0.06, 0.01, 0.15],
          })),
          ...intakeOnly,
        },
        {
          id: 'vault-identity',
          visual: { kind: 'sprite', texture: 'vault-mark' },
          pose: { position: [5.5, 2.85, -0.28], scale: [3.2, 0.8, 1] },
        },
      ],
      effects: [
        {
          event: 'enemy.damaged',
          kind: 'clip',
          target: { entity: 'operative' },
          clip: 'attack',
          durationTicks: 17,
        },
        {
          event: 'enemy.damaged',
          kind: 'burst',
          target: { entity: 'operative', node: 'weapon' },
          count: 4,
          amount: 0.09,
          color: '#a5fff0',
          durationTicks: 9,
        },
        {
          event: 'damage.taken',
          kind: 'pulse',
          target: { entity: 'operative', node: 'torso' },
          amount: 0,
          color: '#ed765a',
          durationTicks: 16,
        },
        {
          event: 'route.denied',
          kind: 'pulse',
          target: { entity: 'operative', node: 'head' },
          amount: 0,
          color: '#ffb763',
          durationTicks: 18,
        },
        {
          event: 'data.recovered',
          kind: 'burst',
          target: { entity: 'operative', node: 'head' },
          count: 10,
          amount: 0.12,
          color: '#7dffc8',
          durationTicks: 24,
        },
        {
          event: 'operative.repaired',
          kind: 'pulse',
          target: { entity: 'operative', node: 'torso' },
          amount: 0.12,
          color: '#8dff9e',
          durationTicks: 30,
        },
        {
          event: 'upgrade.installed',
          kind: 'pulse',
          target: { entity: 'operative', node: 'torso' },
          amount: 0.16,
          color: '#78e7dc',
          durationTicks: 40,
        },
        {
          event: 'player.died',
          kind: 'clip',
          target: { entity: 'operative' },
          clip: 'death',
          durationTicks: 36,
          holdLast: true,
        },
        {
          event: 'operative.downed',
          kind: 'clip',
          target: { entity: 'operative' },
          clip: 'death',
          durationTicks: 36,
          holdLast: true,
        },
        // A backup operative stands up: a one-tick idle cue releases the held fall.
        {
          event: 'operative.rebooted',
          kind: 'clip',
          target: { entity: 'operative' },
          clip: 'idle',
          durationTicks: 1,
        },
        {
          event: 'operative.rebooted',
          kind: 'pulse',
          target: { entity: 'operative', node: 'torso' },
          amount: 0.2,
          color: '#78e7dc',
          durationTicks: 40,
        },
        ...sentinels.flatMap((entity) => sentinelEffects(entity.id)),
        ...(sentinels.some((entity) => entity.id === 'warden')
          ? [
              {
                event: 'warden.exposed',
                kind: 'pulse',
                target: { entity: 'warden', node: 'torso' },
                amount: 0.25,
                color: '#c08cff',
                durationTicks: 45,
              },
              {
                event: 'shield.deflected',
                kind: 'pulse',
                target: { entity: 'warden', node: 'torso' },
                amount: 0.1,
                color: '#c08cff',
                durationTicks: 14,
              },
            ]
          : []),
        ...deckEntities.flatMap(propEffects),
      ],
      environment: {
        background: '#0a1421',
        ambient: { color: '#b4d0e2', intensity: 1.4 },
        directional: { color: '#edf3f4', intensity: 2.2, position: [4, 12, 7] },
        points: [
          { color: '#49a6ca', intensity: 7, position: [3, 2.8, 1], distance: 6 },
          { color: '#62ccc8', intensity: 5, position: [7, 2.6, 2], distance: 5 },
          { color: '#e9ae62', intensity: 3, position: [9, 1.6, 1], distance: 3 },
          { color: '#60d8cd', intensity: 4, position: [4, 1.8, 7], distance: 4 },
        ],
      },
      audio: {
        volume: 0.68,
        ambient: { asset: 'vault-air', volume: 0.16 },
        cues: [
          { event: 'attack.fired', asset: 'pulse-shot', volume: 0.48 },
          { event: 'damage.taken', asset: 'armor-hit', volume: 0.55 },
          { event: 'enemy.damaged', asset: 'armor-hit', volume: 0.32 },
          { event: 'guard.alerted', asset: 'guard-alert', volume: 0.45 },
          { event: 'switch.activated', asset: 'access-granted', volume: 0.58 },
          { event: 'door.opened', asset: 'vault-unseal', volume: 0.48 },
          { event: 'route.denied', asset: 'route-denied', volume: 0.35, cooldownTicks: 18 },
          { event: 'data.recovered', asset: 'data-chime', volume: 0.55 },
          { event: 'operative.repaired', asset: 'repair-hum', volume: 0.5 },
          { event: 'sentinel.down', asset: 'shield-down', volume: 0.34 },
          { event: 'deck.cleared', asset: 'deck-clear', volume: 0.6 },
          { event: 'pylon.overloaded', asset: 'access-granted', volume: 0.5 },
          { event: 'warden.exposed', asset: 'shield-down', volume: 0.62 },
          { event: 'core.secured', asset: 'extraction', volume: 0.6 },
          { event: 'lockdown.started', asset: 'lockdown', volume: 0.5 },
          { event: 'operative.downed', asset: 'guard-alert', volume: 0.5 },
          { event: 'operative.rebooted', asset: 'vault-unseal', volume: 0.45 },
          { event: 'mission.completed', asset: 'vault-cracked', volume: 0.7 },
          caption('route.denied', 'No route: that way is still sealed.', {
            durationTicks: 90,
            cooldownTicks: 90,
          }),
          caption('data.recovered', 'Data cache recovered  +500', { durationTicks: 120 }),
          caption('operative.repaired', 'Integrity restored', { durationTicks: 120 }),
          ...[
            [300, 'Sentinel neutralized  +300'],
            [600, 'Turret destroyed  +600'],
          ].map(([bounty, text]) =>
            caption('sentinel.down', text, {
              durationTicks: 120,
              when: { field: 'bounty', equals: bounty },
            }),
          ),
          caption('door.keyed', 'Key accepted: one more console unlocks the lift.'),
          caption('pylon.overloaded', 'Pylon overloaded: one more to drop the shield.', {
            when: { field: 'remaining', equals: 1 },
          }),
          caption('warden.exposed', 'SHIELD DOWN: the Warden is vulnerable!'),
          caption('shield.deflected', 'Shielded! Overload the pylons first.', {
            durationTicks: 120,
            cooldownTicks: 150,
          }),
          caption('warden.destroyed', 'WARDEN DESTROYED  +1500: the core cage is open.'),
          caption('core.secured', 'CORE SECURED  +2000'),
          caption('lockdown.started', 'LOCKDOWN! Reserves are hunting you: reach the uplink!', {
            durationTicks: 240,
          }),
          ...decks
            .slice(0, -1)
            .map((deck, index) =>
              caption(
                `deck${index + 1}.cleared`,
                `${deck.title.toUpperCase()} CLEARED  +1000: descending…`,
                { durationTicks: 150 },
              ),
            ),
          ...decks
            .slice(1)
            .map((deck, index) =>
              caption(
                `deck${index + 2}.entered`,
                `DECK ${index + 2} · ${deck.title.toUpperCase()}${deck.upgrade ? ` · Upgrade: ${deck.upgrade}` : ''}`,
                { durationTicks: 240 },
              ),
            ),
          caption('operative.downed', 'Operative down: rerouting a backup…', {
            durationTicks: 120,
          }),
          caption('operative.rebooted', 'Backup online: the deck restarts.', {
            durationTicks: 150,
          }),
          ...['S', 'A', 'B', 'C'].map((rank) =>
            caption('mission.completed', `VAULT CRACKED · RANK ${rank}`, {
              durationTicks: 36000,
              when: { field: 'rank', equals: rank },
            }),
          ),
        ],
      },
      ui: {
        layout: 'tactical',
        accent: '#73d9ce',
        eyebrow: 'VAULT 07 / Tactical',
        cover: 'vault-mark',
      },
      hud: {
        playerName: 'operative',
        winEvent: 'mission.completed',
        loseEvents: ['player.died'],
        bindings: { objective: status('objective'), status: status('status') },
        steps:
          decks.length > 1
            ? [
                { id: 'intake', label: 'Deck 1 · Breach the Intake', event: 'deck1.cleared' },
                { id: 'aisles', label: 'Deck 2 · Slip the Cold Aisles', event: 'deck2.cleared' },
                {
                  id: 'gallery',
                  label: 'Deck 3 · Silence the Turret Gallery',
                  event: 'deck3.cleared',
                },
                { id: 'shield', label: 'Drop the Warden’s shield', event: 'warden.exposed' },
                { id: 'warden', label: 'Destroy the Warden', event: 'warden.destroyed' },
                { id: 'core', label: 'Download the vault core', event: 'core.secured' },
                { id: 'extract', label: 'Escape the lockdown', event: 'mission.completed' },
              ]
            : [
                { id: 'switch', label: 'Authorize at the key console', event: 'switch.activated' },
                { id: 'door', label: 'Unseal the vault', event: 'door.opened' },
                { id: 'extract', label: 'Reach the uplink', event: 'mission.completed' },
              ],
      },
      quality: 'standard',
    },
  };
}

export const vaultPresentation = vaultPresentationFor(
  JSON.parse(
    readFileSync(new URL('../games/iso/levels/server-vault.scene.json', import.meta.url), 'utf8'),
  ),
);

export const iso = {
  id: 'iso',
  title: 'The Server Vault',
  blurb:
    'Descend four decks of a live server vault: outwit its sentinels, break the shielded Warden and extract the core.',
  objective:
    'Click a cell to move or a sentinel to engage. On each deck key the consoles, grab the data caches and ride the lift down. Focus view zooms in on your operative.',
  plugin: serverVaultPlugin,
  pluginModule: '@aegis/game-iso',
  pluginExport: 'serverVaultPlugin',
  packageDir: 'games/iso',
  scene: 'games/iso/levels/server-vault.scene.json',
  script: 'games/iso/play/server-vault.input',
  scriptTicks: SERVER_VAULT_TICKS,
  acceptance: { winEvent: 'mission.completed', playerName: 'operative' },
  presentation: vaultPresentation,
  presentationFor: vaultPresentationFor,
};
