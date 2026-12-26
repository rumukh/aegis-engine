# Agent workbench

Discover a game's vocabulary, validate authored documents, then request explicit projections of
its world. These commands run headlessly. Their implementation lives in
[`packages/cli/src`](../../packages/cli/src).

## Discover a selected plugin

```text
aegis describe --mode platformer --json
aegis describe --mode iso --json
aegis describe --mode fps --json
aegis describe --plugin @aegis/game-platformer#coyoteGapPlugin --json
aegis describe --plugin @aegis/game-iso#serverVaultPlugin --json
aegis describe --plugin @aegis/game-fps#sectorBreachPlugin --json
aegis describe games\iso\levels\server-vault.scene.json --json
```

`describe [scene]` uses the existing plugin selection rules: explicit `--plugin`, then the
nearest `aegis.json`, then the scene's mode or `--mode`. Without a scene, config discovery starts
at the working directory; absent a config, pass `--plugin` or `--mode`. No selection is an error.
Explicit plugin paths resolve against the working directory; config-relative paths resolve
against that config. `--mode` must agree with a selected plugin.

JSON has discriminator **`"aegis": "capabilities/1"`**. Keys and inventories are deterministic;
execution/child order is preserved. Config provenance includes an absolute path, so that path
naturally differs across checkouts. Without `--json`, the command prints a readable inventory.

| Field                           | Meaning                                                                                                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `plugin`                        | Selected `spec`, `source` (`flag`, `config`, `mode`), `mode`, and `configFile` when applicable.                                                                                                  |
| `components`                    | The shared scene context's registered IDs, complete default values, accepted fields, and identity-keyed schema declarations.                                                                     |
| `resources.ids`                 | Sorted IDs accepted for authored resources by this plugin. Never inferred from scene keys.                                                                                                       |
| `resources.valueSchemas`        | By ID: the declared value schema, or `null` for an ID-only registration. `null` in place of the whole map means `resources()` is absent; `{}` means explicitly empty.                            |
| `inputs.actions`, `inputs.axes` | Sorted logical names. Each channel independently uses `null` for unknown and `[]` for declared empty.                                                                                            |
| `events`                        | Map of possible simulation event names to payload schemas (`null` payload = known name, unknown shape). `null` inventory is undeclared; `{}` declares no emissions.                              |
| `prefabs.catalog`               | Plugin-provided prefab documents, sorted by name. `expanded: false`; these are declarations, not validated instances.                                                                            |
| `systems`                       | Fixed phases, actual resolved execution order, original before/after constraints, and unresolved constraints that were not applied.                                                              |
| `operations`                    | Available modes and the live CLI command registry: help, flag arities, published choice arrays, and file/response formats. Missing choice metadata is `null`, not an open-ended-value guarantee. |
| `limits`                        | What declaration-based discovery cannot infer or observe.                                                                                                                                        |

The registry comes from `createSceneContext`, and accepted field names and optional/enumerated
facts come from `componentFields`/`componentSchema`. In each component field:

- `required: false` means a top-level field can be omitted. `source` distinguishes defaults
  from optional declarations. `value` describes accepted kinds and nested keys.
- `finite: true` is a real numeric validation rule, not an inferred range. `stringEnum` applies
  to authored strings only. Undeclared unions and gameplay-specific restrictions are not guessed.
- Nonempty nested default objects require every `requiredKeys` entry and reject extra keys.
  Empty nested objects and declared optional objects are free-form.
- Array elements have no shape schema beyond serialisability. A **null default** yields
  `kind: "any"`; an **optional null declaration** yields `kind: "null"`.
- `schemaStatus: "identity-mismatch"` warns that a declaration exists for another component
  object sharing this ID. That declaration is not borrowed.

**Defaults are authoring hints, not proof of correct gameplay.** Discovery imports plugin code
and calls declaration/default factories and schedule resolution. It does not create a world,
call `init`, run systems, or call a view provider. A supplied scene is parsed for selection but
is not semantically validated. Use `aegis validate` before running authored content.

## Declare once; validate the authored input

`ModePlugin.inputs()` returns `{ actions?, axes? }`. `events()` returns a name-to-schema map;
`resources()` accepts `{ id, schema }` entries alongside legacy resource types and strings.
Compose the mode declarations when adding game systems, rather than duplicating a list for
the CLI or renderer. For example [Coyote Gap](../../games/platformer/src/plugin.ts) includes
the platformer and health events; [NULL MERIDIAN](../../games/horror/src/plugin.ts) extends
the FPS action list. Declaring a name does not bind a physical key or emit an event.

The serialisable `ValueSchema` language is shared by event payloads and authored resource
values. Scalars are `string`, finite `number`, `boolean`, `nonnegative-integer` (safe),
`positive-number` (finite), and `any` (no additional shape check). `{ fields: { … },
optional: { … } }` is a closed object: fields are required and extra keys are rejected.
`{ record: schema }` checks an open map's values; `{ array: schema }` checks each item;
`{ enum: [...] }` declares a string vocabulary and `{ nullable: schema }` also accepts null.
These are shape constraints, not cross-field rules or default values. A resource value
replaces the whole value; a legacy ID-only declaration still checks only storability.

```text
aegis validate games/platformer/play/coyote-gap.input --json
aegis validate games/iso/play/server-vault.input --mode iso --json
```

For `.input` files the CLI resolves `--plugin`, nearby config or `--mode`; with no plugin
it checks DSL syntax and overlaps only. `parseInputScript(text, plugin.inputs?.(), file)`
performs the same check without simulating. `runScene` checks both DSL strings and previously
parsed scripts against its plugin **before init/tick 0**. Raw `InputFrame[]` stays a host
interface rather than a DSL document. Closed action/axis names are case-sensitive. For example,
`press Jmup @28` is `AEG-HARNESS-0013` at line 1, column 7 with suggestion `Jump`; `press Jump @28`
in Coyote Gap emits `player.jumped` even though its tick-90 state hash equals an idle run's.
An unknown axis is `AEG-HARNESS-0014`. `look`, `aim`, `click` and `point` are native DSL
commands, not action names. `strictInput` controls tick-window errors, not vocabulary typos.

## Validate presentation structure and event bindings

```text
aegis validate look.presentation.json --json
aegis validate "*.presentation.json" --strict
aegis validate look.presentation.json --game-context --plugin "@aegis/game-fps#sectorBreachPlugin" --json
```

The existing `validate` command accepts **`presentation/1`** alongside `scene/1`, `prefab/1`
and `tilemap/1`. JSON selection uses the document's `aegis` discriminator; `.input` is the
separate text format.
It calls the published `@aegis/render-three/presentation/validate` `validatePresentation`
function; its types come from `@aegis/render-three/presentation/schema`. The CLI does not
maintain a second presentation schema.

**The default is structural validation only.** It checks manifest fields, declared intra-manifest
references, asset path syntax and the pure validator's limits. It does not read asset files,
decode textures/models/audio, verify provenance, compute inventories or digests, initialize
a scene, or resolve identifiers against a world. A valid manifest can still refer to a
missing local file, a nonexistent model clip, or an entity name that no world provides.
Even `--strict` does not turn these unchecked properties into checks.

Every presentation result identifies this scope. In JSON, its `files` entry includes:

```json
{
  "validation": {
    "format": "presentation/1",
    "scope": "structural",
    "notChecked": ["asset-files", "asset-decoding", "initialized-world-bindings"]
  }
}
```

This is an excerpt, not the whole report. Human output prints the same qualification before
the usual diagnostics. Presentation problems retain the validator's `AEG-RENDER-####` codes,
source file and field path; malformed JSON and unknown versions use the existing content
diagnostics. Exit codes remain `0` for no reported problems, `2` for content/presentation
errors (or warnings under `--strict`), and `1` for CLI/IO errors.

**Opt into trusted game code with `--game-context`.** A presentation then resolves `--plugin`,
nearby `aegis.json`, or `--mode`; no selection is an error. If the plugin declares events, the
report says `structural-and-declared-events` and checks effect triggers, audio cues, audio
`when.field`/`when.equals`, HUD win/lose events and step events. A typo in `hud.winEvent` or
`audio.cues[0].when.field` returns `AEG-RENDER-0007` with that path and a near match when
available. Only audio can consume a cutscene's separately scheduled presentation-only cues.
If a legacy plugin omits `events()`, the report says `eventsDeclared: false` and stays structural.
No context check opens assets or initializes a world. Without `--game-context`, even a mixed
validation request does **not** load a plugin for its presentation documents.

`describe` reports `presentation/1` in the registered `validate` command's `formats.reads`,
with the selection/structural guarantees in its usage text. This is validation support, not a
presentation-schema inventory, a new simulation resource, or a claim of asset readiness.

## Inspect one semantic shot

`--view shot --subject <name>` reports one live entity, not a world dump or a screenshot.
These commands use NULL MERIDIAN's shipped plugin and winning route:

```text
aegis inspect games\horror\levels\null-meridian.scene.json --input games\horror\play\null-meridian.input --view shot --subject arrival-terminal --tick 196 --json
aegis inspect games\horror\levels\null-meridian.scene.json --input games\horror\play\null-meridian.input --view shot --subject responder --tick 5015 --json
aegis inspect games\horror\levels\null-meridian.scene.json --input games\horror\play\null-meridian.input --view shot --subject responder --event horror.recorder.recovered --event-offset 197 --ticks 5100 --json
```

The last two select the same Warden crossing. Recovery is stamped at tick `4818`; adding `197`
selects world tick `5015`. As with `--view frame`, **tick N is the state before input N**.
Offset `0` (the default) selects the event's numbered tick; use `1` for the state immediately
after that step. Negative offsets look back.

Use either `--tick` (default `0`) or `--event` with a positive `--ticks` bound. Event selection
searches the first N simulation steps for the **first** matching event type in emission order,
then replays the same seed and input to the selected world tick without retaining per-tick
snapshots. Both passes respect `--max-ticks`. An absent event or a resulting tick outside
`[0, N]` is an error. `--subject` must match exactly one live `Name` at that tick. World filters,
pagination, resource controls and `--offscreen` do not apply to shots.

JSON **`shot/1`** includes scene, plugin, input, seed, tick rate, tick, world hash, optional event
anchor (`event` is `null` for absolute ticks), camera, subject name, entity handle and one
projection. It never returns the event log, resources, other entities or per-tick hashes.
Read `status` first:

| Status        | Meaning                                                                                            |
| ------------- | -------------------------------------------------------------------------------------------------- |
| `visible`     | In the default semantic frame with no reported obstruction.                                        |
| `obstructed`  | In the default frame but the provider reports occlusion or zero visible fraction.                  |
| `offscreen`   | Only `includeOffscreen` recovers it. This takes precedence over obstruction.                       |
| `unprojected` | The entity exists but neither frame includes it, e.g. the FPS camera itself. `projection` is null. |

**Use `projection.renderScreen` to locate an FPS subject with the stock render rig** and
`projection.semanticScreen` to compare with `--view frame`'s `screen`. The CLI calls
`projectFpsPoint(world, point, viewport)` from `@aegis/render-three`, which shares the live
camera setup without building a scene. Both coordinates use the top-left of `camera.viewport`
as origin, not page coordinates or device pixels. The FPS mode and Three.js camera have
[opposite horizontal axes](../../packages/render-three/src/bindings.ts). Y agrees.
At tick `5015` the responder's torso, 1.3 units above its root, projects to **(289.42, 100.35)
on the right** in the render camera, versus **(30.58, 100.35)** in the 320×180 semantic frame.
For a capture with the same aspect ratio, scale each coordinate by the corresponding viewport
dimension ratio. `renderScreen` is `null` outside FPS or when the point is outside the camera's
depth range. A point past a side edge can still have useful out-of-range X or Y coordinates.
Headless inspection does not load a [graphics module](game-distribution.md#game-owned-threejs-graphics).
For a custom camera, use the browser's `aegis.project(x, y, z)` instead.

`evidence: "semantic-frame"` and `pixelsChecked: false` are deliberate. FPS tests sight lines against
the collision grid, not model geometry, lighting or pixels. A point behind the near plane
can have placeholder centre coordinates and zero bounds. Other providers can leave occlusion
unknown (`null`). Use a rendered capture to check actual pixels.

### FPS interaction points and bounds

`new FpsViewProvider()` still projects the root. A game can supply a pure resolver returning
`{ point }` or `{ point, size: { width, height } }` per subject, or `undefined` for stock behavior.
`point` is in world space. Explicit sizes are full, positive world-unit spans of a camera-facing
rectangle; the frame keeps even a partially overlapping rectangle. For these bounds only,
`visibleFraction` multiplies the fraction inside the viewport by the clear fraction of a
3 by 3 grid of sight lines through that clipped rectangle. A low wall can hide the centre
while the upper part remains visible. Without a size, only the point determines inclusion
and occlusion; `bounds` estimates size from the hit box or a one-unit square.

[NULL MERIDIAN](../../games/horror/src/plugin.ts) shares the interaction system's use point
with its view. At tick `196`, `arrival-terminal` keeps its floor-level `world` position, while
`focusPoint` is 1.2 units higher. Screen position, depth, bounds and grid occlusion now refer
to that point: `screen.y` is about `127.23` instead of `233.6` on the 180-high viewport.
The responder uses a 0.76 by 1.4 m upper-body rectangle centred on its torso. The same fields
appear in `--view frame`; no scene components or simulation writes are needed.

## Bound world output explicitly

```text
aegis inspect games\iso\levels\server-vault.scene.json --limit 2 --offset 1 --resources summary --json
aegis inspect games\iso\levels\server-vault.scene.json --query "has:Guard" --resources none --json
aegis inspect games\iso\levels\server-vault.scene.json --limit 0 --resource NavGrid --json
```

The controls below are **world-only**; combining one with `--view frame`, `ascii` or `shot` is an
error, not a silently ignored request. Existing query and offscreen behavior is unchanged.
With no new flags, human and JSON output keep the existing shape and full resource values.

| Flag                  | Behavior                                                                                                             |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `--limit <n>`         | Return at most `n` matching entities; omitted means all. `0` is counts/resources only.                               |
| `--offset <n>`        | Skip `n` query matches in ascending entity-index order, including recycled slots; default `0`.                       |
| `--resources all`     | Full values, the existing default.                                                                                   |
| `--resources summary` | ID/kind and object key count or array/string length, without full values. String length is UTF-16 code units.        |
| `--resources none`    | Omit resource values and summary rows while reporting how many values were omitted.                                  |
| `--resource <id>`     | Select one exact runtime resource ID for full output or summary. Unknown IDs and combination with `none` are errors. |

Limits/offsets must be safe integers from `0` through `9007199254740991`. Negative, fractional,
nonfinite, empty and unsafe values fail with structured CLI diagnostics before loading a scene.
An offset at or beyond the match count is valid and returns an explicitly empty page.

In paginated JSON, **`total` remains the world entity count and `matched` remains the full query
match count**. `entities` contains only the page. For the first example above at tick 0:

```json
{
  "matched": 6,
  "total": 6,
  "page": {
    "order": "entity-index",
    "offset": 1,
    "limit": 2,
    "returned": 2,
    "truncated": true,
    "hasMore": true,
    "nextOffset": 3
  }
}
```

This is an excerpt; the response also contains scene/plugin provenance, tick, seed, full-world
hash and the selected entities. `truncated` includes matches skipped by the offset, so it can
remain true on the last page. `nextOffset` is `null` when no advancing page exists, including
`--limit 0`. An omitted limit is reported as `null`, not a hidden ceiling.

Opt-in resource projections add `resourceSelection`: `mode`, `total`, `matched`, `returned`,
`valuesReturned`, `omittedValues`, `truncated`. Here `truncated` means **full values were omitted**:
a summary may return every resource's summary while still omitting every full value. Summary
rows live in `resourceSummary`; the `resources` value map is absent in summary/none mode.
Runtime-created IDs can differ from the authoring IDs exposed by `describe`.

**These controls bound returned rows, not simulation time, snapshot memory, or byte size.**
The command still runs every requested tick and hashes/snapshots the complete world. Selected
component/resource values are never silently shortened; a single value can be large.
Entity limits do not limit resource output. Use resource selection/summary/none deliberately.
