/**
 * The vault's decks: deck 1 is the scene as authored, every deck below it is authored in the
 * scene's `vault.decks` resource and instantiated through the content loader when the operative
 * rides the lift down. Swapping a deck replaces the collision grid in place — the mode's
 * pathfinder reads `NavGrid` every tick, so routes, sight and combat all follow the new deck.
 * @packageDocumentation
 */
import { createSchedule, defineResource, DiagnosticError, Name, Transform } from '@aegis/core';
import type { Entity, ResourceType, World } from '@aegis/core';
import { Dead, Health, instantiateScene, Trigger, validateScene } from '@aegis/content';
import type { SceneFile, ValueSchema } from '@aegis/content';
import { createSceneContext } from '@aegis/harness';
import type { SceneContext } from '@aegis/harness';
import {
  Attacker,
  AttackOrder,
  Blocking,
  buildNavGrid,
  Controlled,
  GridPosition,
  ISO_COMPONENTS,
  ISO_RESOURCES,
  IsoGrid,
  IsoViewProvider,
  MoveOrder,
  NavGrid,
} from '@aegis/mode-iso';
import type { Cell } from '@aegis/mode-iso';
import { DeckMember, GAME_COMPONENTS, Guard, Stowed, VaultStatus } from './components.js';
import type { VaultStatusData } from './components.js';
import { PROP_ROSTER, SENTINEL_ROSTER } from './events.js';

/** An entity authored for a lower deck, in the scene file's own entity shape. */
export interface DeckEntitySpec {
  id: string;
  tags?: string[];
  components?: Record<string, Record<string, unknown>>;
}

/** An upgrade the operative receives on arriving at a deck. */
export interface DeckUpgrade {
  /** Shown to the player. */
  label: string;
  /** Added to the operative's maximum (and current) health. */
  maxHealth?: number;
  /** Replaces the operative's weapon cooldown. */
  cooldownTicks?: number;
  /** Replaces the operative's damage per shot. */
  damage?: number;
}

/** One deck of the vault. Deck 1 omits `spawn`, `walls` and `entities`: it is the scene itself. */
export interface DeckSpec {
  title: string;
  /** One sentence of fiction for docs and tools. */
  briefing: string;
  spawn?: Cell;
  walls?: string[];
  entities?: DeckEntitySpec[];
  upgrade?: DeckUpgrade;
}

/** Data of the `vault.decks` resource. */
export interface VaultDecksConfig {
  decks: DeckSpec[];
}

/** The authored decks (id `"vault.decks"`). */
export const VaultDecks: ResourceType<VaultDecksConfig> = defineResource<VaultDecksConfig>(
  'vault.decks',
  () => ({ decks: [] }),
);

const cell = { fields: { x: 'nonnegative-integer', y: 'nonnegative-integer' } } as const;
const entity: ValueSchema = {
  fields: { id: 'string' },
  optional: { tags: { array: 'string' }, components: { record: { record: 'any' } } },
};
const deckSchema: ValueSchema = {
  fields: {
    decks: {
      array: {
        fields: { title: 'string', briefing: 'string' },
        optional: {
          spawn: cell,
          walls: { array: 'string' },
          entities: { array: entity },
          upgrade: {
            fields: { label: 'string' },
            optional: {
              maxHealth: 'number',
              cooldownTicks: 'positive-number',
              damage: 'positive-number',
            },
          },
        },
      },
    },
  },
};

/** Resources this game declares on top of the mode's. */
export const VAULT_RESOURCES = [...ISO_RESOURCES, { ...VaultDecks, schema: deckSchema }] as const;

let context: SceneContext | undefined;
/** The content vocabulary used to validate and instantiate lower decks (pure; built once). */
function deckContext(): SceneContext {
  context ??= createSceneContext({
    mode: 'iso',
    components: () => [...ISO_COMPONENTS, ...GAME_COMPONENTS],
    resources: () => VAULT_RESOURCES,
    systems: () => createSchedule(),
    view: () => new IsoViewProvider(),
  });
  return context;
}

/** A lower deck as a stand-alone scene, so the content loader validates it like any level. */
export function deckScene(spec: DeckSpec, index: number, width: number, height: number): SceneFile {
  return {
    aegis: 'scene/1',
    name: `${spec.title} (deck ${index + 1})`,
    mode: 'iso',
    resources: { IsoGrid: { width, height, tileSize: 1, walls: spec.walls ?? [] } },
    entities: (spec.entities ?? []) as SceneFile['entities'],
  };
}

/** The persistent status entity. */
export function statusOf(world: World): VaultStatusData | undefined {
  return world
    .query({ has: [VaultStatus] })
    .first()
    ?.get(VaultStatus);
}

/** The controlled operative. */
export function operativeOf(world: World): Entity | undefined {
  return world.query({ has: [Controlled, GridPosition] }).first()?.entity;
}

/** How many of `spec`'s entities carry `tag`, or are triggers of `kind`. */
const isSentinel = (spec: DeckEntitySpec): boolean => spec.tags?.includes('Guard') === true;
/** Trigger kinds whose entity has a one-shot `prop.<name>` beat. */
const PROP_KINDS = ['switch', 'lift', 'exit', 'repair', 'pylon', 'core'];
const isProp = (trigger: { kind?: unknown } | undefined): boolean =>
  typeof trigger?.kind === 'string' && PROP_KINDS.includes(trigger.kind);

/**
 * Validate every lower deck up front and seed the run's totals. Runs in the plugin's `init`, so a
 * malformed deck fails the run before tick 0 with the content loader's own diagnostics instead of
 * surfacing minutes into a session when the lift arrives.
 */
export function initVault(world: World): void {
  const config = world.getResource(VaultDecks);
  const grid = world.getResource(IsoGrid);
  const status = statusOf(world);
  // A bare iso scene (a test range, a sight-line probe) runs the sentinels without the campaign.
  if (config === undefined && status === undefined) return;
  if (config === undefined || config.decks.length === 0 || grid === undefined || !status) {
    throw new Error(
      '[server-vault] The scene needs a vault.decks resource, an IsoGrid and a vault-status entity.',
    );
  }
  const diagnostics = config.decks.slice(1).flatMap((spec, i) => {
    const scene = deckScene(spec, i + 1, grid.width, grid.height);
    const missing = [
      spec.walls === undefined ? 'walls' : '',
      spec.spawn === undefined ? 'spawn' : '',
    ].filter((field) => field !== '');
    if (missing.length > 0)
      throw new Error(
        `[server-vault] Deck ${i + 2} "${spec.title}" is missing ${missing.join(', ')}.`,
      );
    if (spec.walls!.length !== grid.height || spec.walls!.some((row) => row.length !== grid.width))
      throw new Error(
        `[server-vault] Deck ${i + 2} "${spec.title}" walls must be ${grid.height} rows of ${grid.width}.`,
      );
    return validateScene(scene, { ...deckContext(), file: `vault.decks[${i + 1}]` }).diagnostics;
  });
  if (diagnostics.some((d) => d.severity === 'error')) throw new DiagnosticError(diagnostics);
  const lower = config.decks.slice(1).flatMap((deck) => deck.entities ?? []);
  const authored = [
    ...world
      .query({ has: [DeckMember, Name] })
      .views()
      .map((view) => ({
        id: view.get(Name).value,
        sentinel: view.has(Guard),
        prop: view.has(Blocking) || isProp(view.tryGet(Trigger) as { kind?: unknown } | undefined),
      })),
    ...lower.map((spec) => ({
      id: spec.id,
      sentinel: isSentinel(spec),
      prop:
        spec.tags?.includes('Blocking') === true ||
        isProp(spec.components?.['Trigger'] as { kind?: unknown } | undefined),
    })),
  ];
  for (const entity of authored) {
    if (entity.sentinel && !(SENTINEL_ROSTER as readonly string[]).includes(entity.id))
      throw new Error(
        `[server-vault] Sentinel "${entity.id}" is not in SENTINEL_ROSTER, so its beats are undeclared.`,
      );
    if (entity.prop && !(PROP_ROSTER as readonly string[]).includes(entity.id))
      throw new Error(
        `[server-vault] Prop "${entity.id}" is not in PROP_ROSTER, so its beat is undeclared.`,
      );
  }
  // Every lower deck's entities exist from tick 0 — presentation binds by name before the first
  // mount — but stand off the board until their deck is loaded.
  for (let deck = 2; deck <= config.decks.length; deck++) stow(world, spawnDeck(world, deck), deck);
  status.deck = 1;
  status.decks = config.decks.length;
  status.deckTitle = config.decks[0]!.title;
  status.deckStartTick = 0;
  status.cachesTotal = world
    .query({ has: [Trigger] })
    .views()
    .filter((view) => (view.get(Trigger) as { kind: string }).kind === 'cache').length;
  status.sentinelsTotal = world.query({ has: [Guard] }).count();
}

/** Instantiate deck `deck`'s authored entities (on the board) and return them. */
function spawnDeck(world: World, deck: number): Entity[] {
  const config = world.getResource(VaultDecks)!;
  const grid = world.getResource(IsoGrid)!;
  const scene = deckScene(config.decks[deck - 1]!, deck - 1, grid.width, grid.height);
  const result = instantiateScene(world, { ...scene, resources: {} }, deckContext());
  if (!result.ok) throw new DiagnosticError(result.diagnostics);
  const entities = Object.values(result.entities);
  for (const entity of entities) world.add(entity, DeckMember);
  return entities;
}

/** Take `entities` off the board, remembering where they stand. */
export function stow(
  world: World,
  entities: readonly Entity[],
  deck: number,
  consumed = false,
): void {
  for (const entity of entities) {
    const grid = world.get(entity, GridPosition);
    const transform = world.get(entity, Transform);
    world.add(entity, Stowed, {
      deck,
      consumed,
      cell: grid === undefined ? null : { x: grid.cellX, y: grid.cellY },
      position: transform === undefined ? null : { ...transform.position },
    });
    world.remove(entity, GridPosition);
    world.remove(entity, Transform);
    world.remove(entity, MoveOrder);
    world.remove(entity, AttackOrder);
  }
}

/** The current deck's entities: deck members standing on the board. */
export function activeDeckEntities(world: World): Entity[] {
  return world
    .query({ has: [DeckMember], none: [Stowed] })
    .views()
    .map((view) => view.entity);
}

/** Put deck `deck`'s stowed entities back where they were authored. */
function unstow(world: World, deck: number): void {
  for (const view of world.query({ has: [Stowed] }).views()) {
    const stowed = view.get(Stowed);
    if (stowed.deck !== deck || stowed.consumed) continue;
    if (stowed.cell !== null)
      world.add(view.entity, GridPosition, {
        cellX: stowed.cell.x,
        cellY: stowed.cell.y,
        progress: 0,
      });
    if (stowed.position !== null)
      world.add(view.entity, Transform, Transform.create({ position: { ...stowed.position } }));
    world.remove(view.entity, Stowed);
  }
}

/**
 * Load deck `deck` (1-based): stow the current deck's content, install the deck's walls, place the
 * operative on its spawn with no orders, and bring the deck's entities onto the board. A first
 * arrival installs the deck's upgrade and records the checkpoint a reboot returns to; a `reboot`
 * re-authors the deck from its spec (fresh sentinels, sealed doors, every cache) and restores that
 * checkpoint instead. Returns the upgrade installed on a first arrival.
 */
export function loadDeck(
  world: World,
  deck: number,
  tick: number,
  reboot = false,
): DeckUpgrade | undefined {
  const config = world.getResource(VaultDecks)!;
  const spec = config.decks[deck - 1]!;
  const grid = world.getResource(IsoGrid)!;
  const status = statusOf(world)!;
  if (reboot) {
    const spent = world
      .query({ has: [Stowed] })
      .views()
      .filter((view) => view.get(Stowed).deck === deck)
      .map((view) => view.entity);
    for (const doomed of [...activeDeckEntities(world), ...spent]) world.despawn(doomed);
    spawnDeck(world, deck);
  } else {
    stow(world, activeDeckEntities(world), status.deck);
    unstow(world, deck);
  }

  const next = {
    width: grid.width,
    height: grid.height,
    tileSize: grid.tileSize,
    walls: spec.walls!,
  };
  world.setResource(IsoGrid, next);
  world.setResource(NavGrid, buildNavGrid(next));

  const upgrade = reboot ? undefined : spec.upgrade;
  const op = operativeOf(world);
  if (op !== undefined) {
    const at = world.getOrThrow(op, GridPosition);
    at.cellX = spec.spawn!.x;
    at.cellY = spec.spawn!.y;
    at.progress = 0;
    world.remove(op, MoveOrder);
    world.remove(op, AttackOrder);
    const weapon = world.get(op, Attacker);
    const health = world.get(op, Health);
    if (upgrade !== undefined) {
      if (health !== undefined && upgrade.maxHealth !== undefined) {
        health.max += upgrade.maxHealth;
        health.current += upgrade.maxHealth;
      }
      if (weapon !== undefined && upgrade.cooldownTicks !== undefined)
        weapon.cooldownTicks = upgrade.cooldownTicks;
      if (weapon !== undefined && upgrade.damage !== undefined) weapon.damage = upgrade.damage;
    }
    if (weapon !== undefined) weapon.cooldownRemaining = 0;
    if (health !== undefined) {
      if (reboot) {
        health.current = status.checkpoint.health;
        world.remove(op, Dead);
      } else status.checkpoint.health = health.current;
    }
  }

  if (reboot) {
    status.caches = status.checkpoint.caches;
    status.sentinelsDown = status.checkpoint.sentinelsDown;
    status.score = status.checkpoint.score;
  } else {
    status.checkpoint.caches = status.caches;
    status.checkpoint.sentinelsDown = status.sentinelsDown;
    status.checkpoint.score = status.score;
  }
  status.deck = deck;
  status.deckTitle = spec.title;
  status.deckStartTick = tick;
  status.phase = 'infiltrate';
  status.descendAt = -1;
  status.rebootAt = -1;
  return upgrade;
}

/** An entity by `Name`. */
export function namedEntity(world: World, name: string): Entity | undefined {
  for (const view of world.query({ has: [Name] }).views())
    if (view.get(Name).value === name) return view.entity;
  return undefined;
}
