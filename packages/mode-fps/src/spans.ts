import { DiagnosticError } from '@aegis/core';
import { ContentCode, diagnostic } from '@aegis/content';
import type { FloorplanTileKind } from './geometry.js';

/** Bound the extra work per cell for both capsule probes and ray traversal. */
const MAX_SPANS = 4;

export const spanFields = {
  spans: { array: { fields: { bottom: 'number', top: 'number' } } },
} as const;

/** Cross-field constraints not expressible in the resource's structural schema. */
export function assertValidSpans(tile: FloorplanTileKind, path: string): void {
  const { spans } = tile;
  if (spans === undefined) return;
  function fail(at: string, reason: string, fix: string): never {
    throw new DiagnosticError([
      diagnostic(ContentCode.InvalidDeclaredValue, `${reason} at ${at}.`, {
        location: { path: at },
        fix,
      }),
    ]);
  }
  if (!Array.isArray(spans) || spans.length > MAX_SPANS) {
    fail(
      path,
      `Expected an array of at most ${MAX_SPANS} spans`,
      'Remove excess spans or omit the field.',
    );
  }
  if (spans.length && (tile.solid || tile.door)) {
    fail(path, 'A wall or door cannot also have spans', 'Place spans on an open, non-door tile.');
  }
  let lower = tile.floor;
  for (const [i, span] of spans.entries()) {
    if (
      !Number.isFinite(lower) ||
      !Number.isFinite(tile.ceil) ||
      !Number.isFinite(span?.bottom) ||
      !Number.isFinite(span?.top) ||
      !(lower < span.bottom && span.bottom < span.top && span.top < tile.ceil)
    ) {
      fail(
        `${path}[${i}]`,
        'Invalid or overlapping solid interval',
        'Use finite heights with floor < bottom < top < ceil, ordered from low to high with a gap between spans.',
      );
    }
    lower = span.top;
  }
}
