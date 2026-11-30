import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { rotateByQuat } from '@aegis/core/math';
import { buildAssets } from '../assets/source/generate.mjs';
import { SRGB8_TO_LINEAR } from '../assets/source/srgb.mjs';

const ROOT = fileURLToPath(new URL('../assets/', import.meta.url));
const FILES = [
  'access-console.gltf',
  'access-granted.wav',
  'armor-hit.wav',
  'data-cache.gltf',
  'data-chime.wav',
  'deck-clear.wav',
  'deck-panel.png',
  'extraction-pad.gltf',
  'extraction.wav',
  'guard-alert.wav',
  'lockdown.wav',
  'operative.gltf',
  'partition-panel.png',
  'provenance.json',
  'pulse-shot.wav',
  'repair-dock.gltf',
  'repair-hum.wav',
  'route-denied.wav',
  'sentinel.gltf',
  'server-emission.png',
  'server-face.png',
  'server-rack.gltf',
  'service-partition.gltf',
  'shield-down.wav',
  'shield-pylon.gltf',
  'terminal-active.png',
  'terminal-locked.png',
  'vault-air.wav',
  'vault-core.gltf',
  'vault-cracked.wav',
  'vault-door.gltf',
  'vault-icons.svg',
  'vault-mark.png',
  'vault-plinth.gltf',
  'vault-unseal.wav',
];

type Vec3 = [number, number, number];

interface Gltf {
  asset: { version: string };
  buffers: { uri: string; byteLength: number }[];
  bufferViews: { byteOffset: number; byteLength: number }[];
  accessors: {
    bufferView: number;
    componentType: number;
    type: 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4';
    count: number;
  }[];
  nodes: { name: string; mesh?: number; translation?: number[]; children?: number[] }[];
  meshes: {
    primitives: { attributes: Record<string, number>; indices: number; material: number }[];
  }[];
  materials: unknown[];
  images?: { uri: string }[];
  animations?: {
    name: string;
    samplers: { input: number; output: number }[];
    channels: { sampler: number; target: { node: number; path: string } }[];
  }[];
}

function model(name: string): Gltf {
  return JSON.parse(readFileSync(join(ROOT, name), 'utf8')) as Gltf;
}

function values(gltf: Gltf, id: number): number[] {
  const accessor = gltf.accessors[id]!;
  const view = gltf.bufferViews[accessor.bufferView]!;
  const buffer = Buffer.from(gltf.buffers[0]!.uri.split(',')[1]!, 'base64');
  const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type];
  const bytes = accessor.componentType === 5123 ? 2 : 4;
  return Array.from({ length: accessor.count * width }, (_, i) =>
    bytes === 2
      ? buffer.readUInt16LE(view.byteOffset + i * bytes)
      : buffer.readFloatLE(view.byteOffset + i * bytes),
  );
}

function bounds(
  gltf: Gltf,
  transform: (point: Vec3) => Vec3 = (point) => point,
): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  const visit = (index: number, parent: number[]): void => {
    const node = gltf.nodes[index]!;
    const position = parent.map((value, axis) => value + (node.translation?.[axis] ?? 0));
    if (node.mesh !== undefined) {
      for (const primitive of gltf.meshes[node.mesh]!.primitives) {
        const points = values(gltf, primitive.attributes['POSITION']!);
        for (let i = 0; i < points.length; i += 3) {
          const point = transform([
            points[i]! + position[0]!,
            points[i + 1]! + position[1]!,
            points[i + 2]! + position[2]!,
          ]);
          for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis]!, point[axis]!);
            max[axis] = Math.max(max[axis]!, point[axis]!);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, position);
  };
  visit(0, [0, 0, 0]);
  return { min, max };
}

describe('Server Vault original presentation assets', () => {
  it('cooks independently of host trigonometry and exponentiation', () => {
    const unavailable = (): never => {
      throw new Error('Host transcendental reached during asset cooking');
    };
    const spies = [
      vi.spyOn(Math, 'sin').mockImplementation(unavailable),
      vi.spyOn(Math, 'cos').mockImplementation(unavailable),
      vi.spyOn(Math, 'pow').mockImplementation(unavailable),
    ];
    try {
      expect([...buildAssets().keys()].sort()).toEqual(FILES);
      expect(SRGB8_TO_LINEAR).toHaveLength(256);
      expect(SRGB8_TO_LINEAR[0]).toBe(0);
      expect(SRGB8_TO_LINEAR[64]).toBe(0.05126945837404324);
      expect(SRGB8_TO_LINEAR[128]).toBe(0.21586050011389926);
      expect(SRGB8_TO_LINEAR[255]).toBe(1);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('reproduces the complete shipped kit byte for byte, with provenance and a bounded payload', () => {
    const generated = buildAssets();
    expect([...generated.keys()].sort()).toEqual(FILES);
    let total = 0;
    for (const [file, expected] of generated) {
      const actual = readFileSync(join(ROOT, file));
      expect(actual.equals(expected), `${file} has drifted from its reproducible source`).toBe(
        true,
      );
      total += actual.length;
    }
    expect(total).toBeLessThan(2_500_000);
    const provenance = JSON.parse(readFileSync(join(ROOT, 'provenance.json'), 'utf8')) as {
      license: string;
      assets: { file: string; bytes: number; sha256: string }[];
    };
    expect(provenance.license).toBe('MIT');
    expect(provenance.assets).toHaveLength(34);
    for (const asset of provenance.assets) {
      const bytes = readFileSync(join(ROOT, asset.file));
      expect(bytes.length).toBe(asset.bytes);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256);
    }
  });

  it('ships finite indexed glTF geometry with unit normals, complete local dependencies and few draw batches', () => {
    let triangles = 0;
    let primitives = 0;
    for (const file of FILES.filter((name) => name.endsWith('.gltf'))) {
      const gltf = model(file);
      expect(gltf.asset.version).toBe('2.0');
      expect(gltf.buffers).toHaveLength(1);
      const buffer = Buffer.from(gltf.buffers[0]!.uri.split(',')[1]!, 'base64');
      expect(buffer.length).toBe(gltf.buffers[0]!.byteLength);
      for (const view of gltf.bufferViews) {
        expect(view.byteOffset % 4).toBe(0);
        expect(view.byteOffset + view.byteLength).toBeLessThanOrEqual(buffer.length);
      }
      for (const image of gltf.images ?? []) {
        expect(image.uri).toMatch(/^[a-z-]+\.png$/);
        expect(readFileSync(join(ROOT, image.uri)).length).toBeGreaterThan(100);
      }
      for (const mesh of gltf.meshes) {
        for (const primitive of mesh.primitives) {
          const positions = values(gltf, primitive.attributes['POSITION']!);
          const normals = values(gltf, primitive.attributes['NORMAL']!);
          const indices = values(gltf, primitive.indices);
          expect(positions.length).toBeGreaterThanOrEqual(4 * 3);
          expect(positions.every(Number.isFinite)).toBe(true);
          expect(normals.length).toBe(positions.length);
          expect(indices.length % 3).toBe(0);
          expect(Math.max(...indices)).toBeLessThan(positions.length / 3);
          expect(primitive.material).toBeLessThan(gltf.materials.length);
          for (let i = 0; i < normals.length; i += 3) {
            const length = normals[i]! ** 2 + normals[i + 1]! ** 2 + normals[i + 2]! ** 2;
            expect(length).toBeCloseTo(1, 5);
          }
          triangles += indices.length / 3;
          primitives++;
        }
      }
    }
    expect(triangles).toBeGreaterThan(3_000);
    expect(triangles).toBeLessThan(10_000);
    expect(primitives).toBeLessThanOrEqual(64);
  });

  it('keeps tactical partitions and shutter geometry below the half-cell occlusion bound', () => {
    for (const file of ['service-partition.gltf', 'vault-door.gltf']) {
      const box = bounds(model(file));
      expect(box.min[1]).toBeGreaterThanOrEqual(-0.001);
      expect(box.max[1]).toBeGreaterThan(0.3);
      expect(box.max[1]).toBeLessThan(0.45);
      expect(box.max[0]! - box.min[0]!).toBeLessThanOrEqual(1.001);
      expect(box.max[2]! - box.min[2]!).toBeLessThanOrEqual(1.001);
    }
  });

  it('authors recognizable articulated silhouettes and independently meaningful motion clips', () => {
    for (const file of ['operative.gltf', 'sentinel.gltf']) {
      const gltf = model(file);
      expect(gltf.nodes.map((node) => node.name)).toEqual([
        'root',
        'torso',
        'head',
        'arm-left',
        'leg-left',
        'arm-right',
        'leg-right',
        'weapon',
      ]);
      const box = bounds(gltf);
      expect(box.min[1]).toBeCloseTo(0, 2);
      expect(box.max[1]).toBeGreaterThan(1.15);
      expect(box.max[1]).toBeLessThan(1.3);
      expect(box.max[0]! - box.min[0]!).toBeGreaterThan(0.6);
      expect(gltf.animations?.map((clip) => clip.name)).toEqual([
        'idle',
        'walk',
        'attack',
        'death',
      ]);
      const walk = gltf.animations!.find((clip) => clip.name === 'walk')!;
      expect(walk.channels.map((channel) => gltf.nodes[channel.target.node]!.name)).toEqual([
        'leg-left',
        'leg-right',
        'arm-left',
        'arm-right',
        'root',
      ]);
      for (const clip of gltf.animations!) {
        for (const sampler of clip.samplers) {
          const times = values(gltf, sampler.input);
          expect(times[0]).toBe(0);
          expect(times.at(-1)).toBeGreaterThan(0.2);
          expect(times.every((time, i) => i === 0 || time > times[i - 1]!)).toBe(true);
          const output = values(gltf, sampler.output);
          const width = output.length / times.length;
          const changed = output.some((value, i) => Math.abs(value - output[i % width]!) > 0.005);
          expect(changed, `${file}/${clip.name} must actually move a part`).toBe(true);
        }
      }
    }
  });

  it('keeps the structural plinth below the walk plane and authors actual interaction transitions', () => {
    const plinth = bounds(model('vault-plinth.gltf'));
    expect(plinth.max[1]).toBeLessThan(-0.08);
    expect(plinth.min[1]).toBeLessThan(-0.7);
    expect(plinth.max[0]! - plinth.min[0]!).toBeGreaterThan(12);
    expect(plinth.max[0]! - plinth.min[0]!).toBeLessThan(13);

    const door = model('vault-door.gltf');
    const unseal = door.animations!.find((clip) => clip.name === 'unseal')!;
    expect(unseal.channels.map((channel) => door.nodes[channel.target.node]!.name)).toEqual([
      'leaf-left',
      'leaf-right',
    ]);
    for (const [index, sign] of [-1, 1].entries()) {
      const positions = values(door, unseal.samplers[index]!.output);
      expect(positions[0]).toBeCloseTo(sign * 0.197);
      expect(positions.at(-3)).toBeCloseTo(sign * 0.62);
    }
    const console = model('access-console.gltf');
    const activate = console.animations!.find((clip) => clip.name === 'activate')!;
    expect(activate.channels.map((channel) => console.nodes[channel.target.node]!.name)).toEqual([
      'screen-locked',
      'screen-active',
    ]);
    expect(values(console, activate.samplers[0]!.output).slice(-3)).toEqual([0, 0, 0]);
    expect(values(console, activate.samplers[1]!.output).slice(-3)).toEqual([1, 1, 1]);
    const pad = model('extraction-pad.gltf');
    const extract = pad.animations!.find((clip) => clip.name === 'extract')!;
    const scale = values(pad, extract.samplers[0]!.output);
    expect(scale.slice(0, 3)).toEqual([0, 0, 0]);
    expect(scale.at(-2)).toBeGreaterThan(1);
    // The descent's props: each consumed objective visibly spends itself.
    for (const [file, clip, node] of [
      ['repair-dock.gltf', 'spent', 'repair-cross'],
      ['shield-pylon.gltf', 'overload', 'emitter'],
      ['vault-core.gltf', 'download', 'core-crystal'],
    ] as const) {
      const gltf = model(file);
      const animation = gltf.animations!.find((candidate) => candidate.name === clip)!;
      expect(gltf.nodes[animation.channels[0]!.target.node]!.name).toBe(node);
      expect(values(gltf, animation.samplers[0]!.output).slice(-3)).toEqual([0, 0, 0]);
    }
    const cache = model('data-cache.gltf');
    expect(cache.animations!.map((clip) => clip.name)).toEqual(['hover']);
  });

  it('keeps every authored death pose on the floor instead of burying the body', () => {
    for (const file of ['operative.gltf', 'sentinel.gltf']) {
      const gltf = model(file);
      const death = gltf.animations!.find((clip) => clip.name === 'death')!;
      const rotations = values(gltf, death.samplers[0]!.output);
      const translations = values(gltf, death.samplers[1]!.output);
      expect(rotations.length / 4).toBe(61);
      for (let key = 0; key < rotations.length / 4; key++) {
        const qx = rotations[key * 4]!;
        const qy = rotations[key * 4 + 1]!;
        const qz = rotations[key * 4 + 2]!;
        const qw = rotations[key * 4 + 3]!;
        const box = bounds(gltf, ([x, y, z]) => [
          x,
          2 * (qx * qy + qz * qw) * x +
            (1 - 2 * (qx * qx + qz * qz)) * y +
            2 * (qy * qz - qx * qw) * z +
            translations[key * 3 + 1]!,
          z,
        ]);
        expect(box.min[1], `${file} death key ${key} intersects the floor`).toBeGreaterThan(-0.001);
        expect(box.min[1], `${file} death key ${key} floats above the floor`).toBeLessThan(0.015);
      }
    }
  });

  it('keeps both walking boots above the deck throughout the authored gait', () => {
    for (const file of ['operative.gltf', 'sentinel.gltf']) {
      const gltf = model(file);
      const walk = gltf.animations!.find((clip) => clip.name === 'walk')!;
      const root = walk.channels.find((channel) => channel.target.node === 0);
      expect(root, 'walking has a cooked floor-contact track').toBeDefined();
      const lift = values(gltf, walk.samplers[root!.sampler]!.output);
      expect(lift.length / 3).toBe(61);
      for (let key = 0; key < 61; key++) {
        let floor = Infinity;
        for (const name of ['leg-left', 'leg-right']) {
          const nodeIndex = gltf.nodes.findIndex((node) => node.name === name);
          const node = gltf.nodes[nodeIndex]!;
          const channel = walk.channels.find((channel) => channel.target.node === nodeIndex)!;
          const rotations = values(gltf, walk.samplers[channel.sampler]!.output);
          const rotation = {
            x: rotations[key * 4]!,
            y: rotations[key * 4 + 1]!,
            z: rotations[key * 4 + 2]!,
            w: rotations[key * 4 + 3]!,
          };
          for (const primitive of gltf.meshes[node.mesh!]!.primitives) {
            const positions = values(gltf, primitive.attributes['POSITION']!);
            for (let i = 0; i < positions.length; i += 3) {
              const vertex = rotateByQuat(
                {
                  x: positions[i]!,
                  y: positions[i + 1]!,
                  z: positions[i + 2]!,
                },
                rotation,
              );
              floor = Math.min(floor, vertex.y + node.translation![1]! + lift[key * 3 + 1]!);
            }
          }
        }
        expect(floor, `${file} walk key ${key} penetrates the deck`).toBeGreaterThan(0);
        expect(floor, `${file} walk key ${key} floats above the deck`).toBeLessThan(0.015);
      }
    }
  });

  it('contains real decodable surface pixels and a visibly different active terminal state', () => {
    for (const file of FILES.filter((name) => name.endsWith('.png'))) {
      const bytes = readFileSync(join(ROOT, file));
      expect([...bytes.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      if (file === 'vault-mark.png') {
        expect([width, height]).toEqual([512, 128]);
      } else {
        expect(width).toBe(256);
        expect([256, 512]).toContain(height);
      }
      const data: Buffer[] = [];
      for (let offset = 8; offset < bytes.length;) {
        const length = bytes.readUInt32BE(offset);
        const type = bytes.toString('ascii', offset + 4, offset + 8);
        if (type === 'IDAT') data.push(bytes.subarray(offset + 8, offset + 8 + length));
        offset += length + 12;
      }
      const pixels = inflateSync(Buffer.concat(data));
      expect(pixels.length).toBe(height * (width * 3 + 1));
      expect(new Set(pixels).size).toBeGreaterThan(6);
    }
    expect(
      readFileSync(join(ROOT, 'terminal-locked.png')).equals(
        readFileSync(join(ROOT, 'terminal-active.png')),
      ),
    ).toBe(false);
  });

  it('ships non-silent, unclipped PCM cues with quiet start/end boundaries', () => {
    for (const file of FILES.filter((name) => name.endsWith('.wav'))) {
      const bytes = readFileSync(join(ROOT, file));
      expect(bytes.toString('ascii', 0, 4)).toBe('RIFF');
      expect(bytes.toString('ascii', 8, 12)).toBe('WAVE');
      expect(bytes.readUInt16LE(20)).toBe(1);
      expect(bytes.readUInt16LE(22)).toBe(1);
      expect(bytes.readUInt32LE(24)).toBe(22_050);
      expect(bytes.readUInt16LE(34)).toBe(16);
      expect(bytes.readUInt32LE(40)).toBe(bytes.length - 44);
      let peak = 0;
      let energy = 0;
      for (let offset = 44; offset < bytes.length; offset += 2) {
        const sample = bytes.readInt16LE(offset) / 32768;
        peak = Math.max(peak, Math.abs(sample));
        energy += sample * sample;
      }
      expect(peak).toBeGreaterThan(0.05);
      expect(peak).toBeLessThan(0.96);
      expect(energy / ((bytes.length - 44) / 2)).toBeGreaterThan(0.00001);
      expect(Math.abs(bytes.readInt16LE(44))).toBeLessThan(20);
      expect(Math.abs(bytes.readInt16LE(bytes.length - 2))).toBeLessThan(20);
    }
  });

  it('changes access and alert pitch without a waveform discontinuity', () => {
    for (const file of ['access-granted.wav', 'guard-alert.wav']) {
      const bytes = readFileSync(join(ROOT, file));
      let previous = 0;
      let largestStep = 0;
      for (let offset = 44; offset < bytes.length; offset += 2) {
        const sample = bytes.readInt16LE(offset) / 32768;
        largestStep = Math.max(largestStep, Math.abs(sample - previous));
        previous = sample;
      }
      expect(largestStep).toBeGreaterThan(0.005);
      expect(largestStep, `${file}: a pitch change must not reset oscillator phase`).toBeLessThan(
        0.08,
      );
    }
  });
});
