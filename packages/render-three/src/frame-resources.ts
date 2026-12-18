import type { WorldSnapshot } from '@aegis/core';
import { validResourceVersion } from './protocol.js';
import type { FrameResourcePatch, FrameWireResponse } from './protocol.js';

type Resources = WorldSnapshot['resources'];

/** Private to the page. World.restore copies this tree; the drawable mirror is never a base. */
export interface FrameResourceBase {
  generation: number;
  version: string;
  resources: Resources;
}

export const MAX_RESOURCE_EDITS = 64;

function invalid(reason: string): never {
  throw new Error(`[aegis] Invalid frame resource delta: ${reason}. Requesting a full snapshot.`);
}

export function applyResourcePatch(resources: Resources, patch: FrameResourcePatch): Resources {
  if (
    typeof patch.resource !== 'string' ||
    typeof patch.field !== 'string' ||
    !Object.hasOwn(resources, patch.resource) ||
    !Array.isArray(patch.entries) ||
    patch.entries.length === 0 ||
    patch.entries.length > MAX_RESOURCE_EDITS
  )
    invalid('invalid resource or replacement list');
  const resource = resources[patch.resource];
  if (
    resource === null ||
    typeof resource !== 'object' ||
    Array.isArray(resource) ||
    !Object.hasOwn(resource, patch.field)
  )
    invalid(`missing array field on ${patch.resource}`);
  const values = (resource as Record<string, unknown>)[patch.field];
  if (!Array.isArray(values)) invalid(`${patch.resource}.${patch.field} is not an array`);
  const updated: unknown[] = values.slice();
  let previous = -1;
  for (const entry of patch.entries) {
    if (
      !Array.isArray(entry) ||
      entry.length !== 2 ||
      !Number.isSafeInteger(entry[0]) ||
      entry[0] <= previous ||
      entry[0] >= updated.length
    )
      invalid('expected ordered, distinct, in-range array replacements');
    previous = entry[0];
    updated[previous] = entry[1];
  }
  return { ...resources, [patch.resource]: { ...resource, [patch.field]: updated } };
}

/** Check the reply before applying either its snapshot or its input/presentation feedback. */
export function frameSnapshot(
  frame: FrameWireResponse,
  base: FrameResourceBase | undefined,
  requestSequence: number | undefined,
): WorldSnapshot {
  const delta = 'snapshotDelta' in frame;
  if (!delta && frame.resourceVersion === undefined) return frame.snapshot;
  if (
    !validResourceVersion(frame.resourceVersion) ||
    frame.generation === undefined ||
    !Number.isSafeInteger(frame.generation) ||
    frame.generation < 0 ||
    requestSequence === undefined ||
    frame.inputStatus?.lastSeq !== requestSequence ||
    frame.inputStatus.reason === 'stale'
  )
    invalid('wrong version, generation or request sequence');
  if (!delta) {
    if (frame.snapshot?.tick !== frame.tick || 'resourcePatch' in frame)
      invalid('inconsistent keyframe');
    return frame.snapshot;
  }
  if (
    'snapshot' in frame ||
    frame.snapshotDelta?.tick !== frame.tick ||
    'resources' in frame.snapshotDelta ||
    base === undefined ||
    frame.generation !== base.generation
  )
    invalid('missing base or inconsistent snapshot');
  const patch = frame.resourcePatch;
  if (patch === undefined) {
    if (base.version !== frame.resourceVersion) invalid('unacknowledged resource version');
    return { ...frame.snapshotDelta, resources: base.resources };
  }
  if (patch?.base !== base.version || base.version === frame.resourceVersion)
    invalid('wrong patch base or target version');
  return { ...frame.snapshotDelta, resources: applyResourcePatch(base.resources, patch) };
}
