# Isometric showcase — "The Server Vault"

> Isometric / three-quarter tactical. Reference feel: _Fallout 2_, _Dragon Age: Origins_.
> Mode: `iso` (`@aegis/mode-iso`). Runs headless, verified without pixels.

## Browser controls

| Action               | Keyboard / mouse       | Standard controller     |
| -------------------- | ---------------------- | ----------------------- |
| Aim the order cursor | Move mouse             | Left stick              |
| Move / attack-move   | Click floor / sentinel | A at the visible cursor |
| Pause / resume       | P                      | Menu                    |
| Restart              | R                      | View                    |

The controller cursor uses the same floor picker and pathfinding as mouse clicks; the stick
does not directly move the operative. Moving the mouse hides the controller cursor; moving
the stick reveals it again.

These controls work in both `npm run play` and the static demo. Press a controller button to
expose the device to the browser, then release all controls to arm it. Repeat that neutral
release after reconnecting, refocusing or resuming. The in-game **Controls** panel lists the
bindings and **Diagnostics** reports controller status. Sound starts with your first click on the
game, key or controller button. **Focus** zooms in on the operative and the current deck's objectives. See
[controller setup and lifecycle](../api/gamepad-input.md).

## Concept and fantasy

A one-operative tactical infiltration down the four decks of **Vault 07**. Every deck is a
12×9 tactical puzzle on the same footprint, and each one adds a new idea on top of the last:

| Deck | Name               | The new idea                                                                                                          | Arrival upgrade                       |
| ---: | ------------------ | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
|    1 | **Intake**         | One clockwork sentinel owns the only corridor. Key the console, find the shutter sealed, unseal it, ride the lift.    | —                                     |
|    2 | **Cold Aisles**    | Two sentinels sweep crossing loops through the rack aisles. Ambush them one at a time; the console is at the far end. | Reinforced plating: +15 max integrity |
|    3 | **Turret Gallery** | A fixed turret **out-ranges** you (4 cells vs 3). Flank it through the pillars' blind spots. The lift needs two keys. | Overclocked emitter: 24-tick cooldown |
|    4 | **Core Vault**     | The **Warden** is shielded until both pylons are overloaded. Break it, take the core, survive the lockdown.           | Penetrator rounds: 15 damage per shot |

Optional **data caches** sit in dead ends and on patrol lanes — risk for reward. **Repair docks**
restore full integrity once. Every sentinel, cache, deck and the core is worth points; the run
ends on a **rank** (S/A/B/C) that rewards completeness, integrity left and speed, so a clean run is
always worth replaying.

The original single-level proof-of-concept is Deck 1, preserved beat for beat: the same walls,
patrol, firefight cadence and sealed-door proof.

### Play time

The shipped rank-S script — perfect knowledge, every cache and every sentinel — extracts at
**t3785 (~63 s)**; the original one-level game ended at t505 (~8 s). A first human run takes
several minutes: each deck has to be read, patrols timed, ambushes set up, and the Warden fight
usually costs a backup operative or two. Chasing rank S adds replays.

## Core loop

Look at the deck → **click a destination cell** to path-move, or **click a sentinel** to
attack-move → trade fire on cooldown → key consoles, collect caches, repair → ride the lift
down. Two verbs, both expressed as `click`: click empty ground = move; click a sentinel =
attack-move (path into weapon range, then fire on cooldown). The engine does the pathfinding,
stepping and combat resolution. Attack-moving around a corner earns the first shot: the operative
fires on the tick it arrives, before the target's next detection pass.

## Mechanics

Grid is integer cells; `tileSize: 1`. Tick rate 60Hz. All AI is a pure function of world + tick.

**Operative** — `GridPosition` + `IsoActor` + `Health` + `Attacker`:

| Tunable                  | Deck 1 | After upgrades | Consequence                             |
| ------------------------ | -----: | -------------: | --------------------------------------- |
| `IsoActor.speed`         |      4 |              4 | 15 ticks per cell                       |
| `Health`                 |     30 |       45 (max) | carried between decks; docks restore it |
| `Attacker.rangeCells`    |      3 |              3 | Chebyshev, with line of sight           |
| `Attacker.damage`        |     10 |             15 | per shot                                |
| `Attacker.cooldownTicks` |     30 |             24 | ticks between shots                     |

**Sentinels** — every one is tagged `Guard` and carries a `Sentry` (detection radius, bounty, and
an optional door it unlocks when it falls). Kinds:

| Kind          | Example            | Behaviour                                                                                          |
| ------------- | ------------------ | -------------------------------------------------------------------------------------------------- |
| Patrol        | `guard`, `aisle-*` | Walks a clockwork `PatrolRoute` (ping-pong or loop, N ticks per cell, staggered by `offsetTicks`). |
| Turret        | `gallery-turret`   | No `IsoActor`: never moves. Range and detection 4 — one more than the operative's weapon.          |
| Warden (boss) | `warden`           | `Shielded`: hits are absorbed (`shield.deflected`) until every `pylon` on the deck is overloaded.  |
| Reserve       | `reserve-*`        | `Dormant`: blind until the core's lockdown or a hit wakes it.                                      |

- **Detection** — a watchful sentinel turns `Hostile` when the operative is within `Sentry.detect`
  (Chebyshev) **and** in clear sight. Sealed doors block sight as well as movement, so nothing
  notices or chases you through a shutter it cannot pass. Being shot also wakes a sentinel.
- **Pursuit** — a hostile fires on cooldown while the operative is in range and sight. Otherwise a
  mobile sentinel walks toward the operative's cell; a turret holds its fire.
- **Patrol clock** — patrol cells are a function of _deck_ time (ticks since the deck was
  entered), so every deck's patrols start from the authored phase. Deck 1 starts at tick 0, which
  is why `patrolCell(t)` still describes the Intake guard exactly.

**Doors** — `Blocking` + `SealedDoor { locks }`. A console (`switch` trigger with
`data.door`), a fallen sentinel (`Sentry.unlocks`) or the core (`data.door`) each releases one
lock; the last one removes `Blocking` (`door.opened`), and the pathfinder re-resolves against the
mutated grid. Earlier keys report `door.keyed`.

**Triggers** — `switch`, `cache` (despawns, +500), `repair` (only consumed when damaged),
`pylon`, `core` (+2000, starts the lockdown), `lift` (+1000, next deck after a 90-tick descent)
and `exit` (the final uplink).

**Decks** — deck 1 is the scene as authored. Decks 2–4 are authored in the scene's
`vault.decks` resource in the scene file's own entity shape. The plugin's `init` validates them
with the content loader and instantiates every one of them before tick 0, **stowed**: a `Stowed`
entity keeps its name and data but has no `GridPosition` / `Transform`, so no mode or game query,
picker or renderer sees it, while presentation can still bind every name before its first mount.
Loading a deck stows the current deck's `DeckMember` entities, brings the next deck's onto the
board, replaces `IsoGrid` and the baked `NavGrid` in place, puts the operative on the deck's spawn
with no orders, and installs the deck's upgrade. A recovered cache is stowed for good. Every
sentinel and prop must be listed in `SENTINEL_ROSTER` / `PROP_ROSTER`, because its per-entity
presentation beats (`sentinel.<name>.*`, `prop.<name>`) are declared from those lists.

**Backups (reboots)** — on decks 2–4 the operative has two backup operatives. A fall emits
`operative.downed`; 120 ticks later the deck restarts from the checkpoint taken on arrival
(health, caches, sentinels and score), minus 1000 points (`operative.rebooted`): the deck's
entities are re-authored from its spec, so sentinels, locks and caches are all fresh. With no
backups left — or anywhere on the Intake — the run ends with `player.died`.

**Score and rank** — caches 500, sentinels their bounty (300; turret 600; Warden 1500), each
deck 1000, the core 2000, plus 25 per point of integrity left and one point per tick to spare
before t9000. Rank S ≥ 16000, A ≥ 13000, B ≥ 9000, otherwise C.

## Level layout

Authored in `levels/server-vault.scene.json`. Legend: `#` wall, `.` floor, `S` spawn, `G`
patrol start, `~` patrol lane, `T` turret, `W` Warden, `r` dormant reserve, `K` console, `D`
sealed door, `L` lift, `X` uplink, `c` cache, `R` repair dock, `P` pylon, `C` core.

```text
Deck 1 · Intake            Deck 2 · Cold Aisles       Deck 3 · Turret Gallery    Deck 4 · Core Vault
############               ############               ############               ############
#S..#.c.#K.#               #.G~~~~...c#               #L#c...#..K#               #P..#.c..rP#
#.#.#.#.#..#               ##~###~###.#               #D#.##...#.#               #.#...##.#.#
#.#...#...##               #c~###~###.#               #G~~~###...#               #.#.#W~~~###
#.###.#.##c#               ##~~~~G~~~~#               #~##~..T.#R#               #...#~..~DC#
#G~~~~~~~~~#               #S.###~###~#               #~~~~#.#...#               #.#c#~~~~###
####D#######               #D####~###~#               #.#.##c..#.#               #.#...##.#.#
#...L......#               #L#R..~~~K~#               #S.....#..K#               #S...R..rDX#
############               ############               ############               ############
```

- **Intake** — the original proof: the only way down is the winding left column; the switch is
  reachable only through the col-7 shaft; the lift room connects through exactly one cell, the
  shutter at (4,6). Caches wait in the north nook (6,1) and at the end of the patrol lane (10,4).
- **Cold Aisles** — the arrival bay (1,5) sits beside the sealed lift; the console is at the far
  south-east. The west loop reaches the bay about 200 ticks after arrival.
- **Turret Gallery** — the turret's sight is cut by pillars (the wall at (6,3) also keeps every
  cell behind it clickable). Both consoles are on the east side; the lift is back at the
  north-west, behind a two-lock shutter.
- **Core Vault** — the Warden loops the central arena between the two pylons. The core sits in
  a cage the Warden's fall opens; the uplink is behind a shutter the core opens, with a dormant
  reserve on the escape route.

## Win and lose conditions

- **Win:** exactly one `mission.completed` (payload: score, rank, caches and sentinels).
- **Lose:** `player.died` — a fall on the Intake, or a fall with no backups left.

## Events emitted

Mode events (`move.ordered`, `attack.ordered`, `path.resolved`, `path.blocked`, `cell.entered`,
`attack.fired`, `enemy.damaged`, `enemy.killed`, `damage.taken`, `trigger.entered`) plus:

| Event                                             | Payload                                         | When                                                    |
| ------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------- |
| `guard.alerted`                                   | `{ tick, name }`                                | a sentinel turns hostile                                |
| `route.denied`                                    | `{ x, y, tick }`                                | the operative's own order has no route                  |
| `switch.activated` / `door.keyed` / `door.opened` | `{ name }` / `{ name, locks }` / `{ name }`     | consoles and shutters                                   |
| `data.recovered`                                  | `{ name, caches, cachesTotal }`                 | a cache is picked up                                    |
| `operative.repaired`                              | `{ amount, health }`                            | a dock restores integrity                               |
| `sentinel.down`                                   | `{ name, bounty, sentinelsDown }`               | the operative fells a sentinel                          |
| `pylon.overloaded` / `warden.exposed`             | `{ name, remaining }` / `{ name }`              | the Warden's shield falls                               |
| `shield.deflected`                                | `{ name }`                                      | a shielded sentinel absorbs a hit                       |
| `warden.destroyed` / `core.secured`               | `{ tick }`                                      | boss and core milestones                                |
| `lockdown.started`                                | `{ tick, reserves }`                            | the core wakes the reserves                             |
| `deck.cleared` / `deck.entered`                   | `{ deck, title, tick, … }`                      | lift reached / next deck loaded                         |
| `deck<N>.cleared` / `deck<N>.entered`             | `{ tick }`                                      | per-deck milestones (HUD steps, captions)               |
| `upgrade.installed`                               | `{ label }`                                     | arrival upgrade                                         |
| `operative.downed` / `operative.rebooted`         | `{ tick, reboots }` / `{ deck, reboots, tick }` | a backup is spent / the deck restarts                   |
| `sentinel.<name>.alerted\|fired\|struck\|down`    | `{ tick }`                                      | per-sentinel presentation beats                         |
| `prop.<name>`                                     | `{ tick }`                                      | a console, door, lift, dock, pylon or core does its job |
| `player.died` / `mission.completed`               | `{ cause, tick }` / `{ tick, score, rank, … }`  | lose / win                                              |

## Presentation

`poc/iso.mjs` derives the presentation from the scene: one collision-derived floor and partition
batch per deck, shown only while `VaultStatus.deck` names it; a model per named deck entity
(new procedural props for caches, docks, pylons and the core); per-entity clips on each
`prop.<name>` / `sentinel.<name>.*` beat; HUD steps for the seven milestones; the objective and a
live readout (`Deck 2/4 · Cold Aisles · Data 3/8 · 3100 pts · Backups 2`) bound to
`VaultStatus`; and captions plus new procedural cues for caches, repairs, deck clears, the
shield, the lockdown and the final rank fanfare.

## The scripted playthrough

`play/server-vault.input` (ADR-0004 DSL) mirrors `SERVER_VAULT_SCRIPT` in
`src/playthroughs.ts`: a 33-click, rank-S run over a **4,020-tick** budget. Its first six clicks
are the original PoC route; the comments name every beat. Two more scripted runs ship beside it:

- `SERVER_VAULT_DEATH_SCRIPT` — stand in the Intake guard's fire: `player.died` at t218, cause
  `guard`, `damage.taken` ×6, nothing else dies.
- `SERVER_VAULT_REBOOT_SCRIPT` — clear the Intake, then idle in the Cold Aisles: two
  `operative.downed` → `operative.rebooted` cycles exactly 120 ticks apart, then `player.died`
  (cause `aisle-west`).

## The gameplay assertions

The winning `defineGameTest` keeps every Deck 1 proof — the Intake guard walks `patrolCell(t)` on
every tick before it alerts at t178 on (9,5), holds its ground, the four shots land on
t178/195/218/225, and the lift is refused at t300 (`path.blocked`, `route.denied`) before the
shutter opens — and adds the descent: decks cleared in order with each lower deck entered exactly
90 ticks later, all three upgrades applied, 8 caches, 8 sentinels, 3 repairs, a two-key door,
a turret that never moves, a Warden that could only be hurt after both pylons, the cage and
uplink opened by the right events, the reserve woken on the core's tick, rank S, and the
operative on the uplink. Whole-timeline invariants keep the operative on a passable cell of the
_current_ deck and above zero health. `GOLDEN_HASH` and the per-tick `GOLDEN_TRAJECTORY` digest
come last, as the safety net under the named assertions.

`test/server-vault.test.ts` adds cross-run and `replay()` determinism, a cold-start
`path.blocked`, validation of every lower deck as a scene, a reboot that hands a recovered cache
back rather than counting it twice, and script parity.

## What this game proves about the engine

| Game element                 | Engine capability exercised                                                |
| ---------------------------- | -------------------------------------------------------------------------- |
| Winding routes on every deck | Grid pathfinding around single-tile gaps (not a straight line)             |
| `click` on ground / sentinel | Pointer input → `MoveOrder` / `AttackOrder` (ADR-0004 iso path)            |
| Patrols, turrets, chases     | Deterministic AI as a pure function of tick; LOS checks; pursuit           |
| Cooldown firefights          | Shared `Health`, `Attacker` cadence, `enemy.killed` + `damage.taken`       |
| Shutters, keys, cages        | `Blocking` mutation forcing pathfinding **re-resolution**                  |
| Four decks on one footprint  | Whole-grid `NavGrid` swaps mid-run; content instantiated from scene data   |
| Backups                      | Checkpoint restore without a scene reload; one-shot latches reset honestly |
| `hashEquals` + trajectory    | Byte-identical determinism over a ~4,000-tick run (ADR-0001)               |
