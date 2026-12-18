import { CanvasTexture, Mesh, MeshBasicMaterial, SRGBColorSpace } from 'three';
import type { Material, Object3D } from 'three';
import type { PresentationRuntime } from '../presentation/runtime.js';
import { visualError } from '../presentation/runtime-visuals.js';
import type { WorldDisplaySpec } from '../presentation/schema.js';

/** One instance-local screen. The source material, UVs and atlas may be shared by many props. */
export class WorldDisplay {
  readonly #spec: WorldDisplaySpec;
  readonly #context: CanvasRenderingContext2D;
  readonly #texture: CanvasTexture;
  readonly #material: MeshBasicMaterial;
  #root?: Object3D;
  #mesh?: Mesh;
  #original?: Material;
  #label?: string;
  #percent?: number;

  constructor(spec: WorldDisplaySpec) {
    this.#spec = spec;
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const context = canvas.getContext('2d', { alpha: false });
    if (context === null) throw new Error('[aegis:display] A world display requires Canvas 2D.');
    this.#context = context;
    this.#texture = new CanvasTexture(canvas);
    this.#texture.colorSpace = SRGBColorSpace;
    this.#texture.flipY = false;
    this.#material = new MeshBasicMaterial({ map: this.#texture });
    this.#material.name = `display:${spec.entity}`;
  }

  #bind(root: Object3D): void {
    this.#detach();
    const { entity, material } = this.#spec;
    const matches: Mesh[] = [];
    root.traverse((node) => {
      if (node instanceof Mesh && !Array.isArray(node.material) && node.material.name === material)
        matches.push(node);
    });
    const mesh = matches[0];
    if (matches.length !== 1 || mesh === undefined || Array.isArray(mesh.material))
      throw visualError(
        `ui.displays[${entity}].material`,
        `Found ${matches.length} surfaces named "${material}" on "${entity}".`,
        'Assign one uniquely named material to the screen mesh in the glTF model.',
      );
    // Expand the screen's UV rectangle to the full display, including atlas-authored quads.
    const uv = mesh.geometry.getAttribute('uv');
    let u0 = Infinity,
      v0 = Infinity,
      u1 = -Infinity,
      v1 = -Infinity;
    if (uv !== undefined)
      for (let i = 0; i < uv.count; i++) {
        u0 = Math.min(u0, uv.getX(i));
        u1 = Math.max(u1, uv.getX(i));
        v0 = Math.min(v0, uv.getY(i));
        v1 = Math.max(v1, uv.getY(i));
      }
    const w = u1 - u0,
      h = v1 - v0;
    if (!(w > 0 && h > 0 && Number.isFinite(w) && Number.isFinite(h)))
      throw visualError(
        `ui.displays[${entity}].material`,
        `Screen "${material}" on "${entity}" has no usable UV rectangle.`,
        'Export the screen with nondegenerate TEXCOORD_0 coordinates.',
      );
    this.#texture.repeat.set(1 / w, 1 / h);
    this.#texture.offset.set(-u0 / w, -v0 / h);
    this.#root = root;
    this.#mesh = mesh;
    this.#original = mesh.material;
    this.#material.side = mesh.material.side;
  }

  sync(runtime: PresentationRuntime): void {
    const root = runtime.entity(this.#spec.entity)?.object;
    if (root === undefined) {
      this.#detach();
      return;
    }
    if (root !== this.#root) this.#bind(root);
    this.#mesh!.material = this.#material;
    const { label, percent } = runtime.state.display(this.#spec);
    if (label === this.#label && percent === this.#percent) return;
    this.#label = label;
    this.#percent = percent;
    const ctx = this.#context;
    const accent = percent === 100 ? '#9dffac' : '#65f6dc';
    ctx.fillStyle = '#041617';
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#0f3234';
    ctx.fillRect(0, 0, 512, 59);
    ctx.fillStyle = accent;
    ctx.fillRect(0, 0, 8, 59);
    ctx.font = 'bold 26px monospace';
    ctx.fillText(this.#spec.title, 24, 39, 414);
    for (let i = 0; i < 3; i++) ctx.fillRect(454 + i * 13, 22, 7, 16);
    ctx.fillStyle = '#defff4';
    ctx.font = 'bold 40px monospace';
    ctx.fillText(label, 24, 134, 464);
    ctx.fillStyle = '#275051';
    ctx.fillRect(24, 183, 342, 24);
    ctx.fillStyle = accent;
    ctx.fillRect(24, 183, (342 * percent) / 100, 24);
    ctx.font = 'bold 34px monospace';
    ctx.fillText(`${percent}%`, 393, 207, 96);
    ctx.fillStyle = '#041617';
    for (let i = 1; i < 18; i++) ctx.fillRect(23 + i * 19, 183, 2, 24);
    ctx.fillStyle = 'rgba(0, 0, 0, .12)';
    for (let y = 0; y < 256; y += 4) ctx.fillRect(0, y, 512, 1);
    this.#texture.needsUpdate = true;
  }

  #detach(): void {
    if (this.#mesh !== undefined && this.#mesh.material === this.#material)
      this.#mesh.material = this.#original!;
    this.#mesh = undefined;
    this.#root = undefined;
    this.#original = undefined;
  }

  dispose(): void {
    this.#detach();
    this.#material.dispose();
    this.#texture.dispose();
  }
}
