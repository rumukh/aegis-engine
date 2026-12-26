/**
 * The first-person render adapter: a perspective view from the player's eye.
 *
 * Draws, all read straight from world state:
 * - the extruded `FPS_COLLISION` floorplan — every solid cell as a column from its `floor` to its
 *   `ceil`, so per-tile heights show up as real geometry; door cells in orange (the blast door
 *   simply stops being drawn the tick the game flips `solid` to `false`); walkable cells get a
 *   ground slab at their own floor height, which is what makes the coolant pit read as a hole you
 *   can fall into, and a dim ceiling slab overhead;
 * - shootable `HitBox` entities — the security grunt in hostile red, the wall panel in switch
 *   yellow — sized and offset exactly as the hitscan resolves them, so what you aim at is what
 *   you hit;
 * - `Trigger` volumes: the exit in cyan, the coolant hazard in red, both translucent.
 *
 * The camera is the mode's `FpsCamera` rig at `Transform.position + eyeHeight`, oriented by
 * `LookState` through the mode's own `forwardFromLook`. It shares the semantic camera's forward
 * direction but not its horizontal screen axis (see `SCREEN_HANDEDNESS`).
 * @packageDocumentation
 */
import {
  AmbientLight,
  Group,
  HemisphereLight,
  PerspectiveCamera,
  PointLight,
  Scene,
  Vector3,
} from 'three';
import type { Mesh } from 'three';
import { Transform } from '@aegis/core';
import type { GameMode, Vec3 as WorldPoint, World } from '@aegis/core';
import { Health, Model, Sprite, Trigger } from '@aegis/content';
import type { TriggerData } from '@aegis/content';
import type { ScreenPos, Viewport } from '@aegis/harness';
import {
  FPS_COLLISION,
  CapsuleBody,
  FpsCamera,
  HitBox,
  LookState,
  cellCenterWorld,
  forwardFromLook,
  raycastGrid,
} from '@aegis/mode-fps';
import type { CollisionGrid } from '@aegis/mode-fps';
import { BaseAdapter, ObjectPool, aspectOf, createModeScene } from '../adapter.js';
import type { RenderAdapterOptions } from '../adapter.js';
import { resolveAppearance } from '../appearance.js';
import type { VisualRole } from '../appearance.js';
import { Primitives } from '../primitives.js';
import { ForegroundScene } from '../render.js';
import type { PresentationFrame } from '../presentation/runtime.js';
import type { Vec3 } from '../presentation/schema.js';
import { checkLightBudget } from '../presentation/runtime-lights.js';

/** Thickness of the ground slab under a walkable cell, world units. */
const GROUND_THICKNESS = 0.5;
/** Thickness of the ceiling slab over a walkable cell, world units. */
const CEILING_THICKNESS = 0.2;
/** Field of view used when a scene authored no `FpsCamera`. */
const FALLBACK_FOV = 75;

/** The visual role of a trigger volume, by its authored `kind`. */
function triggerRole(kind: string): VisualRole {
  if (kind === 'hazard') return 'hazard';
  if (kind === 'switch') return 'switch';
  return 'goal';
}

/** The perspective first-person adapter for `@aegis/mode-fps`. */
export class FpsAdapter extends BaseAdapter {
  readonly mode: GameMode = 'fps';
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly foreground: ForegroundScene | undefined;

  readonly #cameraObjects: readonly string[];
  readonly #primitives = new Primitives();
  readonly #level = new Group();
  readonly #entities = new Group();
  readonly #cells: ObjectPool;
  readonly #deferHiddenLevel: boolean;
  #grid: CollisionGrid | undefined;
  readonly #pool: ObjectPool;
  readonly #eyeLight = new PointLight(0xffe9c8, 3.2, 22, 1.4);

  constructor(options: RenderAdapterOptions = {}) {
    super();
    this.scene = createModeScene('fps', options.background);
    this.#level.name = 'level';
    this.#entities.name = 'entities';
    this.scene.add(this.#level, this.#entities);
    this.#cells = new ObjectPool(this.#level);
    this.#deferHiddenLevel = options.deferHiddenLevel === true;
    this.#pool = new ObjectPool(this.#entities);
    this.camera = new PerspectiveCamera(FALLBACK_FOV, options.aspect ?? 16 / 9, 0.1, 1000);
    this.camera.name = 'camera';
    this.configurePresentation(options);
    this.presentation?.bindLevel(this.#level);
    this.#cameraObjects =
      options.presentation?.manifest.objects
        ?.filter((object) => object.anchor === 'camera')
        .map((object) => object.id) ?? [];
    if (this.#cameraObjects.length > 0) {
      this.foreground = new ForegroundScene(this.camera);
      this.presentation?.setCameraEffectsParent(this.foreground.scene);
    }
  }

  mount(world: World): void {
    this.prepareMount();
    this.#cells.clear();
    this.#pool.clear();
    if (this.defaultLighting) {
      const ambient = new AmbientLight(0xffffff, 0.85);
      ambient.name = 'light:ambient';
      const sky = new HemisphereLight(0x9fb6ff, 0x1b2030, 0.7);
      sky.name = 'light:hemisphere';
      this.#eyeLight.name = 'light:eye';
      this.scene.add(ambient, sky, this.#eyeLight);
    }
    this.sync(world);
  }

  sync(world: World): void {
    this.presentation?.beginSync();
    this.#syncLevel(world);
    this.#pool.begin();
    this.#syncHitBoxes(world);
    this.#syncTriggers(world);
    this.#pool.sweep();
    if (syncFpsCamera(world, this.camera)) this.#eyeLight.position.copy(this.camera.position);
    this.#syncOtherAnchors(world);
    this.finishPresentationSync(world);
    if (this.foreground !== undefined) {
      for (const id of this.#cameraObjects) {
        const object = this.presentation?.object(id);
        if (object !== undefined && object.root.parent !== this.foreground.scene)
          this.foreground.scene.add(object.root);
      }
      this.foreground.syncLighting(this.scene);
      checkLightBudget(this.foreground.scene);
    }
  }

  override present(frame: PresentationFrame): void {
    super.present(frame);
    this.foreground?.syncLighting(this.scene);
  }

  audioOccluded([x, y, z]: Vec3): boolean {
    if (this.#grid === undefined)
      throw new Error('[aegis:audio] FPS occlusion requires a mounted collision grid.');
    const eye = this.camera.position;
    const dir = { x: x - eye.x, y: y - eye.y, z: z - eye.z };
    // With the unnormalized displacement as direction, t=1 is the emitter itself.
    return raycastGrid(this.#grid, eye, dir, 1 - 1e-6) !== undefined;
  }

  resize(width: number, height: number): void {
    this.camera.aspect = aspectOf(width, height);
    this.camera.updateProjectionMatrix();
  }

  override dispose(): void {
    if (this.disposed) return;
    this.#grid = undefined;
    this.#cells.clear();
    this.#pool.clear();
    this.#primitives.dispose();
    super.dispose();
    this.foreground?.dispose();
  }

  /**
   * Reconcile the extruded floorplan every frame. Cell `solid` flags are live simulation state
   * (the blast door opens by flipping one), so this is a read of the world, not a one-off bake.
   */
  #syncLevel(world: World): void {
    const grid = world.getResource(FPS_COLLISION);
    this.#grid = grid;
    if (this.#deferHiddenLevel && !this.#level.visible) {
      if (this.#cells.size > 0) this.#cells.clear();
      return;
    }
    this.#cells.begin();
    if (grid !== undefined && grid.width > 0) {
      for (let row = 0; row < grid.height; row++) {
        for (let col = 0; col < grid.width; col++) {
          this.#syncCell(grid, col, row);
        }
      }
    }
    this.#cells.sweep();
  }

  /** One floorplan cell: a solid column, or a ground slab plus a ceiling slab. */
  #syncCell(grid: CollisionGrid, col: number, row: number): void {
    const cell = grid.cells[row * grid.width + col];
    if (cell === undefined) return;
    const centre = cellCenterWorld(grid, col, row);
    const size = grid.tileSize;

    if (cell.solid) {
      const height = Math.max(cell.ceil - cell.floor, 0.1);
      const role: VisualRole = cell.door ? 'door' : 'wall';
      const wall = this.#cells.claim(`wall:${col}:${row}`, () =>
        this.#primitives.boxMesh(resolveAppearance({ role })),
      ) as Mesh;
      wall.scale.set(size, height, size);
      wall.position.set(centre.x, cell.floor + height / 2, centre.z);
      const material = this.#primitives.roleMaterial(role);
      wall.material = this.presentation?.surface(role, material) ?? material;
      return;
    }

    const role: VisualRole = cell.hazard ? 'pit' : 'floor';
    const ground = this.#cells.claim(`ground:${col}:${row}`, () =>
      this.#primitives.boxMesh(resolveAppearance({ role })),
    ) as Mesh;
    ground.scale.set(size, GROUND_THICKNESS, size);
    ground.position.set(centre.x, cell.floor - GROUND_THICKNESS / 2, centre.z);
    const groundMaterial = this.#primitives.roleMaterial(role);
    ground.material = this.presentation?.surface(role, groundMaterial) ?? groundMaterial;

    cell.spans?.forEach(({ bottom, top }, index) => {
      const slab = this.#cells.claim<Mesh>(`span:${col}:${row}:${index}`, () =>
        this.#primitives.boxMesh(resolveAppearance({ role: 'floor' })),
      );
      slab.scale.set(size, top - bottom, size);
      slab.position.set(centre.x, (bottom + top) / 2, centre.z);
      const material = this.#primitives.roleMaterial('floor');
      slab.material = this.presentation?.surface('floor', material) ?? material;
    });

    const ceiling = this.#cells.claim(`ceiling:${col}:${row}`, () =>
      this.#primitives.boxMesh(resolveAppearance({ role: 'ceiling' })),
    ) as Mesh;
    ceiling.scale.set(size, CEILING_THICKNESS, size);
    ceiling.position.set(centre.x, cell.ceil + CEILING_THICKNESS / 2, centre.z);
    ceiling.material = this.presentation?.surface('ceiling', ceiling.material) ?? ceiling.material;
  }

  /** Everything you can shoot, drawn exactly where the hitscan resolves it. */
  #syncHitBoxes(world: World): void {
    for (const view of world.query({ has: [HitBox, Transform] }).views()) {
      const box = view.get(HitBox);
      const transform = view.get(Transform);
      const position = transform.position;
      const role: VisualRole = view.has(Health) ? 'enemy' : 'switch';
      const mesh = this.#pool.claim(`hitbox:${view.entity}`, () =>
        this.#primitives.boxMesh(resolveAppearance({ role, model: view.tryGet(Model) })),
      ) as Mesh;
      mesh.scale.set(box.half.x * 2, box.half.y * 2, box.half.z * 2);
      mesh.position.set(
        position.x + box.offset.x,
        position.y + box.offset.y,
        position.z + box.offset.z,
      );
      // A dead grunt keeps its hit box; the corpse should stop looking like a live threat.
      const health = view.tryGet(Health);
      const dead = health !== undefined && health.current <= 0;
      const appearance = resolveAppearance({
        role: dead ? 'dead' : role,
        sprite: view.tryGet(Sprite),
        model: view.tryGet(Model),
      });
      mesh.material = this.#primitives.material(appearance);
      mesh.visible = appearance.visible;
      mesh.renderOrder = view.tryGet(Sprite)?.z ?? 0;
      const body = view.tryGet(CapsuleBody);
      const state = dead
        ? 'dead'
        : body !== undefined && !body.grounded && body.velocity.y > 0
          ? 'rise'
          : body !== undefined && !body.grounded && body.velocity.y < 0
            ? 'fall'
            : body !== undefined && Math.abs(body.velocity.x) + Math.abs(body.velocity.z) > 0.001
              ? 'move'
              : 'idle';
      this.presentation?.bindEntity(world, view.entity, {
        key: `hitbox:${view.entity}`,
        role,
        origin: position,
        bounds: { center: mesh.position, size: mesh.scale },
        orientation: transform.rotation,
        scale: transform.scale,
        legacy: [mesh],
        state,
      });
    }
  }

  /** Goal and hazard volumes, translucent so the level reads through them. */
  #syncTriggers(world: World): void {
    for (const view of world.query({ has: [Trigger, Transform] }).views()) {
      const trigger = view.get(Trigger) as TriggerData;
      const transform = view.get(Transform);
      const position = transform.position;
      const role = triggerRole(trigger.kind);
      const mesh = this.#pool.claim(`trigger:${view.entity}`, () =>
        this.#primitives.boxMesh(resolveAppearance({ role, opacity: 0.28 }), 'flat'),
      ) as Mesh;
      const half =
        trigger.shape === 'sphere'
          ? { x: trigger.radius, y: trigger.radius, z: trigger.radius }
          : trigger.half;
      mesh.scale.set(half.x * 2, half.y * 2, half.z * 2);
      mesh.position.set(position.x, position.y, position.z);
      const appearance = resolveAppearance({
        role,
        sprite: view.tryGet(Sprite),
        model: view.tryGet(Model),
        opacity: 0.28,
      });
      mesh.material = this.#primitives.material(appearance, 'flat');
      mesh.visible = appearance.visible;
      mesh.renderOrder = view.tryGet(Sprite)?.z ?? 0;
      this.presentation?.bindEntity(world, view.entity, {
        key: `trigger:${view.entity}`,
        role,
        origin: position,
        bounds: { center: mesh.position, size: mesh.scale },
        orientation: transform.rotation,
        scale: transform.scale,
        legacy: [mesh],
        trigger: true,
      });
    }
  }

  /** The eye-bearing player has no shootable HitBox, but remains a valid authored anchor. */
  #syncOtherAnchors(world: World): void {
    if (this.presentation === undefined) return;
    for (const view of world.query({ has: [FpsCamera, Transform], none: [HitBox] }).views()) {
      const transform = view.get(Transform);
      const body = view.tryGet(CapsuleBody);
      const height = body?.height ?? 1.8;
      const width = (body?.radius ?? 0.4) * 2;
      const velocity = body?.velocity;
      const state =
        (view.tryGet(Health)?.current ?? 1) <= 0
          ? 'dead'
          : body?.grounded === false && (velocity?.y ?? 0) > 0
            ? 'rise'
            : body?.grounded === false && (velocity?.y ?? 0) < 0
              ? 'fall'
              : Math.abs(velocity?.x ?? 0) + Math.abs(velocity?.z ?? 0) > 0.001
                ? 'move'
                : 'idle';
      this.presentation.bindEntity(world, view.entity, {
        key: `entity:${view.entity}`,
        role: 'player',
        origin: transform.position,
        bounds: {
          center: { ...transform.position, y: transform.position.y + height / 2 },
          size: { x: width, y: height, z: width },
        },
        orientation: transform.rotation,
        scale: transform.scale,
        state,
      });
    }
  }
}

/** Aim both the live and headless render cameras from the same rig. */
export function syncFpsCamera(world: Pick<World, 'query'>, camera: PerspectiveCamera): boolean {
  const rig = world.query({ has: [FpsCamera, Transform, LookState] }).first();
  if (rig === undefined) return false;
  const config = rig.get(FpsCamera);
  const look = rig.get(LookState);
  const position = rig.get(Transform).position;
  const forward = forwardFromLook(look.yawDeg, look.pitchDeg);
  const eyeY = position.y + config.eyeHeight;

  camera.fov = config.fovDegrees > 0 ? config.fovDegrees : FALLBACK_FOV;
  camera.near = config.near;
  camera.far = config.far;
  camera.position.set(position.x, eyeY, position.z);
  camera.up.set(0, 1, 0);
  camera.lookAt(position.x + forward.x, eyeY + forward.y, position.z + forward.z);
  camera.updateProjectionMatrix();
  // `lookAt` writes the quaternion, but projection needs the inverse world matrix before a render.
  camera.updateMatrixWorld(true);
  return true;
}

/**
 * Project one world point through the FPS render camera without building a scene or drawing pixels.
 * Returns null without a rig or outside its depth range; x/y may lie beyond the viewport edges.
 */
export function projectFpsPoint(
  world: World,
  point: WorldPoint,
  { width, height }: Viewport,
): ScreenPos | null {
  const camera = new PerspectiveCamera(FALLBACK_FOV, aspectOf(width, height));
  if (!syncFpsCamera(world, camera)) return null;
  const ndc = new Vector3(point.x, point.y, point.z).project(camera);
  if (!Number.isFinite(ndc.z) || ndc.z < -1 || ndc.z > 1) return null;
  return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
}

/** Create the first-person adapter. */
export function createFpsAdapter(options?: RenderAdapterOptions): FpsAdapter {
  return new FpsAdapter(options);
}
