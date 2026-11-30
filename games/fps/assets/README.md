# Sector Breach original asset kit

All meshes, textures, lettering, animation and sounds in this directory are original
procedural artwork authored for Aegis. No downloaded models, stock textures, sound samples,
generated third-party images, proprietary fonts or external creative services are used. The assets and their
source are released under the repository's MIT license.

Rebuild from the repository root with `node games/fps/assets/generate.mjs`. Only Node's
standard library is required. `generate.mjs` is the editable source of truth; the committed
GLBs and PNGs are delivery artifacts. `generated/manifest.json` records dimensions, counts,
canonical-JSON source-scene fingerprint and SHA-256s (independent of checkout line endings).
The generator uses fixed parameters and a seeded
integer texture-grain sequence, not time or unseeded randomness.

The existing Vitest gate runs `games/fps/test/assets.test.ts`: it regenerates into a
temporary directory with `--out`, compares shipped bytes, checks payload/image/audio
bounds, and independently probes the committed triangles against the level's 835 floor
cells, 378 exposed wall boundaries, collision boxes and all 55 coolant surfaces. It also
guards the upright wall UVs found necessary during the real browser asset preview, keeps
every pickup inside its 0.9 m pickup radius and every checkpoint beacon flush with the
deck, and checks the win ending's camera nodes and ten-second `Departure` clip.

## Art direction

Sector 09 is an orbital transfer station. Pale service panels, dark ribbed deck plates,
copper thermal lines and machined graphite frames establish its industrial construction.
Amber pressure-lock warnings contrast with cyan coolant and a green extraction pad.
Lettering is an original hand-authored bitmap alphabet, rasterized into two shared atlases.

The four sectors share one kit but read differently: amber-banded cargo containers (solid
`C` cells, 2.4 m tall — real cover above the eye line) fill the cargo spine; the coolant
gantry is deep pits with hazard-striped lips and cyan wayfinding; the reactor column is
dark containment plate split by glowing coolant channels. Each gate carries a sector
header and each reactor relay a plate. Only the room-facing side of wall trim is
emitted, so the facility is ~16,000 triangles for a level eight times the original's
area (the original single room was ~14,000).

The Kestrel K-09 sentry has distinct plated shoulders, an offset optical slit, exposed
hydraulics, separated articulated legs and a forearm weapon. The Vaultline V-7 is an
original compact coil rifle with a reflex sight, charging bolt, thermal coils, magazine
and pressure-suit arms. Neither references an existing fictional weapon or character.
Pickups are an archive-shard data core, a suit-sealant med kit and an amber coil
overcharge module. The win ending is a separate animation set: shuttle EX-09 leaving the
station's docking spine as the vented reactor blooms.

## Integration contract

| Asset                   | Origin / orientation                                             | Presentation controls                                                                                                     |
| ----------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `orbital-facility.glb`  | World origin, Y up; built from the unchanged scene grid          | Static environment; replaces legacy floorplan drawing, not collision                                                      |
| `kestrel-security.glb`  | Feet at origin, faces -Z; authored to the existing enemy hit box | `SentinelIdle`, `Alert`, `ReturnFire`, `Stagger`, `Shutdown`, terminal `Offline`; `EnemyMuzzle` and `ImpactPlate` anchors |
| `vaultline-rifle.glb`   | Camera-local origin, points -Z                                   | Attach to camera, offset in composition; `Fire` clip and `Muzzle` anchor                                                  |
| `blast-door.glb`        | Bottom centre of a door cell; 1 x 4 x 1 closed                   | `Open` lifts `DoorLeaf`; driven by authoritative cell state                                                               |
| `breach-panel.glb`      | Entity origin; illuminated target faces -X                       | Fits the existing panel hit box; `Unlock` and terminal `Vented` show the green `LockStatus`                               |
| `extraction-pad.glb`    | Entity origin on the floor                                       | Non-obstructing markings inside the existing goal trigger                                                                 |
| `data-core.glb`         | Feet at origin, about 1.1 m tall                                 | Spun by presentation motion; hidden once collected                                                                        |
| `med-kit.glb`           | Feet at origin                                                   | Same                                                                                                                      |
| `overcharge-module.glb` | Feet at origin                                                   | Same                                                                                                                      |
| `checkpoint-beacon.glb` | Floor markings, at most 2 cm tall                                | Constant `Waiting` (amber) and `Online` (green) poses selected by checkpoint state                                        |
| `extraction-ending.glb` | Isolated cinematic set, never the gameplay world                 | `Departure` (10 s); `ending-eye` / `ending-target` drive the win-ending camera                                            |

GLBs embed their PNG images and need no sidecar fetches. Standalone PNGs are also provided
for shared material descriptors. Albedo/signage maps use sRGB; normal maps use linear
sampling. Largest image: 512 x 512. The eight environment zones are merged by material:
surface detail is mostly texture work rather than hundreds of independent draw calls.

Audio is 22,050 Hz, mono, 16-bit PCM WAV with explicit headroom and click-free edges:
a station-air loop, coil discharge, pressure-door servo, armor/suit impacts, sentry
shutdown and airlock-ready cue, plus the expansion's lock-on ping, crown-hit ping, pickup
chime, sector-secured arpeggio, suit-reboot sweep, two-tone purge klaxon loop and the
mission-complete fanfare. They are synthesized from fixed polynomial oscillators
and seeded filtered noise. Playback, event dispatch, gain and gesture unlock belong to
the shared audio service.

The presentation layer must own geometry/material/texture disposal and animation mixers.
Clone instances through the shared asset cache; do not duplicate loading or add assets to
world snapshots. Audio, HUD, loading/error states and event binding use the shared
presentation platform, not an asset-specific runtime.

Opening the blast door is a visual transition after the collision cell becomes passable.
Its 0.8-second rise completes before the existing route reaches it. A live player who
reaches it sooner must never encounter an invisible collider or be blocked by rendering.
Visual weapon recoil changes only its model; camera direction, `LookState`, crosshair and
hitscan rays must remain identical. Mesh animation is not collision animation.

## Playable composition

`poc/fps.mjs` owns the typed shared presentation manifest and host-only asset directory.
It derives every per-entity binding from the scene, so a moved or renamed entity cannot
leave a stale visual: each sentry (scaled by its hit box), the breach panel, the three
relays and the extraction pad at their authored entity origins; the facility, one pressure
door per `Door` entity, the pickups and the checkpoint beacons in world space; and the
rifle in camera-local metres. The inspected starting rifle pose is `[0.31, -0.31, -0.9]`
at scale `0.85`; recoil adds only `0.035` metres to the visual wrapper, in addition to its
short authored fire clip. The camera and collision meshes are never displaced.

The FPS adapter exposes camera-anchored objects in its optional foreground scene.
`renderAdapter` draws the world, clears only depth, then draws that scene with the same
camera and copied world lighting. The rifle keeps its original depth-tested materials,
so walls cannot swallow it and its own barrel, sight and arms still occlude correctly.
Camera-object muzzle bursts use the same pass. Background and fog are not painted twice;
draw-call and triangle counters include both passes, and only owned light copies are disposed.

Ten sentries cannot share per-name event effects, so their poses are **state clips** read
from each sentry's own `GruntAi.mode`: `Alert` while telegraphing, `ReturnFire` for a
volley, `Stagger` on a hit and `Shutdown` as it goes down, falling back to `SentinelIdle`
and the constant terminal `Offline` pose — so reconstructing a dead actor cannot loop the
collapse. Relays use the constant `Vented` pose the same way, and beacons switch between
`Waiting` and `Online` on `Checkpoint.reached`. Each door plays `Open` on its own event
(`door.opened`, `airlock.opened`, …); pickups are hidden by `visibleWhen` once collected.
The purge alarm is an audio layer enabled by `Mission.purging`; crown hits add their own
cue through an `enemy.damaged` `critical` payload filter. HUD text is simulation state:
`hud.bindings` read the objective, prompt, status and callouts from the `mission` entity.
The shared audio service supplies gesture unlock, mute, pause and restart behavior.

The win ending is a separate preloaded set (`extraction-ending.glb`), played by the shared
win-ending runtime with captions and a presentation-only purge cue. Gameplay input is
handed to the ending once `level.completed` lands; Restart returns to Arrival Bay.

The legacy environment and trigger rendering is explicitly replaced, not deleted.
The existing collision-debug toggle still reveals the original level, hit boxes and
hazard volumes. The scene, plugin, 1,950-tick winning input, the pit-death, purge and
checkpoint-reboot routes, the 200-tick wall-sliding probe and the final/trajectory golden
literals remain authoritative. The normal `npm run play` and `npm run build:site`
composition paths use the same manifest.
