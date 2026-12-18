import { randomUUID } from 'node:crypto';
import type { WorldSnapshot } from '@aegis/core';
import type { FrameClientState } from './frame-clients.js';
import { applyResourcePatch, MAX_RESOURCE_EDITS } from './frame-resources.js';
import type { FrameResourcePatch, FrameResponse, FrameWireResponse } from './protocol.js';

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Only on a change: try a sparse array edit, then prove it reproduces *all* current resources. */
function sparsePatch(
  previous: NonNullable<FrameClientState['resourceFrame']>,
  resources: WorldSnapshot['resources'],
  text: string,
): FrameResourcePatch | undefined {
  const before = JSON.parse(previous.text) as WorldSnapshot['resources'];
  for (const [resource, next] of Object.entries(resources)) {
    const prior = before[resource];
    if (!record(prior) || !record(next)) continue;
    for (const [field, values] of Object.entries(next)) {
      const old = prior[field];
      if (!Array.isArray(old) || !Array.isArray(values) || old.length !== values.length) continue;
      const entries: [number, unknown][] = [];
      for (let i = 0; i < values.length; i++) {
        if (old[i] === values[i] || JSON.stringify(old[i]) === JSON.stringify(values[i])) continue;
        if (entries.length === MAX_RESOURCE_EDITS) return undefined;
        entries.push([i, values[i]]);
      }
      if (entries.length === 0) continue;
      const patch = { base: previous.version, resource, field, entries };
      if (JSON.stringify(patch).length >= text.length) return undefined;
      return JSON.stringify(applyResourcePatch(before, patch)) === text ? patch : undefined;
    }
  }
  return undefined;
}

/** The session still takes a checked snapshot on every poll, even twice at the same tick. */
export function encodeFrame(
  frame: FrameResponse,
  client: FrameClientState,
  base: string | null,
): FrameWireResponse {
  if (frame.inputStatus?.reason === 'stale') return frame;
  const { snapshot, ...feedback } = frame;
  const { resources, ...snapshotDelta } = snapshot;
  const text = JSON.stringify(resources);
  // No saving if the two opaque tokens on the request and reply cost more than the data.
  if (text.length < 128) {
    client.resourceFrame = undefined;
    return frame;
  }
  const previous = client.resourceFrame;
  const unchanged = previous?.text === text;
  const current = unchanged ? previous : { version: randomUUID(), text };
  client.resourceFrame = current;
  const resourceVersion = current.version;
  if (previous?.version === base && frame.inputStatus?.reason !== 'generation') {
    if (unchanged) return { ...feedback, resourceVersion, snapshotDelta };
    const resourcePatch = sparsePatch(previous, resources, text);
    if (resourcePatch !== undefined)
      return { ...feedback, resourceVersion, snapshotDelta, resourcePatch };
  }
  return { ...frame, resourceVersion };
}
