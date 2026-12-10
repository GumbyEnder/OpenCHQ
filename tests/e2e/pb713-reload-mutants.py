#!/usr/bin/env python3
"""PB-713 (AC3): a save/resume that drops a site's type byte must turn the census row red.

The leg's parity rows are only worth what a broken save does to them. This battery copies the tree
twice, injects ONE line into the load path - `rooms.mjs` unpackMatch's `rebuilt.push`, the single
place a saved room's site rows are handed back to the match - so every site comes back with
`type: undefined` (the field `siteOnTheWire` then omits, which is exactly a dropped byte), and
requires:

  * the leg EXITS non-zero, AND
  * it names the owned row `the 1942 site census is the same after the reload` in its FAIL lines,
    with the changed rows in the detail (a red count that does not name the row cannot attribute
    the mutation to the leg's assertion rather than to a crash).

The control arm is the SAME leg on the SAME tree with no injection: it must be green, otherwise the
red says nothing about the mutation.

Why the byte's own field and not the payday: PB-710 shipped the byte through the save, and this leg
grades that round trip on two reads - the census (direct) and the pay (downstream). Dropping the
field must show on the direct read first; a mutant that only moved the purse would be grading the
economy, not the save.

Usage
    OPENCHQ_DATA=/path/to/extract python3 tests/e2e/pb713-reload-mutants.py [--keep]
    PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs OPENCHQ_DATA=... python3 ...

Exit 0 when the control is green and the mutant is red on the named census row.
"""
import json
import os
import pathlib
import shutil
import socket
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
OLD = "    rebuilt.push({\n      ...base,\n      owner,"
INJECT = "    rebuilt.push({\n      ...base,\n      type: undefined,\n      owner,"
OWNED_1942 = "the 1942 site census is the same after the save and the reload"
OWNED_2023 = "the 2023 site census is the same after the save and the reload"


def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_ready(base, seconds=60):
    import urllib.request
    deadline = time.time() + seconds
    last = ""
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(base + "/api/version", timeout=2) as res:
                body = json.loads(res.read().decode("utf-8"))
                if body.get("commit"):
                    return body
        except Exception as err:  # noqa: BLE001 - the wait is the point
            last = str(err)
        time.sleep(0.5)
    raise SystemExit("server never became ready at %s (%s)" % (base, last))


def start_server(tree, data_root, store):
    port = free_port()
    base = "http://127.0.0.1:%d" % port
    env = dict(os.environ)
    env.update({
        "PORT": str(port),
        "OPENCHQ_WEB_HOST": "127.0.0.1",
        "OPENCHQ_DATA": data_root,
        "OPENCHQ_WEB_DATA": str(store),
    })
    log = open(store.parent / ("server-%d.log" % port), "wb")
    proc = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(tree), env=env,
                            stdout=log, stderr=subprocess.STDOUT)
    info = wait_ready(base)
    return proc, base, info, log


def stop_server(proc, log):
    proc.terminate()
    try:
        proc.wait(timeout=10)
    except subprocess.TimeoutExpired:
        proc.kill()
    log.close()


def run_leg(tree, base, seconds=1500):
    cmd = ["node", "tests/e2e/run.mjs", "--url=" + base]
    proc = subprocess.run(cmd, cwd=str(tree), text=True, stdout=subprocess.PIPE,
                          stderr=subprocess.STDOUT, env=dict(os.environ), timeout=seconds)
    return proc.returncode, proc.stdout


def count_line(text):
    for line in text.split("\n"):
        hit = line.strip()
        if " passed, " in hit and hit.endswith("checks"):
            return hit
    return "(no summary line)"


def main():
    keep = "--keep" in sys.argv[1:]
    data_root = os.environ.get("OPENCHQ_DATA") or os.environ.get("OPENCHQ_EXTRACT") or ""
    if not data_root or not os.path.isdir(data_root):
        raise SystemExit("pb713-reload-mutants: set OPENCHQ_DATA to the extract that carries data/tmap.bin")

    work = pathlib.Path(tempfile.mkdtemp(prefix="pb713-mut-"))
    tree = work / "tree"
    shutil.copytree(ROOT, tree, ignore=shutil.ignore_patterns(".git", "node_modules", "soak-*", "*.png"))

    rows = []

    def row(name, ok, detail):
        rows.append((name, ok, detail))
        print(("PASS " if ok else "FAIL ") + name + (" - " + detail if detail else ""))

    try:
        # ---- control arm: the same leg, the same tree, no injection -----------------------------
        store = work / "control-store"
        store.mkdir(parents=True, exist_ok=True)
        proc, base, info, log = start_server(tree, data_root, store)
        try:
            rc, text = run_leg(tree, base)
        finally:
            stop_server(proc, log)
        (work / "control.log").write_text(text)
        fails = [line for line in text.split("\n") if line.startswith("FAIL ")]
        green = rc == 0 and not fails and ("PASS " + OWNED_1942) in text and ("PASS " + OWNED_2023) in text
        row("C-control the unmutated tree is green with both census rows", green,
            "rc=%d %s" % (rc, count_line(text)))
        if not green:
            for line in fails[:6]:
                print("   " + line)

        # ---- the mutant: every loaded site loses its type byte -------------------------------
        rooms = tree / "web" / "server" / "rooms.mjs"
        source = rooms.read_text()
        if source.count(OLD) != 1:
            raise SystemExit("the site rebuild is not where this battery expects it (%d matches)" % source.count(OLD))
        rooms.write_text(source.replace(OLD, INJECT))

        store = work / "mutant-store"
        store.mkdir(parents=True, exist_ok=True)
        proc, base, info, log = start_server(tree, data_root, store)
        try:
            rc, text = run_leg(tree, base)
        finally:
            stop_server(proc, log)
        (work / "mutant.log").write_text(text)

        fails = [line for line in text.split("\n") if line.startswith("FAIL ")]
        owned = [line for line in fails if line.startswith("FAIL " + OWNED_1942)]
        red = rc != 0 and bool(owned)
        row("M-1 the run goes red on the dropped type byte", red,
            "rc=%d %s" % (rc, count_line(text)))
        row("M-1 the red names the 1942 census row and shows the changed rows", bool(owned),
            (owned[0][:400] if owned else "(owned row not in the FAIL lines)"))
        pay_red = any(line.startswith("FAIL each round pays what its counterpart paid") for line in fails)
        census_2023_red = any(line.startswith("FAIL " + OWNED_2023) for line in fails)
        print("   INFO pay row red=%s, 2023 census row red=%s, red rows=%d"
              % (pay_red, census_2023_red, len(fails)))
        row("M-1 the control was green first", green, "a battery where everything is red proves nothing")
    finally:
        if keep:
            print("kept %s" % work)
        else:
            shutil.rmtree(work, ignore_errors=True)

    bad = [name for name, ok, _ in rows if not ok]
    print("")
    print("pb713 reload mutants: %d/%d green" % (len(rows) - len(bad), len(rows)))
    print("PB713_MUTANTS_OK" if not bad else "PB713_MUTANTS_FAILED " + json.dumps(bad))
    raise SystemExit(0 if not bad else 1)


if __name__ == "__main__":
    main()
