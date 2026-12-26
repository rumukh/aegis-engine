import { Mesh } from 'three';
import type { Object3D } from 'three';

/**
 * Three r169 shares one depth material between all shadow casters and does not notice when its
 * side changes, so which programs get built depends on the drawing order. Ask for each caster's own.
 */
const ownDepthProgram: Object3D['onBeforeShadow'] = (_r, _s, _c, _sc, _g, depthMaterial) => {
  depthMaterial.needsUpdate = true;
};

/**
 * Let a whole subtree draw, whatever hides it or puts it out of view. Lights stay as they are,
 * because their number is part of every program. Returns the way back.
 */
export function reveal(root: Object3D): () => void {
  const undo: (() => void)[] = [];
  const show = (node: Object3D, seen: boolean): void => {
    const { visible, frustumCulled, onBeforeShadow } = node;
    const wasSeen = seen && visible;
    undo.push(() => {
      node.visible = visible;
      node.frustumCulled = frustumCulled;
      if (node instanceof Mesh) node.onBeforeShadow = onBeforeShadow;
    });
    node.visible = wasSeen || !('isLight' in node);
    node.frustumCulled = false;
    if (node instanceof Mesh) node.onBeforeShadow = ownDepthProgram;
    for (const child of node.children) show(child, wasSeen);
  };
  show(root, true);
  return () => {
    for (const restore of undo) restore();
  };
}
