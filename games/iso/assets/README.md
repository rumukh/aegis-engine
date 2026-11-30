# Server Vault asset kit

Original procedural art and sound for Aegis's Server Vault showcase. No downloaded models,
stock textures, external fonts, reference-image copies, or third-party audio are used.
All source and generated assets in this directory are MIT licensed; see `LICENSE.txt`.
`provenance.json` records each generated file's size, digest, and geometry budget.

Regenerate from the repository root:

```powershell
npm run build
node games\iso\assets\source\generate.mjs
```

The source uses Node built-ins and the normal workspace build of `@aegis/core/math`. Geometry,
animation, and audio use the engine's fixed trigonometry, not host `Math.sin`/`Math.cos`;
8-bit sRGB conversion uses pinned transfer data rather than host exponentiation.
An optional output-directory argument produces the same kit elsewhere without touching
the shipped files. Raster textures use an original tiny pixel
alphabet and deterministic grain; sound effects are bounded PCM synthesis, not sampled media.
glTF buffers are embedded, with local PNG references for rack faces, console screens,
partition tops, and the vault identity plate. Keep those dependencies beside the models.

## Art and placement

The operative is a slim, pale-helmeted infiltration suit with a cyan slit visor and asymmetric
shoulder equipment. The sentinel is a broader rust-armored security robot with amber optics,
a reinforced crown, and a heavier torso. Both have named articulated parts and `idle`, `walk`,
`attack`, and `death` clips. Geometry is combined by material within each articulated part,
not emitted as one runtime object per armor plate. Walk and death clips bake their floor contact
into the authored keys, so rotated boots and falling bodies do not penetrate the deck.

One asset unit is one navigation cell: right-handed coordinates, +Y up, +Z forward, feet at Y=0.
Meshes are appearance only. They must never replace the simulation's navigation/collision data.

| Asset                             | Intended placement                                                               |
| --------------------------------- | -------------------------------------------------------------------------------- |
| `operative.gltf`, `sentinel.gltf` | Actor body anchors, preserving cell picking and health                           |
| `server-rack.gltf`                | Tall rear-perimeter equipment only; never in front of a navigable cell           |
| `service-partition.gltf`          | Instanced low walls on blocked cells; top stays below 0.45 units                 |
| `vault-plinth.gltf`               | Center at grid (5.5, 4); all structural layers stay below the walking plane      |
| `access-console.gltf`             | Security-switch cell; screen uses `terminal-locked.png` or `terminal-active.png` |
| `vault-door.gltf`                 | Blocking door cell; `leaf-left`/`leaf-right` retract into neighboring wall cells |
| `extraction-pad.gltf`             | Exit cell; low rim and four uplink nodes keep the operative visible              |
| `deck-panel.png`                  | Tileable non-emissive walking surface with seams, fasteners, and service marks   |
| `vault-icons.svg`                 | Four original 64-pixel UI symbols: operative, lock, console, extraction          |
| `data-cache.gltf`                 | Cache trigger cells; a hovering green data crystal on a low plinth (`hover`)      |
| `repair-dock.gltf`                | Repair trigger cells; a low pad whose green cross collapses when spent (`spent`) |
| `shield-pylon.gltf`               | Pylon trigger cells; a violet emitter that bursts and vanishes (`overload`)      |
| `vault-core.gltf`                 | Core trigger cell; a gold crystal in a brass frame, drawn out by `download`      |

The props carry event-driven clips: `activate` reveals the console's active screen, `unseal`
retracts the shutter leaves, `extract` raises a restrained translucent uplink column, and the
descent's props spend themselves: `spent` (dock), `overload` (pylon) and `download` (core).
Play once and hold their final pose through the shared presentation runtime. They convey
simulation events; they never decide whether a switch, door, or extraction succeeded.

Interior and foreground partitions stay below the existing tactical visibility ceiling.
Tall architecture belongs behind the maze, not on arbitrary walls. The source deliberately
does not bake presentation into the authoritative scene or change the 960-tick winning route.

## Sound

`vault-air.wav` is a quiet equipment loop. The remaining WAVs are short pulse, impact,
alert, access, unseal, route-denied, and extraction cues, plus the descent's reward and
escalation cues: `data-chime` (cache), `repair-hum` (dock), `deck-clear` (lift), `shield-down`
(a sentinel or the Warden's shield falls), `lockdown` (klaxon) and `vault-cracked`, the final
fanfare. All are mono 22,050 Hz signed 16-bit PCM,
with unclipped peaks and tapered envelopes. Playback, user-gesture unlock, mute, event delivery,
voice limits, and disposal belong to the shared presentation audio system.

## Playable composition

[`poc/iso.mjs`](../../../poc/iso.mjs) binds these assets through the shared
`presentation/1` manifest, for both the dev server and the static exporter. Presentation never
changes the scene, plugin, input route, final-state hash or trajectory.

The rendered deck and low partition batches derive from the selected scene's `resources.IsoGrid`
(Deck 1) and each lower deck's `walls` in `resources["vault.decks"]`, using the mode's navigation
bake; each deck's pair is visible only while `VaultStatus.deck` names it. Edit that scene, not a second wall list. `legacy.level: false` explicitly
replaces the primitive level; the original geometry remains available to diagnostics and
logical cell picking. Rear server banks, service conduits, and the structural plinth are
static instances or authored props, not additional collision or navigable rooms.

The tactical HUD shows the next objective and health; expand the objective for the full
brief, and the live readout shows deck, data, score and backups. **Focus view** enlarges the
operative while fitting the current deck's consoles, lift or core in the actual viewport. Select it again for the whole-board overview. The console's
rectangular key sign and the uplink's diamond arrow are meshes of their respective entities:
aiming at the symbol picks its cell, not the ground projected behind it.

Actor and interaction bindings use `fit: 'authored'`: one unit remains one cell and actor
roots remain at the floor. The generic iso adapter faces resolved paths and opponents,
briefly interpolates observed adjacent cell steps, and keeps clicks tied to the logical
actor rather than rounding a partially interpolated position into a neighboring cell.
Observations older than the blend window snap to the current cell so paused stepping or
a slow display cannot leave a false actor over a requested destination.

The view-only `camera: { framing: 'level', padding: 1.1 }` keeps the navigation grid and
static rear architecture in frame at desktop and narrow aspect ratios. Its bounds do not
follow moving actors, animated door leaves, or death poses. The authoritative camera data
and headless semantic projection remain unchanged.

Game event mappings select the attack and held terminal clips, shared bounded feedback,
audio cues, and HUD objectives. Materials and textures are borrowed from the shared asset
library; restart/disposal releases visual instances, never another instance's cached resources.
