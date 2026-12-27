import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  click,
  evaluate,
  key,
  launchBrowser,
  openPage,
  screenshot,
  stopExternalLagWitness,
  until,
} from '../packages/render-three/src/browser.js';
import { closeOwnedBrowserProfile } from '../packages/render-three/src/browser-lifecycle.js';
import { navigateAndWait } from '../packages/render-three/src/browser-navigation.js';
import { put, standaloneFixture } from './support/standalone-game.js';

type Fixture = ReturnType<typeof standaloneFixture>;
type LiveHost = Awaited<ReturnType<Fixture['startLive']>>;

let browser: Awaited<ReturnType<typeof launchBrowser>>;

async function startStatic(f: Fixture, graphics: boolean) {
  const result = JSON.parse((await f.cli(['export', '.', '--json'], f.game, graphics)).stdout);
  const prefix = '/review/static/';
  const paths: string[] = [];
  const rejected: string[] = [];
  const files = new Map(
    (result.files as string[]).map((path) => [prefix + path, join(result.outDir, path)]),
  );
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://local').pathname;
    paths.push(path);
    const file = files.get(path.endsWith('/') ? path + 'index.html' : path);
    if (req.method !== 'GET' || !file) {
      rejected.push(`${req.method} ${path}`);
      res.writeHead(404).end();
      return;
    }
    const type =
      extname(file) === '.js'
        ? 'text/javascript'
        : extname(file) === '.html'
          ? 'text/html'
          : 'text/plain';
    res.writeHead(200, { 'content-type': type });
    res.end(readFileSync(file));
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(0, '127.0.0.1', done);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No static HTTP listener.');
  return {
    url: `http://127.0.0.1:${address.port}${prefix}play/first-light/`,
    paths,
    rejected,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    },
  };
}

beforeAll(async () => {
  browser = await launchBrowser();
}, 120_000);

afterAll(async () => {
  try {
    if (browser) {
      await closeOwnedBrowserProfile(browser);
    }
  } finally {
    stopExternalLagWitness();
  }
});

function setupGame(graphics: boolean, editGraphics?: (source: string) => string) {
  let f: Fixture;
  let live: LiveHost;
  let exported: Awaited<ReturnType<typeof startStatic>>;

  beforeAll(async () => {
    f = standaloneFixture();
    await f.cli([
      'scaffold',
      'game',
      'first-light',
      ...(graphics ? ['--mode', 'fps', '--graphics'] : []),
    ]);
    if (editGraphics) {
      const file = join(f.game, 'first-light.graphics.ts');
      put(file, editGraphics(readFileSync(file, 'utf8')));
    }
    exported = await startStatic(f, graphics);
    live = await f.startLive(graphics);
  }, 120_000);

  afterAll(async () => {
    if (live) await live.close();
    if (exported) await exported.close();
    f?.dispose();
  });

  return {
    async open(transport: 'live' | 'static', query = '') {
      return openPage(browser.port, (transport === 'live' ? live.url : exported.url) + query);
    },
    get exported() {
      return exported;
    },
  };
}

type Page = Awaited<ReturnType<typeof openPage>>;

const ready = (page: Page) =>
  until(page, 'globalThis.aegis?.presentation().status', (value) => value === 'ready');

const chooseQuality = (page: Page, quality: string) =>
  evaluate(
    page,
    `(() => {
      const control = document.getElementById('quality');
      control.value = '${quality}';
      control.dispatchEvent(new Event('change'));
    })()`,
  );

const drawnQuality = (page: Page) =>
  evaluate(
    page,
    `(({ quality, automaticQuality }) => ({
      menu: document.getElementById('quality').value, quality, automaticQuality,
    }))(aegis.presentation())`,
  );

async function closePage(page: Page) {
  try {
    await navigateAndWait(page, () => page.send('Page.navigate', { url: 'about:blank' }));
  } finally {
    page.close();
  }
}

describe('stock scaffold', () => {
  const game = setupGame(false);

  it.each(['live', 'static'] as const)(
    'plays the actual scaffold under a prefix on the %s host',
    async (transport) => {
      const page = await game.open(transport);
      try {
        await ready(page);
        expect(await evaluate(page, 'document.title')).toContain('first-light');
        expect(await evaluate(page, 'document.body.textContent')).toContain(
          'first-light · platformer',
        );
        const x =
          "aegis.world.query({has:['Player','Transform']}).one().get('Transform').position.x";
        const start = await evaluate<number>(page, x);
        const tick = await evaluate<number>(page, 'aegis.tick()');
        await key(page, 'KeyD', true);
        try {
          await until<number>(page, x, (value) => value > start + 0.5);
        } finally {
          await key(page, 'KeyD', false);
        }
        expect(await evaluate<number>(page, 'aegis.tick()')).toBeGreaterThan(tick);
        expect(
          await evaluate(
            page,
            `fetch(document.querySelector('a[download]').href).then(r => r.text())`,
          ),
        ).toContain('hold Right 0..120');
        expect(page.diagnostics).toEqual([]);
        if (transport === 'static') {
          const { paths, rejected } = game.exported;
          expect(paths).toContain('/review/static/play/first-light/boot.js');
          expect(paths.some((p) => p.includes('/vendor/'))).toBe(true);
          expect(paths.some((p) => p.includes('/api/'))).toBe(false);
          expect(rejected).toEqual([]);
        }
      } finally {
        await closePage(page);
      }
    },
    120_000,
  );

  it.each(['live', 'static'] as const)(
    'chooses the quality itself until the player does, who still finds it on the next visit (%s)',
    async (transport) => {
      for (const visit of ['first', 'next']) {
        const page = await game.open(transport);
        try {
          await ready(page);
          if (visit === 'first') {
            expect(await drawnQuality(page)).toMatchObject({
              menu: 'auto',
              automaticQuality: true,
            });
            await chooseQuality(page, 'low');
          }
          expect(await drawnQuality(page), visit).toEqual({
            menu: 'low',
            quality: 'low',
            automaticQuality: false,
          });
        } finally {
          await closePage(page);
        }
      }
    },
    120_000,
  );
});

describe('game-authored FPS graphics', () => {
  const game = setupGame(true);

  it.each(['live', 'static'] as const)(
    'draws and plays the eclipse causeway under a prefix on the %s host',
    async (transport) => {
      // The automatic quality would soon give a software renderer "low".
      const page = await game.open(transport, '?quality=standard');
      try {
        await page.send('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
        });
        await ready(page);
        expect(await evaluate(page, 'aegis.adapter.scene.name')).toBe('eclipse-causeway');
        const reflector =
          "aegis.adapter.scene.children.find(object => object.type === 'Reflector')";
        const gate =
          "aegis.adapter.scene.children.find(object => object.geometry?.type === 'TorusGeometry')";
        const dawn =
          'aegis.adapter.scene.children.find(object => object.material?.uniforms?.dawn).material.uniforms.dawn.value';
        expect(await evaluate(page, `${reflector}.visible`)).toBe(true);
        expect(await evaluate<number>(page, dawn)).toBe(0);
        const goal =
          "aegis.world.query({has:['Goal','Transform']}).one().get('Transform').position";
        const goalZ = await evaluate<number>(page, `${goal}.z`);
        expect(await evaluate(page, `${gate}.position.z`)).toBe(goalZ);
        await click(page, 640, 360);
        await until(page, 'document.pointerLockElement?.id', (id) => id === 'stage');
        const artifacts = process.env['AEGIS_GRAPHICS_ARTIFACTS'];
        if (artifacts) await screenshot(page, join(artifacts, `eclipse-${transport}-spawn.png`));

        for (const [quality, visible] of [
          ['low', false],
          ['standard', true],
        ] as const) {
          await chooseQuality(page, quality);
          await until(page, `${reflector}.visible`, (value) => value === visible);
        }

        const player =
          "aegis.world.query({has:['Player','Transform']}).one().get('Transform').position";
        await key(page, 'KeyW', true);
        try {
          await until<number>(page, dawn, (value) => value > 0.6);
        } finally {
          await key(page, 'KeyW', false);
        }
        await until(
          page,
          `aegis.adapter.camera.position.z > ${goalZ - 4} &&
            Math.abs(aegis.adapter.camera.position.z - ${player}.z) < 0.01`,
          Boolean,
        );
        if (artifacts)
          await screenshot(page, join(artifacts, `eclipse-${transport}-near-ring.png`));
        await key(page, 'KeyS', true);
        try {
          await until<number>(page, dawn, (value) => value === 0);
        } finally {
          await key(page, 'KeyS', false);
        }
        expect(page.diagnostics).toEqual([]);
        if (transport === 'static') {
          const { paths, rejected } = game.exported;
          expect(paths).toContain('/review/static/play/first-light/graphics.js');
          expect(paths.some((path) => path.includes('/api/'))).toBe(false);
          expect(rejected).toEqual([]);
        }
      } finally {
        await closePage(page);
      }
    },
    120_000,
  );
});

describe('invalid FPS shader', () => {
  const game = setupGame(true, (source) =>
    source.replace(
      'gl_FragColor = vec4(sky,1.);',
      'gl_FragColor = aegis_intentionally_invalid_shader;',
    ),
  );

  it.each(['live', 'static'] as const)(
    'reports a shader compilation diagnostic on the %s host',
    async (transport) => {
      const page = await game.open(transport);
      try {
        await until(page, 'globalThis.aegis?.presentation().status', (value) => value === 'error');
        expect(
          await evaluate(page, "aegis.ready.then(() => 'ready', error => error.message)"),
        ).toContain('AEG-RENDER-0009');
        const error = await evaluate<string>(page, 'aegis.presentation().error');
        expect(error).toContain('Game graphics shader failed');
        expect(error).toContain('aegis_intentionally_invalid_shader');
        expect(await evaluate(page, 'document.body.textContent')).toContain('AEG-RENDER-0009');
      } finally {
        await closePage(page);
      }
    },
    120_000,
  );
});
