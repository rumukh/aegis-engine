import type { Camera, Object3D, Scene, WebGLRenderer } from 'three';

/** After this long, go on and simply wait for what the driver has not finished. */
const PATIENCE_MS = 30_000;
/** Shadow programs use the light counts of the draw before, so one draw is not always enough. */
const MAX_DRAWS = 4;

// Three r169 has isReady(); its type declarations do not.
type Program = NonNullable<WebGLRenderer['info']['programs']>[number] & { isReady(): boolean };

export interface ShaderStats {
  /** Shader programs in use. */
  programs: number;
  /** Materials whose program was built after the first picture. Each one can interrupt play. */
  late: string[];
  /** What preparing them took before the first picture, in milliseconds. */
  preparedMs: number;
}

/**
 * While `draw` runs, start building the programs of every scene it renders. The driver builds them
 * side by side; a draw would wait for one after the other.
 */
function startPrograms(
  renderer: WebGLRenderer,
  draw: () => void,
  { hidden, render }: { hidden: boolean; render: boolean },
): void {
  const original = renderer.render;
  renderer.render = (scene: Object3D, camera: Camera): void => {
    const override = (scene as Scene).overrideMaterial ?? undefined;
    const visit = hidden ? scene.traverse : scene.traverseVisible;
    // compile() ignores visibility and overrideMaterial. It reads its objects through this instead.
    const objects = {
      traverse(callback: (node: Object3D) => void): void {
        visit.call(scene, (node) =>
          callback(
            override === undefined
              ? node
              : (Object.create(node, { material: { value: override } }) as Object3D),
          ),
        );
      },
      traverseVisible(): void {
        // The lights come from the scene itself.
      },
    };
    renderer.compile(objects as unknown as Object3D, camera, scene as Scene);
    if (render) original.call(renderer, scene, camera);
  };
  try {
    draw();
  } finally {
    renderer.render = original;
  }
}

export interface Rehearsal {
  /** Draw everything the scene can come to show. */
  draw(): void;
  /** Build the shaders of hidden objects too. */
  hidden: boolean;
  /** Try real pictures once all shaders are ready. True while that needs another display frame. */
  trial?(draw: () => void): boolean;
}

/** Builds every shader behind the loading cover, so that none has to be built during play. */
export class ShaderPreparation {
  readonly #renderer: WebGLRenderer;
  readonly #progress: (built: number, total: number) => void;
  #startedAt: number | undefined;
  #preparedMs = 0;
  #newest = Infinity;
  #draws = 0;
  #fence: WebGLSync | null | undefined;

  constructor(renderer: WebGLRenderer, progress: (built: number, total: number) => void) {
    this.#renderer = renderer;
    this.#progress = progress;
  }

  get #programs(): Program[] {
    return (this.#renderer.info?.programs ?? []) as Program[];
  }

  /**
   * Call once per display frame while the loading cover is up. True when it has drawn a frame that
   * can be shown.
   *
   * A real frame follows the rehearsal in the same task, so no rehearsal is ever painted. A game
   * with its own render hook has none: it may draw something once and keep it, so only real frames
   * are drawn, until one builds nothing new.
   */
  draw(frame: () => void, rehearse?: Rehearsal): boolean {
    if (this.#fence !== undefined) {
      if (this.#drawing(this.#fence) || rehearse?.trial?.(frame) === true) return false;
      frame();
      return true;
    }
    if (this.#startedAt === undefined) {
      this.#startedAt = performance.now();
      if (rehearse === undefined)
        return !this.#grows(() =>
          startPrograms(this.#renderer, frame, { hidden: true, render: true }),
        );
      startPrograms(this.#renderer, rehearse.draw, { hidden: rehearse.hidden, render: false });
      if (this.#programs.length === 0) {
        frame();
        return true;
      }
    }
    if (this.#building()) return false;
    if (rehearse === undefined) {
      if (this.#grows(frame)) return false;
    } else {
      while (this.#grows(rehearse.draw));
      frame();
    }
    // Software rendering returns from a draw at once and then works on it for seconds.
    const gl = this.#renderer.getContext() as WebGL2RenderingContext;
    this.#fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    return false;
  }

  /** The first picture is on screen. */
  shown(): void {
    // Three numbers its programs in the order it builds them.
    this.#newest = Math.max(-1, ...this.#programs.map((program) => program.id));
    if (this.#startedAt !== undefined) this.#preparedMs = performance.now() - this.#startedAt;
  }

  stats(): ShaderStats {
    return {
      programs: this.#programs.length,
      late: this.#programs
        .filter((program) => program.id > this.#newest)
        .map((program) => program.name || 'unnamed'),
      preparedMs: this.#preparedMs,
    };
  }

  get #impatient(): boolean {
    return performance.now() - (this.#startedAt ?? 0) > PATIENCE_MS;
  }

  #building(): boolean {
    const programs = this.#programs;
    const built = programs.filter((program) => program.isReady()).length;
    if (built === programs.length || this.#impatient) return false;
    this.#progress(built, programs.length);
    return true;
  }

  #drawing(fence: WebGLSync | null): boolean {
    const gl = this.#renderer.getContext() as WebGL2RenderingContext;
    if (
      fence !== null &&
      gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.UNSIGNALED &&
      !this.#impatient
    )
      return true;
    gl.deleteSync(fence);
    this.#fence = null;
    return false;
  }

  #grows(draw: () => void): boolean {
    const before = this.#programs.length;
    draw();
    return this.#programs.length > before && ++this.#draws < MAX_DRAWS;
  }
}
