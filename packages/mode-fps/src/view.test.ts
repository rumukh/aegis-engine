import { describe, it, expect } from 'vitest';
import { createWorld, Name, QUAT_IDENTITY, Transform } from '@aegis/core';
import type { World } from '@aegis/core';
import { FpsCamera, LookState } from './components.js';
import { FPS_COLLISION, cellAtWorld, extrudeFloorplan } from './geometry.js';
import type { FloorplanSpec } from './geometry.js';
import { FpsViewProvider } from './view.js';

/** An open floor `n × n` of `.` tiles (floor 0, ceil 4), origin at the SW corner cell. */
function openFloor(n: number): FloorplanSpec {
  return {
    width: n,
    height: n,
    tileSize: 1,
    origin: { x: 0, z: 0 },
    rows: Array.from({ length: n }, () => '.'.repeat(n)),
    legend: { '.': { solid: false, floor: 0, ceil: 4 } },
  };
}

/**
 * A camera at `(4, 0, 4)` with the given look angles, plus a named beacon entity. The beacon sits
 * one unit east of the camera and well above it, so it is in front of a camera looking up.
 */
function scene(yawDeg: number, pitchDeg: number, beacon: { x: number; y: number; z: number }) {
  const world: World = createWorld({ seed: 'view' });
  world.setResource(FPS_COLLISION, extrudeFloorplan(openFloor(9)));
  world.spawn(
    Transform({ position: { x: 4, y: 0, z: 4 }, rotation: { ...QUAT_IDENTITY } }),
    LookState({ yawDeg, pitchDeg }),
    FpsCamera(),
  );
  world.spawn(
    Name({ value: 'beacon' }),
    Transform({ position: { ...beacon }, rotation: { ...QUAT_IDENTITY } }),
  );
  const frame = new FpsViewProvider().semanticFrame(world);
  return { world, frame, beacon: frame.entities.find((e) => e.name === 'beacon') };
}

describe('FpsViewProvider.semanticFrame — camera basis', () => {
  it('puts an entity to the east on the right half of the screen at level pitch', () => {
    const { frame, beacon } = scene(0, 0, { x: 5, y: 1.6, z: 8 });
    expect(beacon).toBeDefined();
    expect(beacon!.screen.x).toBeGreaterThan(frame.viewport.width / 2);
  });

  // m14 — an invariant pin, **not** a pre-fix regression test, and deliberately labelled as such.
  //
  // The audit reported that at pitch ±90° `worldUp × forward` collapses and `normalize3` returns
  // `(0,0,0)`, projecting every entity to the dead centre of the screen. Measured on `main`, that
  // does not happen: `@aegis/core/math`'s `cos(90°)` is `+6.12e-17`, not `0`, so the cross product
  // is a *positive* speck and `normalize3` recovers `rightFromYaw` bit-for-bit. These assertions
  // therefore pass before the fix as well. They are here because the basis is one rounding sign
  // away from being mirrored (and one underflow away from collapsing) and nothing pinned the
  // property; `cameraRig` now falls back to the yaw-only right vector below the noise floor, so
  // the frame no longer depends on the sign of a 1e-17 artefact.
  it('does not mirror the frame when the camera looks straight up (pitch 90°)', () => {
    const { frame, beacon } = scene(0, 90, { x: 5, y: 10, z: 4 });
    expect(beacon).toBeDefined();
    // The beacon is one unit east; east must stay on the right, exactly as at level pitch.
    expect(beacon!.screen.x).toBeGreaterThan(frame.viewport.width / 2);
    // ...and it must have a real on-screen size, not the zero bounds of a collapsed basis.
    expect(beacon!.bounds!.width).toBeGreaterThan(0);
    expect(beacon!.bounds!.height).toBeGreaterThan(0);
  });

  it('does not mirror the frame when the camera looks straight down (pitch -90°)', () => {
    const { frame, beacon } = scene(0, -90, { x: 5, y: -10, z: 4 });
    expect(beacon).toBeDefined();
    expect(beacon!.screen.x).toBeGreaterThan(frame.viewport.width / 2);
  });

  it('keeps the pole consistent with a pitch just short of it', () => {
    const nearPole = scene(0, 89.9, { x: 5, y: 10, z: 4 });
    const atPole = scene(0, 90, { x: 5, y: 10, z: 4 });
    const centre = nearPole.frame.viewport.width / 2;
    // Both sides of the degenerate boundary must agree about which way is right.
    expect(nearPole.beacon!.screen.x > centre).toBe(atPole.beacon!.screen.x > centre);
  });
});

// m13 — also an invariant pin rather than a pre-fix regression test. `VisibleEntity.entity` is the
// branded `Entity` handle; the fps frame used to derive a raw `number` from the snapshot and force
// it into the frozen contract with `as unknown as`. Numerically the two agree, so no runtime
// assertion can separate them — the defect was that the compiler had *refused* the conversion and
// the author overrode it. The frame now carries the handle straight off the query view, and these
// assertions pin the property the cast was papering over: what the frame reports is a handle the
// world will accept back.
describe('FpsViewProvider.semanticFrame — entity handles', () => {
  it('reports handles the world resolves back to the same entity', () => {
    const { world, beacon } = scene(0, 0, { x: 5, y: 1.6, z: 8 });
    expect(beacon).toBeDefined();
    expect(world.isAlive(beacon!.entity)).toBe(true);
    expect(world.get(beacon!.entity, Name)?.value).toBe('beacon');
  });

  it('omits the camera entity itself (first person sees no self)', () => {
    const { frame } = scene(0, 0, { x: 5, y: 1.6, z: 8 });
    expect(frame.entities.every((e) => e.name === 'beacon')).toBe(true);
  });
});

describe('FpsViewProvider semantic focus', () => {
  it('uses the opted-in point for framing, depth order and ASCII without moving the root', () => {
    const root = { x: 4, y: 0, z: 5 };
    const { world, beacon } = scene(0, 0, root);
    expect(beacon).toBeUndefined();
    world.spawn(Name({ value: 'other' }), Transform({ position: { x: 5, y: 1.6, z: 5.5 } }));
    const before = world.hash();
    const stock = new FpsViewProvider().semanticFrame(world);
    const point = { x: 4, y: 1.6, z: 6 };
    const provider = new FpsViewProvider((view) =>
      view.get(Name).value === 'beacon' ? { point } : undefined,
    );
    const frame = provider.semanticFrame(world);
    expect(frame.entities).toEqual([
      stock.entities[0],
      expect.objectContaining({
        name: 'beacon',
        world: root,
        focusPoint: point,
        depth: 2,
        screen: { x: 160, y: 90 },
      }),
    ]);
    expect(frame.entities[1]!.focusPoint).not.toBe(point);
    expect(provider.asciiView(world)?.rows.join('')).toContain('B');
    expect(provider.semanticFrame(world)).toEqual(frame);
    expect(world.hash()).toBe(before);
  });

  it('tests the grid ray to the focus, clearing a low wall but not a full-height one', () => {
    const { world } = scene(0, 0, { x: 4, y: 0, z: 8 });
    const wall = cellAtWorld(world.getResource(FPS_COLLISION)!, 4, 6);
    wall.solid = true;
    wall.ceil = 1.2;
    const provider = new FpsViewProvider(() => ({ point: { x: 4, y: 1.6, z: 8 } }));
    expect(new FpsViewProvider().semanticFrame(world).entities[0]?.occluded).toBe(true);
    expect(provider.semanticFrame(world).entities[0]).toMatchObject({
      occluded: false,
      visibleFraction: 1,
    });
    wall.ceil = 4;
    expect(provider.semanticFrame(world).entities[0]).toMatchObject({
      occluded: true,
      visibleFraction: 0,
    });
    expect(provider.asciiView(world)?.rows.join('')).not.toContain('B');
  });

  it('keeps a clipped explicit rectangle, not an offscreen point or inferred size', () => {
    const point = { x: 5.5, y: 1.6, z: 5 };
    const { world, beacon } = scene(0, 0, point);
    expect(beacon).toBeUndefined();
    expect(new FpsViewProvider(() => ({ point })).semanticFrame(world).entities).toEqual([]);
    const sized = (width: number) =>
      new FpsViewProvider(() => ({ point, size: { width, height: 1 } })).semanticFrame(world);
    const frame = sized(0.5);
    const row = frame.entities[0]!;
    expect(row.screen.x).toBeGreaterThan(frame.viewport.width);
    expect(row.screen.x - row.bounds!.width / 2).toBeLessThan(frame.viewport.width);
    expect(row.bounds!.height).toBeCloseTo(2 * row.bounds!.width);
    expect(row.visibleFraction).toBeGreaterThan(0);
    expect(row.visibleFraction).toBeLessThan(0.5);
    expect(sized(0.1).entities).toEqual([]);
  });

  it('reports the visible upper third when a low wall hides the centre of a bounded subject', () => {
    const point = { x: 4, y: 1.6, z: 8 };
    const { world } = scene(0, 0, point);
    const wall = cellAtWorld(world.getResource(FPS_COLLISION)!, 4, 6);
    wall.solid = true;
    wall.ceil = 1.6;
    const provider = new FpsViewProvider(() => ({ point, size: { width: 1, height: 1.8 } }));
    const row = () => provider.semanticFrame(world).entities[0];
    expect(new FpsViewProvider().semanticFrame(world).entities[0]?.occluded).toBe(true);
    expect(row()).toMatchObject({ occluded: false, visibleFraction: 1 / 3 });
    wall.ceil = 4;
    expect(row()).toMatchObject({ occluded: true, visibleFraction: 0 });
    wall.solid = false;
    expect(row()).toMatchObject({ occluded: false, visibleFraction: 1 });
  });

  it.each([3, 4.05])('does not promote a focus behind the near plane at z=%s', (z) => {
    const { world, beacon } = scene(0, 0, { x: 4, y: 1.6, z: 8 });
    expect(beacon).toBeDefined();
    const point = { x: 4, y: 1.6, z };
    const provider = new FpsViewProvider(() => ({ point, size: { width: 5, height: 5 } }));
    expect(provider.semanticFrame(world).entities).toEqual([]);
    expect(provider.semanticFrame(world, { includeOffscreen: true }).entities[0]).toMatchObject({
      focusPoint: point,
      depth: z - 4,
      bounds: { width: 0, height: 0 },
    });
  });

  it('rejects invalid focus data rather than silently culling the subject', () => {
    const point = { x: 4, y: 1.6, z: 8 };
    const { world } = scene(0, 0, point);
    const badPoint = new FpsViewProvider(() => ({ point: { ...point, y: NaN } }));
    const badSize = new FpsViewProvider(() => ({ point, size: { width: 0, height: 1 } }));
    expect(() => badPoint.semanticFrame(world)).toThrow(/focus point.*finite/);
    expect(() => badSize.semanticFrame(world)).toThrow(/focus size.*positive/);
  });
});
