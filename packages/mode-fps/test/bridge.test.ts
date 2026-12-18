import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { ContentCode } from '@aegis/content';
import { Transform } from '@aegis/core';
import { runScene } from '@aegis/harness';
import { CapsuleBody, FpsCamera, FPS_COLLISION, fpsPlugin, raycastGrid } from '../src/index.js';

const scene = fileURLToPath(new URL('./fixtures/bridge.scene.json', import.meta.url));
const input = readFileSync(new URL('./fixtures/bridge.input', import.meta.url), 'utf8');

it('crosses one tile on the deck and underneath it in a single scripted run', async () => {
  const run = await runScene(scene, {
    plugin: fpsPlugin,
    ticks: 170,
    input,
    strictInput: true,
    captureHistory: true,
  });
  const actor = run.query({ has: [CapsuleBody, Transform] }).first()!.entity;
  function after(steps: number) {
    const world = run.at(steps - 1);
    return { ...world.get(actor, Transform)!.position, ...world.get(actor, CapsuleBody)! };
  }

  expect(after(40).velocity.y).toBeLessThan(0);
  expect(after(40).y).toBeGreaterThan(2.5);
  expect(after(42)).toMatchObject({ y: 2.5, grounded: true, velocity: { y: 0 } });
  const above = after(50);
  const below = after(150);
  for (const crossing of [above, below]) {
    expect(crossing.x).toBeCloseTo(6);
    expect(crossing.z).toBeCloseTo(4);
    expect(crossing.grounded).toBe(true);
  }
  expect(above.y).toBe(2.5);
  // The deck ends at x=7.5. Keep support until the whole footprint clears the lip.
  expect(after(68).x).toBeCloseTo(7.8);
  expect(after(68).grounded).toBe(true);
  expect(after(75).velocity.y).toBeLessThan(0);
  expect(after(100)).toMatchObject({ y: 0, grounded: true });
  expect(below.y).toBe(0);
  const bump = after(153);
  expect(bump.y + bump.height).toBeCloseTo(2.2);
  expect(bump.velocity.y).toBe(0);
  expect(bump.grounded).toBe(false);
  expect(after(170).z).toBeCloseTo(6);
  expect(after(170)).toMatchObject({ y: 0, grounded: true });

  const grid = run.world.getResource(FPS_COLLISION)!;
  const eyeHeight = run.world.get(actor, FpsCamera)!.eyeHeight;
  for (const [crossing, dy, distance] of [
    [above, -1, eyeHeight],
    [below, 1, 2.2 - eyeHeight],
  ] as const) {
    const eye = { x: crossing.x, y: crossing.y + eyeHeight, z: crossing.z };
    expect(raycastGrid(grid, eye, { x: 0, y: 0, z: 1 }, 2)).toBeUndefined();
    const hit = raycastGrid(grid, eye, { x: 0, y: dy, z: 0 }, 2);
    expect(hit?.distance).toBeCloseTo(distance);
  }
  expect(run.replay().tickHashes).toEqual(run.tickHashes);
});

it('checks span shape and ordering even when a scene supplies the collision grid directly', async () => {
  const grid = (await runScene(scene, { plugin: fpsPlugin, ticks: 0 })).world.getResource(
    FPS_COLLISION,
  )!;
  const index = grid.cells.findIndex((cell) => cell.spans !== undefined);
  const path = `resources["fps.collision"].cells[${index}].spans[0]`;
  for (const [top, location] of [
    ['high', `${path}.top`],
    [1, path],
  ] as const) {
    const cells = grid.cells.map((cell, i) =>
      i === index ? { ...cell, spans: [{ bottom: 2, top }] } : cell,
    );
    await expect(
      runScene(
        {
          aegis: 'scene/1',
          name: 'bad-span',
          mode: 'fps',
          resources: { 'fps.collision': { ...grid, cells } },
          entities: [],
        },
        { plugin: fpsPlugin, ticks: 0 },
      ),
    ).rejects.toMatchObject({
      diagnostics: [{ code: ContentCode.InvalidDeclaredValue, location: { path: location } }],
    });
  }
});
