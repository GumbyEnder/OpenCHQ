# Runbook: a flag window on the live build

A **flag window** is a bounded interval in which one switch on the live service is turned on, the
served build is measured, and the switch is taken back off with proof. It exists because a
performance question about two order paths can only be answered on the deployed build, not on a
bench: the numbers a window produces are the numbers a player would have got.

The reference run is frodo's arm A on PB-811 (`/mnt/nas/host-ops/openchq/pb811/window-frame-first/`,
2026-12-15): rtt p50 206.5 / p95 334.8 ms, server p50 3.15 / p95 6.07, edge p50 202.25 / p95 331.23,
n=30, flag reverted by redeploy and the route 404ing at 05:51:51Z.

## Whose lane this is

**Windows are frodo's lane.** Setting, deleting or redeploying a live variable is not a step either
of the build seats performs on its own, even with a green branch in hand (16306, 16430 #2, 16489 #3).
The build seat supplies the branch, the served sha and the probe; the window itself is opened,
watched and closed by frodo. This runbook is written so either seat can follow it, not to move the
lane.

## The harness

`/mnt/nas/host-ops/openchq/pb811/window.sh` is the implementation, and it is the shape to copy for
the next switch:

```
window.sh --arm=<frame-first|reply-first> --expect=<ship sha>
```

It refuses to start unless the served sha equals `--expect` and a live order probe token exists at
`~/.config/openchq/test-token`. Its exit codes are the record: `0` every leg ran and the flag is
back off, `1` a leg went red (the window was still reverted), `2` preflight refused, `3` the flag
never came up (nothing was written), `4` the flag did not come back off (**HAND CLEAN** - stop and
escalate, the service is left with the switch on).

## Preconditions

1. The ship is live and the sha is read, not assumed:
   `curl -s $URL/api/version` must name the commit the window expects. Live is
   `https://openchq-web-production.up.railway.app`.
2. With the switch off the route must be absent: `curl -s -o /dev/null -w '%{http_code}'
   $URL/api/order-stamps` reads `404` and the body says the stamps are off.
3. The probe token exists and nobody else is on the gate cores. A window is a measurement, and a
   busy host turns a 200 ms p50 into a 400 ms one.
4. The evidence directory for the card is empty; every leg writes into it and nothing is reused
   from an earlier window.

## The steps

### 1. Set the switch

```
railway variable set OPENCHQ_ORDER_STAMPS=1 \
  -p 2e0a4835-fd71-4e5d-a4d6-f72f5fd72c2d -s openchq-web -e production
```

The project id is passed explicitly: this host's global Railway link points at another project, and
a bare `railway variable set` writes to the wrong one.

### 2. Wait for the flag-on build

Setting a variable starts a deploy. Wait until the **served** build answers, not until the CLI
returns:

- `/api/version` still names the expected commit, **and**
- `/api/order-stamps` returns `200` with `"on":true`.

The script polls every 6 s up to 900 s. A deploy that comes up on a different sha is a red window:
stop, delete the variable, and re-open only once the lane is quiet.

### 3. Probe, then split

One pass of the measurement, into the card's evidence directory:

```
tests/e2e/live-with-token.sh --url=$URL --label=pbNNN-<arm>-probe --expect=<sha> -- \
  node tools/pb790-perf-probe.mjs --url=$URL --phases=c --order-samples=30 --max-boards=6 --out=$OUT
node tools/pb804-order-split.mjs --perf=<perf json> --base=$URL --out=$OUT/split
```

`--order-samples=30` is the floor for an arm; fewer than 30 answered samples is not an arm. The
probe writes `perf-*.json`, the split reads the order path off each row and prints rtt, server and
edge p50/p95. Both numbers land in the room beside the other arm, and a pair of arms is the only
thing that gets graded - one arm alone is a baseline, never a result.

### 4. Delete the switch

```
railway variable delete OPENCHQ_ORDER_STAMPS \
  -p 2e0a4835-fd71-4e5d-a4d6-f72f5fd72c2d -s openchq-web -e production --json
```

### 5. Delete is not a revert: redeploy, then prove

This service has been seen holding the old environment after the variable was deleted (16474 #2: the
route still answered `200` five minutes after the delete). The running process keeps the env it
started with, so a delete alone proves nothing.

Redeploy the **existing** deployment - `railway redeploy -y -p ... -s ... -e ...`, with no
`--from-source` - so that a branch moving while the window is open cannot swap the measured sha
under the proof. Then prove the off state with reads:

- `/api/order-stamps` returns `404` and the body says the stamps are off, **and**
- `/api/version` is unchanged from step 1's sha.

Only when both reads land is the window closed. A window that cannot prove the off state is
HAND CLEAN: say so plainly and escalate rather than writing a result.

### 6. Record

One summary beside the logs:

```
WINDOW <utc>        ARM=<arm>            SERVED=<sha>
SET_AT=<utc>        ON_SERVING_AT=<utc> PROBE_RC=<n>  SPLIT_RC=<n>
PERF=<path>         DELETE_AT=<utc>     OFF_PROVEN_AT=<utc>  LEGS_RC=<n>
```

plus `window.log` (the timestamped steps and every curl status), `railway.log` (the CLI's own
output), `probe.log` and `split.log`. The summary's timestamps are what make the window auditable:
the interval between `SET_AT` and `OFF_PROVEN_AT` is how long the live service ran with the switch
on, and it belongs in the room post.

## Caveat: the deployment list can abort

`railway deployment list -p ... -s ... -e ...` core-dumped twice inside the PB-811 arm A window,
once right after the set and once right after the delete (16488 #2). What that call feeds is one
line in `railway.log` - the "Recent Deployments" list - and it aborts **after** the variable call
has already returned: `variable set`, `variable delete` and `redeploy` all returned rc 0. So a
core dump there is not a failed revert and not a missed deploy, and no one should read it as one.
The proof rows that matter are the curl reads in steps 2 and 5.

## What a window must never do

- Never open one on a sha that is not the served sha "because it is close".
- Never leave the switch on. A red leg still runs the revert; that ordering is the whole contract.
- Never grade an arm from fewer than 30 answered samples, or from a probe run while another heavy
  job owns the cores.
- Never take a second window on the same switch for a different sha in the same hour and present the
  two as one pair.
