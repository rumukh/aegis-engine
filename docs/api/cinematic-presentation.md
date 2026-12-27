# Opt-in cinematic presentation

`presentation/1` can opt into a bounded WebGL presentation pipeline. Omitting `pipeline`
preserves the existing direct-render defaults. This is a presentation adapter, not a new
simulation mode: lights, animation, HUD and audio read the mirrored world and never write it.

```json
{
  "aegis": "presentation/1",
  "quality": "high",
  "pipeline": {
    "toneMapping": "aces",
    "exposure": 1,
    "saturation": 0.95,
    "bloom": { "strength": 0.15, "radius": 0.3, "threshold": 1 },
    "ambientOcclusion": { "radius": 4, "minDistance": 0.002, "maxDistance": 0.03 }
  }
}
```

The pipeline renders linear HDR world color, applies screen-space ambient occlusion, clears
depth for the existing camera foreground pass, then applies bloom and saturation. One final
output pass applies ACES and sRGB. The foreground retains self-depth and does not inherit
world occlusion or receive a second tone map. Bloom is an optional highlight effect, not a
substitute for lighting. SSAO uses 16 samples; it is screen-space, not global illumination.
The existing linear distance fog remains distance fog, **not volumetric lighting**.

## Quality and measurements

| Tier     | Maximum backing pixels  | Shadow-map cap | AO/bloom | Global audio voices |
| -------- | ----------------------- | -------------- | -------- | ------------------- |
| low      | 921,600 (1280 x 720)    | 512            | disabled | 8                   |
| standard | 2,073,600 (1920 x 1080) | 1024           | authored | 16                  |
| high     | 3,686,400 (2560 x 1440) | 1024           | authored | 24                  |
| photo    | 8,294,400 (3840 x 2160) | 2048           | authored | 32                  |

Pixel caps apply to the cinematic path, including device pixel ratio. The viewport aspect
ratio is retained; a tall viewport uses the same area budget, not a forced 16:9 crop.
The previous low/standard DPR rules remain unchanged without a pipeline. High/photo require
a pipeline declaration. MSAA samples are 0/2/2/4 respectively; photo is not a 60 fps promise.

`aegis.presentation().pipeline` reports the actual render-target dimensions, pixel count,
budget, enabled passes, sample count and output transform count. Live `aegis.timings()`
draw calls/triangles include the whole composer, shadows and foreground, not just the last
fullscreen draw. CPU render submission time is **not GPU time**. Frame intervals include
browser pacing and shared-machine load; measure the real game, resolution and graphics device
before claiming a frame-rate target.

The browser driver defaults to software WebGL for CI. `launchBrowser({ graphics: 'hardware' })`
opts into the browser's hardware backend for measurement. Always record the actual WebGL
vendor/renderer; a requested hardware backend is not evidence that one was used. Do not run
uncapped animation-frame flags to manufacture a favorable frame-rate measurement.

## Automatic quality

Pages made by `aegis play`, `aegis export`, `npm run play` and `npm run build:site` lower the quality
when a computer draws too slowly, with or without a pipeline. Their quality menu starts with
**Automatic**, which begins with the authored quality and never goes above it.

- Behind the loading cover, test pictures show how long the graphics card takes, for half a second at
  most. If even the quickest one is far too slow, the game begins with a lower quality.
- During play it aims at 60 pictures per second. It draws fewer pixels first (86 % and then 74 % per
  side) and then takes the next lower tier, down to 62 % of `low`. Sound keeps all its voices.
- It steps down only for its own work. If a picture was finished early and the next one is late all the
  same, something else is busy: another program, the game's server or a screen that saves energy. A
  worse picture would not help, so it stays.
- It comes back up within seconds when there is room. A step that was too much before gets another try
  after 8 seconds, then 16, 32 and so on, at most 4 minutes.

**The player has the last word.** A quality chosen in the menu is drawn however slow it is, and the
page remembers it for the next visit until "Automatic" is chosen again. An address with
`?quality=low`, `standard`, `high`, `photo` or `auto` wins over both, for example to compare two
computers.

Captures, benchmarks and tests keep the quality they ask for: `startDevServer`, `exportStaticSite`,
`boot` and `bootStatic` leave it off unless a game or config sets `automaticQuality: true`. A game
that wants a fixed quality for its players sets
[`"automaticQuality": false`](game-distribution.md#the-game-manifest) in `aegis.json`.
`aegis.presentation()` reports the `quality` being drawn, `resolutionScale` and whether
`automaticQuality` is deciding.

Measured in NULL MERIDIAN, against its fixed `high`: on a software renderer in a 1280 × 720 window a
picture took 81 ms instead of 209. On a GeForce RTX 4070 Ti SUPER that was given extra work for every
pixel, to imitate a weaker card, it took 18 ms instead of 24 in 1920 × 1080, and 2 % of the pictures
came late instead of 26 %. Neither is a measurement of an integrated graphics card.

## Practical lights and reflections

`environment.spots` accepts up to eight spots, with at most four shadow-casting lights in the
combined scene. Begin with one flashlight and one shadowed practical and measure before adding
more. Existing combined point-light limit remains eight. Example:

```json
{
  "id": "flashlight",
  "anchor": "camera",
  "color": "#dce8ee",
  "intensity": 80,
  "position": [0.18, -0.1, 0],
  "target": [0.18, -0.1, -8],
  "angle": 26,
  "penumbra": 0.55,
  "distance": 20,
  "shadow": { "mapSize": 1024, "bias": -0.0001, "normalBias": 0.015 },
  "enabledWhen": {
    "entity": "player",
    "component": "Equipment",
    "field": "flashlight",
    "equals": true
  }
}
```

Positions/targets use renderer coordinates. Camera anchors transform both through the camera's
world matrix (local -Z is forward); entity anchors translate by the named Transform's rendered
position. Unspecified anchors are world-space. `angle` is the cone **half-angle in degrees**.
Intensity is three.js spot intensity in candela; default decay is inverse-square (`2`).
Use distances and authored material values coherently, not indiscriminate ambient brightness.
Shadow map size is clamped by quality. Visible opaque/cutout world meshes cast and receive
shadows on this opt-in path; transparent surfaces do not cast. `Model.castShadow: false`
opts an instance out. The world pass rechecks current materials and hints after appearance
sync, including repeated renders of the same tick. Foreground light copies do not cast a
second set of world shadows.

For scenes with frequently gated spotlights, `pipeline.stableSpotLights: true` keeps their
shader slots fixed. Three.js otherwise specializes lit materials again when the number of
visible spots or shadow maps changes. An inactive gated light stays in the scene with zero
intensity and stops updating its shadow map. Inspect `intensity`, not just `visible`, in
this mode. This trades some shader work for fewer program variants, and it is what keeps
[every switch free of new shaders](#shaders-are-ready-before-play). Omission preserves the
normal visibility toggle.

`environment.reflections: { texture: "station-probe", intensity: 0.3 }` refers to a declared
equirectangular texture. The browser creates and owns a PMREM, disposing it on host replacement
or preview reload. It borrows, never disposes, the source asset. An LDR PNG/JPEG is an LDR
reflection source, not true HDR, realtime reflections or an environment capture. Both reflections
and shadowed spots require an explicit pipeline.

## Shaders are ready before play

Building a shader can stop the picture for a tenth of a second and more. The play pages build all
of them behind the loading cover ("Preparing graphics 12/34"), with or without a pipeline. The
driver builds them side by side. Then everything is drawn once at a token size and never shown:
hidden and distant objects, burst and pulse effects, role visuals that no entity uses yet, the win
ending, dark shadow lights and passes that the chosen tier leaves out. The game starts together
with its first picture, and `aegis.ready` resolves then.

`aegis.presentation().shaders` reports the number of `programs`, `preparedMs`, and `late`: the
materials whose program was built after the first picture. That list should stay empty. These can
still add to it:

- a changing number of visible lights or shadow lights, because three.js builds every lit material
  again for each new count: gated spots without `stableSpotLights`, `Light` entities that appear or
  disappear, a model that brings its own light;
- an entity that appears later with a model or material that no object, role or named entity uses;
- **Show collision geometry**.

`prepareShaders: false` in the config of `boot` or `bootStatic` turns the preparation off, so that
you can measure what it saves. In NULL MERIDIAN on a GeForce RTX 4070 Ti SUPER, with other work on the
computer, one freeze of 12.7 s before the first picture became 2.3 s with progress on the cover, and
the 12 programs that were built during the route and at the ending are now among the 41 that are ready
at the start.

## PBR maps and file closure

Standard materials support `map`, `normalMap`, `roughnessMap`, `metalnessMap`, `aoMap` and
`emissiveMap`. All values are declared texture IDs. Three.js uses roughness G, metalness B and
AO R, so a packed ORM texture can serve all three. `repeat` applies to every referenced map.
`normalScale` defaults to 1, `aoIntensity` to 1 and `envMapIntensity` to 1.

Scalar PBR maps must declare `colorSpace: "linear"`; cinematic normal maps must also declare
linear sampling. Base/emissive color textures use sRGB. Existing legacy normal sampling is not
silently changed. glTF's own PBR material support remains available without manifest overrides.

No new dependency or increased asset allowance is required: 32 MiB/file and 64 MiB total remain
the preflight limits. All new texture references participate in validation and the same prepared
file inventory used by dev serving, static export and asset previews. Missing files are errors,
not fallback materials.

Native glTF loads within one library share decoded pixel `Source` objects for the same resolved
external image URI. Texture wrappers keep independent color space, UV transforms and sampler
settings; three.js decides whether their GPU storage settings are compatible. Embedded images,
different resolved paths and injected custom decoders are not conflated. No process-global cache
is enabled. Reload/disposal releases cached and retired images with their owning library.
Logical texture counts are not GPU residency measurements; even a decoded pixel-size estimate
does not include other applications, render targets or driver allocations.

For glTF assets, `deduplicateFaces: true` removes repeated **ordered index triples** from
opaque triangular primitives once at decode. It does not weld vertices, merge UV seams,
change opposite windings, or rewrite any source or delivered file. Non-indexed, grouped,
partially drawn or blended geometry is left alone. Use it only on assets whose repeated
faces are accidental. `aegis.presentation().assets.deduplicatedFaces` reports the number
removed across the library when nonzero, not the number drawn in any frame.

When a manifest replaces the FPS floorplan (`legacy.level: false`), the stock browser
hosts create its debug meshes only while **Show collision geometry** is on. Changes appear
on the next adapter sync, including doors that opened while the grid was hidden. Standalone
adapters retain the eager diagnostic graph unless given `deferHiddenLevel: true`.

## Scalar state, looping clips and HUD

A `StateField` is `{ entity, component, field }`. `field` is a dot-separated own-property
path, never an expression. A `StateCondition` adds `equals` (boolean, finite number or string).
Missing entities/components/fields, non-scalars and mismatched equality types are explicit
diagnostics. Initialize referenced state before presentation mounts.

Spots use `enabledWhen`; decorations use `visibleWhen`. A decoration can also declare
`revealAfter: { event: "power.restored", delayTicks: 12 }`. Both conditions must hold.
The first matching event in this generation starts the delay (0–36000 whole ticks), even
if delivered late or restored from live history. Reduced motion skips the delay, not the
event requirement. Restart clears the reveal. This also works on static instance batches.
Model visuals may add:

```json
{
  "kind": "model",
  "mesh": "actor",
  "stateClips": [
    {
      "when": {
        "entity": "actor",
        "component": "ActorState",
        "field": "mode",
        "equals": "walking"
      },
      "clip": "Walk",
      "timeScale": 1
    }
  ]
}
```

The first matching entry selects a looping clip. By default a clip/rate change restarts its
presentation clock; `timeScale: 0` holds its start pose. Without a match, `animations`/`clip`
selection remains. On entity visuals, `when: { "motion": "moving" }` or `"stationary"` uses
displacement of the bound origin between distinct world ticks, not the animated skeleton.
`blendTicks` (0–600 whole ticks, default 0) crossfades into a different clip on entry.

For a two-step gait, add `stride` to a `stateClips` entry:

```json
{
  "steps": { "entity": "responder", "component": "HorrorThreat", "field": "footstep" },
  "distance": { "entity": "responder", "component": "HorrorThreat", "field": "footDistance" },
  "stepLength": 0.8
}
```

`steps` counts completed steps (a nonnegative safe integer); `distance` is travel since the
last step, from zero to the positive `stepLength`. Each step spans half the clip. Changing speed
or skipping a paint does not restart the gait. During travel `timeScale` does not multiply the
distance; set it to the nominal playback rate for that speed. For gaps shorter than a cycle,
the rate helps date the last movement when a later unchanged origin confirms a stop. The first
stationary tick retains the planted pose; the outgoing gait then advances at `timeScale` while
the incoming clip advances on its own clock.

On a constant-speed final approach, an optional `stride.settleWhen` condition allows the
stationary rule to take effect on the first sparse frame that includes a partial step and
idle time. NULL MERIDIAN uses an empty path during search. The path alone is **not** proof
of a stop: travel at the nominal rate still samples Stalk. This avoids an extra displayed
frame of walking when a slow client skips straight across the stop.

For machinery, bind `clipProgress` directly to a model's `clip` instead of using `animations`
or `stateClips`:

```json
{
  "kind": "model",
  "mesh": "service-wheel",
  "clip": "Turn",
  "clipProgress": {
    "value": { "entity": "service-wheel", "component": "HorrorInteractable", "field": "progress" },
    "max": { "entity": "service-wheel", "component": "HorrorInteractable", "field": "holdTicks" },
    "completeWhen": {
      "entity": "service-wheel",
      "component": "HorrorInteractable",
      "field": "used",
      "equals": true
    }
  }
}
```

The model seeks to `value / max`, clamped to the first and last keys without looping. `value`
must be numeric. `max` is a positive number or numeric StateField and defaults to 1. The optional
`completeWhen` condition selects the last key while true, even if `value` resets. Releasing an
incomplete hold, stepping while paused and reloading all use the current state, not elapsed
display time or an event history. Event clip effects still take priority over both playback
modes. Static instanced objects cannot animate.

`hud.bindings` may map `objective`, `prompt`, `subtitle`, `subtitleUntil` and `status` to
StateFields. All are strings except `subtitleUntil`, an expiry tick. A nonempty live state
subtitle takes precedence over transient audio cue captions. State subtitles with no expiry
persist until changed. Prompts and captions remain readable without audio. In the cinematic
layout, status is beside the objective rather than competing with captions. `hud.alertWhen`
is an optional StateCondition that emphasizes the bound status without replacing its text.

### Live controls on glTF surfaces

`ui.displays` can drive up to eight world-space screens. Each entry targets one named
entity's model and a single mesh with the specified original glTF material name and a
nondegenerate `TEXCOORD_0` rectangle. Do not override the model material. The browser fits
the screen to that rectangle, including atlas subregions. One screen per entity is supported.

```json
{
  "entity": "power-console",
  "material": "panel",
  "title": "AUXILIARY POWER",
  "choices": ["RESCUE BUS", "HABITAT HEAT", "MEDICAL / ARCHIVE"],
  "selection": {
    "entity": "power-console",
    "component": "HorrorInteractable",
    "field": "selection"
  },
  "progress": {
    "value": { "entity": "power-console", "component": "HorrorInteractable", "field": "progress" },
    "max": { "entity": "power-console", "component": "HorrorInteractable", "field": "holdTicks" },
    "completeWhen": {
      "entity": "power-console",
      "component": "HorrorInteractable",
      "field": "used",
      "equals": true
    }
  }
}
```

`selection` must resolve to a zero-based integer index in `choices` (1–32 entries).
`progress` follows the same rules as `clipProgress`. The state reader validates the data
headlessly. The browser owns one 512 by 256 canvas texture per display and redraws only on
a label or integer percentage change. Keep the ordinary HUD bindings for accessible text.

`ui.layout: "cinematic"` opts into compact chrome: current objective, contextual prompt and
subtitles remain visible; full health/progress/step details and session controls are available
in native, keyboard-accessible disclosure controls. A sound error opens the session controls
automatically. Loading/reconnection/errors and run outcomes are never hidden by this layout.
Opening Status reveals its objective steps even in short viewports; the standard layout keeps
its existing responsive treatment.
Omitting the field preserves the existing PoC chrome.

### Optional loss ending

`ui.lossEnding` opts into an unmistakable end screen driven by the existing
`hud.loseEvents`. At least one loss event is required. For example:

```json
{
  "title": "YOU WERE CAUGHT",
  "message": "The responder caught you. Restart from the docking airlock.",
  "fadeSeconds": 1
}
```

The first authoritative loss opens a native modal dialog, releases pointer lock, focuses its
visible Restart button and blocks gameplay input. Only the backdrop fades; the title, message,
errors and button remain opaque and readable. Fade duration defaults to one second and is
bounded to 0–2 seconds. Reduced motion dims immediately. The camera remains upright and unchanged;
no simulation pause, AI, health, collision or state-hash change is made by the presentation.

The dialog persists across frames and repeated loss events; Escape does not dismiss it. Fresh
R, controller View, Enter, Space or a click can restart. Gameplay input is cleared without disabling
the restart command. Held input at death cannot automatically activate Restart; controllers must
return to neutral before rearming. After the new generation's world is observed, the dialog and
fade disappear, the canvas regains focus, and gameplay capture is re-enabled with neutral rearm.
The existing session pause state is preserved. Mouse-look requires the next trusted canvas click
if pointer lock was released; the capture hint makes this explicit.

Reloading a live page whose authoritative event history already contains a loss restores the
ending, without replaying historical audio. Restart clears run-local outcome state. Wins and
omitted `lossEnding` keep their existing behavior. Connection, restart and audio errors are also
reported within the modal instead of being hidden behind its backdrop.

The stable DOM IDs are `loss-ending`, `loss-shade`, `loss-title`, `loss-message`,
`loss-restart` and `loss-error`. `aegis.presentation().ending` reports
`{ active, phase, reducedMotion, fadeSeconds }`; phase is `hidden`, `fading`, `shown` or
`restarting`. Input diagnostics expose `capture.gameplayBlocked` separately from pause/focus.
Custom `PresentationHost` consumers enabling this option must wire `onGameplayBlocked` to
their input collector's `setGameplayBlocked`; the standard live/static hosts already do.

### Optional win cutscene

`ui.winEnding` opts into a presentation-only animated glTF set triggered by `hud.winEvent`.
It does not change the authoritative world, its camera, input history or victory conditions.
The live and static clients use the same player and preloaded asset inventory. For example:

```json
{
  "model": "evacuation-ending",
  "clip": "Departure",
  "camera": { "eye": "ending-eye", "target": "ending-target", "fov": 50 },
  "title": "CLEAR OF NULL MERIDIAN",
  "message": "The crew archive is safe.",
  "fadeSeconds": 1.5,
  "captions": [
    { "startSeconds": 0, "endSeconds": 3.6, "text": "Hatch sealing." },
    { "startSeconds": 4, "endSeconds": 8.5, "text": "Separation confirmed." }
  ],
  "cues": [{ "atSeconds": 4, "event": "presentation.evacuation.separated" }]
}
```

`model` must reference a declared glTF asset. `clip` must uniquely name a 1-120 second animation.
The animated eye/target node names must each occur exactly once and stay apart. They drive a
separate perspective camera (FOV 20-90 degrees, default 50), with a 0.05-2000 unit depth range.
The set has a neutral hemispheric fill and warm directional key, borrowing the game's reflection
map without taking ownership. It uses the existing quality/postprocessing pipeline, not another
renderer or simulation. Models and dependencies count toward the normal encoded asset budget.
With an explicit pipeline, `ui.winEnding.sun` replaces the key with a directional light:
`{ color: "#ffdfb9", intensity: 5.6, position: [-23,16,14], target: [27,1.8,37], shadowRadius: 37 }`.
The shadow camera covers a square centred on the target with this half-width in world units,
uses the active tier's shadow resolution, and belongs only to the cutscene.

`captions` are ordered, non-overlapping intervals within the clip. `cues` are ordered, uniquely
named `presentation.*` events with matching `audio.cues` entries; these go only to browser audio,
never to the world event bus, replay or HUD mission history. Times are local presentation seconds,
not simulation ticks. At most 32 captions and 32 cues are allowed. The final black fade defaults
to 1.5 seconds and accepts 0-3 seconds, bounded by the clip. Invalid clips, nodes and timelines
fail presentation readiness visibly, rather than quietly showing a success screen.

The modal releases pointer lock and blocks gameplay while retaining the restart command and
neutral-rearm contract. It provides Skip / Escape, local Pause, Mute and an eventual Play again
button and catalog link. The clock holds during either local or session pause and while the
document is hidden. Reduced motion skips directly to the persistent completion screen.
Skipped, muted, locked or obsolete audio cues are never caught up; pausing stops active speech
instead of resuming halfway through the line. Captions remain readable without sound.
Repeated events do not replay the cutscene. A completed live session's hydrated history restores
only the final screen, without replaying the animation or speech. A genuine restart resets the
clock, cue cursor, modal, focus and camera/scene selection after the new world is observed.
Errors remain visible inside the modal.

Stable DOM IDs are `win-ending`, `win-shade`, `win-caption`, `win-card`, `win-title`,
`win-message`, `win-skip`, `win-pause`, `win-mute`, `win-restart` and `win-error`.
`aegis.presentation().winEnding` reports `{ active, phase, seconds, duration, paused,
reducedMotion }`, with phase `hidden`, `playing`, `shown` or `restarting`; `paused` is the
local cutscene pause. Custom hosts must supply `onGameplayBlocked`, just as for loss endings.
Omitting `ui.winEnding` preserves existing win presentation.

## Spatial sound and captions

Existing `audio.ambient` and event cues remain supported. New `audio.layers` entries contain
`{ id, asset, volume?, spatial?, enabledWhen?, fadeSeconds? }`. Up to eight combined layers and
legacy ambient are allowed. Layer state comes from the mirrored world, not audio timing.

`spatial` contains `target: { entity: "actor" }` or `{ position: [x,y,z] }`, plus optional
`refDistance`, `maxDistance` and `rolloffFactor`. Defaults are 1.5, 22 and 1. HRTF/inverse-distance
PannerNodes use **mono** decoded assets; stereo spatial assets are refused. Stereo nonspatial
ambience/music is supported. Entity positions and the listener's camera position, forward and
up directions are refreshed each frame. In FPS, `spatial.occludedLowpassHz` (80–16000 Hz)
opts a mono source into muffling behind the current collision grid. A direct ray from the
camera to the emitter tests walls, doors and solid spans, independent of debug geometry.
Filter changes are smoothed without restarting the voice or altering the AI's hearing.
Omit it for unfiltered playback. This is not room reverb or multi-path propagation.

Event cues accept `maxVoices`, `fadeSeconds`, the same `spatial`, and
`when: { field: "variant", equals: 2 }` for scalar selection from `event.data`. A missing or
invalid authored payload path is an error. The predicate selects authored media; it does not
introduce random behavior. `voiceGroup: "dialogue"` optionally makes all cues in that named
group monophonic: a new voice replaces the previous one even across different cue events.
`audio.headroom` multiplies master volume once (default 1); it is not a loudness normalizer.
Behind it, a limiter holds down peaks above −3 dB, so several loud cues at once do not crackle.
Quieter sound passes unchanged, 6 ms later. A mix that keeps hitting the limiter sounds flat:
author source loudness and mix gains deliberately.

`caption: { text, speaker?, durationTicks? }` emits readable metadata even while sound is locked
or muted. Default caption duration is 240 ticks. Caption-only cues may omit `asset`. Event
sequence/cooldown checks still apply; unlock, unmute, resume and generation reset never replay
an old cue backlog. Web Audio starts with the first click on the game, key or
[controller button](gamepad-input.md#start-sound-with-a-controller-button). Pause/mute/dispose
release active sources; audible layer transitions use gain fades.

## Preview and acceptance scope

Selecting a descriptor material/model preserves the cinematic settings and reflection dependency,
but does not instantiate gameplay entities, lights, bindings, effects or audio. Studio lighting
is still the selected studio rig. Capture recipes include the pipeline settings, quality and
reflection selection. Exact-size captures beyond the descriptor's pixel budget are refused;
author `quality: "photo"` for up to 4K instead of silently shrinking a requested PNG.

Asset previews, primitive lighting fixtures and engine tests do not certify the final game's
readability, art direction, audio mix, playability, GPU memory or 60 fps performance.

Repository browser tests can use `browser-navigation.ts`'s
`navigateAndWait(cdp, trigger, { timeoutMs, signal })` around an explicit `Page.reload` or a real
retry-button click. It subscribes before the trigger and requires a new main-frame loader, its
load lifecycle event and a fresh default execution context. The single budget defaults to 30
seconds and cannot exceed it; take that time from the caller's existing readiness window.
This establishes document navigation, not asset readiness. The production fetch-preload path
can keep an image pending while document load has completed, presentation is still `loading`
and the public tick is `-1`; retain those separate loading/ready assertions after an initial
navigation barrier. Asset hot reload does not create a new document and must not use this helper.

Cancellation rejects the waiter and removes its listeners, without undoing a navigation already
started. Genuine disconnects remain fatal. Only the known `Input.dispatchMouseEvent` context-replaced
reply can be accepted after the complete navigation proof, and the result reports it as
`replacedTriggerReply`. All other protocol errors retain their command and code and propagate;
ordinary `until()` evaluation errors are never broadly caught or retried.
