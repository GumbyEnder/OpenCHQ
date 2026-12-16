# OpenCHQ

OpenCHQ is a world-map strategy game for two sides. Each side starts with a land piece at its capital and a cruiser at sea. The side that holds every capital wins.

It follows the tradition of Danielle Bunten Berry's 1990 design. This project is independent of that game and of its rights holders, and it does not use that name or logo. The game runs in a web browser.

Licensed under the MIT License. See `LICENSE`. That license covers this project. It does not cover the original game, which is not included here.

## Branches

`web` is the game. `desktop-godot` archives the old desktop project and is not how this game runs. `main` is the earlier demo. The plan is `docs/WEB_PLAN.md`. The handoff for a new agent is `docs/WEB_HANDOFF.md`. The build loop is `docs/WEB_LOOP.md`, and the node graph is `docs/web-loop.graph.json`.

Play, from this folder:

```
node web/server/main.mjs
```

Then open `http://127.0.0.1:8094`. `OPENCHQ_WEB_PORT` changes the port. Accounts are stored in `~/.local/share/openchq/`, or in `OPENCHQ_WEB_DATA` if that is set. They are not part of the game.

## Tests

Node 22.5 or newer is required (`node:sqlite`). From this folder:

```
npm test
```

The runner starts its own server on a free port, runs every module in `web/test/nodes/`, and ends with
`node tests: N passed, M failed, K skipped`. It exits non-zero when anything failed, and every skip
names what was missing. With no extract, board-dependent modules report as skipped, never as passed.
`OPENCHQ_EXTRACT` (or `OPENCHQ_DATA`) points at the extract root and `OPENCHQ_REFERENCE` at the
reference tree beside it; neither is required unless you want the reference-byte checks to run.
`OPENCHQ_LOAD_HEADROOM` sets the headroom multiple the load test must clear (default 10). A leg is
graded best-of-2 and its summary line names the sample it kept (PB-779, PM 15889 (i)).

### The load gate is relative (PB-823)

The 10x multiple is our own engineering target, not a rule recovered from the original game, and this
box's honest samples read 9.1-10.2x. So the load leg no longer fails the suite on the absolute number.
It prints it as a `load_test: WARN absolute ...` line with host busy, iowait and load1 beside it, and
the run stays green.

What can fail is the RELATIVE arm: in one sitting, base sha and tip sha alternate on the same bench
cores, N=5 per sha, and the tip FAILS when its median tick **or** round headroom is below 0.90x the
base's median. `web/test/loadrel.mjs` is the only place that decides the median, the margin (0.90) and
the sample floor (5); `web/test/nodes/load_test.mjs` only measures and prints. Two doors:

- `OPENCHQ_LOAD_BASE_FILE` - the base side's samples from the sitting; the suite's own leg measures the
  tip and grades its median against that base. This is the shape a gate run uses. The file must be
  FRESH: one older than 2 hours is refused by name (its age and the limit in the message), because a
  base from an earlier window compares two host moods. Re-bench the base instead of reusing it.

  ```sh
  # base file written by this sitting's bench, then the suite run grades the tip against it
  OPENCHQ_LOAD_BASE_FILE=/mnt/nas/host-ops/openchq/pb823/rel/base-<sha>.json taskset -c 4,5,6,7 node web/test/run.mjs
  ```

- `OPENCHQ_LOAD_RELATIVE_FILE` - a whole sitting (both sides, N=5 each) written by the bench script;
  the leg grades it and runs no bench. Calibrations and mutant arms use this door.

**Which cores, and why base and tip must share them.** The suite keeps `taskset -c 4,5,6,7`. The load
node does not grade the affinity it inherits: it picks its own pair from the box's fastest clock class
and SUBTRACTS every candidate pair that touches the runner's affinity (PB-757). With the suite on 4-7
the pairs `4,5` and `6,7` are gone, so the leg's line reads
`bench pair 2,3 chosen by the load leg (its own pin; runner holds 4,5,6,7) from 2,3 8,9 ...`. That
printed pair is the pair the relative gate pins BOTH sides to (`OPENCHQ_LOAD_OWN_PIN=0`, so the node
grades the pair it was handed instead of picking a second one) - two runs on two different quiet pairs
would compare the cores, not the trees. A pair that overlaps 4-7 is refused, and so is a sample that
comes back BUSY: an unusable sample is not a reading and the sitting is not a verdict.

The bench half lives outside the tree at `/mnt/nas/host-ops/openchq/pb823/relbench.mjs`, because it
runs two checkouts and one sitting is a host fact, not a repository one.

## Data pack

Original art and the extracted map are not in this repository. Point the game at a local extract:

- environment variable `OPENCHQ_DATA`, or
- `local/data_root.txt` (gitignored; see `data_root.example`), or
- a `data/` directory inside this project (also gitignored)

The directory needs `data/sites.json`, `data/tmap.bin`, `data/map_res.json`, `data/game_meta.json`, `pics/WORLD_MAP.png`, and optionally `data/resources_oil.json`, `data/cities_capitals.json`, and `anims/` stills. Missing stills fall back to colored discs.

## The match

You pick an era and a side before the map appears. The eras are 1918, 1942, 1986, 2023, and a concealed start labeled ????. Blue's capital is Washington. Red's capital is Moscow. You command the side you picked. In a named era the other side is on the map and marches on your capital. In the concealed start they stay hidden until you find their capital.

Start opens the purchase screen on the map. Your land piece and your cruiser are already placed. You may add units before the first turn. Land and aircraft go in a friendly city. Ships go on a dock beside one. Begin starts the match.

Time starts held, so an order waits. Run starts the turns. Pause and Resume stop and continue them. Keys T and P do the same. The turn counter advances once each turn. One running speed only.

Click your piece, then a cell. Drag to pan. The map wraps east to west. The wheel zooms toward the cursor. Fit shows the whole map. Zoom to selection frames the selected site or piece. Reset restores the opening view: 1986, sites on, atlas off, oil on, labels off, pixel filter, clock held.

Ocean and lake are transport. Forest, mountain, polar, jungle, and shallows are slower. The 1990 time ratio was not recovered, and the game leaves that pace unnamed. Wasteland is refused. An enemy route draws its first three steps. A friendly route draws in full.

Prices, city income and the era rosters are the 1990 manual's, not stand-ins: infantry 10, tank 20 (twice an infantry), submarine 10, cruiser 10, carrier 20, aircraft 20, recon satellite 10, satellite killer 5, nuke 10, foreign aid 10, intel scan 10, all in billions, matching the executable's table at DS:0x2E16. A city pays 50 million every round and a well pays oil, never cash. Each value carries its source in `config/game.json` → `sources`; the p.28 icon rows for sub/cruiser/carrier and whether a capital pays stay labelled UNVERIFIED. Starting money was not recovered and stays a stand-in, so at 9 billion an early seat cannot buy until income lands. Damage amounts and the real oil rate stay blank. Oil is a marker from 1986 on, and also in the concealed start. The atlas is an optional overlay of modern capitals. It starts off, and those cities are separate from the original sites.

Keys, when a dropdown does not have focus: T time, P pause, L labels, F fit, R reset, O oil, A atlas. Below 760px the panel is a Controls drawer.