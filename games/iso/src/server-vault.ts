/**
 * "The Server Vault" — the isometric showcase game, and `@aegis/mode-iso`'s acceptance test.
 *
 * A one-operative tactical infiltration down the four decks of Vault 07. Each deck is a 12x9
 * tactical puzzle on the same footprint: Intake (one clockwork sentinel, the original PoC level),
 * Cold Aisles (two crossing patrols), Turret Gallery (an out-ranging turret and two keys) and the
 * Core Vault (a shielded Warden, the core, and a lockdown escape). Data caches, repair docks,
 * upgrades between decks and a final score and rank reward a clean run. Everything is
 * deterministic and verified headlessly — see the exported {@link default} `defineGameTest`.
 *
 * This module is the package entry: it re-exports the *game layer* (ADR-0006/0007, two
 * altitudes) — components, events, systems, the deck loader and the composed {@link ModePlugin} —
 * and defines the shipped scripted playthroughs.
 * @packageDocumentation
 */
export * from './components.js';
export * from './events.js';
export * from './patrol.js';
export * from './decks.js';
export * from './systems.js';
export * from './plugin.js';
export * from './playthroughs.js';
export { default } from './playthroughs.js';
