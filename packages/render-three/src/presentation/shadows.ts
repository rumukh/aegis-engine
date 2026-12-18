import { Mesh } from 'three';
import type { LightShadow, Material, Object3D } from 'three';

export function resizeShadowMap(shadow: LightShadow, size: number): void {
  if (shadow.mapSize.x === size && shadow.mapSize.y === size) return;
  shadow.map?.dispose();
  shadow.map = null;
  shadow.mapSize.set(size, size);
  shadow.needsUpdate = true;
}

// A missing hint means "use the pipeline default", not an explicit opt-out.
const excludedCasters = new WeakSet<Mesh>();

export function setModelShadowHint(mesh: Mesh, hint: boolean | undefined): void {
  if (hint === false) excludedCasters.add(mesh);
  else excludedCasters.delete(mesh);
  mesh.castShadow = hint === true;
}

function casts(material: Material): boolean {
  return !material.transparent || material.alphaTest > 0;
}

/** Resolve after appearance sync, including material swaps on a previously seen mesh. */
export function applyCinematicShadow(node: Object3D): void {
  if (!(node instanceof Mesh)) return;
  node.castShadow =
    !excludedCasters.has(node) &&
    (Array.isArray(node.material) ? node.material.every(casts) : casts(node.material));
  node.receiveShadow = true;
}
