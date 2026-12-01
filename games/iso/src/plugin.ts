/**
 * The Server Vault's composed {@link ModePlugin}: the iso mode's components, resources and systems
 * plus the game's own. The frozen `RunOptions` has no extra-systems hook, so a game ships a
 * composed plugin rather than layering systems onto `isoPlugin`.
 * @packageDocumentation
 */
import { createSchedule } from '@aegis/core';
import type { ComponentType, Schedule, World } from '@aegis/core';
import type { ModePlugin, ViewProvider } from '@aegis/harness';
import {
  ISO_COMPONENTS,
  ISO_EVENTS,
  ISO_INPUTS,
  IsoViewProvider,
  isoInit,
  isoSystems,
} from '@aegis/mode-iso';
import { GAME_COMPONENTS } from './components.js';
import { initVault, VAULT_RESOURCES } from './decks.js';
import { vaultEventDeclarations } from './events.js';
import { SERVER_VAULT_SYSTEMS } from './systems.js';

export const serverVaultPlugin: ModePlugin = {
  mode: 'iso',
  components: (): readonly ComponentType<unknown>[] => [...ISO_COMPONENTS, ...GAME_COMPONENTS],
  resources: () => VAULT_RESOURCES,
  inputs: () => ISO_INPUTS,
  events: () => ({ ...ISO_EVENTS, ...vaultEventDeclarations() }),
  systems: (): Schedule => createSchedule().addAll([...isoSystems(), ...SERVER_VAULT_SYSTEMS]),
  init: (world: World): void => {
    isoInit(world);
    initVault(world);
  },
  view: (): ViewProvider => new IsoViewProvider(),
};
