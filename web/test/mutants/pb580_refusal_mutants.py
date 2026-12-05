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

M-4 (the readyRound leg fix, PM 13286): the air-panel arm DROPS the max() and expects `round + 5`
only, the pre-fix shape. This is a mutant of the LEG, not of the product: the server is correct and
only the leg's expectation is reverted, so a red proves the fix is load-bearing. The row can only
discriminate when the target is on its OWN production timer (siteBefore.readyRound > bomb round), so
this patch advances the held clock until the target's own timer is in the future before flying; the
row's own detail names `site was N`. It must red on "the bombed site is unready 5 rounds" and must
never be laundered into UNPROBED.

The clean tree is graded first (both legs GREEN), so a mutant row cannot be explained by a tree that
was already red. Every source is restored byte-for-byte.

Usage: python3 web/test/mutants/pb580_refusal_mutants.py [--worktree PATH] [--log PATH]
OPENCHQ_DATA (the extracted board + string table) is inherited.
"""
import os
import pathlib
import socket
import subprocess
import sys
import tempfile
import time
import json

from _harness import battery

WT, LOG = battery("pb580_refusal_mutants", env_prefix="PB580")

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
        "name": "M-3-force-abort",
        "anchor": ABORT_ANCHOR,
        "replacement": ABORT_MUTANT,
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


def run_leg(leg, outdir):
    """One leg, one fresh server+data. Returns (rc, output)."""
    os.makedirs(outdir, exist_ok=True)
    env = dict(os.environ)
    env.setdefault("OPENCHQ_DATA", "/mnt/nas/projects/Command HQ/modern/extracted")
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
                "OPENCHQ_TEST_TOKEN": "pb580-mutants",
            })
            log = open(os.path.join(outdir, "server.log"), "w", encoding="utf-8")
            server = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(WT),
                                      env=server_env, stdout=log, stderr=subprocess.STDOUT)
            if not wait_version(port):
                return 90, "the server never answered on 127.0.0.1:%d" % port
            cmd.append("--url=http://127.0.0.1:%d" % port)
        proc = subprocess.run(cmd, cwd=str(WT), env=env, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True, timeout=1500)
        return proc.returncode, proc.stdout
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


def patches_of(mutant):
    """Every (path, anchor, replacement) a mutant applies. A product mutant patches air.mjs; a LEG
    mutant (M-4) names its own patches, so one entry can revert the expectation and its fixture."""
    if "patches" in mutant:
        return [(WT / item["path"], item["anchor"], item["replacement"]) for item in mutant["patches"]]
    return [(WT / mutant.get("path", str(AIR)), mutant["anchor"], mutant["replacement"])]


def legs_of(mutant):
    return [(name, LEGS[name]) for name in mutant.get("legs", list(LEGS))]


def main():
    rows = []
    logs = []
    for mutant in MUTANTS:
        for path, anchor, _ in patches_of(mutant):
            text = path.read_text(encoding="utf-8")
            if text.count(anchor) != 1:
                print("the %s anchor was found %d times in %s - refusing to guess"
                      % (mutant["name"], text.count(anchor), path.relative_to(WT)))
                return 1

    outroot = pathlib.Path(tempfile.mkdtemp(prefix="pb580-mutants-", dir=os.environ.get("TMPDIR", "/tmp")))
    originals = {}
    try:
        # --- clean control: both legs green before any seam is touched
        for name, leg in LEGS.items():
            rc, out = run_leg(leg, str(outroot / (name + "-clean")))
            missing = [needle for needle in CLEAN_MUST.get(name, []) if needle not in out]
            if rc == 0 and not missing:
                verdict = "PASS"
            elif missing:
                verdict = "FAIL(GREEN REQUIRED; missing %s)" % json.dumps(missing)
            else:
                verdict = "FAIL(GREEN REQUIRED rc=%d)" % rc
            rows.append((name + "-clean", verdict, rc))
            logs.append("===== %s clean (rc=%d)\n%s" % (name, rc, out))

        for mutant in MUTANTS:
            originals = {}
            try:
                for path, anchor, replacement in patches_of(mutant):
                    if path not in originals:
                        originals[path] = path.read_bytes()
                    text = path.read_text(encoding="utf-8")
                    path.write_text(text.replace(anchor, replacement, 1), encoding="utf-8")
                for name, leg in legs_of(mutant):
                    rc, out = run_leg(leg, str(outroot / (name + "-" + mutant["name"])))
                    rows.append((name + "-" + mutant["name"], grade(mutant, name, rc, out), rc))
                    logs.append("===== %s %s (rc=%d)\n%s" % (name, mutant["name"], rc, out))
            finally:
                for path, blob in originals.items():
                    path.write_bytes(blob)
    finally:
        for path, blob in originals.items():
            if path.read_bytes() != blob:
                path.write_bytes(blob)

    print()
    width = max(len(row[0]) for row in rows)
    for name, verdict, rc in rows:
        print(("%-" + str(width) + "s  %-60s rc=%d") % (name, verdict, rc))
    bad = [row for row in rows if not row[1].startswith("PASS")]
    if LOG:
        pathlib.Path(LOG).write_text("\n\n".join(logs), encoding="utf-8")
        print("\nlog " + LOG)
    print("\nPB580_MUTANTS " + ("OK" if not bad else "FAIL") + " - "
          + str(len(rows) - len(bad)) + "/" + str(len(rows)) + " rows as required")
    return 0 if not bad else 1


if __name__ == "__main__":
    sys.exit(main())
