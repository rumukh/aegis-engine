# Platformer PoC — "Coyote Gap: The Amber Traverse"

> 2D side-scroller. Reference feel: _Super Mario World_, _Celeste_, _Ori_.
> Mode: `platformer` (`@aegis/mode-platformer`). Runs headless, verified without pixels.

## Browser controls

| Action         | Keyboard          | Standard controller                |
| -------------- | ----------------- | ---------------------------------- |
| Run            | A/D or Left/Right | Left stick (analog speed) or D-pad |
| Jump           | Space, W or Up    | A                                  |
| Pause / resume | P                 | Menu                               |
| Restart        | R                 | View                               |

These controls work in both `npm run play` and the static demo. Press a controller button to
expose the device to the browser, then release all controls to arm it. Repeat that neutral
release after reconnecting, refocusing or resuming. The in-game **Controls** panel lists the
bindings and **Diagnostics** reports controller status. Sound starts with your first click on the
game, key or controller button.
See [controller setup and lifecycle](../api/gamepad-input.md).

## Concept and fantasy

You are an expedition engineer relighting a chain of signal relays across a sunlit industrial
canyon. The route runs through five sectors, each closed by a relay beacon, and ends at the summit
beacon. Along the way: spike pits and lava lakes, furnace beetles to stomp, rail ferries and a lift
to ride, spring pads that fling you onto high gantries, and 34 brass cogs tucked along — and just
off — the ideal line.

The first sector is the original Coyote Gap course, beat for beat: a compressed anthology of the
four things a platformer must get right (gravity, collision, timing windows and moving geometry).
The traverse then remixes those verbs with escalating demands, so the player keeps learning:

| Sector | Name            | Columns | New demand                                                                    |
| ------ | --------------- | ------- | ----------------------------------------------------------------------------- |
| 1      | Amber Gate      | 0–45    | the original course: spike pit, beetle stomp, ferry carry, coyote + buffer    |
| 2      | Beetle Terraces | 46–114  | +2 terraces, a beetle gauntlet that rewards a **triple stomp streak**, spring |
| 3      | Lava Works      | 115–196 | two ferries with an island transfer, a lift, a beetle cliff, gantry hops      |
| 4      | Spring Cliffs   | 197–260 | a spring chain over a long spike field, a pillar spring, a beetle ledge       |
| 5      | Summit Run      | 261–318 | a fast ferry, a beetle on the dock, a summit spring and three gap leaps       |

An expert run (every cog, every beetle, no spare cell spent) takes **2,794 ticks — about 47
seconds**; the original level took 328 ticks (5.5 s). A first-time player who dies, waits for
ferries, explores for cogs and retries for rank S should expect several minutes.

## Core loop

Run right → time a jump → land → react to a hazard/enemy → grab a cog → light a relay → repeat →
light the summit beacon. The only verbs are **move horizontally** and **jump**. Everything else
(falling, colliding, being carried, bouncing, respawning, dying) is a consequence the engine
computes.

### Rewards and feedback

- **Cogs** ping, flash and burst on pickup; the HUD counts them. **Every 10 cogs earn a spare
  cell** (`cell.gained`, with an arpeggio and a burst). Collecting the last cog emits `cogs.all`.
- **Relays** latch with a beacon chime, light up, keep a halo while lit and recharge spare cells
  to at least three. Lighting a relay with every cog of its sector collected is a **perfect
  sector** (`sector.perfect`).
- **Stomp streaks**: a stomp within 150 ticks of the previous one extends the streak — DOUBLE,
  TRIPLE, QUADRUPLE STOMP toasts, a rising three-note cue and a golden burst.
- **The finish** lights the summit beacon with a fanfare, the engineer's victory frames and four
  coloured bursts over the summit, and **ranks the run**: **S** = every cog and no spare cell spent;
  **A** = at least 80% of the cogs and at most two cells spent; **B** = at least half the cogs;
  **C** otherwise. The HUD shows cogs, cells spent, best streak and rank, and invites a rank-S retry.
- The HUD's objective line names the current sector and what it demands; toasts announce every
  milestone. Objective steps tick off each relay, the summit and "Recover all 34 brass cogs".

## Mechanics (design intent — implementers may tune)

World unit = 1 tile. `tileSize: 1`. Tick rate 60Hz, `dt = 1/60`.

**Player** (`PlatformerController` tunables, mostly defaults):

| Tunable           | Value         | Consequence                                                 |
| ----------------- | ------------- | ----------------------------------------------------------- |
| `moveSpeed`       | 8 u/s         | 0.133 u/tick                                                |
| `jumpSpeed`       | 16 u/s        | apex ≈ 2.1 tiles, reached in ~16 ticks                      |
| `gravity`         | 60 u/s²       | 1 u/s added downward per tick                               |
| `maxFallSpeed`    | 30 u/s        | terminal velocity, caps pit-fall                            |
| `coyoteTicks`     | 6             | jump still fires up to 6 ticks after leaving a ledge        |
| `jumpBufferTicks` | 6             | a jump pressed up to 6 ticks before landing still fires     |
| `TileCollider`    | half 0.39×0.5 | slightly narrower than a tile so corners forgive            |
| `Health`          | 1 / 1         | one-hit contact (`Health` is shared, from `@aegis/content`) |

Derived: a running jump stays airborne ~32 ticks and travels ~4.3 tiles horizontally, so a **3-tile
pit is comfortably clearable and a 4-tile pit is at the ragged edge**; a jump clears a **+2 step**
with a small window. The collider half-width is 0.39 rather than 0.4 for a measured reason — see
_Implementation notes_ §6.

**Beetles ("critters")** — a game-owned patrol system (deterministic, no RNG):

- A beetle's position at tick _t_ is a pure function of _t_: `patrolX(t)` is a **triangle wave**
  between its `minX` and `maxX` at its speed. It is not a physics body; the wave _is_ the turn-around,
  which is what makes it reproducible tick-for-tick and hashable.
- **Stomp:** if the player's collider overlaps a beetle while the player's `Velocity.dy < 0`
  (descending) and the player's feet are above the beetle's centre → `enemy.killed`, a small bounce
  (`dy = 10`), and the stomp streak advances. The flattened beetle stops patrolling and stops
  drawing 24 ticks later.
- **Gore:** any other overlap (side/below) → `damage.taken` and a lethal hit (see _Relays, spare
  cells and death_).

**Moving solids** — kinematic platforms provided and carried by the **mode** (see _Engine scope_):
four horizontal rail ferries (the Sector 1 ferry, two in the Lava Works, a fast one on the Summit
Run) and one vertical **lift** in the Lava Works. Every ferry is **non-bridging**: its lake is wider
than its deck, so the player must board and be carried. The lift tops out half a tile below its
cliff, so the player leaps off it rather than being shoved by a rising platform.

**Spring pads** (game-owned) — a `Spring { power }` with a `Trigger` volume: a living player
touching it while not rising is launched upward at `power` u/s (24 for most pads — about 4.8 tiles;
28 for the pillar pad in the Spring Cliffs) and `spring.launched` is emitted. Coyote time is cleared
on launch, so a spring cannot be chained into a mid-air jump.

**Cogs** (game-owned) — `Cog { sector }` pickups collected when the living player's centre comes
within 0.75 × 0.9 tiles; each emits `cog.collected`, is marked `taken` and stops drawing (its
content `Sprite.visible` is cleared). Taken cogs and stomped beetles are never despawned: the dev
host re-validates every presentation target by name when a page remounts mid-run, so a despawned
named entity would fail a reload.

**Relays, spare cells and death** — the player has one hit point. Until the first relay is lit
there is no respawn point, so any lethal contact is final: Sector 1 plays exactly like the original
one-life course. Lighting a relay (`Relay { index, title, lit }` + a `Trigger`) records it as the
respawn point and recharges spare cells to at least **3**; every **10 cogs** earn one more (up to 9).
While a relay is lit and a cell remains, a lethal contact **spends the cell** instead: the player is
put back on the relay at rest (`player.respawned`). With no cell left the contact is final
(`player.died`). Lethal contacts are: a `hazard` `Trigger` volume (spikes/lava), falling below
`Transform.position.y < -4`, or being gored by a beetle.

**Goal** — a `Trigger` volume on the summit beacon: the living player's collider enters it →
`level.completed { tick, cogs, total, falls, rank }` (once).

> **Engine scope (per PM ruling):** moving platforms are **mode-owned**. `mode-platformer` supports
> **kinematic solids** and carries a rider standing on one — being carried is core platformer
> vocabulary, so the game does not hand-roll a carry system. Shared `Health` and the
> `Trigger`/volume component live in `@aegis/content`. Springs, cogs, relays and respawn are
> game-owned systems over those shared pieces.

## Level layout

Authored as an ADR-0003 tilemap embedded in the scene (`resources["platformer.tilemap"]`, mirrored
in `levels/coyote-gap.tilemap.json`), **319×16**, `tileSize: 1`. Row 0 is the top; the bottom row
spans y ∈ [0, 1], so a tile in row _r_ has its top at y = 16 − r. Entities (player, beetles,
ferries, lift, springs, cogs, relays, beacon, hazard volumes) are placed in the scene at world
coordinates, not in the tilemap.

Legend:

```
#  solid tile (ground / wall)         .  empty (air)
^  spikes (hazard tile: death)        ~  lava surface (hazard tile: death)
```

Sector 1 is the original course, unchanged in world coordinates (the four new rows sit above it).
Its collision rows 4–15, columns 0–45:

```
row  4 | ..............................................
  …    | (rows 5–9 empty)
row 10 | ..........................................####
row 11 | #######...##########.......##########..#######
row 12 | #######...##########.......##########..#######
row 13 | #######...##########.......##########..#######
row 14 | #######^^^##########~~~~~~~##########..#######
row 15 | #######^^^##########.......##########..#######
         0         1         2         3         4
         0123456789012345678901234567890123456789012345
```

The original wall column at x=45 is gone: the pillar now drops back to the Sector 2 runway.

Read left-to-right, Sector 1 is six beats, each proving one thing:

1. **cols 0–6 — flat start.** Player rests on ground (surface y=5). Proves gravity settles a body
   to grounded and horizontal run works.
2. **cols 7–9 — the spike pit.** A 3-tile gap floored with spikes. Player must jump it (through a
   cog); falling in = hazard death. Proves jump + landing + hazard death.
3. **cols 10–19 — the beetle plateau.** The beetle patrols x15–17. Player must stomp it. Proves
   deterministic AI + stomp-vs-gore discrimination.
4. **cols 20–26 — the lava gap + ferry.** Too wide to jump; the non-bridging ferry docks left, the
   player steps aboard, **stands still and is carried** across. Proves load-bearing rider carry.
5. **cols 27–36 — the coyote ledge.** Player runs off the ledge at x=37 and presses Jump _just
   after_ leaving it. Proves coyote time.
6. **cols 37–45 — the coyote gap + Relay 1.** A 2-tile void gap, a landing, then a +1 pillar
   (cols 42–45, surface y=6) carrying **Relay 1** (the original goal flag, at x=43.5). The player
   buffers a jump before touchdown to mount it. Proves jump-buffering and trigger detection.

The remaining sectors (see the table in _Concept and fantasy_) are built from the same pieces:
terraces at +2, 3-tile spike pits, 11-tile lava lakes crossed by ferries, a spike shaft under the
lift, floating one-tile gantries and slabs over lava or spikes, and the summit at surface y=14
closed by a full-height wall at x=318. Every pit's hazard volume reaches up to its lower rim, so a
player standing on either rim is safe and anyone who drops below it is not.

## Win and lose conditions

- **Win:** exactly one `level.completed` event AND no `player.died` event.
- **Lose:** a `player.died` event — a lethal contact with no relay lit or no spare cell left — or
  the run ends without `level.completed`.

Both are machine-checkable purely from the event log; no pixel inspection.

**Every lose path is shipped as a playthrough**, not just described. `src/coyote-gap.gametest.ts`
exports them alongside the rank-S traverse and the original Sector 1 route:

| Playthrough              | Script                                     | Asserts                                                                                      |
| ------------------------ | ------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `spikePitDeathTest`      | no jump at all                             | `player.died{cause:'hazard'}` ×1 at t43, **in the pit** (x 7–10, y < 5)                      |
| `critterGoreTest`        | Sector 1 script − `@74`                    | `player.died{cause:'critter'}` ×1 at t91, **grounded with dy = 0**, **no** `enemy.killed`    |
| `fellOutOfWorldTest`     | Sector 1 script − both late jumps          | `player.died{cause:'fell'}` ×1 at t319, below y = −4 at terminal velocity                    |
| `corpseCannotFinishTest` | Sector 1 script − `@74`, run to t400       | the corpse is driven past Relay 1 and **no relay lights**                                    |
| `outOfCellsTest`         | Sector 1 script, then run back off Relay 1 | three falls respawn on Relay 1 spending cells 2 → 1 → 0; the fourth is `player.died` at t609 |

The first three pin _where and how_ the death happened, not merely that one did, and none of them
lights a relay, so they still prove the original one-life rules. `outOfCellsTest` is the only run
that proves respawn and the lose condition past the first relay: without it a respawn that never
happened, or one that never ran out, would leave the win route green.

Without them `eventNotEmitted('player.died')` in the winning run is vacuous: it passes even with
the death emitter deleted, because nothing in the suite ever emits one.

### A dead player keeps participating — what is fixed and what is reported

Nothing in `mode-platformer` guards on `Dead`, so a corpse goes on taking part in the simulation.
Enumerated, because "the dead thing stops participating" has as many facets as there are systems
that could still touch it, and a check aimed at one facet goes green on all the others:

| System                 | Owner | Guards `Dead`? | A corpse still…                                                                            |
| ---------------------- | ----- | -------------- | ------------------------------------------------------------------------------------------ |
| `platformer.intake`    | mode  | ✗              | is **steered** — `Velocity.dx` holds 8 for the rest of the run                             |
| `platformer.gravity`   | mode  | ✗              | **accelerates downward** past y = −89, and **jumps**: `player.jumped` fires 3× after death |
| `platformer.platform`  | mode  | ✗              | **boards the ferry** — `platform.boarded` for a body with no pilot                         |
| `platformer.integrate` | mode  | ✗              | moves and lands (`player.landed`)                                                          |
| `platformer.camera`    | mode  | ✗              | is followed (harmless, arguably correct)                                                   |
| `game.stompgore`       | game  | ✓              | —                                                                                          |
| `game.spring`          | game  | ✓              | —                                                                                          |
| `game.hazard`          | game  | ✓              | —                                                                                          |
| `game.cogs`            | game  | ✓              | —                                                                                          |
| `game.relay`           | game  | ✓              | — a corpse lights no relay                                                                 |
| `game.goal`            | game  | ✓ **(fixed)**  | — it used to **finish the level**                                                          |
| `game.patrol`          | game  | ✓ **(fixed)**  | — a stomped _critter_ now lies flattened, then stops drawing                               |

The game owned the facets with the worst consequences: driven along the original winning route, a
corpse emitted `player.died` at t91 **and** `level.completed` at t328 — the documented win and lose
conditions true in the same run. `game.goal` and `game.relay` carry `none: [Dead]`, and
`corpseCannotFinishTest` pins it on Relay 1, which sits where that goal flag was. The game cannot
stop the mode moving the corpse; it can refuse to count anything it does.

**Recommended for the mode (reported to the PM, not changed here):** `none: [Dead]` on the _intake_
system, plus a `Dead` check in `gravity` before a buffered jump fires. Gravity's _integration_ must
keep running so the corpse still falls — that is mechanically right and it is the visible
consequence — but a dead body launching itself off the ground is not. `mode-iso` already makes this
call inside the mode ("a corpse takes no orders", checked in `iso.pathfind`, `iso.move` and
`iso.combat`), and `mode-platformer` already depends on `@aegis/content` and already reads `Health`
in its view provider, so the guard adds no dependency and no new concept.

Once those land, add this to `spikePitDeathTest` — **both** facets over a **window**, because a
corpse that stops responding to `MoveX` while still accumulating gravity is still broken, and a
single-tick check passes on a body that merely happens to be momentarily stationary:

```ts
.holds('the corpse stops participating: not steered, and not still falling', (r) => {
  const ticks = [60, 70, 80, 90, 100, 110]; // a window well after the t43 death
  const samples = ticks.map((t) => playerAt(r, t));
  const first = samples[0]!;
  return samples.every((s) => s.x === first.x && s.y === first.y);
})
```

**Changed with the traverse:** `game.patrol` used to drive a stomped critter's corpse along its
triangle wave. With nine beetles that read as a flattened sprite sliding about, so a stomp now adds
`Squashed { until }`: the patrol skips it, the renderer shows its flattened frame, and `game.squash`
hides its `Sprite` 24 ticks later. This moved the Sector 1 goldens (re-pinned deliberately) and the
critter-wave assertion now samples ticks before the stomp.

## Events emitted

| Event              | Payload                                   | Emitted by | When                                                  |
| ------------------ | ----------------------------------------- | ---------- | ----------------------------------------------------- |
| `player.jumped`    | `{ tick, fromGround: boolean }`           | mode       | a jump actually launches (incl. coyote/buffer)        |
| `player.landed`    | `{ tick }`                                | mode       | body transitions airborne → grounded                  |
| `platform.boarded` | `{ name }`                                | mode       | player begins riding a ferry or the lift              |
| `enemy.killed`     | `{ name, tick }`                          | game       | player stomps a beetle                                |
| `stomp.streak`     | `{ streak, tick }`                        | game       | a stomp lands within 150 ticks of the previous one    |
| `spring.launched`  | `{ name, tick }`                          | game       | a spring pad launches the player                      |
| `cog.collected`    | `{ name, cogs, total, tick }`             | game       | a cog is picked up                                    |
| `cell.gained`      | `{ cells, tick }`                         | game       | every 10th cog earns a spare cell                     |
| `cogs.all`         | `{ total, tick }`                         | game       | the last cog of the level is picked up                |
| `relay.lit`        | `{ relay, title, cells, tick }`           | game       | the living player lights a relay                      |
| `sector.N.cleared` | `{ tick }`                                | game       | relay N lit (one event type per relay, for HUD steps) |
| `sector.perfect`   | `{ sector, tick }`                        | game       | a relay lit with every cog of its sector collected    |
| `damage.taken`     | `{ amount, source: 'critter'\|'hazard' }` | game       | player is gored / touches a hazard                    |
| `player.respawned` | `{ cause, cells, relay, tick }`           | game       | a spare cell absorbs a lethal hit                     |
| `player.died`      | `{ cause, tick }`                         | game       | a lethal hit with no relay lit or no cell left, once  |
| `level.completed`  | `{ tick, cogs, total, falls, rank }`      | game       | player reaches the summit beacon, emitted once        |

`platform.boarded`, `player.jumped` and `player.landed` are **mode**-emitted mechanical facts (the
engine reports what physically happened); the game systems emit the fiction. This is the
two-altitude event model from the working agreement: the mode never emits game fiction, and the
game never re-emits a mechanical fact.

## The scripted playthrough

`play/coyote-gap.input` (ADR-0004 DSL) is the **rank-S** run — every cog, every beetle stomped, no
spare cell spent — tuned against the real physics and mirrored by the default game test. It lights
the relays at t328, t886, t1700 and t2294, collects the last cog at t2777 and lights the summit
beacon at **t2794 (~46.6 s sim time)**. Its first 400 ticks are the original Sector 1 script,
beat for beat:

```text
hold Right 0..126       # run to the lip of the lava gap, then STOP on solid ground
press Jump @28          # clear the spike pit (cog over the pit)
press Jump @74          # stomp the beetle from above -> enemy.killed + bounce
hold Right 138..152     # the ferry has docked left -> step aboard (platform.boarded)
                        # ticks 152..189 Right is UN-HELD: the ferry carries us over the lava
hold Right 190..656     # walk off onto the ledge and keep running
press Jump @288         # coyote jump, pressed a few ticks after running off the ledge
press Jump @317         # buffered jump onto the pillar -> Relay 1 lights (t328)
```

The rest of the script follows the same discipline, sector by sector, with comments in the file:

- **Gaps in the Right hold are authored beats.** Every ferry and the lift is ridden standing still;
  two beetles (4 and 9) are stomped with a _vertical_ hop as they walk underneath, and one more (8)
  by waiting at its turn-around point.
- **The high lava cog** over ferry 3 is taken with a speed-matched hop: holding Right for half the
  airtime keeps pace with a 4 u/s ferry, so the player lands back on the deck.
- **Ledges are left with a jump, not a walk-off,** where a walk-off would cost time — the route is
  tight but every jump has a window of several ticks (measured while tuning).
- If tuned tick numbers drift, keep the _semantics_ (stomp from above, board + stand still + ride,
  late-jump the ledge, buffer onto the pillar, spring, hop on the beetle) — those are what the
  assertions check.

## The gameplay assertions

> **The composed plugin is the pattern.** A game composes the mode plugin into its own plugin —
> `coyoteGapPlugin` = mode systems + `@aegis/content`'s `healthSystem` + the game systems — and runs
> that. `ModePlugin` stays the single seam through which systems enter the schedule, so there is
> exactly one way for a game to add behaviour. The authoritative specs live in
> `games/platformer/src/coyote-gap.gametest.ts`; `games/platformer/test/coyote-gap.test.ts` drives
> them under vitest.

**The default export — the rank-S traverse** (2,900 ticks, `captureHistory: false`) asserts, by
name: exactly one `level.completed`, no `player.died` and no `player.respawned`; all four relays lit
in order on their tuned ticks; four `sector.perfect`; 34 `cog.collected` and one `cogs.all`; three
`cell.gained`; all nine beetles stomped (none gored) with streaks `2,3,2`; four springs; every
ferry and the lift boarded; no cog or beetle left in the world; the run ending on the summit; the
`level.completed` payload `{ tick: 2794, cogs: 34, total: 34, falls: 0, rank: 'S' }`; and the
`GOLDEN_HASH` and `GOLDEN_TRAJECTORY` pins.

**`sectorOneTest` — the original course** (400 ticks, `captureHistory: true`) keeps the original
proof intact, re-pointed from the old goal to Relay 1:

```ts
expectSim(result)
  .eventEmitted('relay.lit', 1) // Relay 1 lit, exactly once
  .eventEmitted('sector.1.cleared', 1)
  .eventEmitted('sector.perfect', 1) // all six Sector 1 cogs were on this route
  .eventNotEmitted('level.completed') // the summit is still four sectors away
  .eventNotEmitted('player.died')
  .eventEmitted('enemy.killed', 1)
  .eventEmitted('platform.boarded', 1)
  .holds('Relay 1 was lit on the tick the original level used to complete (t328)', (r) => …)
  .holds('carried by the ferry while standing still (x advances with Right un-held, ticks 152–189)', (r) => …)
  .hashEquals(SECTOR_ONE_GOLDEN_HASH);
```

plus the whole-timeline invariants (`y > -4`, `y <= 16`) and the trajectory pins below.

The `carried by the ferry` assertion is the load-bearing carry proof: it samples two ticks inside the
un-held window and requires the player's x to advance with no horizontal input, so it can only pass if
the moving solid carried the rider. The `y > -4` invariant is the load-bearing physics check: if
collision or gravity regresses so the player clips through a platform or the pit floor, `position.y`
dips below `-4` on some tick and the invariant fails _at that tick_.

### The trajectory pins

A final-state hash is nearly blind to _dynamics_ — a regression whose route differs but whose
resting state converges sails straight through it. So the Sector 1 test also pins the shape of the
run:

```ts
expectSim(result)
  // Coyote time is real: the ledge jump launched in mid-air.
  .holds('the coyote jump at t288 launched in mid-air (fromGround:false)', (r) => …)
  // Jump buffering is real: the t317 press produced no jump that tick, the player landed at
  // t320, and the buffered jump fired from the ground at t321.
  .holds('the buffered press at t317 was held and fired on the landing tick', (r) => …)
  // Four mid-run beat waypoints (t60 plateau, t126 lava lip, t186 mid-ferry, t300 airborne).
  .holds('the run hit its four beat waypoints', (r) => …)
  // The beetle's patrol wave, as literal sampled positions before the stomp.
  .holds('the critter walked its triangle wave before the stomp (x = 15.8 @t16, …)', (r) => …)
  // The stomped beetle lies flattened, then stops drawing at t127.
  .holds('the stomped critter lay flattened, then stopped drawing at t127', (r) => …)
  // …and a golden digest of every tick's hash, which nothing can slip past.
  .holds('the per-tick hash timeline matches the golden trajectory', (r) =>
    trajectoryDigest(r.tickHashes) === SECTOR_ONE_GOLDEN_TRAJECTORY);
```

`trajectoryDigest` is `hashString(tickHashes.join('|'))` — core's frozen FNV-1a over the per-tick
hashes the harness already records. The traverse pins its own `GOLDEN_TRAJECTORY` the same way.

The named assertions come **first** in each chain deliberately. The digest is the safety net, but a
broken run should say _what_ broke ("beetle 7 was gored instead of stomped") rather than "a hash
moved" — which is the least actionable diagnostic the engine can produce (CHARTER principle 8).

## What this game proves about the engine

| Game element                      | Engine capability exercised                                                     |
| --------------------------------- | ------------------------------------------------------------------------------- |
| Flat start settles to grounded    | Gravity integration + resting contact against static tiles                      |
| Jumping pits and +2 terraces      | Jump launch, upward integration, landing on a raised solid                      |
| Spike / lava death                | `hazard` `Trigger` volumes (`@aegis/content`) + positional death (`y < -4`)     |
| Nine beetle patrols               | Deterministic, RNG-free AI as a pure function of tick                           |
| Stomp vs gore, stomp streaks      | `Velocity.dy` sign + relative position → branching game events                  |
| Four ferries and a lift           | **Mode-owned kinematic-solid collision + rider carry**, on both axes            |
| Spring pads                       | Game systems writing mode `Velocity`/`BodyState` after integration              |
| Coyote-ledge jump                 | `coyoteTicks` grace window after leaving ground                                 |
| Relay 1 pillar mount              | `jumpBufferTicks` buffered-press window + `Trigger` volume                      |
| Relays, spare cells, respawn      | Game-owned checkpoint state, deterministic teleport + body reset                |
| Cogs                              | Pickups that persist as named entities; content `Sprite.visible` hides them     |
| Reaching the summit               | Event emission + one-shot latching (`level.completed` exactly once)             |
| HUD ledger                        | Presentation `hud.bindings` read game component strings; no gameplay reads them |
| `hashEquals` + repeated run       | Byte-identical determinism (ADR-0001)                                           |
| Golden trajectory digests         | The whole per-tick timeline, not just the resting state it converges on         |
| `assertInvariant` on `position.y` | Whole-timeline safety property, not just final state                            |
| The lose playthroughs             | Hazard death, positional death, gore, corpse, and running out of spare cells    |

## Implementation notes (platformer slice, as built)

1. **Composed `coyoteGapPlugin` is the pattern (PM-blessed), not a workaround.** A game composes the
   mode plugin into its own plugin — mode systems + `@aegis/content`'s `healthSystem` + the game
   systems — and runs that. `ModePlugin` is the single seam through which systems enter the schedule.

2. **`platform.boarded` is emitted by the _mode_.** Rider carry is mode-owned, so the boarding fact
   originates where the carry happens. The game does not re-emit it.

3. **Every ferry is non-bridging.** A bridge makes carry non-load-bearing (you could just walk over
   it). Each lake is wider than its deck, so the player must board, stand still and be carried.

4. **Golden literals, pinning two different things per run.** The spec used to end
   `.hashEquals(result.hash)` — copied from `docs/architecture.md` §7 — which compares the result
   to its own hash and therefore always passes. The traverse now pins `GOLDEN_HASH`
   (`dbbfb891e25ce957`) and `GOLDEN_TRAJECTORY` (`05ad0b7409823885`); the Sector 1 route pins
   `SECTOR_ONE_GOLDEN_HASH` (`4c38efbd3634bd75`) and `SECTOR_ONE_GOLDEN_TRAJECTORY`
   (`b56521645cf2bde4`). All four are exported from `games/platformer/src/coyote-gap.gametest.ts`,
   and ESLint rejects the self-referential form (`no-restricted-syntax`).

   Be precise about what each one buys, because they are not interchangeable and neither is
   redundant:

   | Instrument                            | Catches                                              | Blind to                |
   | ------------------------------------- | ---------------------------------------------------- | ----------------------- |
   | `hashEquals(result.hash)`             | nothing — it compares the run to itself              | everything              |
   | `GOLDEN_HASH` (final state)           | cross-commit end-state drift, **including cross-OS** | timing that reconverges |
   | `GOLDEN_TRAJECTORY` (per-tick digest) | divergence anywhere in the timeline                  | —                       |

   The middle row's blind spot is measured, not theoretical: moving one iso click from t340 to
   t420 shifted `mission.completed` by 80 ticks and left that game's final hash **byte-identical**.
   A run can end in exactly the right place having taken a different route, and only the
   trajectory digest sees it.

   And note what was _never_ unprotected: `games/platformer/test/coyote-gap.test.ts` already proved
   determinism for real — two independent `runScene` calls produce identical `hash` **and**
   identical `tickHashes`, and `result.replay()` reproduces both. That is **intra-run**
   determinism. What a pinned literal adds is the **cross-commit** golden master: it catches a
   change that is still perfectly deterministic but is now deterministically doing something
   _different_. It is also the only assertion shape that can pass on one OS and fail on another,
   since a self-comparison goes green on both while the two disagree.

5. **`games/*` is wired into root config.** Each game is an npm workspace, a tsconfig project
   reference and part of the root vitest `include`, so `games/platformer/test/coyote-gap.test.ts`
   runs under `npm run verify` and drives the game's own `defineGameTest` directly. (An earlier
   note here described an interim arrangement where the authoritative run lived in
   `packages/mode-platformer`; that file no longer exists.)

   The vitest `include` globs **both** `games/*/src/**` and `games/*/test/**`, and the distinction
   matters when you add a game test. All three `defineGameTest`s now live in `src/` as
   `*.gametest.ts`, because a game's `tsconfig.json` excludes `test/` from the build: a game test
   parked in `test/` never reaches `dist`, so vitest finds it but **`aegis test` cannot**. Put the
   `defineGameTest` in `src/` and its vitest runner in `test/`.

6. **The player's collider is 0.39 wide, not 0.4 — a measured workaround for a mode bug.**
   `resolveX` in `packages/mode-platformer/src/level.ts` skips a box _behind_ the mover only when
   `sb.right <= cx - hw` holds exactly. When the player's trailing edge sits on an integer x and the
   player has dropped a fraction below the ledge top (the first tick of walking off a ledge), float
   error makes that comparison false and the ledge box is treated as a blocker ahead: the player is
   shoved back `1 + 2·hw` tiles onto the ledge. It never happened on the original 46-tile course,
   whose positions stay on a half-integer lattice, but any wall contact (`x = wall − hw`) moves the
   player onto a lattice where the trailing edge _can_ land on an integer — and the traverse has many
   walls. Measured: with 0.4, the rank-S route was shoved back at the Lava Works cliff edge, a gantry
   edge and the Relay 1 pillar, and a ferry dismount was shoved into lava. With 0.39 the trailing
   edge (`wall − 2·0.39` plus multiples of 1/60) can never be an integer, so the coincidence cannot
   arise. Sector 1's beats, ticks and lose deaths are unchanged by it. **Reported for the mode:** an
   `EPS` on the "behind" tests in `resolveX` (as `overlapsX`/`overlapsY` already have) fixes it at the
   source; the game should then return to 0.4.

7. **The presentation is derived from the scene.** `poc/platformer.mjs` maps every beetle, ferry,
   lift, relay, cog, spring and hazard volume it finds in the scene, generates ledge warning posts
   from the collision grid, frames dock girders from the ferries' tracks, and repeats the parallax
   layers along the traverse. Adding an actor to the scene cannot leave it unpainted.

Tuned geometry/timing: Sector 1 keeps the original columns (flat 0–6, spike pit 7–9, plateau 10–19,
**lava gap 20–26**, ledge 27–36, coyote gap 37–38, landing 39–41, +1 pillar 42–45); its beetle
patrols x15–17 and its ferry runs at 4 u/s; presses @28/@74 (pit, stomp) and @288/@317 (coyote,
buffer). Ferry, lift and beetle phases in the later sectors were tuned so the ideal line flows with
short, readable waits; every tuned jump in the rank-S route has a window of several ticks.
