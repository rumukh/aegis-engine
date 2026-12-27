import { afterEach, describe, expect, it, vi } from 'vitest';
import { Camera, Mesh, MeshBasicMaterial, Scene } from 'three';
import type { Material, Object3D, WebGLRenderer } from 'three';
import { ShaderPreparation } from './shader-preparation.js';

afterEach(() => {
  vi.useRealTimers();
});

function scene(name: string, ...materials: string[]): Scene {
  const root = new Scene();
  root.name = name;
  for (const material of materials)
    root.add(new Mesh(undefined, new MeshBasicMaterial({ name: material })));
  return root;
}

/** Builds one program per material, and one for shadows that only a real draw asks for. */
function rig() {
  const programs: { id: number; name: string; ready: boolean; isReady(): boolean }[] = [];
  const drawn: string[] = [];
  const gpu = { done: false };
  const build = (name: string): void => {
    if (programs.some((program) => program.name === name)) return;
    const program = { id: programs.length, name, ready: false, isReady: () => program.ready };
    programs.push(program);
  };
  const gl = {
    SYNC_STATUS: 1,
    UNSIGNALED: 2,
    SIGNALED: 3,
    fenceSync: () => ({}),
    flush: () => {},
    getSyncParameter: () => (gpu.done ? gl.SIGNALED : gl.UNSIGNALED),
    deleteSync: () => {},
  };
  const camera = new Camera();
  const renderer = {
    info: { programs },
    getContext: () => gl,
    compile(objects: Object3D): void {
      objects.traverse((node) => {
        if (node instanceof Mesh) build((node.material as Material).name);
      });
    },
    render(root: Object3D): void {
      drawn.push(root.name);
      build('shadow');
    },
  };
  const progress = vi.fn();
  return {
    programs,
    names: () => programs.map((program) => program.name),
    finish: () => programs.forEach((program) => (program.ready = true)),
    drawn,
    gpu,
    build,
    progress,
    draw: (root: Object3D) => () => (renderer as unknown as WebGLRenderer).render(root, camera),
    shaders: new ShaderPreparation(renderer as unknown as WebGLRenderer, progress),
  };
}

describe('shader preparation behind the loading cover', () => {
  it('builds side by side, waits without drawing, then draws rehearsal and picture in one task', () => {
    const { shaders, draw, programs, names, drawn, gpu, build, finish, progress } = rig();
    const rehearse = { draw: draw(scene('everything', 'wall', 'glass')), hidden: false };
    const show = () => shaders.draw(draw(scene('picture', 'wall')), rehearse);

    expect(show()).toBe(false);
    expect(names()).toEqual(['wall', 'glass']);
    expect(progress).toHaveBeenLastCalledWith(0, 2);
    programs[0]!.ready = true;
    expect(show()).toBe(false);
    expect(progress).toHaveBeenLastCalledWith(1, 2);
    expect(drawn).toEqual([]);

    finish();
    expect(show()).toBe(false);
    // The first rehearsal still built the shadow program, the second one nothing.
    expect(drawn).toEqual(['everything', 'everything', 'picture']);
    expect(show()).toBe(false);
    expect(drawn).toHaveLength(3);
    gpu.done = true;
    expect(show()).toBe(true);
    expect(drawn).toEqual(['everything', 'everything', 'picture', 'picture']);

    shaders.shown();
    expect(shaders.stats()).toMatchObject({ programs: 3, late: [] });
    build('surprise');
    expect(shaders.stats()).toMatchObject({ programs: 4, late: ['surprise'] });
  });

  it('builds hidden objects only where asked, and the override material of a pass', () => {
    for (const hidden of [false, true]) {
      const { shaders, draw, names } = rig();
      const main = scene('main', 'wall', 'ghost');
      main.children[1]!.visible = false;
      const normals = scene('normals', 'wall');
      normals.overrideMaterial = new MeshBasicMaterial({ name: 'normal' });
      const passes = [draw(main), draw(normals)];
      shaders.draw(vi.fn(), { draw: () => passes.forEach((pass) => pass()), hidden });
      expect(names()).toEqual(hidden ? ['wall', 'ghost', 'normal'] : ['wall', 'normal']);
      expect((normals.children[0] as Mesh<never, Material>).material.name).toBe('wall');
    }
  });

  it('draws nothing but real frames for a game that draws itself, until one builds nothing new', () => {
    const { shaders, draw, names, finish, gpu } = rig();
    const main = scene('main', 'wall', 'ghost');
    main.children[1]!.visible = false;
    const frame = vi.fn(draw(main));
    expect(shaders.draw(frame)).toBe(false);
    expect(names()).toEqual(['wall', 'ghost', 'shadow']);
    expect(shaders.draw(frame)).toBe(false);
    expect(frame).toHaveBeenCalledTimes(1);
    finish();
    expect(shaders.draw(frame)).toBe(false);
    gpu.done = true;
    expect(shaders.draw(frame)).toBe(true);
    expect(frame).toHaveBeenCalledTimes(3);
  });

  it('shows a game that builds a new program in every frame after four of them', () => {
    const { shaders, build, finish, gpu } = rig();
    let frames = 0;
    const frame = (): void => {
      build(`frame ${++frames}`);
      finish();
    };
    gpu.done = true;
    while (!shaders.draw(frame)) expect(frames).toBeLessThanOrEqual(4);
    expect(frames).toBe(5);
  });

  it('lets real pictures be tried once everything is ready, before it shows one', () => {
    const { shaders, draw, drawn, gpu, finish } = rig();
    let tries = 0;
    const trial = vi.fn((picture: () => void) => {
      if (tries++ === 2) return false;
      picture();
      return true;
    });
    const rehearse = { draw: draw(scene('everything', 'wall')), hidden: false, trial };
    const show = () => shaders.draw(draw(scene('picture')), rehearse);
    show();
    finish();
    expect([show(), show()]).toEqual([false, false]);
    expect(trial).not.toHaveBeenCalled();
    gpu.done = true;
    expect([show(), show(), show()]).toEqual([false, false, true]);
    expect(drawn.filter((name) => name === 'picture')).toHaveLength(1 + 2 + 1);
  });

  it('goes on after half a minute if the driver never reports that it has finished', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    const { shaders, draw, drawn } = rig();
    const rehearse = { draw: draw(scene('everything', 'wall')), hidden: false };
    const show = () => shaders.draw(draw(scene('picture')), rehearse);
    expect(show()).toBe(false);
    vi.advanceTimersByTime(29_000);
    expect(show()).toBe(false);
    expect(drawn).toEqual([]);
    vi.advanceTimersByTime(2_000);
    expect(show()).toBe(false);
    expect(show()).toBe(true);
    expect(drawn.at(-1)).toBe('picture');
  });
});
