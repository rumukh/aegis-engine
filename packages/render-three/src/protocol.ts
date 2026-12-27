/**
 * The dev server's wire protocol, shared by the Node process and the page.
 *
 * The browser never receives simulation *objects* — only plain JSON. Named pages can negotiate
 * resource deltas; the page reconstructs a full `WorldSnapshot` before rebuilding a `World` to
 * render. The renderer therefore holds a different world from the simulation and could not
 * write to it even if it tried; non-interference is structural here, not a convention.
 * @packageDocumentation
 */
import type { StateHash, WorldSnapshot } from '@aegis/core';
import type { InputPacket } from './live-input.js';
import type { ModeBindings } from './bindings.js';
import type { GraphicsLoader } from './graphics.js';
import type { ResolvedPresentation } from './presentation/schema.js';
import type { FrameClient, FrameInputStatus } from './frame-clients.js';

/** POST body sent once per displayed frame. */
export interface FrameRequest {
  /** The human's input since the previous frame. */
  input: InputPacket;
  /** One browser page's ordered input stream and explicit fresh-intent ownership claim. */
  client?: FrameClient;
  /** Last hydrated presentation generation; null requests initial history. Omit for legacy clients. */
  presentationGeneration?: number | null;
}

/** One event the simulation emitted, flattened for the HUD feed. */
export interface EventLine {
  /** Event type, e.g. `"switch.activated"`. */
  type: string;
  /** Tick it was emitted on. */
  tick: number;
  /** Immutable simulation payload, sent only for presentation-enabled games. */
  data?: unknown;
  /** Original index in this generation's immutable event history. */
  sequence?: number;
}

/** Hydration requires a complete ordered prefix, not a drained or future event suffix. */
export function assertEventHistory(events: readonly EventLine[], tick: number): void {
  if (!Array.isArray(events) || !Number.isSafeInteger(tick) || tick < 0)
    throw new Error(
      '[aegis] Presentation history requires an event array and a valid snapshot tick.',
    );
  let previousTick = 0;
  for (const [index, event] of events.entries()) {
    if (
      event === null ||
      typeof event !== 'object' ||
      typeof event.type !== 'string' ||
      event.sequence !== index ||
      !Number.isSafeInteger(event.tick) ||
      event.tick < previousTick ||
      event.tick > tick
    )
      throw new Error(
        `[aegis] Invalid presentation history at event ${index}: expected an ordered sequence prefix within snapshot tick ${tick}.`,
      );
    previousTick = event.tick;
  }
}

/** The world as the page should draw it. */
export interface FrameResponse {
  /** The tick the snapshot represents. */
  tick: number;
  /** How many fixed steps ran for this frame. */
  steps: number;
  /** Whether the session is paused. */
  paused: boolean;
  /** Live-host input ownership/ordering feedback; absent on legacy responses. */
  inputStatus?: FrameInputStatus;
  /**
   * Deterministic digest of the state in `snapshot`, when the endpoint computes one.
   *
   * `POST /frame` deliberately leaves this **undefined**. Hashing a world walks every component
   * of every entity *and every resource*, and the fps PoC carries a 17.5 KB extruded floorplan as
   * a resource: measured, `world.hash()` costs 11.3ms there (platformer 5.3ms, iso 1.9ms) against
   * 0.55ms to snapshot it and 0.14ms to serialise it. Computing it once per displayed frame put a
   * hard ceiling of ~26 exchanges per second on the fps game — for a value the page never read.
   * The low-frequency `GET /state` and `POST /control` responses still carry it, which is where
   * anything that wants to check the snapshot is lossless should look.
   */
  hash?: StateHash;
  /** The full world state as plain JSON. */
  snapshot: WorldSnapshot;
  /** Events emitted since the previous frame response. */
  events: readonly EventLine[];
  /** Render-only restart generation, present for named clients or configured presentation. */
  generation?: number;
  /** Full sequenced history captured atomically with this snapshot, only on a hydration request. */
  eventHistory?: readonly EventLine[];
  /** Opaque version of the resources in this page's negotiated frame, never an input receipt. */
  resourceVersion?: string;
}

export function validResourceVersion(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

/** Complete replacements in one same-length array field, never writes into a live world. */
export interface FrameResourcePatch {
  base: string;
  resource: string;
  field: string;
  entries: readonly (readonly [index: number, value: unknown])[];
}

/** Only a named POST /frame with an acknowledged resourceBase can receive a delta. */
export interface FrameDelta extends Omit<FrameResponse, 'snapshot'> {
  snapshotDelta: Omit<WorldSnapshot, 'resources'>;
  /** Without a patch this must equal the acknowledged base. */
  resourceVersion: string;
  resourcePatch?: FrameResourcePatch;
}

export type FrameWireResponse = FrameResponse | FrameDelta;

/** Session commands that are not gameplay input. */
export type ControlCommand = 'pause' | 'resume' | 'toggle' | 'step' | 'restart';

/** POST body for a session control. */
export interface ControlRequest {
  /** What to do. */
  command: ControlCommand;
  /** For `step`: how many fixed ticks to advance. Defaults to `1`. */
  ticks?: number;
}

/** The full recorded event log of a session — read-only, and does not disturb the frame cursor. */
export interface EventLog {
  /** The tick the session has reached. */
  tick: number;
  /** Every event emitted since the session started (or since the last restart). */
  events: readonly EventLine[];
  /** Matches frame responses when presentation is configured. */
  generation?: number;
}

/** Everything the page needs to boot, embedded in the served HTML. */
export interface BootConfig {
  /** URL slug of the game. */
  gameId: string;
  /** The mode whose adapter draws it. */
  mode: 'platformer' | 'iso' | 'fps';
  /** Display title. */
  title: string;
  /** What winning looks like. */
  objective: string;
  /** Page-relative API prefix, e.g. `"../../api/iso"`. */
  api: string;
  /** Game-authored controls; defaults to the mode's bindings. */
  bindings?: ModeBindings;
  /** Fixed ticks per second. Defaults to `60`. */
  tickRate?: number;
  /** Build all shaders behind the loading cover. Default true; false shows what that saves. */
  prepareShaders?: boolean;
  /** Lower the quality when pictures come too slowly, until the player chooses one. Default false. */
  automaticQuality?: boolean;
  /** Local asset URLs and manifest only; never the host's filesystem directory. */
  presentation?: ResolvedPresentation;
  /** Supplied by the page entry, never serialized in a frame. */
  loadGraphics?: GraphicsLoader;
}
