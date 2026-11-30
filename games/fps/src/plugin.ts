/**
 * The Sector Breach {@link ModePlugin}: the FPS mode composed with the game's own vocabulary and
 * rules into a single plugin the harness can run.
 *
 * The harness builds a run's schedule from `plugin.systems()` alone, so a game that adds systems
 * must hand the harness a plugin whose schedule already contains them. Rather than mutate the
 * frozen `fpsPlugin`, this composes a new plugin that:
 *  - registers the mode's components **plus** the game markers/AI (`components()`),
 *  - runs the mode pipeline, then `@aegis/content`'s `healthSystem`, then the game systems
 *    (`systems()`), and
 *  - reuses the mode's floorplan extrusion (`init`) and perspective view (`view`).
 *
 * This is a documented deviation from the spec's literal `fpsPlugin` import — see the handoff.
 * @packageDocumentation
 */
import { createSchedule } from '@aegis/core';
import type { Schedule } from '@aegis/core';
import { HEALTH_EVENTS, healthSystem } from '@aegis/content';
import type { ModePlugin } from '@aegis/harness';
import {
  FPS_COMPONENTS,
  FPS_INPUTS,
  FPS_EVENTS,
  FPS_RESOURCES,
  FPS_SYSTEMS,
  FpsViewProvider,
  initFloorplan,
} from '@aegis/mode-fps';
import { GAME_COMPONENTS } from './components.js';
import {
  CHECKPOINT_REACHED,
  DAMAGE_TAKEN,
  DOOR_EVENTS,
  ENEMY_ALERTED,
  ENEMY_DAMAGED,
  ENEMY_KILLED,
  LEVEL_COMPLETED,
  MISSION_DEBRIEF,
  PICKUP_COLLECTED,
  PLAYER_DIED,
  PLAYER_DOWNED,
  REACTOR_PURGED,
  RELAY_SHIELDED,
  RELAY_VENTED,
  SCORE_AWARDED,
  SECTOR_BREACH_SYSTEMS,
  SECTOR_EVENTS,
} from './systems.js';

/**
 * Build the composed schedule: the FPS pipeline, then content's health/death resolution, then
 * the game's semantic systems. Ordering within each phase is still resolved by each system's
 * `after`/`before` — e.g. `game.grunt.ai` after `fps.integrate`, `game.reboot` before
 * `content.health.death`, `game.death.map` after it.
 */
export function sectorBreachSchedule(): Schedule {
  return createSchedule().addAll(FPS_SYSTEMS).add(healthSystem).addAll(SECTOR_BREACH_SYSTEMS);
}

const door = { fields: { name: 'string' } } as const;
const sector = {
  fields: { sector: 'string', label: 'string', bonus: 'number', tick: 'number' },
} as const;

/** The Sector Breach plugin: FPS mode + game rules, ready for `runScene` / `defineGameTest`. */
export const sectorBreachPlugin: ModePlugin = {
  mode: 'fps',
  components: () => [...FPS_COMPONENTS, ...GAME_COMPONENTS],
  resources: () => FPS_RESOURCES,
  inputs: () => FPS_INPUTS,
  events: () => ({
    ...FPS_EVENTS,
    ...HEALTH_EVENTS,
    ...Object.fromEntries(DOOR_EVENTS.map((type) => [type, door])),
    ...Object.fromEntries(SECTOR_EVENTS.map((type) => [type, sector])),
    [ENEMY_ALERTED]: { fields: { name: 'string' } },
    [DAMAGE_TAKEN]: { fields: { amount: 'number', source: 'string', remaining: 'number' } },
    [ENEMY_DAMAGED]: {
      fields: { name: 'string', amount: 'number', remaining: 'number', critical: 'boolean' },
    },
    [ENEMY_KILLED]: { fields: { name: 'string', tick: 'number' } },
    [PLAYER_DOWNED]: { fields: { cause: 'string', reboots: 'number', tick: 'number' } },
    [PLAYER_DIED]: { fields: { cause: 'string', tick: 'number' } },
    [SCORE_AWARDED]: { fields: { reason: 'string', amount: 'number', total: 'number' } },
    [PICKUP_COLLECTED]: {
      fields: { name: 'string', kind: { enum: ['core', 'med', 'overcharge'] }, amount: 'number' },
    },
    [CHECKPOINT_REACHED]: { fields: { name: 'string', label: 'string' } },
    [RELAY_VENTED]: { fields: { name: 'string', vented: 'number', total: 'number' } },
    [RELAY_SHIELDED]: { fields: { name: 'string' } },
    [REACTOR_PURGED]: { fields: { tick: 'number', seconds: 'number' } },
    [LEVEL_COMPLETED]: { fields: { tick: 'number' } },
    [MISSION_DEBRIEF]: {
      fields: {
        score: 'number',
        rank: 'string',
        seconds: 'number',
        accuracy: 'number',
        cores: 'number',
        coresTotal: 'number',
        downs: 'number',
        timeBonus: 'number',
        vitalityBonus: 'number',
        accuracyBonus: 'number',
        coreBonus: 'number',
      },
    },
  }),
  systems: () => sectorBreachSchedule(),
  init: (world) => initFloorplan(world),
  view: () => new FpsViewProvider(),
};
