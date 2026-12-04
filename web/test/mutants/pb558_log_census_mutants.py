#!/usr/bin/env python3
"""PB-558 mutant battery - `--log` must leave a file, and the guard must say so when it cannot.

The card (PM 13002, split at 13041) is one trap seen eleven times: a battery parses `--log`, returns,
and writes nothing, so a gate row quotes a log that does not exist. The fix is one place (the harness
publishes `<PREFIX>_LOG` and tees stdout/stderr) and the guard is web/test/nodes/
pb558_battery_log_contract.mjs.

Rows (each runs that node through web/test/run-one-node.mjs in the tree under test):
  clean                       untouched                       -> ONE_CTX_OK
  M-1-drop-publish            the harness stops publishing <PREFIX>_LOG
                                                              -> red on PB558-HARNESS-PUBLISH
  M-2-drop-tee                the harness stops swapping sys.stdout
                                                              -> red on PB558-HARNESS-TEE
  M-3-drop-expect-export      live-with-token.sh stops forwarding --expect as CHQ_EXPECT
                                                              -> red on PB558-EXPECT-EXPORT
  M-4-tee-drops-the-bytes     the tee opens the file and writes nothing
                                                              -> red on PB558-EMPIRICAL

M-4 is the load-bearing row: every static arm still passes (the publish line, the tee, the export are
all present) and only the probe battery's own log proves the flag writes nothing. That is the exact
failure the card is about, so a guard without it would be a source review wearing a test's name.

"red as required" means rc != 0, a ONE_CTX_FAIL line, and the arm's own phrase in the output - a skip,
a throw, or a stray crash does not count.

Usage:  python3 web/test/mutants/pb558_log_census_mutants.py [--worktree PATH] [--log PATH]
"""
import hashlib
import os
import subprocess
import sys

from _harness import battery

WT, LOG = battery("pb558_log_census_mutants", env_prefix="PB558")
ROOT_DIR = WT
if not (ROOT_DIR / "web").is_dir():
    print("not a worktree: " + str(ROOT_DIR))
    sys.exit(64)

RUNNER = "web/test/run-one-node.mjs"
PIN = "pb558_battery_log_contract.mjs"
HARNESS = "web/test/mutants/_harness.py"
LIVE_RUNNER = "tests/e2e/live-with-token.sh"

# (label, file, old, new, phrase the guard must print when it reds)
ROWS = [
    (
        "M-1-drop-publish",
        HARNESS,
        '        os.environ[prefix + "_LOG"] = log\n',
        "",
        "PB558-HARNESS-PUBLISH",
    ),
    (
        "M-2-drop-tee",
        HARNESS,
        "    sys.stdout = tee\n",
        "",
        "PB558-HARNESS-TEE",
    ),
    (
        "M-3-drop-expect-export",
        LIVE_RUNNER,
        '[ -n "$EXPECT" ] && export CHQ_EXPECT="$EXPECT"\n',
        "",
        "PB558-EXPECT-EXPORT",
    ),
    (
        "M-4-tee-drops-the-bytes",
        HARNESS,
        "        self._file.write(data)\n",
        "        pass  # MUTANT M-4: the tee opens the log and keeps nothing\n",
        "PB558-EMPIRICAL",
    ),
]


def run_node():
    proc = subprocess.run(
        ["node", RUNNER, str(ROOT_DIR), PIN], cwd=str(ROOT_DIR),
        env=dict(os.environ),
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=600,
    )
    return proc.returncode, proc.stdout


def patch_file(rel, old, new):
    path = ROOT_DIR / rel
    raw = path.read_bytes()
    before = raw.decode("utf-8")
    if before.count(old) != 1:
        raise RuntimeError("%s: expected exactly one %r, found %d" % (rel, old, before.count(old)))
    path.write_bytes(before.replace(old, new, 1).encode("utf-8"))
    return raw


def restore_file(rel, raw):
    # The tree under test is the CANDIDATE, so restore the bytes we read, not `git checkout` (which
    # would put HEAD back and grade a tree without this card's own edits).
    (ROOT_DIR / rel).write_bytes(raw)


def dirty_set():
    proc = subprocess.run(["git", "status", "--porcelain"], cwd=str(ROOT_DIR),
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    return sorted(line for line in proc.stdout.splitlines() if line.strip())


def main():
    print("worktree=%s" % ROOT_DIR)
    rows = []
    baseline = dirty_set()
    # The tree under test is the candidate, and the candidate's own edits are the baseline: a battery
    # that demanded a clean tree would refuse to run on the branch it is grading.
    start_md5 = {rel: hashlib.md5((ROOT_DIR / rel).read_bytes()).hexdigest() for rel in {HARNESS, LIVE_RUNNER}}

    try:
        rc, out = run_node()
        ok = rc == 0 and "ONE_CTX_OK" in out
        rows.append(("clean", ok, "rc=%d %s" % (rc, (out.strip().splitlines() or [""])[-1])))

        for label, rel, old, new, phrase in ROWS:
            raw = patch_file(rel, old, new)
            try:
                rc, out = run_node()
                red = rc != 0 and "ONE_CTX_FAIL" in out and phrase in out
                tail = [ln for ln in out.strip().splitlines() if "ONE_CTX_" in ln]
                rows.append((label, red, "rc=%d %s" % (rc, tail[-1] if tail else "")))
            finally:
                restore_file(rel, raw)
    except Exception as exc:  # noqa: BLE001 - a battery that cannot run says so in its own words
        print("FAIL pb558_log_census_mutants :: %s: %s" % (type(exc).__name__, exc))
        return 1

    for rel, md5 in start_md5.items():
        if hashlib.md5((ROOT_DIR / rel).read_bytes()).hexdigest() != md5:
            print("FAIL pb558_log_census_mutants :: %s left modified after the battery" % rel)
            return 1
    after = dirty_set()
    if after != baseline:
        print("FAIL pb558_log_census_mutants :: tree changed after the battery: %s" % "; ".join(after))
        return 1

    failed = [r for r in rows if not r[1]]
    for name, ok, detail in rows:
        print("%s %s :: %s" % ("PASS" if ok else "FAIL", name, detail))
    if failed:
        print("FAIL pb558_log_census_mutants :: %d/%d rows" % (len(failed), len(rows)))
        return 1
    print("PB558_LOG_CENSUS_MUTANTS OK %d/%d" % (len(rows), len(rows)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
