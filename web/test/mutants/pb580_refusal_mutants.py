#!/usr/bin/env python3
"""PB-580 mutants - the two seams the fallback stands on, in both air legs.

M-1 refuse-a-ready-plane's-bomb (AC3). web/server/air.mjs sendMission() validates a bombing run's
target (owner, emptiness, kind) and only then assigns `bombTarget = site`; a refusal there leaves the
aircraft ready, the target untouched and the budget whole. The mutant returns that refusal for EVERY
ready plane's bomb order - the product saying no, not a lost plane.
  pb157a-air-bomb.mjs must be RED on "the server records the air-panel run", and that arm must NOT
  read UNPROBED (only a lost attacker may make it UNPROBED, AC2).
  pb157-158-handcheck.mjs must be RED on "a red city accepted the bombing run", and that arm must NOT
  read UNPROBED.
So the target fallback cannot hide a product refusal.

M-2 every-bomb-kills-the-attacker (AC2). resolveAirMission() returns its result object with
`branch: "flown"`; the mutant forces the attacker-lost branch before it can be consulted, so every
bomb emits air_mission_failed { killed: "attacker" } + destroyed { airShootDown: true }.
  pb157a-air-bomb.mjs must read UNPROBED on "the air-panel run charges the owner 125 M" naming a
  piece id and a branch, and must never read PASS on "the server records the air-panel run".
  pb157-158-handcheck.mjs must read UNPROBED on "a red city accepted the bombing run" (the attacker
  and its one replacement both lost) and must never read PASS on it.
That is the only evidence that the UNPROBED branch runs at all; the dice reach it about once in 30
cold runs, which no acceptance budget can rely on.

M-3 force-abort (AC3(b)). The EXE'S OWN DRAW shape (`aborted`) is returned for every mission, so the
three-attempt budget on BOTH doors must visibly re-arm and fly again and the run must end red because
no mission ever resolved - not quietly green because one draw happened to pass.
PB-1080 (authorized follow-up to the frozen PB-1072 mutation body): the mutant covers BOTH exits of
resolveAirMission. Patch 1 is the frozen body, byte-identical (failing-band tail -> final return).
Patch 2 extends the same forced shape over the dogfight branch's early return (air.mjs:780), which
the single-patch body could not reach: a dogfight-flown mission (no-engagement / interceptor-lost,
both keep flown=true) landed genuinely and graded the handcheck row PASS - the leak pinned in the
PB-1079 card. expect/must/legs/rc of the M-3 row are UNCHANGED.

M-4 (the readyRound leg fix, PM 13286): the air-panel arm DROPS the max() and expects `round + 5`
only, the pre-fix shape. This is a mutant of the LEG, not of the product: the server is correct and
only the leg's expectation is reverted, so a red proves the fix is load-bearing. The row can only
discriminate when the target is on its OWN production timer (siteBefore.readyRound > bomb round), so
this patch advances the held clock until the target's own timer is in the future before flying; the
row's own detail names `site was N`. It must red on "the bombed site is unready 5 rounds" and must
never be laundered into UNPROBED.

The clean tree is graded first (both legs GREEN), so a mutant row cannot be explained by a tree that
was already red. Every source is restored byte-for-byte, and the battery now PROVES the restore: an
md5 line is printed before each patch and after each restore, and a mismatch is a hard fail.

PB-1072 (bounded driver, PM #20731): the census at d38571e measured this battery TIMEOUT-1800s with
zero rows on the record - the rows were only printed at the end, one leg timeout (1500 s) raised
through main() and lost every collected row, and the ten legs ran back to back. The measured per-leg
times (PB-1072 census, /mnt/nas/host-ops/openchq/pb1072/) put a handcheck leg at ~250 s and an
air-panel leg at ~150-170 s, so the unbounded driver could not finish inside any cap that still
graded every row. The driver is now bounded four ways, with the MUTANTS table (anchors,
replacements, expect/must/legs), the CLEAN_MUST rows, the grading needles and the leg commands
byte-identical:
  * the two legs of a slot run CONCURRENTLY - they are independent processes reading the same tree
    and writing separate outdirs, so a slot's wall time is the max leg, not the sum;
  * every mutant runs in its OWN scratch worktree (`git worktree add --detach` at the run's HEAD,
    created and removed by this driver), so the four mutant rows run CONCURRENTLY too. The main
    worktree is never patched: the clean control runs in it and a crash cannot leave the tree dirty.
    The scratch worktrees hold the same bytes in separate process directories - the grading
    semantics are unchanged, only the scheduling;
  * a leg timeout is GRADED, not raised: the row is recorded FAIL(timeout) and the battery continues,
    so one slow leg can never cost the whole record. PB580_LEG_TIMEOUT seconds (default 540, ~1.5x
    the census-measured slowest leg of 347.7 s, with headroom for the concurrent tip run) bounds the
    worst-case wall at twice that with every row graded; the measured normal wall is ~12-13 min;
  * every row is printed as it is graded, and the summary line carries the battery's own wall time.
The clean control still finishes (both legs joined) before the first mutant is patched.

PB-1087 (host-wide exclusive lock, frodo's false 8/9): the handcheck leg's intel-bar TRAIL
budget is WALL-CLOCK (tests/e2e/pb157-158-handcheck.mjs:343-344: transportMs = passStart -
tArm, plus the 250/25/100 ms cadence/sample/hop constants at :324-326), so two batteries
running at once on one host stretch the server's broadcast/sampler queue and flip a row that
is not the mutant's - frodo measured handcheck-M-2 landing UNPROBED with lateMs ~1700-2000
against a ~423-445 ms budget (room #21033, from the #21025/#21026 gate runs): the false 8/9.
Ports and store dirs are per-run already (free_port() below, the mkdtemp data dirs in
run_leg), so CPU timing is the only contended resource, and the battery's answer is exclusive
access: it takes an flock on a host-wide lockfile before it grades anything, and a second
concurrent battery refuses fast with the holder named and rc=75 instead of producing a
contaminated record. flock releases when the holder exits or dies, so there is no stale-lock
path to get wrong. The MUTANTS table, CLEAN_MUST rows, grading needles and leg commands stay
byte-identical; house precedent is gate-suite.sh's host-wide single-suite marker (frodo,
2026-12-16).

Usage: python3 web/test/mutants/pb580_refusal_mutants.py [--worktree PATH] [--log PATH]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import fcntl
import hashlib
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import json
from concurrent.futures import ThreadPoolExecutor, as_completed

from _harness import battery

WT, LOG = battery("pb580_refusal_mutants", env_prefix="PB580")

LEG_TIMEOUT = int(os.environ.get("PB580_LEG_TIMEOUT", "540"))

# PB-1081: pin the air stream for the throwaway-account legs. The legs register THROWAWAY
# ACCOUNTS, so pinnedSeed (lobby.mjs, needs OPENCHQ_DEBUG=1 + a marked test account) never
# applies and every run draws fresh RNG - the source of the pb157a-clean kit-door and M-4
# flakes (PB-1079 card, r3: "no kit aircraft came back ready in 10 rounds" / "no Bomb row
# for blue:aircraft:2"). OPENCHQ_AIR_SEED (air.mjs airRng()) forces the stream's first state
# on a loopback host that holds the test token - exactly the two servers this battery spawns
# (the driver's handcheck server and pb157a's own server). Test-side only: no product byte,
# no account marking, no debug flag; the MUTANTS table, CLEAN_MUST rows, grading needles and
# leg commands stay byte-identical to the frozen PB-1072 body. PB580_AIR_SEED overrides;
# the chosen seed is recorded on the PB-1081 card - a seed that does not grade every row as
# required is re-chosen, never papered over.
AIR_SEED_PIN = os.environ.get("PB580_AIR_SEED", "1081")

# PB-1087: the host-wide lockfile. Overridable for testing only; the shipped default is one lock
# for the whole host.
LOCK_PATH = os.environ.get("PB580_LOCK", "/tmp/openchq-pb580-battery.lock")


AIR = pathlib.Path("web/server/air.mjs")
BOMB_ANCHOR = "    bombTarget = site;\n"
BOMB_MUTANT = (
    "    return { error: \"That mission was refused.\" };  // MUTANT PB580-REFUSE-BOMB\n"
    "    bombTarget = site;\n"
)
RESOLVE_ANCHOR = '    branch: "flown",\n  };\n'
RESOLVE_MUTANT = (
    '    branch: "flown",\n'
    "  };\n"
    "  result.branch = \"dogfight-attacker-lost\";  // MUTANT PB580-KILL-ATTACKER\n"
    "  result.flown = false;\n"
    "  result.killed = \"attacker\";\n"
    "  return result;\n"
)
# M-3 (AC3(b)): force the EXE'S OWN DRAW to abort every mission - the branch the kit door used to
# red on by luck. `shot`/`aborted` live inside the failing band; this returns that shape for every
# call, attacker and interceptor both intact. A three-attempt budget must visibly re-arm and fly
# again, and the run must end red because no mission ever resolved - not quietly green because one
# draw happened to pass.
ABORT_ANCHOR = (
    "    } else {\n"
    "      result.flown = false;\n"
    "      result.aborted = true;\n"
    '      result.branch = "aborted";\n'
    "    }\n"
    "  }\n"
    "  return result;\n"
    "}\n"
)
ABORT_MUTANT = (
    "    } else {\n"
    "      result.flown = false;\n"
    "      result.aborted = true;\n"
    '      result.branch = "aborted";\n'
    "    }\n"
    "  }\n"
    "  result.flown = false;  // MUTANT PB580-FORCE-ABORT\n"
    "  result.aborted = true;\n"
    '  result.branch = "aborted";\n'
    "  result.killed = null;\n"
    "  return result;\n"
    "}\n"
)

# PB-1080: the dogfight branch's OWN early return (air.mjs:755-781, `return result;` at :780). The
# frozen ABORT_MUTANT sits after the failing band and before the final return, so a mission that drew
# the dogfight branch never reached it - a dogfight-flown outcome (no-engagement :767 /
# interceptor-lost :769, both keep flown=true) fell through to the charge path and LANDED genuinely,
# grading the handcheck row PASS (the leak pinned in the PB-1079 card). This patch forces the same
# exe's-own-draw aborted shape at the dogfight exit too, so every exit of resolveAirMission returns
# the aborted shape. The anchor is the branch's last else arm + its return: unique in air.mjs
# (dogfight-attacker-lost appears once). Side effects (scramble, readiness) are product behavior and
# stay untouched - only the returned result is forced, exactly like patch 1.
DOGFIGHT_ANCHOR = (
    "    } else {\n"
    '      result.branch = "dogfight-attacker-lost";\n'
    "      result.flown = false;\n"
    '      result.killed = "attacker";\n'
    "    }\n"
    "    return result;\n"
    "  }\n"
)
DOGFIGHT_ABORT_MUTANT = (
    "    } else {\n"
    '      result.branch = "dogfight-attacker-lost";\n'
    "      result.flown = false;\n"
    '      result.killed = "attacker";\n'
    "    }\n"
    "    result.flown = false;  // MUTANT PB580-FORCE-ABORT-DOGFLIGHT (PB-1080)\n"
    "    result.aborted = true;\n"
    '    result.branch = "aborted";\n'
    "    result.killed = null;\n"
    "    return result;\n"
    "  }\n"
)

# M-4 (the readyRound leg fix, PM 13286): revert the LEG's expectation to `round + 5`, the pre-fix
# shape, and aim the cold pick at a target that is on its OWN production timer - the only state in
# which the server's max(round, timer) and the reverted expectation disagree. Product untouched.
LEG_WANT_ANCHOR = (
    "    const runWant = Math.max(Number(evAir && evAir.round),\n"
    "      Number(run.siteBefore && run.siteBefore.readyRound) || 0) + 5;\n"
)
LEG_WANT_MUTANT = (
    "    const runWant = Number(evAir && evAir.round) + 5;  // MUTANT PB580-LEG-DROPS-MAX\n"
)
LEG_PICK_ANCHOR = (
    "  let run = await flyBombAt({ id: planeId }, target);\n"
)
LEG_PICK_MUTANT = (
    "  // MUTANT PB580-LEG-DROPS-MAX: put the target on its OWN production timer before flying, so the\n"
    "  // reverted `round + 5` and the server's max(round, timer) disagree. Bounded - a producer comes\n"
    "  // round within a production interval, and the mutant must not wait forever.\n"
    "  for (let waited = 0; waited < 25; waited += 1) {\n"
    "    const onTimer = await syncedRoom();\n"
    "    const site = ((onTimer && onTimer.sites) || []).find((s) =>\n"
    "      Number(s.x) === Number(target.x) && Number(s.y) === Number(target.y));\n"
    "    if (site && Number(site.readyRound) > Number(onTimer.round)) break;\n"
    "    await advanceOneRound();\n"
    "  }\n"
    "  let run = await flyBombAt({ id: planeId }, target);\n"
)

LEGS = {
    "pb157a": {
        "cmd": ["node", "tests/e2e/pb157a-air-bomb.mjs"],
        "need_url": False,
    },
    "handcheck": {
        "cmd": ["node", "tests/e2e/pb157-158-handcheck.mjs"],
        "need_url": True,
    },
}

MUTANTS = [
    {
        "name": "M-1-refuse-bomb",
        "anchor": BOMB_ANCHOR,
        "replacement": BOMB_MUTANT,
        "expect": {
            # leg -> (row, must-be, forbidden)
            "pb157a": ("the server records the air-panel run", "FAIL", "UNPROBED the air-panel run"),
            "handcheck": ("a red city accepted the bombing run", "FAIL", "UNPROBED a red city accepted"),
        },
        "rc": "red",
    },
    {
        "name": "M-2-kill-attacker",
        "anchor": RESOLVE_ANCHOR,
        "replacement": RESOLVE_MUTANT,
        "expect": {
            "pb157a": ("the air-panel run charges the owner 125 M", "UNPROBED", "PASS the server records the air-panel run"),
            "handcheck": ("a red city accepted the bombing run", "UNPROBED", "PASS a red city accepted"),
        },
        "rc": "unprobed",
    },
    {
        # AC3(b): the forced abort draw. Every mission returns the exe's own "aborted" shape, so the
        # three-attempt budget on BOTH doors has to re-arm and fly again, and the run must end red
        # (nothing resolved) - never green on one lucky draw. `must` requires each retry row twice:
        # attempts 2 and 3 were really flown, not just described.
        # PB-1080: patch 1 is the frozen PB-1072 body, byte-identical; patch 2 extends the same
        # forced shape over the dogfight branch's early return (air.mjs:780) so no mission can
        # resolve through that exit. Row expectations unchanged.
        "name": "M-3-force-abort",
        "patches": [
            {"path": str(AIR), "anchor": ABORT_ANCHOR, "replacement": ABORT_MUTANT},
            {"path": str(AIR), "anchor": DOGFIGHT_ANCHOR, "replacement": DOGFIGHT_ABORT_MUTANT},
        ],
        "expect": {
            "pb157a": ("the server records the air-panel run", "FAIL", "UNPROBED the air-panel run"),
            "handcheck": ("a red city accepted the bombing run", "FAIL", "UNPROBED a red city accepted"),
        },
        "must": {
            "pb157a": [
                "the run aborted on the exe's own draw and the door flies again",
                "the kit run aborted on the exe's own draw and the door flies again",
            ],
        },
        "rc": "red",
    },
    {
        # M-4 (PM 13286): the LEG drops the max() the fix added. The product is untouched, so a red
        # is the fix being load-bearing - on a target that is on its own production timer, `round + 5`
        # is earlier than the server's max(round, timer) + 5 and the row must name both.
        "name": "M-4-leg-drops-the-max",
        "legs": ["pb157a"],
        "patches": [
            {"path": "tests/e2e/pb157a-air-bomb.mjs", "anchor": LEG_WANT_ANCHOR,
             "replacement": LEG_WANT_MUTANT},
            {"path": "tests/e2e/pb157a-air-bomb.mjs", "anchor": LEG_PICK_ANCHOR,
             "replacement": LEG_PICK_MUTANT},
        ],
        "expect": {
            "pb157a": ("the bombed site is unready 5 rounds", "FAIL", "UNPROBED the air-panel run"),
        },
        "rc": "red",
    },
]

# The clean control is a tree that is green BEFORE any seam is touched, and for pb157a that includes
# the two hand-off rows PB-580's retry stands on: the kit door closed its dialog with the kit plane
# selected, and the air door's UNPROBED row (when the dice take the attacker) names the arm.
CLEAN_MUST = {
    "pb157a": [
        "PASS the Kit panel hands the map back with the kit aircraft selected",
    ],
}


def acquire_host_lock():
    """Take the host-wide pb580 lock. Returns (fd, None) on success; (None, note) on refusal.

    flock(LOCK_EX|LOCK_NB) on LOCK_PATH: the kernel releases it when the holder exits or dies,
    so a crashed run never blocks the next one. The pid/start note written into the file is
    best-effort - it exists so the refusal can name the holder, not for any liveness decision.
    """
    fd = os.open(LOCK_PATH, os.O_CREAT | os.O_RDWR, 0o644)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        note = ""
        try:
            with open(LOCK_PATH, "r", encoding="utf-8") as handle:
                note = handle.read().strip()
        except OSError:
            pass
        os.close(fd)
        return None, note
    os.ftruncate(fd, 0)
    os.lseek(fd, 0, os.SEEK_SET)
    os.write(fd, ("pb580-battery pid=%d started=%s lock=%s\n"
                  % (os.getpid(), time.strftime("%Y-%m-%dT%H:%M:%S%z"), LOCK_PATH)).encode("utf-8"))
    os.fsync(fd)
    return fd, None


def release_host_lock(fd):
    """Drop the lock; the fd close releases it even if the unlock call fails."""
    if fd is None:
        return
    try:
        fcntl.flock(fd, fcntl.LOCK_UN)
    except OSError:
        pass
    finally:
        os.close(fd)


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def wait_version(port, seconds=40):
    end = time.time() + seconds
    while time.time() < end:
        proc = subprocess.run(["curl", "-fsS", "http://127.0.0.1:%d/api/version" % port],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if proc.returncode == 0:
            return True
        time.sleep(0.25)
    return False


def git(wt, *args, timeout=120):
    """git with a hard timeout: the repo's metadata lives on a CIFS mount, and one stalled
    metadata call (measured: `git worktree remove`, minutes) must never hang the battery."""
    return subprocess.run(["git", "-C", str(wt), *args], capture_output=True, text=True,
                          timeout=timeout)


def add_scratch(head, tag):
    """`git worktree add --detach` a sibling at the run's HEAD; return (path, error).

    PB-1072: one scratch worktree per mutant, so the mutant rows run concurrently. The scratch
    holds the same bytes as the main worktree; the patch, the legs and the restore all happen
    inside it, and the main worktree is never written to by a mutant.
    """
    base = pathlib.Path(tempfile.mkdtemp(prefix="pb580-scratch-%s-" % tag,
                                         dir=os.environ.get("TMPDIR", "/tmp")))
    path = base / "wt"
    try:
        res = git(WT, "worktree", "add", "--detach", str(path), head, timeout=300)
    except subprocess.TimeoutExpired:
        subprocess.run(["rm", "-rf", str(base)], check=False)
        return None, "git worktree add timed out (300 s)"
    if res.returncode != 0:
        subprocess.run(["rm", "-rf", str(base)])
        return None, (res.stderr or res.stdout).strip()
    return path, ""


def remove_scratch(path):
    """Delete a scratch worktree tree. PB-1072 smoke lesson: this repo carries ~2500 stale
    worktree metadata entries on the CIFS mount, and `git worktree prune`/`list` scan every
    one of them (minutes) - so neither is called. The scratch tree itself is local and is
    deleted directly; its metadata entry goes stale like the repo's other thousands, which
    is harmless: scratch paths are mkdtemp-unique and nothing here reads them back."""
    if path is None:
        return
    subprocess.run(["rm", "-rf", str(path.parent)], check=False, timeout=300)

def run_leg(leg, outdir, wt):
    """One leg, one fresh server+data, run from `wt`. Returns (rc, output). A leg timeout returns
    rc=124 with the timeout named in the output, so the row is graded instead of raising (PB-1072).
    `wt` is the worktree the leg runs from: the main one for the clean row, a scratch one for a
    mutant row - the leg and its server both load the tree they are pointed at."""
    os.makedirs(outdir, exist_ok=True)
    env = dict(os.environ)
    env.setdefault("OPENCHQ_DATA", "/mnt/nas/projects/Command HQ/modern/extracted")
    # PB-1081: the pin rides the leg process env; pb157a's own server inherits it via
    # {...process.env} and the driver's handcheck server copies this env - one knob, both legs.
    env.setdefault("OPENCHQ_AIR_SEED", AIR_SEED_PIN)
    cmd = list(leg["cmd"]) + ["--out=" + outdir]
    server = None
    data = None
    log = None
    try:
        if leg["need_url"]:
            port = free_port()
            data = tempfile.mkdtemp(prefix="pb580-mut-", dir=env.get("TMPDIR", "/tmp"))
            server_env = dict(env)
            server_env.update({
                "OPENCHQ_WEB_HOST": "127.0.0.1",
                "OPENCHQ_WEB_PORT": str(port),
                "OPENCHQ_WEB_DATA": data,
                "OPENCHQ_TEST_TOKEN": "***",
            })
            log = open(os.path.join(outdir, "server.log"), "w", encoding="utf-8")
            server = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(wt),
                                      env=server_env, stdout=log, stderr=subprocess.STDOUT)
            if not wait_version(port):
                return 90, "the server never answered on 127.0.0.1:%d" % port
            cmd.append("--url=http://127.0.0.1:%d" % port)
        proc = subprocess.run(cmd, cwd=str(wt), env=env, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, timeout=LEG_TIMEOUT)
        return proc.returncode, proc.stdout
    except subprocess.TimeoutExpired:
        return 124, "PB580_LEG_TIMEOUT: the leg exceeded %d s and was killed; the row is graded " \
                    "FAIL rather than lost (PB-1072 bounded driver)" % LEG_TIMEOUT
    finally:
        if log is not None:
            log.close()
        if server is not None:
            server.terminate()
            try:
                server.wait(timeout=15)
            except subprocess.TimeoutExpired:
                server.kill()
        if data:
            subprocess.run(["rm", "-rf", data])


def md5_of(path):
    return hashlib.md5(path.read_bytes()).hexdigest()


def grade(mutant, leg_name, rc, out):
    row, want, forbidden = mutant["expect"][leg_name]
    seen = ("%s %s" % (want, row)) in out
    laundered = forbidden in out
    rc_ok = (rc != 0) if mutant["rc"] == "red" else (rc == 0)
    # A budget row is only evidence when the retry really flew: the leg prints one row per re-arm, so
    # two occurrences mean attempt 2 AND attempt 3 were spent.
    missing = [needle for needle in mutant.get("must", {}).get(leg_name, []) if out.count(needle) < 2]
    if seen and not laundered and rc_ok and not missing:
        return "PASS(%s: %s)" % (want.lower(), row)
    why = []
    if not seen:
        why.append("no \"%s %s\"" % (want, row))
    if laundered:
        why.append("forbidden \"%s\"" % forbidden)
    if missing:
        why.append("budget not spent: %s" % json.dumps(missing))
    if not rc_ok:
        why.append("rc=%d (wanted %s)" % (rc, mutant["rc"]))
    return "FAIL(" + "; ".join(why) + ")"

def patches_of(mutant, wt):
    """Every (path, anchor, replacement) a mutant applies, rooted at `wt`. A product mutant patches
    air.mjs; a LEG mutant (M-4) names its own patches, so one entry can revert the expectation and
    its fixture."""
    if "patches" in mutant:
        return [(wt / item["path"], item["anchor"], item["replacement"]) for item in mutant["patches"]]
    return [(wt / mutant.get("path", str(AIR)), mutant["anchor"], mutant["replacement"])]


def legs_of(mutant):
    return [(name, LEGS[name]) for name in mutant.get("legs", list(LEGS))]

def run_leg_timed(row, leg, outdir, wt, mutant=None, leg_name=None):
    """One leg with its own clock. Returns (row, verdict, rc, seconds, output)."""
    t0 = time.time()
    rc, out = run_leg(leg, outdir, wt)
    seconds = time.time() - t0
    if mutant is None:
        missing = [needle for needle in CLEAN_MUST.get(leg_name, []) if needle not in out]
        if rc == 0 and not missing:
            verdict = "PASS"
        elif missing:
            verdict = "FAIL(GREEN REQUIRED; missing %s)" % json.dumps(missing)
        else:
            verdict = "FAIL(GREEN REQUIRED rc=%d)" % rc
    else:
        verdict = grade(mutant, leg_name, rc, out)
    return row, verdict, rc, seconds, out


def run_slot(slot_rows, outroot, logs, wt):
    """Run every (row, leg) of one slot concurrently; print each row as it finishes, log the output."""
    done = []
    with ThreadPoolExecutor(max_workers=max(1, len(slot_rows))) as pool:
        futures = {}
        for row, leg, outdir, mutant, leg_name in slot_rows:
            futures[pool.submit(run_leg_timed, row, leg, outdir, wt, mutant, leg_name)] = row
        for fut in as_completed(futures):
            row, verdict, rc, seconds, out = fut.result()
            print("ROW %-34s %-60s rc=%d %.1fs" % (row, verdict, rc, seconds), flush=True)
            logs.append("===== %s (rc=%d, %.1fs)\n%s" % (row, rc, seconds, out))
            done.append((row, verdict, rc, seconds))
    return done


def main():
    """PB-1087: exclusive host access, or a fast refusal.

    The refusal is the fix's evidence leg: it names the holder and exits 75 without touching
    the tree, so a concurrent gate run can never grade a load-contaminated row and quote it as
    a product verdict. The lock releases when this process exits or dies (flock semantics).
    """
    lock_fd, holder_note = acquire_host_lock()
    if lock_fd is None:
        print("PB580 BATTERY REFUSED: another pb580 battery holds the host lock %s" % LOCK_PATH,
              flush=True)
        if holder_note:
            print("  holder note: %s" % holder_note, flush=True)
        print("  this battery grades a wall-clock intel-bar transport budget "
              "(tests/e2e/pb157-158-handcheck.mjs:343-344) that a concurrent run stretches; "
              "serial execution is load-bearing (PB-1087, frodo #21033).", flush=True)
        print("  the lock releases automatically if the holder dies; re-run once it finishes.",
              flush=True)
        return 75
    try:
        return run_battery()
    finally:
        release_host_lock(lock_fd)


def run_battery():
    started = time.time()
    rows = []
    logs = []
    head = git(WT, "rev-parse", "HEAD").stdout.strip()
    print("HEAD %s" % head, flush=True)
    for mutant in MUTANTS:
        for path, anchor, _ in patches_of(mutant, WT):
            text = path.read_text(encoding="utf-8")
            if text.count(anchor) != 1:
                print("the %s anchor was found %d times in %s - refusing to guess"
                      % (mutant["name"], text.count(anchor), path.relative_to(WT)))
                return 1

    # The main worktree is never patched by this driver; its md5s are printed before and after as
    # the proof that the run left the tree it started from (PB-1072).
    main_targets = [WT / AIR, WT / "tests/e2e/pb157a-air-bomb.mjs"]
    main_md5_before = {p: md5_of(p) for p in main_targets}
    print("md5-main-before " + " ".join("%s=%s" % (p.relative_to(WT), main_md5_before[p])
                                        for p in main_targets), flush=True)
    outroot = pathlib.Path(tempfile.mkdtemp(prefix="pb580-mutants-", dir=os.environ.get("TMPDIR", "/tmp")))
    scratch = {}

    def mutant_slot(mutant):
        """One mutant, in its own scratch worktree: patch, run the legs, restore, prove the restore."""
        tag = mutant["name"]
        wt = scratch.get(tag)
        if wt is None:
            return
        originals = {}
        md5_before = {}
        try:
            for path, anchor, replacement in patches_of(mutant, wt):
                if path not in originals:
                    originals[path] = path.read_bytes()
                    md5_before[path] = md5_of(path)
                    print("md5-before %s %s (%s)" % (md5_before[path], path.relative_to(wt), tag), flush=True)
                text = path.read_text(encoding="utf-8")
                if text.count(anchor) != 1:
                    print("%s anchor not unique in scratch %s - refusing" % (tag, path), flush=True)
                    rows.append((tag + "-anchor", "FAIL(anchor not unique in scratch)", None, 0.0))
                    return
                path.write_text(text.replace(anchor, replacement, 1), encoding="utf-8")
            slot = [(name + "-" + tag, leg, str(outroot / (name + "-" + tag)), mutant, name)
                    for name, leg in legs_of(mutant)]
            rows.extend(run_slot(slot, outroot, logs, wt))
        finally:
            for path, blob in originals.items():
                path.write_bytes(blob)
                after = md5_of(path)
                print("md5-after  %s %s (%s)" % (after, path.relative_to(wt), tag), flush=True)
                if after != md5_before[path]:
                    restore_failures.append("%s: md5 %s != %s" % (path.relative_to(wt), after, md5_before[path]))

    restore_failures = []
    try:
        # --- clean control first, in the main worktree, WHILE the scratch worktrees are created
        # alongside it. The clean rows grade before any mutation is applied.
        with ThreadPoolExecutor(max_workers=len(MUTANTS) + 1) as pool:
            setup = {pool.submit(add_scratch, head, m["name"]): m["name"] for m in MUTANTS}
            clean_slot = [(name + "-clean", leg, str(outroot / (name + "-clean")), None, name)
                          for name, leg in LEGS.items()]
            rows.extend(run_slot(clean_slot, outroot, logs, WT))
            for fut in as_completed(setup):
                tag = setup[fut]
                path, err = fut.result()
                scratch[tag] = path
                if path is None:
                    rows.append((tag + "-scratch", "FAIL: scratch worktree not created (%s)" % err, None, 0.0))
                    print("ROW %-34s %-60s" % (tag + "-scratch", "FAIL: scratch not created"), flush=True)
                else:
                    print("scratch %s=%s HEAD=%s" % (tag, path, head), flush=True)

        # --- the four mutant rows, concurrently, one scratch worktree each
        with ThreadPoolExecutor(max_workers=len(MUTANTS)) as pool:
            futs = [pool.submit(mutant_slot, m) for m in MUTANTS]
            for fut in as_completed(futs):
                exc = fut.exception()
                if exc is not None:
                    import traceback
                    tb = traceback.format_exc()
                    print("mutant slot crashed:\n" + tb, flush=True)
                    logs.append("mutant slot crashed:\n" + tb)
                    rows.append(("slot-crash", "FAIL: mutant slot raised (%s)" % exc, None, 0.0))
    finally:
        for path in scratch.values():
            remove_scratch(path)
        subprocess.run(["rm", "-rf", str(outroot)], check=False)
        print("scratch worktrees removed; main worktree never patched", flush=True)

    main_md5_after = {p: md5_of(p) for p in main_targets}
    print("md5-main-after " + " ".join("%s=%s" % (p.relative_to(WT), main_md5_after[p])
                                       for p in main_targets), flush=True)
    if main_md5_after != main_md5_before:
        restore_failures.append("main worktree moved during the run")

    # The streamed rows finish in thread-completion order; the final table is printed in the
    # battery's own row order (clean legs, then each mutant's legs) so logs diff cleanly.
    order = {name + "-clean": i for i, name in enumerate(LEGS)}
    cursor = len(LEGS)
    for mutant in MUTANTS:
        for name, _ in legs_of(mutant):
            order[name + "-" + mutant["name"]] = cursor
            cursor += 1
    rows.sort(key=lambda row: order.get(row[0], cursor))
    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc, seconds in rows:
        print(("%-" + str(width) + "s  %-60s rc=%s %.1fs") % (name, verdict, rc, seconds))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if restore_failures:
        print("RESTORE-FAIL " + "; ".join(restore_failures))
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    wall = time.time() - started
    print("PB580_WALL seconds=%.1f" % wall)
    print("\nPB580_MUTANTS " + ("OK" if not bad and not restore_failures else "FAIL") + " - "
          + str(len(rows) - len(bad)) + "/" + str(len(rows)) + " rows as required")
    return 0 if not bad and not restore_failures else 1


if __name__ == "__main__":
    sys.exit(main())
