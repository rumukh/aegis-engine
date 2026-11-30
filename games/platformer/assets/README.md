# Coyote Gap: The Amber Traverse

Original art and sound for the five-sector Coyote Gap traverse. The expedition engineer,
furnace beetles, industrial rail ferries and lift, spring pads, brass cogs and signal beacons share
a warm brass / cool slate palette.
The distant canyon is an original generated painting; sprites, terrain, machinery, silhouettes
and sound cues are generated from the committed sources. No third-party characters or samples
are included. See `provenance.json` for authorship, license and the painting's creative prompt.

## Reproduction

From the repository root after the normal workspace install:

```powershell
node games\platformer\assets\source\generate.mjs
node games\platformer\assets\source\generate-audio.mjs
```

Both commands also accept `--out <directory>` for isolated regeneration. They use Node and the
repository's existing formatter, not a native image/audio toolchain. Vector, metadata and audio
outputs are deterministic. Regenerating `canyon-vista.jpg` through the recorded image service
prompt is **not** bit-identical; the committed JPEG is the canonical background.

`contact-sheet.html` previews the source sheets. `atlas.json` records intrinsic dimensions,
top-left pixel rectangles and alignment landmarks. Explicit transparent `clear` frames terminate
stomp and impact feedback without inventing an opacity or particle system in the game. The effect
atlas also carries the `cog` pickup and the `spring` pad.

## Presentation wiring

[`poc/platformer.mjs`](../../../poc/platformer.mjs) is the sole renderer/game composition root.
It declares the local file closure, normalized atlas rectangles, cached unlit materials,
state animations, event effects, parallax, audio and shared HUD. None of these are components or
resources in the simulation. Per-entity mappings (beetles, ferries and the lift, relays, cogs,
springs and lethal volumes) are derived from the scene, so a level edit cannot leave an actor unpainted.

| Surface          | Contract                                                                                                                                                                                      |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cliff/deck faces | Instanced unit planes derived from the existing collision layer; the top edge remains the actual standing surface. Standalone 128px maps avoid atlas-edge bleeding.                           |
| Engineer         | Collider-relative foot alignment uses source pixel `(80, 180)`; the helmet/scarf are cosmetic overhang. State frames follow grounded/velocity/facing facts.                                   |
| Beetles          | Transform-driven patrol motion selects walking/facing; a stomped beetle shows its flattened frame until the game clears it away; the stomp flash rides the engineer's feet.                   |
| Ferries and lift | Source deck spans pixels 17 through 495 at row 35; it is scaled per platform so the painted deck matches each moving collider's width and top.                                                |
| Hazards          | Spike and molten-rock paintings fill their actual trigger bounds, including the lethal height, instead of suggesting that only bottom-row tiles are dangerous.                                |
| Relays/beacon    | Each relay's base rests on its ledge; its `sector.N.cleared` event lights it and a halo stays on while lit. The summit beacon is larger and fires the finale bursts.                          |
| Cogs and springs | Cogs are effect-atlas sprites with a pulsing glow anchored to each cog; the glow is bound to the cog's `Sprite.visible` and hides with it. Spring pads sit on their surface at pixel row 118. |
| Effects          | Short feet-attached landing puffs, stomp flash, ferry signal and bounded event bursts use shared tick/event handling; no gameplay camera shake or simulation changes.                         |
| Audio            | Original mono 16-bit PCM at 22050 Hz; eleven short cues (jump, land, stomp, ferry, relay beacon, fall, cog, cell, spring, streak, fanfare) and a twelve-second air loop.                      |

The cable davits use tapered, weathered spars with open sky between them. Contiguous
cliff cells share one painted outcrop, so a fracture spans metres instead of repeating
every tile. The test rasterizes every rendered face back onto all 1,682 solid cells. The lip remains a separate landing
edge. Amber under-light is painted into the ferry's hull and wheels without moving its
physical deck or reducing the visible lethal volume.

The opaque cliff faces sit behind the retained collision geometry, so the shared diagnostic
toggle can reveal the underlying mechanical tiles. Decorative objects never become colliders.
The camera-anchored painting continues to cover the view with reduced motion; the wide secondary
layers remain present when their parallax is disabled.

All textures, samplers and materials are borrowed from the shared presentation library. The
adapter owns only sampled motion history and scene instances, clearing history on reset/remount
and removing despawned actors. It neither fetches assets nor disposes the library's resources.
Missing assets remain hard errors. Dev and static export consume the same presentation source
and inventory; authoring sources/contact sheets are not runtime dependencies.

The original 400-tick route now plays Sector 1 onto Relay 1 (final `4c38efbd3634bd75`, trajectory
`b56521645cf2bde4`); the rank-S traverse pins `dbbfb891e25ce957` / `05ad0b7409823885`. Asset sheets
alone are not gameplay acceptance.

## Reproduce showcase acceptance

The real-composition checks live at the repository root so neither the game nor the renderer
imports the other:

```powershell
npm run build
npx vitest run test\coyote-showcase.test.ts test\coyote-showcase.browser.test.ts --maxWorkers=1 --fileParallelism=false
```

The browser suite requires the repository's existing Chromium driver; an absent or broken
browser fails rather than skipping the work. Each run uses its own profiles and ephemeral ports,
and the static server serves only the exported files under a nested URL prefix. Set
`AEGIS_COYOTE_CAPTURE_DIR` to an evidence directory to retain beat/failure/control PNGs and
`coyote-browser-acceptance.json`; `AEGIS_COYOTE_TESTED_SHA` can label the tested revision.

Coverage includes the original Sector 1 route onto Relay 1 and all four existing lose routes through both
transports, the entire winning hash timeline, no-input ferry carry, coyote/buffer beats, held
beacon/character art after reload, keyboard controls at 390x844 and 640x360, required-asset
failure/retry, trusted sound unlock and a live jump cue, mute/pause, cached restart and navigation
disposal. The draw-call and per-frame payload ceilings stay at the existing 2,000 and 24,000
budgets. Timing samples are observations on the current host, not portable frame-rate promises.

The source tests also compare actual instanced geometry with the collision grid and measure
sprite feet, ferry deck and trigger extents. Browser sound assertions cover decoding and real
active voices, not a listening review. Narrow-window coverage retains keyboard controls; it
does not add touchscreen gameplay or claim subjective human play feel.
