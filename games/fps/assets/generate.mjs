// Original Sector Breach assets. Node-only, deterministic, no downloaded art or runtime tooling.
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
if (args.length !== 0 && (args.length !== 2 || args[0] !== '--out')) {
  throw new Error('Usage: node games/fps/assets/generate.mjs [--out <directory>]');
}
const OUTPUT = args.length === 2 ? resolve(args[1]) : join(HERE, 'generated');
const SCENE_PATH = join(HERE, '..', 'levels', 'sector-breach.scene.json');
const sceneText = await readFile(SCENE_PATH, 'utf8');
const sourceScene = JSON.parse(sceneText);
const floorplan = sourceScene.resources['fps.floorplan'];
await mkdir(OUTPUT, { recursive: true });

const FONT = {
  ' ': ['000', '000', '000', '000', '000', '000', '000'],
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['111', '010', '010', '010', '010', '010', '111'],
  J: ['00111', '00010', '00010', '00010', '00010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '11001', '10101', '10011', '10011', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['010', '110', '010', '010', '010', '010', '111'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  6: ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '/': ['00001', '00001', '00010', '00100', '01000', '10000', '10000'],
  '>': ['10000', '01000', '00100', '00010', '00100', '01000', '10000'],
};

class Raster {
  constructor(width, height, color) {
    this.width = width;
    this.height = height;
    this.data = Buffer.alloc(width * height * 4);
    this.rect(0, 0, width, height, color);
  }
  pixel(x, y, color) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const i = (y * this.width + x) * 4;
    for (let c = 0; c < 3; c++) this.data[i + c] = Math.max(0, Math.min(255, color[c]));
    this.data[i + 3] = color[3] ?? 255;
  }
  rect(x, y, width, height, color) {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) this.pixel(col, row, color);
    }
  }
  text(label, x, y, scale, color) {
    let at = x;
    for (const ch of label) {
      const glyph = FONT[ch];
      if (glyph === undefined) throw new Error(`No original bitmap glyph for "${ch}"`);
      glyph.forEach((row, dy) => {
        [...row].forEach((value, dx) => {
          if (value === '1') this.rect(at + dx * scale, y + dy * scale, scale, scale, color);
        });
      });
      at += (glyph[0].length + 1) * scale;
    }
  }
  noise(amount, seed) {
    let state = seed;
    for (let i = 0; i < this.data.length; i += 4) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const grain = (state % (amount * 2 + 1)) - amount;
      for (let c = 0; c < 3; c++) {
        this.data[i + c] = Math.max(0, Math.min(255, this.data[i + c] + grain));
      }
    }
  }
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let b = 0; b < 8; b++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return chunk;
}

function png(raster) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(raster.width, 0);
  header.writeUInt32BE(raster.height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc(raster.height * (raster.width * 4 + 1));
  for (let y = 0; y < raster.height; y++) {
    raster.data.copy(
      rows,
      y * (raster.width * 4 + 1) + 1,
      y * raster.width * 4,
      (y + 1) * raster.width * 4,
    );
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(rows, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const wall = new Raster(512, 512, [111, 131, 141]);
wall.rect(4, 4, 504, 504, [130, 148, 155]);
wall.rect(10, 10, 492, 492, [104, 122, 131]);
wall.rect(20, 20, 472, 354, [163, 176, 177]);
wall.rect(20, 380, 472, 111, [64, 82, 93]);
wall.rect(20, 366, 472, 8, [207, 214, 204]);
wall.rect(26, 30, 5, 324, [194, 200, 194]);
wall.rect(462, 30, 8, 324, [125, 143, 145]);
for (let i = 0; i < 11; i++) {
  wall.rect(45 + i * 38, 401, 23, 5, [18, 31, 41]);
  wall.rect(45 + i * 38, 412, 23, 2, [115, 132, 133]);
}
for (const x of [36, 475]) {
  for (const y of [40, 350, 469]) {
    wall.rect(x - 5, y - 5, 10, 10, [50, 68, 78]);
    wall.rect(x - 3, y - 3, 6, 6, [204, 213, 209]);
    wall.rect(x - 3, y, 6, 1, [75, 86, 92]);
  }
}
wall.text('A-09', 54, 309, 4, [49, 71, 79]);
wall.text('SERVICE', 305, 457, 3, [150, 166, 167]);
wall.noise(3, 614);

const deck = new Raster(512, 512, [43, 60, 72]);
for (let y = 0; y < 512; y += 128) {
  for (let x = 0; x < 512; x += 128) {
    deck.rect(x + 3, y + 3, 122, 122, [61, 79, 90]);
    deck.rect(x + 8, y + 8, 112, 112, [46, 64, 77]);
    for (let stripe = 17; stripe < 110; stripe += 12) {
      deck.rect(x + 16, y + stripe, 96, 3, [89, 106, 110]);
      deck.rect(x + 16, y + stripe + 3, 96, 3, [21, 36, 49]);
    }
    deck.rect(x + 8, y + 8, 4, 4, [145, 159, 161]);
    deck.rect(x + 115, y + 115, 4, 4, [145, 159, 161]);
  }
}
deck.noise(3, 193);

const labels = new Raster(512, 512, [13, 28, 38]);
const labelLines = [
  ['SECTOR 09', 'ORBITAL TRANSIT', [220, 228, 213]],
  ['BREACH LOCK', 'SHOOT PANEL >', [255, 182, 72]],
  ['COOLANT', 'GAP 02M / JUMP', [88, 222, 230]],
  ['AIRLOCK 07', 'CARGO SPINE >', [104, 239, 181]],
  ['KESTREL', 'K-09 SECURITY', [255, 164, 66]],
  ['VAULTLINE', 'V-7 / COIL RIFLE', [187, 219, 229]],
  ['PRESSURE', 'SEALED / 080', [213, 226, 225]],
  ['DANGER', 'THERMAL CONDUIT', [255, 170, 55]],
];
function letter(raster, lines) {
  lines.forEach(([title, subtitle, color], i) => {
    const y = i * 64;
    raster.rect(0, y, 512, 2, color);
    raster.rect(10, y + 12, 5, 40, color);
    raster.text(title, 30, y + 9, 4, color);
    raster.text(subtitle, 31, y + 44, 2, [153, 179, 187]);
    for (let x = 450; x < 500; x += 8) {
      raster.rect(x, y + 12, 3, 36, color);
    }
  });
}
letter(labels, labelLines);

// The expanded facility's wayfinding: sector headers, relay plates and pickup/beacon labels.
const labels2 = new Raster(512, 512, [13, 28, 38]);
letter(labels2, [
  ['GANTRY', 'GAPS 2M 2M 3M / JUMP', [88, 222, 230]],
  ['REACTOR', 'WARDEN W-01 / DANGER', [255, 112, 72]],
  ['EXTRACTION', 'PAD 09 / PURGE SAFE', [104, 239, 181]],
  ['RELAY', 'COOLANT VENT >', [255, 182, 72]],
  ['CHECKPOINT', 'SUIT REBOOT STATION', [104, 239, 181]],
  ['DATA CORE', 'ARCHIVE SHARD', [88, 222, 230]],
  ['MED KIT', 'SUIT SEALANT', [104, 239, 181]],
  ['OVERCHARGE', 'V-7 COIL BOOST', [255, 182, 72]],
]);

const hazard = new Raster(128, 128, [225, 151, 37]);
for (let y = 0; y < 128; y++) {
  for (let x = 0; x < 128; x++) {
    if ((x + y) % 64 < 27) hazard.pixel(x, y, [22, 35, 45]);
  }
}
hazard.noise(3, 70);

function normalFrom(raster, scale) {
  const result = new Raster(raster.width, raster.height, [128, 128, 255]);
  const heightAt = (x, y) => {
    const col = (x + raster.width) % raster.width;
    const row = (y + raster.height) % raster.height;
    return raster.data[(row * raster.width + col) * 4] / 255;
  };
  for (let y = 0; y < raster.height; y++) {
    for (let x = 0; x < raster.width; x++) {
      const dx = (heightAt(x - 1, y) - heightAt(x + 1, y)) * scale;
      const dy = (heightAt(x, y - 1) - heightAt(x, y + 1)) * scale;
      const length = Math.sqrt(dx * dx + dy * dy + 1);
      result.pixel(x, y, [
        128 + (dx / length) * 127,
        128 + (dy / length) * 127,
        128 + 127 / length,
      ]);
    }
  }
  return result;
}

const textures = {
  'bulkhead-albedo.png': wall,
  'bulkhead-normal.png': normalFrom(wall, 2),
  'deck-albedo.png': deck,
  'deck-normal.png': normalFrom(deck, 2.3),
  'signage.png': labels,
  'signage-2.png': labels2,
  'hazard-stripes.png': hazard,
};
const textureBytes = new Map();
for (const [name, raster] of Object.entries(textures)) {
  const bytes = png(raster);
  textureBytes.set(name, bytes);
  await writeFile(join(OUTPUT, name), bytes);
}

const MATERIALS = {
  wall: {
    color: [0.85, 0.9, 0.94, 1],
    metal: 0.3,
    rough: 0.7,
    map: 'bulkhead-albedo.png',
    normal: 'bulkhead-normal.png',
  },
  deck: {
    color: [0.8, 0.87, 0.91, 1],
    metal: 0.65,
    rough: 0.65,
    map: 'deck-albedo.png',
    normal: 'deck-normal.png',
  },
  dark: { color: [0.055, 0.085, 0.115, 1], metal: 0.75, rough: 0.4 },
  edge: { color: [0.27, 0.35, 0.4, 1], metal: 0.8, rough: 0.32 },
  armor: { color: [0.32, 0.36, 0.34, 1], metal: 0.4, rough: 0.44 },
  weapon: { color: [0.095, 0.145, 0.19, 1], metal: 0.7, rough: 0.35 },
  black: { color: [0.016, 0.024, 0.033, 1], metal: 0.15, rough: 0.86 },
  copper: { color: [0.48, 0.22, 0.105, 1], metal: 0.8, rough: 0.34 },
  amber: { color: [0.85, 0.34, 0.035, 1], metal: 0.45, rough: 0.48 },
  hazard: { color: [1, 1, 1, 1], metal: 0.2, rough: 0.65, map: 'hazard-stripes.png' },
  cyan: { color: [0.12, 0.67, 0.74, 1], emission: [0.12, 0.8, 1], metal: 0.25, rough: 0.25 },
  warm: { color: [1, 0.65, 0.18, 1], emission: [1, 0.38, 0.04], metal: 0.15, rough: 0.24 },
  white: { color: [0.74, 0.88, 0.91, 1], emission: [0.64, 0.86, 1], metal: 0.15, rough: 0.25 },
  green: { color: [0.05, 0.8, 0.51, 1], emission: [0.025, 0.72, 0.37], metal: 0.1, rough: 0.3 },
  screen: {
    color: [1, 1, 1, 1],
    emission: [0.55, 0.65, 0.65],
    metal: 0,
    rough: 0.75,
    map: 'signage.png',
  },
  screen2: {
    color: [1, 1, 1, 1],
    emission: [0.55, 0.65, 0.65],
    metal: 0,
    rough: 0.75,
    map: 'signage-2.png',
  },
  coolant: { color: [0.018, 0.22, 0.28, 1], emission: [0.025, 0.22, 0.3], metal: 0.55, rough: 0.2 },
};

const RING = [
  [1, 0],
  [0.8660254, 0.5],
  [0.5, 0.8660254],
  [0, 1],
  [-0.5, 0.8660254],
  [-0.8660254, 0.5],
  [-1, 0],
  [-0.8660254, -0.5],
  [-0.5, -0.8660254],
  [0, -1],
  [0.5, -0.8660254],
  [0.8660254, -0.5],
];

function normal(a, b, c) {
  const u = b.map((v, i) => v - a[i]);
  const v = c.map((value, i) => value - a[i]);
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const length = Math.sqrt(n.reduce((sum, value) => sum + value * value, 0));
  if (length < 1e-10) throw new Error('Degenerate asset triangle');
  return n.map((value) => value / length);
}

class Model {
  constructor(name) {
    this.name = name;
    this.nodes = [{ name, children: [] }];
    this.geometry = new Map();
    this.animations = [];
  }
  node(name, parent = 0, translation = [0, 0, 0], rotation) {
    const id = this.nodes.length;
    this.nodes.push({ name, translation, ...(rotation ? { rotation } : {}), children: [] });
    this.nodes[parent].children.push(id);
    return id;
  }
  triangle(
    node,
    material,
    a,
    b,
    c,
    uv = [
      [0, 0],
      [1, 0],
      [1, 1],
    ],
  ) {
    let parts = this.geometry.get(node);
    if (!parts) this.geometry.set(node, (parts = new Map()));
    let part = parts.get(material);
    if (!part) parts.set(material, (part = { positions: [], normals: [], uvs: [] }));
    const n = normal(a, b, c);
    part.positions.push(...a, ...b, ...c);
    part.normals.push(...n, ...n, ...n);
    part.uvs.push(...uv.flat());
  }
  quad(
    node,
    material,
    a,
    b,
    c,
    d,
    uv = [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  ) {
    this.triangle(node, material, a, b, c, uv.slice(0, 3));
    this.triangle(node, material, a, c, d, [uv[0], uv[2], uv[3]]);
  }
  box(node, material, center, size) {
    this.faces(node, material, center, size, [0, 1, 2, 3, 4, 5]);
  }
  /**
   * Selected faces of an axis-aligned box: 0 −Z, 1 +Z, 2 +X, 3 −X, 4 +Y, 5 −Y. Wall dressing
   * that is only ever seen from the room emits just its room-facing side.
   */
  faces(node, material, center, size, which) {
    const [x, y, z] = center;
    const [w, h, d] = size.map((value) => value / 2);
    const p = [
      [x - w, y - h, z - d],
      [x + w, y - h, z - d],
      [x + w, y + h, z - d],
      [x - w, y + h, z - d],
      [x - w, y - h, z + d],
      [x + w, y - h, z + d],
      [x + w, y + h, z + d],
      [x - w, y + h, z + d],
    ];
    const faces = [
      [0, 3, 2, 1],
      [5, 6, 7, 4],
      [1, 2, 6, 5],
      [4, 7, 3, 0],
      [3, 7, 6, 2],
      [4, 0, 1, 5],
    ];
    faces.forEach((face, index) => {
      if (!which.includes(index)) return;
      const uv =
        index < 4
          ? [
              [1, 1],
              [1, 0],
              [0, 0],
              [0, 1],
            ]
          : [
              [0, 0],
              [0, 1],
              [1, 1],
              [1, 0],
            ];
      this.quad(node, material, ...face.map((i) => p[i]), uv);
    });
  }
  /** The upward-facing top of a box only: a deck whose sides and underside are never seen. */
  top(node, material, center, size) {
    const [x, y, z] = center;
    const [w, d] = [size[0] / 2, size[1] / 2];
    this.quad(
      node,
      material,
      [x - w, y, z - d],
      [x - w, y, z + d],
      [x + w, y, z + d],
      [x + w, y, z - d],
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ],
    );
  }
  /** The downward-facing underside of a box only: a ceiling panel seen from the deck below. */
  under(node, material, center, size) {
    const [x, y, z] = center;
    const [w, d] = [size[0] / 2, size[1] / 2];
    this.quad(
      node,
      material,
      [x - w, y, z + d],
      [x - w, y, z - d],
      [x + w, y, z - d],
      [x + w, y, z + d],
      [
        [0, 0],
        [0, 1],
        [1, 1],
        [1, 0],
      ],
    );
  }
  bevel(node, material, center, size, inset = 0.05) {
    const [x, y, z] = center;
    const [w, h, d] = size.map((value) => value / 2);
    const b = Math.min(inset, w * 0.45, h * 0.45);
    const section = [
      [-w + b, -h],
      [w - b, -h],
      [w, -h + b],
      [w, h - b],
      [w - b, h],
      [-w + b, h],
      [-w, h - b],
      [-w, -h + b],
    ];
    const front = section.map(([px, py]) => [x + px, y + py, z - d]);
    const back = section.map(([px, py]) => [x + px, y + py, z + d]);
    for (let i = 1; i < 7; i++) {
      this.triangle(node, material, front[0], front[i + 1], front[i]);
      this.triangle(node, material, back[0], back[i], back[i + 1]);
    }
    for (let i = 0; i < 8; i++) {
      const next = (i + 1) % 8;
      this.quad(node, material, front[i], front[next], back[next], back[i]);
    }
  }
  cylinder(node, material, center, radius, length, axis = 1) {
    const other = [0, 1, 2].filter((value) => value !== axis);
    const cap = (sign) => center.map((value, i) => value + (i === axis ? (sign * length) / 2 : 0));
    const ring = (sign) =>
      RING.map(([a, b]) => {
        const p = cap(sign);
        p[other[0]] += a * radius;
        p[other[1]] += b * radius;
        return p;
      });
    const a = ring(-1);
    const b = ring(1);
    for (let i = 0; i < 12; i++) {
      const next = (i + 1) % 12;
      // The X/Z plane has opposite winding from X/Y and Y/Z.
      const order = axis === 1 ? [next, i] : [i, next];
      this.quad(node, material, a[order[0]], a[order[1]], b[order[1]], b[order[0]]);
      this.triangle(node, material, cap(-1), a[order[1]], a[order[0]]);
      this.triangle(node, material, cap(1), b[order[0]], b[order[1]]);
    }
  }
  sign(node, center, width, height, row, facing = 'south', material = 'screen') {
    const [x, y, z] = center;
    const uvs = [
      [0, (row + 1) / 8],
      [1, (row + 1) / 8],
      [1, row / 8],
      [0, row / 8],
    ];
    const w = width / 2;
    const h = height / 2;
    if (facing === 'south')
      this.quad(
        node,
        material,
        [x + w, y - h, z],
        [x - w, y - h, z],
        [x - w, y + h, z],
        [x + w, y + h, z],
        uvs,
      );
    if (facing === 'west')
      this.quad(
        node,
        material,
        [x, y - h, z - w],
        [x, y - h, z + w],
        [x, y + h, z + w],
        [x, y + h, z - w],
        uvs,
      );
    if (facing === 'east')
      this.quad(
        node,
        material,
        [x, y - h, z + w],
        [x, y - h, z - w],
        [x, y + h, z - w],
        [x, y + h, z + w],
        uvs,
      );
  }
  animation(name, tracks) {
    this.animations.push({ name, tracks });
  }
  async save(file) {
    const chunks = [];
    let offset = 0;
    const bufferViews = [];
    const accessors = [];
    const putBytes = (bytes, target) => {
      const start = offset;
      chunks.push(bytes);
      const padding = (4 - (bytes.length % 4)) % 4;
      if (padding) chunks.push(Buffer.alloc(padding));
      offset += bytes.length + padding;
      const index = bufferViews.length;
      bufferViews.push({
        buffer: 0,
        byteOffset: start,
        byteLength: bytes.length,
        ...(target ? { target } : {}),
      });
      return index;
    };
    const put = (values, size, target, bounds = false) => {
      const bytes = Buffer.alloc(values.length * 4);
      values.forEach((value, i) => {
        if (!Number.isFinite(value)) throw new Error(`${this.name}: non-finite geometry`);
        bytes.writeFloatLE(value, i * 4);
      });
      const view = putBytes(bytes, target);
      const accessor = {
        bufferView: view,
        componentType: 5126,
        count: values.length / size,
        type: ['SCALAR', 'VEC2', 'VEC3', 'VEC4'][size - 1],
      };
      if (bounds) {
        accessor.min = Array.from({ length: size }, (_, c) =>
          Math.min(...values.filter((_, i) => i % size === c)),
        );
        accessor.max = Array.from({ length: size }, (_, c) =>
          Math.max(...values.filter((_, i) => i % size === c)),
        );
      }
      accessors.push(accessor);
      return accessors.length - 1;
    };
    const used = [...new Set([...this.geometry.values()].flatMap((parts) => [...parts.keys()]))];
    const images = [];
    const glTextures = [];
    const maps = new Map();
    const texture = (name) => {
      if (maps.has(name)) return maps.get(name);
      const index = images.length;
      images.push({ name, mimeType: 'image/png', bufferView: putBytes(textureBytes.get(name)) });
      glTextures.push({ source: index, sampler: 0 });
      maps.set(name, index);
      return index;
    };
    const materials = used.map((name) => {
      const m = MATERIALS[name];
      return {
        name,
        pbrMetallicRoughness: {
          baseColorFactor: m.color,
          metallicFactor: m.metal,
          roughnessFactor: m.rough,
          ...(m.map ? { baseColorTexture: { index: texture(m.map) } } : {}),
        },
        ...(m.normal ? { normalTexture: { index: texture(m.normal), scale: 0.45 } } : {}),
        ...(m.emission ? { emissiveFactor: m.emission } : {}),
        ...(m.emission && m.map ? { emissiveTexture: { index: texture(m.map) } } : {}),
      };
    });
    const meshes = [];
    let triangles = 0;
    let primitives = 0;
    for (const [node, parts] of this.geometry) {
      const mesh = { name: this.nodes[node].name, primitives: [] };
      for (const [material, part] of parts) {
        mesh.primitives.push({
          attributes: {
            POSITION: put(part.positions, 3, 34962, true),
            NORMAL: put(part.normals, 3, 34962),
            TEXCOORD_0: put(part.uvs, 2, 34962),
          },
          material: used.indexOf(material),
          mode: 4,
        });
        triangles += part.positions.length / 9;
        primitives++;
      }
      this.nodes[node].mesh = meshes.length;
      meshes.push(mesh);
    }
    const animations = this.animations.map(({ name, tracks }) => ({
      name,
      samplers: tracks.map((track) => ({
        input: put(track.times, 1, undefined, true),
        output: put(track.values.flat(), track.path === 'rotation' ? 4 : 3),
        interpolation: 'LINEAR',
      })),
      channels: tracks.map((track, index) => ({
        sampler: index,
        target: { node: track.node, path: track.path },
      })),
    }));
    const json = {
      asset: {
        version: '2.0',
        generator: 'Aegis Sector Breach original procedural kit v1',
        copyright: 'Original Aegis project artwork, MIT',
      },
      scene: 0,
      scenes: [{ name: this.name, nodes: [0] }],
      nodes: this.nodes.map(({ children, ...node }) => ({
        ...node,
        ...(children.length ? { children } : {}),
      })),
      meshes,
      materials,
      ...(images.length
        ? {
            images,
            textures: glTextures,
            samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
          }
        : {}),
      ...(animations.length ? { animations } : {}),
      accessors,
      bufferViews,
      buffers: [{ byteLength: offset }],
    };
    let text = Buffer.from(JSON.stringify(json));
    text = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]);
    const binary = Buffer.concat(chunks);
    const header = Buffer.alloc(20);
    header.writeUInt32LE(0x46546c67, 0);
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(28 + text.length + binary.length, 8);
    header.writeUInt32LE(text.length, 12);
    header.writeUInt32LE(0x4e4f534a, 16);
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(binary.length, 0);
    binHeader.writeUInt32LE(0x004e4942, 4);
    const bytes = Buffer.concat([header, text, binHeader, binary]);
    await writeFile(join(OUTPUT, file), bytes);
    return {
      file,
      bytes: bytes.length,
      triangles,
      primitives,
      nodes: this.nodes.length,
      animations: animations.map((a) => ({ name: a.name, channels: a.channels.length })),
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }
}

function environment() {
  const model = new Model('Sector09_OrbitalFacility');
  // One node per zone, merged by material: each sector is a handful of draw calls.
  const ZONES = [
    ['ArrivalBay', 5.5],
    ['BreachThroat', 9.5],
    ['CoolantTransfer', 14.5],
    ['SecurityAirlock', 20.5],
    ['CargoSpine', 41.5],
    ['CoolantGantry', 63.5],
    ['ReactorCore', 85.5],
    ['ExtractionBay', Infinity],
  ];
  const zones = ZONES.map(([name]) => model.node(name));
  const zone = (z) => zones[ZONES.findIndex(([, limit]) => z < limit)];
  const at = (col, row) => floorplan.legend[floorplan.rows[row]?.[col]];
  const keyAt = (col, row) => floorplan.rows[row]?.[col];
  const worldX = (col) => floorplan.origin.x + col;
  const worldZ = (row) => floorplan.origin.z + floorplan.height - 1 - row;
  const SIDES = [
    [0, 1, 'south'],
    [0, -1, 'north'],
    [1, 0, 'east'],
    [-1, 0, 'west'],
  ];
  for (let row = 0; row < floorplan.height; row++) {
    for (let col = 0; col < floorplan.width; col++) {
      const cell = at(col, row);
      const x = worldX(col);
      const z = worldZ(row);
      const node = zone(z);
      if (cell.solid && !cell.door && cell.ceil < 3.9) {
        // A cargo container: freestanding cover under the deck ceiling, not a bulkhead.
        const h = cell.ceil;
        model.bevel(node, 'armor', [x, h / 2, z], [0.98, h - 0.02, 0.98], 0.06);
        for (const y of [0.35, h - 0.45]) model.box(node, 'amber', [x, y, z], [1, 0.12, 1]);
        model.box(node, 'edge', [x, h - 0.02, z], [0.9, 0.04, 0.9]);
        model.under(node, 'dark', [x, 4, z], [1, 1]);
        continue;
      }
      if (cell.solid && !cell.door) {
        const reactor = keyAt(col, row) === 'R';
        for (const [dc, dr, face] of SIDES) {
          const neighbor = at(col + dc, row + dr);
          if (neighbor === undefined || (neighbor.solid && !neighbor.door)) continue;
          const horizontal = dc !== 0;
          const cx = x + dc * 0.505;
          const cz = z - dr * 0.505;
          // Only the room-facing side of each trim is ever visible: emit just that face.
          const front = dc === 1 ? 2 : dc === -1 ? 3 : dr === 1 ? 0 : 1;
          const panel = (material, c, s, extra = []) =>
            model.faces(node, material, c, s, [front, ...extra]);
          if (reactor) {
            // The reactor column: dark containment plates split by glowing coolant channels.
            panel(
              'wall',
              [cx - dc * 0.026, 1.94, cz + dr * 0.026],
              horizontal ? [0.05, 3.88, 1] : [1, 3.88, 0.05],
            );
            panel(
              'coolant',
              [cx - dc * 0.012, 1.9, cz + dr * 0.012],
              horizontal ? [0.024, 3.2, 0.7] : [0.7, 3.2, 0.024],
            );
            panel(
              'cyan',
              [cx - dc * 0.006, 1.9, cz + dr * 0.006],
              horizontal ? [0.012, 3.0, 0.08] : [0.08, 3.0, 0.012],
            );
            continue;
          }
          // Dress inward into the solid cell, not across the player's collision boundary.
          if (horizontal) {
            panel('wall', [cx - dc * 0.026, 1.56, z], [0.05, 3.12, 1]);
            panel('wall', [cx - dc * 0.026, 3.715, z], [0.05, 0.33, 1], [5]);
            panel('dark', [x + dc * 0.3, 3.335, z], [0.05, 0.43, 1]);
          } else {
            panel('wall', [x, 1.94, cz + dr * 0.026], [1, 3.88, 0.05]);
          }
          for (const y of [0.18, 2.75, 3.74]) {
            panel(
              'edge',
              [cx - dc * 0.012, y, cz + dr * 0.012],
              horizontal ? [0.024, 0.1, 1] : [1, 0.1, 0.024],
            );
          }
          panel(
            'dark',
            [cx - dc * 0.01, 1.9, cz + dr * 0.01],
            horizontal ? [0.022, 3.8, 0.045] : [0.045, 3.8, 0.022],
          );
          if ((col + row) % 2 === 0 && z > 9) {
            panel(
              neighbor.hazard ? 'cyan' : 'warm',
              [cx - dc * 0.009, 2.94, cz + dr * 0.009],
              horizontal ? [0.02, 0.1, 0.64] : [0.64, 0.1, 0.02],
            );
          }
          if ((face === 'east' || face === 'west') && z < 21) {
            model.cylinder(node, 'copper', [x + dc * 0.42, 3.32, z], 0.075, 1, 2);
            model.cylinder(node, 'dark', [x + dc * 0.42, 3.32, z], 0.08, 0.075, 2);
          }
        }
        continue;
      }
      model.top(node, cell.hazard ? 'dark' : 'deck', [x, cell.floor, z], [1, 1]);
      model.under(node, 'dark', [x, 4, z], [1, 1]);
      if ((col + row) % 3 === 0) model.faces(node, 'edge', [x, 3.96, z], [0.045, 0.08, 1], [5]);
      if (!cell.hazard) continue;
      model.top(node, 'coolant', [x, -0.5, z], [1, 1]);
      for (const offset of [-0.29, 0.28]) {
        model.top(node, 'cyan', [x + offset, -0.4935, z], [0.015, 0.78]);
      }
      // Deep pit walls make the missing deck unmistakable; there is no collision-free fake bridge.
      for (const [dc, dr] of SIDES) {
        const neighbor = at(col + dc, row + dr);
        if (neighbor === undefined || neighbor.hazard) continue;
        const horizontal = dc !== 0;
        const bx = x + dc * 0.51;
        const bz = z - dr * 0.51;
        const inward = dc === 1 ? 3 : dc === -1 ? 2 : dr === 1 ? 1 : 0;
        model.faces(node, 'wall', [bx, -1.5, bz], horizontal ? [0.02, 3, 1] : [1, 3, 0.02], [
          inward,
        ]);
        if (neighbor.solid) continue;
        // Hazard striping on the walkable lip, a few millimetres proud of the deck.
        model.top(
          node,
          'hazard',
          [x + dc * 0.6, 0.006, z - dr * 0.6],
          horizontal ? [0.2, 1] : [1, 0.2],
        );
      }
    }
  }
  // Coolant-transfer lip markers around the original pit.
  for (const x of [-1.25, 1.25]) {
    for (const z of [10.15, 14.2]) {
      model.box(zones[2], 'dark', [x, 0.065, z], [0.3, 0.13, 0.32]);
      model.box(zones[2], 'cyan', [x, 0.135, z], [0.2, 0.016, 0.19]);
    }
  }
  // Flush wayfinding: small architectural lights, not a field of arbitrary decorative props.
  const fixtures = [
    ...[1, 3, 9, 10, 14, 15, 17, 19].map((z) => [z, z < 5 || z > 15 ? 2.2 : 0.55, 'white']),
    ...[22, 43, 65].map((z) => [z, 0.55, 'white']),
    ...[26, 30, 34, 38].map((z) => [z, 6.5, 'white']),
    ...[46, 50, 55, 61].map((z) => [z, 2.2, 'cyan']),
    ...[68, 72, 80, 84].map((z) => [z, 6.5, 'cyan']),
    ...[87, 89].map((z) => [z, 1.4, 'green']),
  ];
  for (const [z, width, light] of fixtures) {
    const n = zone(z);
    for (const x of [-width, width]) {
      model.box(n, 'edge', [x, 3.94, z], [0.28, 0.1, 0.78]);
      model.box(n, z > 10 && z < 15 ? 'cyan' : light, [x, 3.88, z], [0.18, 0.014, 0.66]);
    }
  }
  model.sign(zones[0], [0, 3.05, 5.488], 3.6, 0.45, 0);
  model.sign(zones[0], [4.488, 2.95, 2], 2.8, 0.35, 1, 'west');
  model.sign(zones[2], [0, 3.4, 11.48], 2.8, 0.35, 2);
  model.sign(zones[3], [0, 3.05, 19.488], 3.5, 0.44, 3);
  // Sector headers over each gate, and a plate above every reactor relay.
  model.sign(zones[4], [0, 3.05, 40.488], 3.5, 0.44, 0, 'south', 'screen2');
  model.sign(zones[5], [0, 3.05, 62.488], 3.5, 0.44, 1, 'south', 'screen2');
  model.sign(zones[6], [0, 3.05, 84.488], 3.5, 0.44, 2, 'south', 'screen2');
  model.sign(zones[6], [8.488, 2.95, 77], 2.2, 0.28, 3, 'west', 'screen2');
  model.sign(zones[6], [-8.488, 2.95, 77], 2.2, 0.28, 3, 'east', 'screen2');
  model.sign(zones[6], [5, 2.95, 84.488], 2.2, 0.28, 3, 'south', 'screen2');
  for (const x of [-3.5, 3.5]) {
    model.bevel(zones[7], 'dark', [x * 0.5, 1.5, 89.53], [1.3, 3, 0.1], 0.12);
  }
  // Arrival-bay service stacks occupy the already-solid upper wall, never walkable floor.
  for (const x of [-2.8, 2.8]) {
    model.bevel(zones[0], 'dark', [x, 1.48, 5.52], [1.25, 2.65, 0.09], 0.1);
    for (const y of [0.6, 1.4, 2.2]) {
      model.box(zones[0], 'edge', [x, y, 5.463], [1.05, 0.55, 0.02]);
      model.box(zones[0], 'warm', [x + 0.39, y, 5.445], [0.04, 0.34, 0.02]);
    }
  }
  // Security-room equipment racks flank Airlock 07 in the solid north wall.
  for (const x of [-3.5, 3.5]) {
    model.bevel(zones[3], 'dark', [x, 1.5, 19.53], [1.3, 3, 0.1], 0.12);
    for (let y = 0.5; y < 2.8; y += 0.4) {
      model.box(zones[3], 'edge', [x, y, 19.47], [0.95, 0.22, 0.03]);
      model.box(zones[3], 'cyan', [x + 0.35, y, 19.443], [0.055, 0.075, 0.012]);
    }
  }
  return model;
}
function robot() {
  const m = new Model('Kestrel_K09_SecurityRobot');
  const body = m.node('Chassis', 0, [0, 1.1, 0]);
  m.bevel(body, 'dark', [0, 0.04, 0], [0.43, 0.53, 0.37], 0.08);
  m.bevel(body, 'amber', [0, 0.19, -0.08], [0.58, 0.5, 0.4], 0.12);
  m.bevel(body, 'edge', [0, -0.1, -0.05], [0.36, 0.24, 0.43], 0.045);
  const plate = m.node('ImpactPlate', body);
  m.bevel(plate, 'black', [0, 0.18, -0.284], [0.36, 0.22, 0.03], 0.045);
  // Paired ceramic shoulder caps, a dark breastplate and a triangular optic read as
  // one silhouette against the narrow, horizontal equipment lights behind K-09.
  for (const side of [-1, 1]) {
    m.box(plate, 'white', [side * 0.135, 0.185, -0.306], [0.043, 0.13, 0.012]);
  }
  m.cylinder(body, 'dark', [0, -0.22, 0], 0.16, 0.15);
  m.bevel(body, 'armor', [0, -0.32, 0], [0.4, 0.21, 0.29], 0.045);
  for (const x of [-0.12, 0.12]) m.cylinder(body, 'copper', [x, 0.03, 0.24], 0.038, 0.39);
  const neck = m.node('Neck', body, [0, 0.48, 0]);
  m.cylinder(neck, 'edge', [0, 0.025, 0], 0.095, 0.15);
  const head = m.node('OpticHead', neck, [0, 0.14, -0.015]);
  m.bevel(head, 'dark', [0, 0.035, 0], [0.43, 0.29, 0.32], 0.065);
  m.bevel(head, 'amber', [0, 0.095, 0.02], [0.45, 0.19, 0.33], 0.055);
  m.bevel(head, 'black', [0, 0.025, -0.173], [0.36, 0.16, 0.042], 0.025);
  m.cylinder(head, 'warm', [0, 0.04, -0.205], 0.055, 0.028, 2);
  for (const side of [-1, 1])
    m.cylinder(head, 'warm', [side * 0.09, 0.005, -0.201], 0.022, 0.021, 2);
  m.cylinder(head, 'edge', [-0.23, 0.03, 0], 0.07, 0.04, 0);
  const leftLeg = m.node('Leg_L', 0, [-0.18, 0.78, 0]);
  const rightLeg = m.node('Leg_R', 0, [0.18, 0.78, 0.03]);
  for (const leg of [leftLeg, rightLeg]) {
    m.cylinder(leg, 'dark', [0, -0.05, 0], 0.095, 0.24, 0);
    m.bevel(leg, 'armor', [0, -0.18, 0], [0.2, 0.34, 0.24], 0.055);
    m.cylinder(leg, 'edge', [0, -0.36, -0.005], 0.085, 0.235, 0);
    m.bevel(leg, 'dark', [0, -0.53, 0.02], [0.15, 0.32, 0.18], 0.032);
    m.bevel(leg, 'armor', [0, -0.53, -0.085], [0.21, 0.3, 0.09], 0.035);
    m.cylinder(leg, 'copper', [0.09, -0.54, 0.09], 0.021, 0.29);
    m.bevel(leg, 'dark', [0, -0.715, -0.07], [0.25, 0.13, 0.4], 0.035);
    m.box(leg, 'edge', [0, -0.723, -0.195], [0.23, 0.08, 0.09]);
  }
  const leftArm = m.node('Arm_L', body, [-0.31, 0.27, 0]);
  const rightArm = m.node('Arm_R', body, [0.31, 0.27, 0]);
  for (const arm of [leftArm, rightArm]) {
    m.cylinder(arm, 'edge', [0, 0, 0], 0.085, 0.14, 0);
    m.bevel(arm, 'armor', [0, -0.09, 0.005], [0.16, 0.23, 0.28], 0.042);
    m.bevel(arm, 'white', [0, -0.015, -0.08], [0.152, 0.075, 0.16], 0.018);
    m.cylinder(arm, 'dark', [0, -0.24, -0.025], 0.055, 0.16, 0);
    m.bevel(arm, 'dark', [0, -0.25, -0.15], [0.15, 0.16, 0.32], 0.035);
    m.box(arm, 'amber', [0, -0.21, -0.13], [0.155, 0.07, 0.19]);
  }
  m.cylinder(rightArm, 'edge', [0, -0.23, -0.33], 0.07, 0.25, 2);
  m.cylinder(rightArm, 'black', [0, -0.23, -0.465], 0.051, 0.03, 2);
  m.node('EnemyMuzzle', rightArm, [0, -0.23, -0.487]);
  m.sign(body, [0, 0.365, -0.284], 0.29, 0.036, 4);
  m.animation('SentinelIdle', [
    {
      node: head,
      path: 'translation',
      times: [0, 1.1, 2.2],
      values: [
        [0, 0.14, -0.015],
        [0, 0.147, -0.015],
        [0, 0.14, -0.015],
      ],
    },
    {
      node: leftArm,
      path: 'translation',
      times: [0, 1.1, 2.2],
      values: [
        [-0.31, 0.27, 0],
        [-0.31, 0.278, 0],
        [-0.31, 0.27, 0],
      ],
    },
  ]);
  m.animation('ReturnFire', [
    {
      node: rightArm,
      path: 'translation',
      times: [0, 0.04, 0.18],
      values: [
        [0.31, 0.27, 0],
        [0.31, 0.285, 0.07],
        [0.31, 0.27, 0],
      ],
    },
  ]);
  const shutdown = [
    {
      node: body,
      path: 'translation',
      times: [0, 0.2, 0.55],
      values: [
        [0, 1.1, 0],
        [0, 0.92, 0.02],
        [0, 0.66, -0.02],
      ],
    },
    {
      node: body,
      path: 'rotation',
      times: [0, 0.2, 0.55],
      values: [
        [0, 0, 0, 1],
        [0.08, 0, 0, 0.996795],
        [0.21, 0, 0, 0.977701],
      ],
    },
    {
      node: head,
      path: 'rotation',
      times: [0, 0.18, 0.55],
      values: [
        [0, 0, 0, 1],
        [0.12, 0, 0, 0.992774],
        [0.24, 0, 0, 0.970773],
      ],
    },
  ];
  m.animation('Shutdown', shutdown);
  // Telegraph: the optic head lifts and the weapon arm comes up while K-series acquire; the arm
  // rises in place so the pose stays inside the sentry's hit box.
  m.animation('Alert', [
    {
      node: head,
      path: 'translation',
      times: [0, 0.25, 0.5],
      values: [
        [0, 0.16, -0.03],
        [0, 0.17, -0.03],
        [0, 0.16, -0.03],
      ],
    },
    {
      node: rightArm,
      path: 'translation',
      times: [0, 0.5],
      values: [
        [0.31, 0.3, 0],
        [0.31, 0.3, 0],
      ],
    },
  ]);
  // A hit knocks the chassis back before the servos recover.
  m.animation('Stagger', [
    {
      node: body,
      path: 'rotation',
      times: [0, 0.05, 0.17],
      values: [
        [0, 0, 0, 1],
        [-0.09, 0, 0, 0.995942],
        [0, 0, 0, 1],
      ],
    },
  ]);
  // A dead snapshot can arrive without its event; do not loop the collapse from that state.
  m.animation(
    'Offline',
    shutdown.map(({ node, path, values }) => ({
      node,
      path,
      times: [0, 1],
      values: [values.at(-1), values.at(-1)],
    })),
  );
  return m;
}

function weapon() {
  const m = new Model('Vaultline_V7_CoilRifle');
  const gun = m.node('WeaponBody');
  // Camera-local metres: muzzle points -Z, with no offset baked into the attachment root.
  m.bevel(gun, 'dark', [0, 0, 0], [0.17, 0.19, 0.57], 0.035);
  m.bevel(gun, 'weapon', [0, 0.053, -0.04], [0.19, 0.13, 0.49], 0.04);
  m.bevel(gun, 'edge', [0, -0.025, -0.33], [0.145, 0.115, 0.21], 0.025);
  m.cylinder(gun, 'dark', [0, 0.008, -0.46], 0.054, 0.23, 2);
  m.cylinder(gun, 'edge', [0, 0.008, -0.54], 0.071, 0.055, 2);
  m.cylinder(gun, 'black', [0, 0.008, -0.573], 0.044, 0.016, 2);
  for (const z of [-0.26, -0.34, -0.42]) {
    m.box(gun, 'copper', [0, 0.044, z], [0.15, 0.035, 0.022]);
    m.box(gun, 'cyan', [0.076, 0.02, z], [0.01, 0.033, 0.028]);
  }
  m.bevel(gun, 'black', [0, -0.12, 0.1], [0.105, 0.2, 0.14], 0.027);
  m.bevel(gun, 'dark', [0, -0.135, -0.095], [0.112, 0.22, 0.18], 0.025);
  m.box(gun, 'amber', [0, -0.234, -0.095], [0.12, 0.027, 0.16]);
  m.bevel(gun, 'weapon', [0, -0.015, 0.33], [0.14, 0.17, 0.24], 0.035);
  m.box(gun, 'black', [0, -0.015, 0.465], [0.16, 0.18, 0.035]);
  const sight = m.node('ReflexSight', gun, [0, 0.13, 0.075]);
  m.bevel(sight, 'dark', [0, 0, 0], [0.125, 0.07, 0.145], 0.017);
  m.box(sight, 'edge', [-0.052, 0.06, -0.035], [0.018, 0.12, 0.023]);
  m.box(sight, 'edge', [0.052, 0.06, -0.035], [0.018, 0.12, 0.023]);
  m.box(sight, 'edge', [0, 0.116, -0.035], [0.12, 0.016, 0.023]);
  m.box(sight, 'cyan', [0, 0.018, 0.061], [0.035, 0.012, 0.008]);
  m.box(gun, 'cyan', [0.099, 0.039, 0.16], [0.008, 0.027, 0.055]);
  m.sign(gun, [0.099, 0.025, 0.045], 0.17, 0.022, 5, 'east');
  const bolt = m.node('ChargeBolt', gun, [0.098, 0.042, 0.005]);
  m.box(bolt, 'edge', [0, 0, 0], [0.024, 0.025, 0.078]);
  const hands = m.node('PressureSuitArms');
  m.bevel(hands, 'black', [0, -0.155, 0.115], [0.13, 0.12, 0.14], 0.038);
  m.bevel(hands, 'armor', [0.06, -0.29, 0.27], [0.18, 0.17, 0.35], 0.04);
  m.bevel(hands, 'dark', [0.1, -0.4, 0.41], [0.21, 0.19, 0.27], 0.04);
  m.bevel(hands, 'black', [-0.055, -0.1, -0.27], [0.19, 0.1, 0.17], 0.027);
  m.bevel(hands, 'armor', [-0.185, -0.21, -0.095], [0.16, 0.17, 0.39], 0.045);
  m.bevel(hands, 'dark', [-0.24, -0.29, 0.14], [0.2, 0.2, 0.28], 0.047);
  m.box(hands, 'amber', [-0.18, -0.148, -0.12], [0.17, 0.029, 0.07]);
  m.node('Muzzle', gun, [0, 0.008, -0.589]);
  m.animation('Fire', [
    {
      node: gun,
      path: 'translation',
      times: [0, 0.035, 0.09, 0.18],
      values: [
        [0, 0, 0],
        [0, 0.012, 0.06],
        [0, 0.004, 0.022],
        [0, 0, 0],
      ],
    },
    {
      node: bolt,
      path: 'translation',
      times: [0, 0.035, 0.11, 0.18],
      values: [
        [0.098, 0.042, 0.005],
        [0.098, 0.042, 0.055],
        [0.098, 0.042, 0.025],
        [0.098, 0.042, 0.005],
      ],
    },
  ]);
  return m;
}

function door() {
  const m = new Model('PressureSeal_BlastDoor');
  // Cell-centred origin; closed leaves fill the authoritative 1 x 4 x 1 door cell.
  const leaf = m.node('DoorLeaf');
  m.box(leaf, 'dark', [0, 2, 0], [1, 4, 0.9]);
  for (const z of [-0.461, 0.461]) {
    m.bevel(leaf, 'armor', [0, 1.95, z], [0.87, 3.63, 0.028], 0.11);
    m.box(leaf, 'dark', [0, 1.95, z + (z < 0 ? -0.02 : 0.02)], [0.035, 3.2, 0.02]);
    for (const x of [-0.33, 0.33])
      m.box(leaf, 'edge', [x, 1.8, z + (z < 0 ? -0.02 : 0.02)], [0.055, 2.7, 0.018]);
    m.box(leaf, 'hazard', [0, 0.26, z + (z < 0 ? -0.027 : 0.027)], [0.81, 0.22, 0.012]);
    m.box(leaf, 'warm', [0, 2.65, z + (z < 0 ? -0.027 : 0.027)], [0.5, 0.045, 0.013]);
  }
  m.sign(leaf, [0, 2.32, -0.499], 0.73, 0.093, 6);
  m.animation('Open', [
    {
      node: leaf,
      path: 'translation',
      times: [0, 0.15, 0.55, 0.8],
      values: [
        [0, 0, 0],
        [0, 0.2, 0],
        [0, 3.8, 0],
        [0, 4.1, 0],
      ],
    },
  ]);
  return m;
}

function panel() {
  const m = new Model('BreachLock_Panel');
  // This panel is viewed from the west. It occupies the existing box, not the wall behind it.
  m.box(0, 'dark', [0.035, 1.6, 0], [0.53, 1.6, 1.2]);
  m.bevel(0, 'edge', [-0.25, 1.6, 0], [0.04, 1.48, 1.07], 0.035);
  m.box(0, 'black', [-0.278, 1.75, 0], [0.016, 0.83, 0.9]);
  m.sign(0, [-0.29, 1.94, 0], 0.86, 0.11, 1, 'west');
  const indicator = m.node('LockIndicator', 0, [0, 1.51, 0]);
  m.box(indicator, 'amber', [-0.289, 0, 0], [0.012, 0.26, 0.29]);
  m.box(indicator, 'warm', [-0.297, 0, 0], [0.006, 0.18, 0.2]);
  for (const z of [-0.4, 0.4]) m.box(0, 'hazard', [-0.28, 1.05, z], [0.018, 0.22, 0.13]);
  const status = m.node('LockStatus', 0, [0, 1.25, 0]);
  m.nodes[status].scale = [0, 0, 0];
  m.box(status, 'green', [-0.292, 0, 0], [0.013, 0.04, 0.54]);
  m.animation('Unlock', [
    {
      node: indicator,
      path: 'scale',
      times: [0, 0.2],
      values: [
        [1, 1, 1],
        [0, 0, 0],
      ],
    },
    {
      node: status,
      path: 'scale',
      times: [0, 0.2],
      values: [
        [0, 0, 0],
        [1, 1, 1],
      ],
    },
  ]);
  // The terminal unlocked pose, for state-driven relays that may be reconstructed mid-run.
  m.animation('Vented', [
    {
      node: indicator,
      path: 'scale',
      times: [0, 1],
      values: [
        [0, 0, 0],
        [0, 0, 0],
      ],
    },
    {
      node: status,
      path: 'scale',
      times: [0, 1],
      values: [
        [1, 1, 1],
        [1, 1, 1],
      ],
    },
  ]);
  return m;
}

/** A data core: a cyan archive shard held in a graphite cradle. Feet at origin, about 1.1 m tall. */
function dataCore() {
  const m = new Model('DataCore_ArchiveShard');
  m.cylinder(0, 'dark', [0, 0.03, 0], 0.22, 0.06);
  m.cylinder(0, 'edge', [0, 0.075, 0], 0.16, 0.03);
  const shard = m.node('Shard', 0, [0, 0.78, 0], [0, 0.3826834, 0, 0.9238795]);
  m.bevel(shard, 'cyan', [0, 0, 0], [0.16, 0.42, 0.16], 0.07);
  m.bevel(shard, 'white', [0, 0.27, 0], [0.09, 0.12, 0.09], 0.04);
  m.bevel(shard, 'white', [0, -0.27, 0], [0.09, 0.12, 0.09], 0.04);
  for (const angle of [0, 2.0943951, 4.1887902]) {
    const x = Math.cos(angle) * 0.19;
    const z = Math.sin(angle) * 0.19;
    m.box(0, 'edge', [x, 0.42, z], [0.035, 0.72, 0.035]);
    m.box(0, 'copper', [x * 0.75, 0.79, z * 0.75], [0.05, 0.03, 0.05]);
  }
  m.cylinder(0, 'copper', [0, 0.79, 0], 0.15, 0.025);
  m.sign(0, [0, 0.16, -0.17], 0.3, 0.038, 5, 'south', 'screen2');
  return m;
}

/** A med kit: a sealed suit-sealant case on a short stand, green cross toward every side. */
function medKit() {
  const m = new Model('MedKit_SuitSealant');
  m.box(0, 'dark', [0, 0.25, 0], [0.12, 0.5, 0.12]);
  m.bevel(0, 'white', [0, 0.68, 0], [0.46, 0.3, 0.3], 0.05);
  m.box(0, 'dark', [0, 0.85, 0], [0.2, 0.04, 0.05]);
  for (const z of [-0.152, 0.152]) {
    m.box(0, 'green', [0, 0.68, z], [0.17, 0.05, 0.008]);
    m.box(0, 'green', [0, 0.68, z], [0.05, 0.17, 0.008]);
  }
  for (const x of [-0.232, 0.232]) {
    m.box(0, 'green', [x, 0.68, 0], [0.008, 0.05, 0.17]);
    m.box(0, 'green', [x, 0.68, 0], [0.008, 0.17, 0.05]);
  }
  m.sign(0, [0, 0.58, -0.153], 0.36, 0.045, 6, 'south', 'screen2');
  return m;
}

/** The Vaultline overcharge: an amber coil module that clips onto the V-7. */
function overchargeModule() {
  const m = new Model('Vaultline_Overcharge');
  m.box(0, 'dark', [0, 0.25, 0], [0.14, 0.5, 0.14]);
  const coil = m.node('Coil', 0, [0, 0.78, 0]);
  m.cylinder(coil, 'dark', [0, 0, 0], 0.1, 0.5, 0);
  m.cylinder(coil, 'warm', [0, 0, 0], 0.06, 0.54, 0);
  for (const x of [-0.18, -0.06, 0.06, 0.18]) m.cylinder(coil, 'copper', [x, 0, 0], 0.13, 0.04, 0);
  m.bevel(coil, 'amber', [0, -0.15, 0], [0.32, 0.08, 0.18], 0.03);
  m.sign(0, [0, 0.55, -0.071], 0.4, 0.05, 7, 'south', 'screen2');
  return m;
}

/**
 * A checkpoint beacon: flush floor markings in an amber `Waiting` state and a green `Online` one.
 * Both are constant poses selected by state, so a reloaded page shows the right colour at once.
 */
function beacon() {
  const m = new Model('Checkpoint_RebootBeacon');
  m.box(0, 'dark', [0, 0.004, 0], [2.6, 0.008, 1.1]);
  const waiting = m.node('Waiting', 0);
  const online = m.node('Online', 0);
  m.nodes[online].scale = [0, 0, 0];
  for (const [node, light] of [
    [waiting, 'warm'],
    [online, 'green'],
  ]) {
    for (const x of [-1.25, 1.25]) m.box(node, light, [x, 0.012, 0], [0.05, 0.006, 1.0]);
    for (const z of [-0.5, 0.5]) m.box(node, light, [0, 0.012, z], [2.45, 0.006, 0.05]);
    for (let i = -2; i <= 2; i++) m.box(node, light, [i * 0.42, 0.012, 0], [0.22, 0.006, 0.08]);
  }
  const hold = (name, a, b) =>
    m.animation(name, [
      { node: waiting, path: 'scale', times: [0, 1], values: [a, a] },
      { node: online, path: 'scale', times: [0, 1], values: [b, b] },
    ]);
  hold('Waiting', [1, 1, 1], [0, 0, 0]);
  hold('Online', [0, 0, 0], [1, 1, 1]);
  return m;
}

function extraction() {
  const m = new Model('Extraction_Airlock07');
  // Floor markings are only a few millimetres high. No decorative obstacle in the trigger.
  m.box(0, 'dark', [0, 0.007, 0], [3.6, 0.014, 1.85]);
  for (const x of [-1.74, 1.74]) m.box(0, 'green', [x, 0.017, 0], [0.055, 0.006, 1.8]);
  for (const z of [-0.88, 0.88]) m.box(0, 'green', [0, 0.017, z], [3.5, 0.006, 0.055]);
  for (let i = 0; i < 5; i++) {
    const z = -0.6 + i * 0.25;
    m.box(0, 'armor', [-0.25, 0.017, z], [0.29, 0.005, 0.04]);
    m.box(0, 'armor', [0.25, 0.017, z], [0.29, 0.005, 0.04]);
  }
  return m;
}

/**
 * The win ending: an isolated animation set, never the gameplay world. Extraction shuttle EX-09
 * clears the station's docking spine and the vented reactor blooms behind it. `ending-eye` and
 * `ending-target` drive the cinematic camera; `Departure` lasts ten seconds.
 */
function endingScene() {
  const m = new Model('Sector09_Extraction');
  const quatZ = (angle) => [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)];
  const station = m.node('Station');
  m.cylinder(station, 'armor', [0, 0, 0], 6, 34, 2);
  m.cylinder(station, 'dark', [0, 0, 17.5], 4.2, 1.5, 2);
  m.cylinder(station, 'edge', [0, 0, -17.5], 7.5, 2, 2);
  for (let i = 0; i < 24; i++) {
    const segment = m.node(`Ring${i}`, station, [0, 0, -4], quatZ((i / 24) * Math.PI * 2));
    m.box(segment, i % 6 === 0 ? 'armor' : 'armor', [0, 24, 0], [6.4, 3, 5]);
    m.box(segment, 'dark', [0, 22.4, 0], [6.4, 0.2, 5.2]);
    m.box(segment, i % 2 === 0 ? 'warm' : 'white', [0, 22.3, 2.4], [2.6, 0.4, 0.2]);
  }
  for (let i = 0; i < 4; i++) {
    const spoke = m.node(`Spoke${i}`, station, [0, 0, -4], quatZ((i / 4) * Math.PI * 2 + 0.26));
    m.box(spoke, 'dark', [0, 14, 0], [1.6, 17, 1.6]);
  }
  for (const z of [-10, -2, 6, 12]) {
    m.box(station, 'amber', [0, 6.05, z], [2.5, 0.2, 1.2]);
    m.box(station, 'cyan', [6.05, 0, z], [0.2, 1.4, 1.4]);
  }
  const flash = m.node('PurgeFlash', station, [0, 0, -4]);
  m.nodes[flash].scale = [0, 0, 0];
  m.bevel(flash, 'cyan', [0, 0, 0], [16, 16, 16], 6);
  m.bevel(flash, 'white', [0, 0, 0], [9, 9, 9], 3.5);
  // Nose toward +Z, the direction it departs in; engines glow back toward the station.
  const shuttle = m.node('Shuttle', 0, [0, 0, 19]);
  m.bevel(shuttle, 'white', [0, 0, 0], [2.4, 1.3, 5.4], 0.35);
  m.bevel(shuttle, 'dark', [0, 0.55, 1.5], [1.6, 0.6, 1.8], 0.2);
  m.box(shuttle, 'cyan', [0, 0.7, 2.35], [1.2, 0.3, 0.1]);
  m.box(shuttle, 'armor', [0, -0.1, -0.6], [7, 0.22, 1.8]);
  m.box(shuttle, 'amber', [0, 0.02, -0.6], [7.05, 0.05, 0.4]);
  for (const x of [-0.75, 0.75]) {
    m.cylinder(shuttle, 'dark', [x, -0.1, -2.9], 0.45, 1.2, 2);
    m.cylinder(shuttle, 'warm', [x, -0.1, -3.55], 0.34, 0.12, 2);
  }
  m.sign(shuttle, [1.205, 0.1, 0], 1.8, 0.22, 2, 'east', 'screen2');
  const target = m.node('ending-target', 0, [0, 0, 19]);
  const eye = m.node('ending-eye', 0, [16, 5, 50]);
  m.animation('Departure', [
    {
      node: shuttle,
      path: 'translation',
      times: [0, 1.2, 5, 10],
      values: [
        [0, 0, 19],
        [0, 0.4, 24],
        [-6, 4, 80],
        [-16, 9, 175],
      ],
    },
    {
      node: target,
      path: 'translation',
      times: [0, 1.2, 5, 6.8, 10],
      values: [
        [0, 0, 19],
        [0, 0.4, 24],
        [-6, 4, 80],
        [0, 0, 0],
        [0, 0, 0],
      ],
    },
    {
      node: eye,
      path: 'translation',
      times: [0, 5, 10],
      values: [
        [16, 5, 50],
        [6, 8, 118],
        [-10, 14, 205],
      ],
    },
    {
      node: flash,
      path: 'scale',
      times: [0, 6.5, 7.1, 8.2, 10],
      values: [
        [0, 0, 0],
        [0, 0, 0],
        [1, 1, 1],
        [2.6, 2.6, 2.6],
        [2.1, 2.1, 2.1],
      ],
    },
  ]);
  return m;
}
function wave(phase) {
  const triangle = 1 - 4 * Math.abs(phase - Math.floor(phase) - 0.5);
  return triangle * (1.5 - 0.5 * triangle * triangle);
}

async function sound(file, seconds, sample) {
  const rate = 22050;
  const count = Math.round(rate * seconds);
  const bytes = Buffer.alloc(44 + count * 2);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24);
  bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(count * 2, 40);
  let state = 0x5ec709;
  let low = 0;
  let peak = 0;
  for (let i = 0; i < count; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = (state / 0xffffffff) * 2 - 1;
    low += (noise - low) * 0.08;
    const t = i / rate;
    const edge = Math.min(1, t * 500, (seconds - t) * 150);
    const value = sample(t, noise, low) * edge;
    if (Math.abs(value) > 0.95) throw new Error(`${file}: audio peak exceeds authored headroom`);
    peak = Math.max(peak, Math.abs(value));
    bytes.writeInt16LE(Math.round(value * 32767), 44 + i * 2);
  }
  await writeFile(join(OUTPUT, file), bytes);
  return {
    file,
    seconds,
    sampleRate: rate,
    channels: 1,
    peak,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

const audio = [];
audio.push(
  await sound(
    'station-air.wav',
    4,
    (t, _noise, low) =>
      0.06 * wave(t * 60) + 0.025 * wave(t * 120) + 0.015 * wave(t * 240) + low * 0.13,
  ),
);
audio.push(
  await sound('coil-shot.wav', 0.28, (t, noise, low) => {
    const tail = 1 - t / 0.28;
    const punch = Math.max(0, 1 - t / 0.045);
    return (
      noise * punch * punch * 0.4 +
      low * tail * tail * 0.24 +
      wave(t * (150 - t * 150)) * tail * tail * 0.32
    );
  }),
);
audio.push(
  await sound('pressure-open.wav', 0.95, (t, noise, low) => {
    const ramp = Math.min(1, t * 18, (0.95 - t) * 7);
    return ramp * (low * 0.36 + noise * 0.025 + wave(t * (58 + t * 12)) * 0.11);
  }),
);
audio.push(
  await sound('armor-impact.wav', 0.24, (t, noise) => {
    const tail = 1 - t / 0.24;
    return tail * tail * (wave(t * 790) * 0.16 + wave(t * 1130) * 0.08 + noise * 0.25);
  }),
);
audio.push(
  await sound('suit-impact.wav', 0.34, (t, _noise, low) => {
    const tail = 1 - t / 0.34;
    return tail * tail * (wave(t * 75) * 0.26 + low * 0.6);
  }),
);
audio.push(
  await sound('sentry-shutdown.wav', 0.6, (t, noise, low) => {
    const tail = 1 - t / 0.6;
    return tail * tail * (wave(t * (240 - t * 180)) * 0.2 + low * 0.25 + noise * 0.03);
  }),
);
audio.push(
  await sound('airlock-ready.wav', 0.9, (t) => {
    const note = t < 0.25 ? 440 : t < 0.5 ? 550 : 660;
    const tail = Math.min(1, t * 40, (0.9 - t) * 5);
    return tail * (wave(t * note) * 0.12 + wave(t * note * 2) * 0.025);
  }),
);
// Expansion cues. Each is a few fixed oscillators with a click-free envelope, like the rest.
const tone = (t, start, end, hz, gain) => {
  if (t < start || t >= end) return 0;
  const local = t - start;
  const envelope = Math.min(1, local * 120, (end - t) * 40) * Math.exp(-local * 3);
  return envelope * (wave(t * hz) * gain + wave(t * hz * 2) * gain * 0.2);
};
audio.push(
  await sound(
    'alert-ping.wav',
    0.3,
    (t) => tone(t, 0, 0.09, 1320, 0.16) + tone(t, 0.14, 0.24, 1568, 0.16),
  ),
);
audio.push(
  await sound('critical-hit.wav', 0.22, (t, noise) => {
    const tail = 1 - t / 0.22;
    const click = Math.max(0, 1 - t / 0.012);
    return tail * tail * (wave(t * 1760) * 0.17 + wave(t * 2637) * 0.09) + noise * click * 0.2;
  }),
);
audio.push(
  await sound(
    'pickup-chime.wav',
    0.6,
    (t) =>
      tone(t, 0, 0.6, 660, 0.1) + tone(t, 0.09, 0.6, 880, 0.1) + tone(t, 0.18, 0.6, 1320, 0.11),
  ),
);
audio.push(
  await sound('sector-secured.wav', 1.3, (t) =>
    [523.25, 659.25, 783.99, 1046.5].reduce(
      (sum, hz, i) => sum + tone(t, i * 0.12, 1.3, hz, 0.075),
      0,
    ),
  ),
);
audio.push(
  await sound('reboot.wav', 1.0, (t, _noise, low) => {
    const hz = t < 0.45 ? 520 - t * 700 : 205 + (t - 0.45) * 900;
    const gate = Math.min(1, Math.abs(t - 0.45) * 30);
    return gate * Math.min(1, (1 - t) * 6) * (wave(t * hz) * 0.16 + low * 0.2);
  }),
);
audio.push(
  await sound('purge-alarm.wav', 2, (t) => {
    const hz = Math.floor(t * 2) % 2 === 0 ? 440 : 587.33;
    return wave(t * hz) * 0.13 + wave(t * hz * 1.5) * 0.04;
  }),
);
audio.push(
  await sound('mission-complete.wav', 2.6, (t) => {
    const lead = [
      [0, 0.28, 523.25],
      [0.28, 0.56, 659.25],
      [0.56, 0.84, 783.99],
      [0.84, 2.6, 1046.5],
    ].reduce((sum, [start, end, hz]) => sum + tone(t, start, end, hz, 0.11), 0);
    const chord =
      t < 0.84 ? 0 : tone(t, 0.84, 2.6, 659.25, 0.05) + tone(t, 0.84, 2.6, 783.99, 0.05);
    return lead + chord;
  }),
);

const assets = [];
for (const [file, model] of [
  ['orbital-facility.glb', environment()],
  ['kestrel-security.glb', robot()],
  ['vaultline-rifle.glb', weapon()],
  ['blast-door.glb', door()],
  ['breach-panel.glb', panel()],
  ['extraction-pad.glb', extraction()],
  ['data-core.glb', dataCore()],
  ['med-kit.glb', medKit()],
  ['overcharge-module.glb', overchargeModule()],
  ['checkpoint-beacon.glb', beacon()],
  ['extraction-ending.glb', endingScene()],
]) {
  assets.push(await model.save(file));
}
const manifest = {
  format: 'aegis-original-assets/1',
  generator: 'games/fps/assets/generate.mjs',
  license: 'MIT',
  sceneSha256: createHash('sha256').update(JSON.stringify(sourceScene)).digest('hex'),
  coordinates:
    'Y up; metres; facility uses the unchanged FPS collision grid; weapon points camera-local -Z.',
  assets,
  audio,
  textures: [...textureBytes].map(([file, bytes]) => ({
    file,
    width: textures[file].width,
    height: textures[file].height,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  })),
};
await writeFile(join(OUTPUT, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
process.stdout.write(
  `${assets.map((a) => `${a.file}: ${a.triangles} triangles, ${a.primitives} primitives, ${a.bytes} bytes`).join('\n')}\n`,
);
