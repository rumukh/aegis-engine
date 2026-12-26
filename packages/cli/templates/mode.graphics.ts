import { Transform } from '@aegis/core';
import { GridPosition } from '@aegis/mode-iso';
import { defineGraphics } from '@aegis/render-three/graphics';
import { Mesh, MeshBasicMaterial, OctahedronGeometry } from 'three';

// Keep the level, actors, camera and picking. Add a marker owned by this game.
export default defineGraphics(({ useMode }) => {
  const view = useMode();
  const beacon = new Mesh(
    new OctahedronGeometry(0.22),
    new MeshBasicMaterial({ color: 0xffc46a, wireframe: true }),
  );
  beacon.name = 'player-beacon';
  view.scene.add(beacon);
  return {
    view,
    frame({ world, tick, tickRate, reducedMotion }) {
      const player = world.query({ has: ['Player'] }).one();
      const cell = player.tryGet(GridPosition);
      const time = reducedMotion ? 0 : tick / tickRate;
      if (cell) beacon.position.set(cell.cellX, 0.6, cell.cellY);
      else beacon.position.copy(player.get(Transform).position);
      beacon.position.y += 1 + 0.1 * Math.sin(time * 3);
      beacon.rotation.y = time * 1.5;
    },
    dispose() {
      beacon.removeFromParent();
      beacon.geometry.dispose();
      beacon.material.dispose();
    },
  };
});
