# Distributing a mode-based game

`aegis play` and `aegis export` take a **game directory or its `aegis.json`**, defaulting to the current directory. They don't import the demo catalogue. `npm run play` and `npm run build:site` at the engine root still serve/export the four-game collection at `play/platformer/`, `play/iso/`, `play/fps/` and `play/horror/`; the exported collection also links to the games built with Aegis that [`poc/external-games.mjs`](../../poc/external-games.mjs) lists, which play on their own sites.

## From an empty directory

Use a built Aegis CLI on `PATH`. For example, after `npm ci` and `npm run build` in the engine checkout, add **that checkout's** `node_modules/.bin` to `PATH` before changing directories. This selects the local executable; it is not an alias the game needs. From a new directory **outside** the checkout:

```sh
aegis scaffold game first-light --mode platformer
cd first-light
aegis validate first-light.scene.json first-light.presentation.json first-light.input
aegis test
aegis play . --base-path /reviews/live/
```

The last command prints the canonical game URL (by default `http://127.0.0.1:5173/reviews/live/play/first-light/`). It does not launch a browser. `--port 0` asks for an available port. Stop that process before the next command, or use another terminal.

```sh
aegis export . --out ../web/reviews/build
```

Serve `../web` with an ordinary static HTTP server. The catalogue is at `/reviews/build/`; the playable entry is `/reviews/build/play/first-light/`. No rewrites, API or absolute public path are needed. Preserve the directory structure and serve `.js` as JavaScript. Do not open the HTML with `file:`. Move the same output to a different prefix without rebuilding.

An installation of the built `@aegis/cli` and its runtime dependencies works without the source checkout too: the renderer locates the **installed** packages. No Vite aliases, game workspace, global `NODE_PATH`, or edits under `poc/` are required. This mode-based CLI isn't part of the four-package [action-runtime SDK](standalone-consumers.md). The private workspace packages aren't promised to be available on a public registry.

## The game manifest

```json
{
  "id": "first-light",
  "title": "First Light",
  "objective": "Cross the room.",
  "scene": "./levels/start.scene.json",
  "presentation": "./art/game.presentation.json",
  "graphics": "./art/graphics.ts",
  "input": "./play/first-light.input",
  "plugin": "platformer",
  "tests": ["./first-light.gametest.mjs"],
  "rights": "./release/asset-rights.json"
}
```

- Only `scene` is required by the new commands. `id` defaults to the game directory's name; supply a slug of letters, digits, `_` and `-` if that name isn't URL-safe. `title` defaults to the scene name; `blurb` and `objective` are optional display text.
- `scene`, `input`, `presentation`, `graphics` and `rights` are local files **relative to `aegis.json`**, not the invoking shell. Use paths inside the game directory. Missing files, malformed declarations, invalid scenes, script statements and presentation bindings are errors, not reasons to try a different game. Omit optional fields instead of supplying `null` or empty paths.
- `presentation` points to a `presentation/1` JSON document. Each runtime asset's `src` is relative to **that document's directory**; external glTF buffers and images resolve relative to their model. The same checked local closure is used on both hosts.
- `graphics` points to an optional [game-owned Three.js module](#game-owned-threejs-graphics). It is trusted, browser-only code, **not** part of the plugin, scene or asset document.
- `input` is an example DSL script, validated against the selected plugin's declared vocabulary when available. It is downloadable under **Controls** at `./example.input` on both hosts; it does not automatically take control from a player.
- By default the page [lowers the quality](cinematic-presentation.md#automatic-quality) when the player's computer draws too slowly, until the player chooses one in the menu. Set `automaticQuality` to `false` for a fixed quality.
- `plugin` keeps its existing meaning. Use a stock name (`platformer`, `iso`, `fps`), `./dist/game.js#gamePlugin` relative to the manifest, or an installed package and export. With no export suffix, a valid default export or a single unambiguous plugin is accepted. Game-local packages take precedence over the CLI installation. Omission requests the scene's stock mode and retains the usual unowned-marker check. Plugin code is trusted executable code, not data. Use built ESM suitable for a browser; a custom plugin and its ordinary JS dependencies are bundled, sharing the renderer's engine modules. Declare runtime media in the presentation, not through ad hoc `fetch` calls or a file loader.
- Existing `plugin`/`tests`-only manifests keep working for existing commands. To use either new command with such a game, add an explicit `scene` instead of relying on a glob or some other game's catalogue.
- `--out` is relative to the invoking shell; its default is `<game>/dist-site`. A successful export replaces that directory. The CLI refuses to replace the game, an arbitrary nonempty directory or its ancestors. `--json` includes the entry, output path and inventory.

## Game-owned Three.js graphics

```powershell
aegis scaffold game eclipse --mode fps --graphics
aegis play eclipse
# After stopping play:
aegis export eclipse
```

Edit `eclipse.graphics.ts`, not engine code. The [FPS starter](../../packages/cli/templates/fps.graphics.ts)
creates its own scene, shader sky, reflective floor and postprocessing chain. Approach the ring:
the eclipse lifts as a function of the player's position. This is a visual response, not a win
condition. The [platformer and iso starter](../../packages/cli/templates/mode.graphics.ts)
demonstrates the other option: `const view = useMode()` retains the mode level, bindings,
camera and picking, and the game adds its own objects. Without `graphics` the mode draws normally.

The module's **default export** is a factory. `defineGraphics` gives it contextual types; plain
JavaScript functions work too. Here is a complete replacement for the FPS starter's graphics
file that draws only a wireframe marker at the goal:

```ts
import { Transform } from '@aegis/core';
import { defineGraphics, syncFpsCamera } from '@aegis/render-three/graphics';
import { Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, TorusGeometry } from 'three';

export default defineGraphics(() => {
  const scene = new Scene();
  const camera = new PerspectiveCamera();
  const ring = new Mesh(new TorusGeometry(1, 0.1), new MeshBasicMaterial({ wireframe: true }));
  scene.add(ring);
  return {
    view: { scene, camera },
    sync(world) {
      if (!syncFpsCamera(world, camera)) throw new Error('Missing FPS camera rig');
      const goal = world
        .query({ has: ['Goal', Transform] })
        .one()
        .get(Transform).position;
      ring.position.set(goal.x, goal.y + 1, goal.z);
    },
    dispose() {
      ring.geometry.dispose();
      ring.material.dispose();
    },
  };
});
```

**What the engine owns.** Both hosts supply the WebGL renderer, canvas, input, display loop,
session and a detached world mirror. No `presentation` file is required. If supplied, it can
provide checked `assets` and `materials`, HUD, audio, quality, endings and the optional cinematic
pipeline. For authored `entities`, `objects`, `effects`, `environment`, `surfaces`, `legacy`,
`camera` or `ui.displays`, call `useMode()` during setup. A custom scene does not silently
create mode geometry or consume those bindings. Its own lights, shaders, cameras and render
targets are game code, not entries in the manifest's effect or light budgets.

**What the game owns.** The [graphics contract](../../packages/render-three/src/graphics.ts)
exposes `renderer`, `mode`, preloaded `assets`, an abort `signal` and initial `quality` and
`reducedMotion`. Setup may be async. The returned `view` is required; hooks are optional and
synchronous. Don't start a second frame loop.

| Hook                    | Contract                                                                                                                                                                                                                                                                                             |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mount(world)`          | Initialize from the first mirror. Treat queried components and resources as borrowed reads. No session, RNG, event writer or simulation clock is provided.                                                                                                                                           |
| `sync(world)`           | Place objects and cameras after mode sync. Also called for picking and projection, possibly multiple times at one tick.                                                                                                                                                                              |
| `frame(frame)`          | Once per display after mode animation. Read `world`, `tick`, `tickRate`, `paused`, `generation`, `quality`, `reducedMotion` and new `events` with payloads. On live hydration the first frame also receives `history` separately: restore persistent effects without replaying old bursts or sounds. |
| `render(drawDefault)`   | Take over drawing the world. Call `drawDefault()` to include the normal world/foreground or cinematic passes; omit it for your own composer. Without this hook the engine draws. A configured win cutscene owns its own draw.                                                                        |
| `resize(width, height)` | CSS pixels after renderer sizing. Custom perspective cameras get an aspect update. Size your targets from the renderer's actual drawing buffer. Called again when another quality changes that buffer, also with the same CSS size.                                                                  |
| `pick(x, y)`            | Map normalized device coordinates to a logical point or `null`. Provide this for custom iso cameras. `audioOccluded(source)` can similarly supply a custom obstruction test.                                                                                                                         |
| `reset()` / `dispose()` | Clear run-local state on restart without reloading assets. On teardown release game-owned targets, listeners, model instances and GPU objects, not the shared library or renderer.                                                                                                                   |

Behind the loading cover the engine
[builds the shaders](cinematic-presentation.md#shaders-are-ready-before-play) of everything in your
scenes, hidden objects included. If you have a `render` hook, it draws a few real frames there (at
most five), until one needs no new shader. The tick stands still meanwhile.

Use `tick / tickRate` for replayable poses and paused single steps. `deltaSeconds` is **display**
time, capped at 0.25 s and zero on pause, resume, reset and until the first picture is shown.
Changing the visual camera does not change FPS aim, collision or `inspect --view shot`.
`aegis.project()` uses the active browser camera. `aegis.presentation().graphics` identifies the
active base, scene, camera and draw owner. `aegis.ready` waits for the first successful game draw;
setup, hook and shader errors are reported as `AEG-RENDER-0009`, not replaced by a stock scene.

`play` and `export` bundle the same local JS/TS entry and dependencies into `./graphics.js`.
Use the bare `three` and `@aegis/render-three/graphics` imports so objects share engine identity.
`three/addons/...` resolves from the renderer installation; `.glsl`, `.vert` and `.frag` imports
are shader strings. Restart `play` after edits. Bundling transpiles TypeScript, not type-checks it.
Keep runtime media in the asset inventory. Neither the CLI nor headless simulation evaluates this
module. For a programmatic host, supply `loadGraphics: () => import('./graphics.js')` to `boot`
or `bootStatic`, or a bundled ESM string as `graphicsCode` in `GameDefinition` / `StaticGame`.

## Release preflight: media, not legal clearance

Ordinary exports default to `--release evaluation`. The catalogue and `release.json` identify the build as such. **Evaluation does not imply permission to distribute commercially.** Every build still validates the assets and copies their checked bytes. The scope of the commercial gate is the files shipped by the presentation system, plus the cover images of games the catalogue links to elsewhere (`externalGames`); it does not audit code, third-party software licenses, or settle ownership.

1. Export for evaluation. Read `release.json`: it records every shipped media file's game, output path, SHA-256, provenance and commercial status. Review the complete list, including an external texture or `.bin` that exists **only** as a glTF dependency. Unreferenced files in the author's directory do not ship.
2. The release owner checks the source grant, models/textures/audio and any embedded media, generation/tool restrictions, permitted uses and required notices. An engine license, tool license, import receipt, visual approval or parent model's review is **not** a commercial grant.
3. Put the decisions in version-controlled `asset-rights/1` JSON and point the game's `rights` field to it. Each entry needs its exact **asset-root-relative path** (remove `assets/<id>/` from the inventory path; for an external game's cover, its file name in that entry's `rights`), SHA-256, `commercial` decision (`cleared` or `restricted`), a named reviewer and a public evidence reference. These last fields are copied into the public report; do not include private contract text. A digest covers embedded bytes; every separate dependency needs its own row.

   ```json
   {
     "aegis": "asset-rights/1",
     "files": [
       {
         "path": "models/runner.glb",
         "sha256": "<replace with the 64 lowercase hex digits from release.json>",
         "commercial": "cleared",
         "reviewer": "<responsible release owner>",
         "evidence": "<review record covering commercial use of this exact media>"
       }
     ]
   }
   ```

4. Run `aegis export . --release commercial` (collection: `npm run build:site -- --release commercial`). Missing reviews are `unreviewed`, a hash mismatch is `changed`, and `restricted` blocks regardless of other files' decisions. Use `"commercialUse": "restricted"` in an asset's `provenance` to preserve a known upstream limitation through import and presentation. This veto wins even over a positive review of the same bytes; no provenance field grants permission. The failure identifies the game, path, provenance and remedy; no previous export is replaced. Editing the output receipt does not grant rights on a later build. Resolve the underlying issue and re-review before claiming clearance.

The [Cable Warden approval](../../games/horror/assets/source/trellis-monster/approval.json) retains research/evaluation-only licensing. Its [import receipt](../../games/horror/assets/imported/responder-trellis/import.json) and [release record](../../games/horror/assets/asset-rights.json) identify the actual `imported/responder-trellis/model/responder.glb` in the collection, not an alternate generated model. The Korovany II cover is likewise `restricted`: it shows TRELLIS-reconstructed characters for which that game claims no commercial clearance. The full evaluation build succeeds; a commercial export of the current collection must fail.

## Acceptance for the browser reviewer

The headless [standalone installation test](../../test/standalone-game.test.ts) runs the real CLI in a separate package installation with no access to the source checkout, exercises live input and independently links the relocated static entry. It does **not** claim to prove browser rendering. The separate [browser acceptance](../../test/standalone-game.browser.test.ts) is for a dedicated browser runner:

```sh
npx vitest run test/standalone-game.browser.test.ts
```

Set `AEGIS_GAME_TEST_ROOT` to a writable directory outside the checkout for physically external acceptance (`RUNNER_TEMP` is used on CI). The goals are the same for both hosts: the actual scaffold and its presentation appear under the requested prefix, the simulation advances, and ordinary rightward input visibly moves the player. The example script remains reachable under that prefix. For the relocated static build, require a working `boot.js`, no missing modules or console failures and **no `/api/` requests**. A catalogue, screenshot or green HTTP status alone is not a pass.
