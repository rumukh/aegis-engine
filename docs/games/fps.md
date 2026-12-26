# FPS PoC — "Sector Breach"

> First-person 3D. Reference feel: _Half-Life_ corridors with an arcade score attack.
> Mode: `fps` (`@aegis/mode-fps`). Runs headless; verified without pixels via the semantic frame.

## Browser controls

| Action         | Keyboard / mouse                | Standard controller                 |
| -------------- | ------------------------------- | ----------------------------------- |
| Move           | WASD                            | Left stick                          |
| Look           | Mouse after clicking the canvas | Right stick; no pointer lock needed |
| Jump           | Space                           | A                                   |
| Fire           | Left click                      | RT; release between shots           |
| Pause / resume | P                               | Menu                                |
| Restart        | R                               | View                                |

These controls work in both `npm run play` and the static demo. Press a controller button to
expose the device to the browser, then release all controls to arm it. Repeat that neutral
release after reconnecting, refocusing or resuming. The in-game **Controls** panel lists the
bindings and **Diagnostics** reports controller status. Sound starts with your first click on the
game, key or controller button.
See [controller setup and lifecycle](../api/gamepad-input.md).

## Concept and fantasy

A Black-Mesa-style incursion into orbital transfer station **Sector 09**, in four sectors that each
add one idea and raise the stakes:

1. **Security Room** (the original single-room game, unchanged in world space) — shoot the breach
   panel to blow the blast door, hop the coolant pit, disable the K-09 sentry.
2. **Cargo Spine** — a wide hall of cargo containers. Four sentries, including a heavy and a
   fixed-lane sentry. Telegraphs, cover and crown shots start to matter.
3. **Coolant Gantry** — three coolant gaps (2 m, 2 m, then 3 m) under fire from a long-range sniper.
   The Vaultline **overcharge** waits at its entrance.
4. **Reactor Core** — the **Warden**, a heavy tracking sentry with 600 HP and two escorts, around a
   reactor column you must use as cover. Its fall unshields three coolant relays; venting them
   starts a **20-second purge**. Reach extraction before it kills you.

Extraction plays a ten-second cinematic: shuttle EX-09 clears the docking spine as the vented
reactor blooms behind it. The HUD shows the final score and rank.

### Play time

The original game was a single room: its scripted run completed at **t240 (4 s)** and a first-time
human finished it in well under a minute. The scripted perfect run of the campaign — every crown
shot, every core — completes at **t1794 (30 s)**. That run knows where everything is; a first-time
player discovers each sector, takes cover, misses shots (non-crown hits halve the damage), reboots
after falls and hunts the five cores, and should expect **roughly 5–10 minutes** to a first
extraction. Ranks, cores and the time bonus give a reason to replay.

## Core loop

Aim (yaw/pitch) → fire (hitscan ray) → move (`Forward`/`Strafe`) → jump → repeat. Every verb produces
a world-state change or an event, and every success is _felt_: a crown hit doubles damage and plays
its own sound, takedowns chain into streaks, each cleared sector opens the next door with a fanfare
and a score callout, and the HUD counts cores, reboots and score throughout.

## Coordinate & look convention (binding for authors)

- Right-handed: **+X = east/right, +Y = up, +Z = forward/north.** Floor plane at `y = 0`; player
  eye at `y = 1.6` (`FpsCamera.eyeHeight`).
- **Yaw 0° faces +Z**; increasing yaw turns toward +X (right). Pitch 0° is level; +pitch looks up,
  clamped to `±89°`. Look uses `@aegis/core/math` deterministic trig (ADR-0001) — never `Math.sin`.
- `aim <yaw> <pitch>` sets an absolute look target (compiled to `look` deltas); `look <dyaw>
<dpitch>` is relative.

## Mechanics

Tick rate 60 Hz, `dt = 1/60`. Everything below is deterministic and RNG-free.

**Player** — `CapsuleBody` + `FpsController` + `LookState` + `FpsCamera` + `Hitscan` + `Health`:

| Tunable                   | Value        | Consequence                                                   |
| ------------------------- | ------------ | ------------------------------------------------------------- |
| `FpsController.moveSpeed` | 6 u/s        | traversal pace                                                |
| `FpsController.gravity`   | 24 u/s²      | fall accel                                                    |
| `FpsController.jumpSpeed` | 8 u/s        | apex ≈ 1.33 u high, ~40 ticks airborne, ~4 u of forward reach |
| `CapsuleBody`             | r 0.4, h 1.8 | collision volume                                              |
| `Hitscan.damage`          | 25 → 35      | per shot; the overcharge raises it                            |
| `Hitscan.cooldownTicks`   | 12 → 8       | ticks between shots; the overcharge shortens it               |
| `Health.current/max`      | 100          | player HP (`Health` is shared, from `@aegis/content`)         |
| `Mission.reboots`         | 2            | emergency suit reboots                                        |

**Sentries** (`GruntAi`, `game.grunt.ai`). A sentry _sees_ the player when within `range`, with a
clear `raycastGrid` line of sight, and either inside its fixed lane (`track: false` — ahead of
`facing`, within `lane` of its axis; the original K-09 rule) or inside its field of view
(`track: true` — it then turns to follow). On acquisition it emits `enemy.alerted` and **telegraphs**
for `windup` ticks (the `Alert` pose and a lock-on ping) before its first shot, then fires every
`fireInterval` ticks for `damage` → `damage.taken`. A sentry that is shot always knows where from:
it staggers and engages even if it had not seen you. `GruntAi.mode` (`idle`, `alert`, `firing`,
`stagger`, `down`, `offline`) is presentation state; the renderer's state clips read it.

| Sentry             | Sector | HP  | Range | Damage / interval | Windup | Notes                                    |
| ------------------ | ------ | --- | ----- | ----------------- | ------ | ---------------------------------------- |
| `grunt` (K-09)     | A      | 50  | 6     | 10 / 90           | 20     | fixed lane, facing −Z                    |
| `sentry-b1`, `-b2` | B      | 50  | 9     | 10 / 70           | 30     | tracking; acquire together               |
| `heavy-b3`         | B      | 100 | 12    | 15 / 80           | 36     | tracking, 1.15× scale                    |
| `sentry-b4`        | B      | 50  | 12    | 10 / 60           | 20     | fixed lane facing −X: flank it           |
| `sentry-c1`        | C      | 50  | 10    | 10 / 70           | 30     | tracking                                 |
| `sniper-c2`        | C      | 50  | 16    | 15 / 100          | 45     | tracking, narrow 90° field of view       |
| `warden`           | D      | 600 | 16    | 12 / 36           | 45     | tracking, 1.5× scale, 180° field of view |
| `sentry-d1`, `-d2` | D      | 50  | 12    | 10 / 60           | 30     | tracking escorts                         |

**Critical hits** (`game.enemy.damage`). A player round that strikes a live sentry at or above its
optic crown (`GruntAi.critY` above its feet: the top 0.3 u of a K-series hit box) deals the base
damage again — one overcharged crown shot drops any standard sentry. The hit height is recomputed
from the shot's eye, look direction and hit distance, so pitch matters: aim a few degrees high.

**Doors** (`Door`, `game.door`). Each door covers one or more `=` cells. It opens when its lock is
satisfied — the breach panel is shot (`lock: "button"`) or its `opensOn` event fires (`lock:
"event"`) — by flipping its cells non-solid in the hashed `fps.collision` grid, and emits its own
event (`door.opened`, `airlock.opened`, `cargo.gate.opened`, `gantry.gate.opened`,
`extraction.opened`), which is what the presentation keys each door's `Open` clip on.

**Sectors** (`Sector`, `game.sectors`). A sector is secured the tick its last sentry goes down: it
emits its own event (`security.cleared`, `cargo.secured`, `gantry.secured`, `warden.destroyed`) —
which opens the next door — and pays a bonus.

**Pickups** (`Pickup`, `game.pickups`), collected by walking within 0.9 u: five **data cores**
(+250 each, +1000 at extraction for all five), three **med kits** (+40 health; left on the floor
while health is full) and the **overcharge** (damage 35, cooldown 8, permanently).

**Checkpoints and suit reboots** (`Checkpoint`, `game.checkpoints`, `game.reboot`). Reaching one of
the three beacons (Airlock 07, Gantry Access, Reactor Approach) moves the reboot point there. Lethal
damage — sentry fire or a coolant fall — with a reboot left restores the player at that point, at
full health and facing north, emitting `player.downed`; hazards re-arm, and sentries lose their
lock. With no reboot left it is a real death (`player.died`).

**Reactor and purge** (`Relay`, `game.relays`, `game.purge`). The three relays deflect shots
(`relay.shielded`) until sector D is secured, then vent (`relay.vented`). The third starts the purge
(`reactor.purged`): 1200 ticks to reach the extraction pad. When it runs out the purge kills, and no
reboot survives it.

**Score and rank** (`Mission`). Takedowns score the sentry's points (100; heavy 200, sniper 150,
Warden 1500), +50% for a crown killing blow, plus 50 per takedown chained within 240 ticks of the
previous one (DOUBLE, TRIPLE, RAMPAGE). Sectors pay 300–1000, relays 200, cores 250. Extraction adds
a time bonus (`(10800 − tick) / 2`, i.e. par three minutes), a vitality bonus (health × 10 + 750 per
unspent reboot), an accuracy bonus (20 per percent of shots that struck something shootable) and
the archive bonus, and ranks the total: **S ≥ 14000, A ≥ 10500, B ≥ 7500, C** below.

**HUD** (`game.mission.hud`). The simulation writes the objective, a contextual prompt, the status
line (`SCORE · CORES · REBOOTS · OVERCHARGED · STREAK`) and timed callouts (`PRECISION TAKEDOWN
+150`, `CARGO SPINE SECURED +500`, `SUIT REBOOT - 1 LEFT`, …) into `Mission`; the presentation's
`hud.bindings` only display them. Seven objective steps track the milestones.

> **Engine scope:** 3D level geometry is authored as a **top-down tilemap floorplan** (ADR-0003)
> that `mode-fps` extrudes. Per-tile floor and ceiling heights ride on each legend entry's `data`
> (`{ floor, ceil, door, hazard }`): the coolant is a `T` glyph with `floor: -3`; cargo containers
> are `C`, solid with `ceil: 2.4` — taller than the 1.6 u eye line, so they block rays and are real
> cover. Ceilings are 4 u: the jump apex puts the capsule's head at ~3.13 u.

## Level layout

Authored in `levels/sector-breach.tilemap.json` (mirrored into the scene's `fps.floorplan`), 21×91,
`tileSize: 1`, origin `x = -10`. Viewed top-down, north (+Z) up the page:

```
z 90 #####################
     ########.....########   Extraction bay: E = extraction pad (goal Trigger)
     ########..E..########
     ########.....########
  85 ##########=##########   extraction gate (opens on reactor.purged)
     ##.................##
     ##...C.........C...##   Reactor Core (sector D): Warden + two escorts,
     ##.......RRR.......##   R = reactor column (cover), three relays on
  75 ##.......RRR.......##       the east, west and north walls
     ##.......RRR.......##
     ##...CC.......CC...##
  67 ##.................##
     #########...#########   Reactor Approach (checkpoint, med kit)
  63 ##########=##########   gantry gate (opens on gantry.secured)
     #######.......#######   Coolant Gantry (sector C): c1 + sniper on the
     #######TTTTTTT#######       far landing; gap 3 is 3 u wide
     #######TTTTTTT#######
     #######TTTTTTT#######
     #######...C...#######
     #######TTTTTTT#######
     #######TTTTTTT#######
     #######.......#######
     #######TTTTTTT#######
     #######TTTTTTT#######
  45 #######.......#######
     #########...#########   Gantry Access (checkpoint, overcharge)
  41 ##########=##########   cargo gate (opens on cargo.secured)
     ##......C...C......##   Cargo Spine (sector B): b1, b2, heavy-b3,
     ##....C.......C....##       lane sentry b4 (east wall, facing west)
     ##.......CCC.......##   C = cargo container cover
     ##..CC.........CC..##
  25 #..................##   west alcove (data core)
     #########...#########   Airlock 07 vestibule (checkpoint)
  20 ##########=##########   Airlock 07 (opens on security.cleared)
     ######....G....######   Security Room (sector A): K-09
     #########TTT#########   coolant pit
   8 ##########=##########   blast door (opens when B is shot)
     ######....P...B######   Arrival Bay: spawn P, breach panel B
   0 #####################
```

(Condensed: repeated rows are elided; the tilemap is authoritative.) The Arrival Bay, corridor, pit
and Security Room occupy exactly the world coordinates of the original 11×21 level, so the
occlusion proof, the pit fall at t146 and the wall-slide probe are unchanged.

## Win and lose conditions

- **Win:** exactly one `level.completed` (the extraction pad, reachable only after the purge opens
  its gate) for a living player.
- **Lose:** `player.died` — lethal damage with no reboot left, or the purge running out.

## The playthroughs

| Game test                                                                            | What it proves                                                                                                         |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `sector breach: four sectors, the Warden, the relays and extraction under the purge` | the whole campaign: every door, sector, relay and pickup beat, crowns, the double takedown, the shielded relay, rank S |
| `sector breach (lose): fall into the coolant three times without jumping`            | the pit is lethal at t146; two reboots restore the player at the spawn with full health; the re-armed pit then kills   |
| `sector breach (probe): a gantry fall reboots the suit at the gantry checkpoint`     | reboots use the last checkpoint, not the spawn — a live invariant checks the restore on the exact tick of each reboot  |
| `sector breach (lose): the purge kills a player who does not extract`                | the purge kills exactly 1200 ticks after the last relay, with both reboots unspent                                     |
| `sector breach (probe): the capsule is stopped by walls and slides along them`       | capsule-vs-wall collision, axis-separated sliding and the capsule radius, each by name                                 |

The long runs check their whole-timeline invariants **live** (`RunOptions.invariants`) rather than
through `assertInvariant`, which would need `captureHistory` — a snapshot of the 21×91 grid on every
one of 1,950 ticks. The wall-penetration check re-derives overlap from the grid's `solid` flags
(only the cells around the capsule) instead of asking the mode's solver whether it was right.

## Events emitted

| Event                        | Payload                                               | When                                                   |
| ---------------------------- | ----------------------------------------------------- | ------------------------------------------------------ |
| `weapon.fired`               | `{ tick }`                                            | mode: a `Fire` press launches a ray (past cooldown)    |
| `hitscan.hit` / `.miss`      | `{ target, distance, tick }` / `{ tick }`             | mode: a ray hits an entity or wall / nothing           |
| `door.opened` etc.           | `{ name }`                                            | a door opens (one event type per door)                 |
| `security.cleared` etc.      | `{ sector, label, bonus, tick }`                      | a sector's last sentry goes down (one type per sector) |
| `enemy.alerted`              | `{ name }`                                            | a sentry acquires the player and starts its telegraph  |
| `enemy.damaged`              | `{ name, amount, remaining, critical }`               | a player round strikes a sentry                        |
| `enemy.killed`               | `{ name, tick }`                                      | a sentry's `Health` reaches 0                          |
| `damage.taken`               | `{ amount, source, remaining }`                       | a sentry hits the player                               |
| `score.awarded`              | `{ reason, amount, total }`                           | points are awarded                                     |
| `pickup.collected`           | `{ name, kind, amount }`                              | a core, med kit or the overcharge is taken             |
| `checkpoint.reached`         | `{ name, label }`                                     | a checkpoint beacon is reached                         |
| `player.downed`              | `{ cause, reboots, tick }`                            | lethal damage absorbed by a suit reboot                |
| `player.died`                | `{ cause, tick }`                                     | a real death (`coolant`, `killed` or `purge`), once    |
| `relay.shielded` / `.vented` | `{ name }` / `{ name, vented, total }`                | a relay deflects a shot / vents                        |
| `reactor.purged`             | `{ tick, seconds }`                                   | the third relay vents; the purge countdown starts      |
| `level.completed`            | `{ tick }`                                            | the player reaches the extraction pad, once            |
| `mission.debrief`            | `{ score, rank, seconds, accuracy, cores, …bonuses }` | with `level.completed`: the final score and rank       |

## The scripted playthrough

`play/sector-breach.input` (ADR-0004 DSL) narrates every beat in its comments; the game test inlines
the same commands (a drift test pins the two). It completes at **t1794**; the test runs **1,950
ticks**. All movement is `Forward`/`Strafe` at yaw 0 (backward for the one retreat); aims are only
for shots and stay inside a 154° window, so a real mouse sweep of a 1280 px viewport replays the
whole route — `poc/capture.mjs` refuses a script whose look sweep does not fit. Its beats:

0. **Occlusion proof** (t4): fired at the sealed blast door, the ray stops at the wall 5.5 u away
   instead of reaching K-09 behind it.
1. **Breach panel** (t20): yaw 88° and shoot it — look steers the ray.
2. **First data core**, then the **pitch proof** (t164): pitched 40° down, a shot that would hit K-09
   level passes under it.
3. **The jump** (t188) over the coolant, and a **crown shot** (t240) that one-shots K-09.
4. **Cargo Spine** (t366–t536): both flank sentries acquire together; two crown shots inside their
   30-tick telegraph — a double takedown. Then two cores, the heavy (two crowns inside its
   telegraph) and the lane sentry, shot from outside its lane.
5. **Gantry** (t782–t1141): checkpoint, overcharge, the sniper dropped from the near lip, three
   jumps, a core and a med kit.
6. **Reactor** (t1147–t1530): a relay shot deflected by its shield; nine overcharged crown shots on
   the Warden from the column's east side; both escorts; back down the east side for the last core,
   where all three relays are in view; three relays vented. The purge starts.
7. **Extraction** (t1532–t1794): up the east side, across to the gate, onto the pad. Rank S.

Notes:

- The opening shot and the pitch-down shot make `raycastGrid` and pitch load-bearing: a dead DDA
  sends the first shot into K-09 (an extra `enemy.damaged`), and pitch that does not steer the ray
  makes the t164 shot hit it.
- The sentries' own line-of-sight probe is now pinned too: on entering the reactor room the Warden
  is within range and field of view but behind the reactor column. Without the probe it opens fire
  through the column, and the run fails by name (the health-floor invariant at t1242, and the pinned
  `damage.taken ×3` and final `Health === 78`).
- In the browser the look is whole mouse pixels (0.14° each), so the DOM replay of this script
  aims a few hundredths of a degree off the script's aims. Because movement never depends on yaw,
  it still plays the full route to rank S on the same tick (t1794);
  `test/breach-showcase.browser.test.ts` checks the browser against a headless run of exactly those
  frames rather than against the script's golden.

## The gameplay assertions

`src/sector-breach.gametest.ts` is the specification. Highlights of the winning run:

- every door, sector, relay and objective event exactly once, three checkpoints, seven pickups;
- `enemy.killed ×10`, `enemy.alerted ×8` (the lane sentry and the near gantry sentry never see the
  player), `damage.taken ×3`, `weapon.fired ×26`, `enemy.damaged ×19`, every one a crown hit;
- the occlusion and pitch proofs, the double takedown inside the shared telegraph, the shielded
  relay before the Warden fell, the overcharged weapon stats, extraction inside the purge window;
- exact final `Health === 78` (100 − 10 + 10 − 12 − 10), the debrief (rank S, 5 cores, no downs,
  92% accuracy), a literal `GOLDEN_HASH` and the whole per-tick `GOLDEN_TRAJECTORY` digest;
- live invariants: no wall overlap, feet never in the coolant, health never below 70.

### Why a trajectory digest and not just `hashEquals`

The run ends at rest — player parked on the pad, sentries down, weapon cooled — so runs whose
trajectories differ can converge on a byte-identical final state. `trajectoryDigest` is
`hashString(tickHashes.join('|'))` over the per-tick hashes the harness records, so any changed
trajectory goes red. On the original level, adding the two occlusion shots changed four ticks of
cooldown and look state and left the final hash untouched.

## What this game proves about the engine

| Game element                       | Engine capability exercised                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------- |
| Turn to the breach panel           | Yaw `LookState` steering the hitscan ray                                                       |
| Pitch-down shot, crown shots       | Pitch steering the ray vertically; hit height recovered from eye, direction and distance       |
| Shooting at the sealed door        | `raycastGrid` DDA wall occlusion                                                               |
| Five gated doors                   | Event-driven mutation of the hashed collision grid, per door footprint                         |
| Cargo containers, reactor column   | Height-aware ray occlusion (cover) and sentry line-of-sight                                    |
| Running into the corner (probe)    | Capsule-vs-wall collision, axis-separated sliding, the capsule radius                          |
| Four coolant gaps                  | 3D gravity + jump arc + capsule-vs-floor over per-tile floor heights; re-arming hazard volumes |
| Sentries, telegraphs, tracking     | Deterministic, RNG-free AI with state-driven presentation (`GruntAi.mode` → state clips)       |
| Reboots, checkpoints, purge        | Lethal damage intercepted before content's death resolution; timed lethal state                |
| HUD objective, status, callouts    | Simulation-authored presentation state bound by `hud.bindings`                                 |
| `hashEquals` + trajectory + repeat | Byte-identical determinism across `sin/cos` look math (ADR-0001)                               |

> **Known gap (mode-owned, reported):** `fps.intake` has no `none: [Dead]` guard, so the mode still
> steers a dead player's capsule. The game-owned consequences are closed: hazards latch a real death
> (`LethalHit` → `Dead`), and the goal ignores a dead player, so a corpse driven onto the pad does
> not win.
