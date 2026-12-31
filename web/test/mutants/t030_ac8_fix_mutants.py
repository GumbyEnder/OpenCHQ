#!/usr/bin/env python3
"""T-030 AC8 fix-round mutant harness.

One mutant per AC8 item, plus M6 for AC1's own rule (the Escape that must not order), applied
to the fix tree in place, the served tree re-read by the e2e (the server reads web/public from
disk per request), then reverted. A mutant is GOOD when the pin(s) that own that item go RED
and the rest stays green: that is what makes a pin a probe rather than a caption.
Pins are matched by prefix, because the check names carry their evidence suffix.

PB-926 batch 7 (2026-12-23): M1/M7/M8 removed dead-by-design — the reserved-radius mechanism
was replaced by the PB-146 cell-edge rule + the PB-191 ownCellSlop reach (note at MUTANTS). M2,
M3, M4, M5 re-anchored onto the current product literals (the PB-846 pending-path gate, the
PB-394/T-019 paint-pipeline literals, the PB-224 satellite note chain, PB-324
clearSelectionSuffix). M6 unchanged (its anchor is alive). The mutations themselves are
unchanged; only the literals moved.

PB-1072 (invocation fix, PM #20731): the PB-1062 census invoked this battery with the house
contract (`--worktree PATH --log PATH`) and died rc=64 "bad invocation: unrecognized
arguments" - this file parsed its own argparse (--url/--tree/--shots) and its --tree default
pointed at a dead path, so no row was ever graded. The battery now speaks the ONE invocation
contract every battery speaks (_harness.battery):

    python3 web/test/mutants/t030_ac8_fix_mutants.py [--worktree PATH] [--log PATH]
        [--url BASE] [--shots DIR] [--tree PATH (legacy alias for --worktree)]

With no --url the battery starts its own server from the worktree (free port, throwaway
OPENCHQ_WEB_DATA, test token) and stops it at the end - the server reads web/public from disk
per request, so the in-place mutations are served without a restart. With --url the legacy
behaviour stands: the given server is used as-is. An e2e or node-pin timeout is GRADED as a
failed row, not raised through the record, and the summary carries the battery's own wall time.

usage: see the contract above (the old form was: ac8-mutants.py [--url ...] [--tree ...])
"""
import os
import pathlib
import re
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from _harness import _usage, battery, head_line, install_fail_line

E2E_TIMEOUT = int(os.environ.get("T030_AC8_E2E_TIMEOUT", "600"))
NODE_TIMEOUT = int(os.environ.get("T030_AC8_NODE_TIMEOUT", "300"))

# name, file, [(old, new), ...], pin prefixes
# name, file, [(old, new), ...], pin prefixes
MUTANTS = [
    # PB-926 batch 7 removed M1/M7/M8 (the reserved-radius cluster) dead-by-design: the mechanism
    # they mutated no longer exists in the product. The distance clause `own.distance < reserved -
    # 1e-9` with `reserved = min(badgePx/2, max(1, scale * 0.6))` was replaced in place by the
    # PB-146 cell-edge rule plus the PB-191 ownCellSlop reach inside clickIntent — the product's
    # own comment at the rewrite records it (command.mjs now reads `if (ownCell || (slop > 0 &&
    # withinReach))` with `reach = min(scale / 2 + slop, scale - 1e-6)`, and the PB-191 note says
    # the reserved radius "never covered the cell's corner either, so the distance clause cannot
    # be the whole decision"). Anchor counts at c208a1d1: all three literals count=0 (the sweep's
    # STALE rows t030_ac8_fix_mutants MUTANTS[0]/[6]/[7]). The behaviours M1/M7/M8 pinned are
    # owned now by web/test/nodes/pb146_ring.mjs, pb191_self_order.mjs and selection_hit.mjs
    # (node suite, gate-green) plus the live e2e leg "item 1 at the fit a 4 px miss is a one-cell
    # move". PB-930 re-anchored the second witness leg: the half-cell forgiveness it carried died
    # with the ring (PB-191 made a miss past half a cell a destination), so "item 1 a miss inside
    # the own cell is forgiven when zoomed" now witnesses the own-cell clause at a deep zoom, and
    # the reach geometry itself stays with pb191_self_order.mjs. Re-anchoring M1/M7/M8 onto the
    # reach computation would be new mutant design (box reach vs distance radius), not anchor
    # cleanup — left for a future card if the PM wants reach-geometry mutant coverage.
    # PB-846 (Show Destinations rides the Paths layer) gated the pending call behind
    # `opts.showPaths || opts.showDestinations` and gave it theme.routeInk, so the unconditional
    # `const pending = paintPendingOrders(ctx, room, view, opts);` no longer exists. The mutation
    # is unchanged: the pending path is not drawn and both e2e pins must go red.
    ("M2 item2 pending path painted", "web/public/render.mjs",
     [("  const pending = (opts.showPaths || opts.showDestinations)\n"
       "    ? paintPendingOrders(ctx, room, view, { ...opts, ink: theme.routeInk }) : 0;",
       "  const pending = 0;")],
     ["item 2 the pending path is drawn at the world fit", "item 2 the pending path is drawn when zoomed"]),
    # PB-926 batch 7: re-anchored — the groups line gained the PB-394 drawnPieces(scan, own)
    # gate and the mark call carries the T-019 theme ink, so the old literals are gone. The paint
    # ORDER is the T-030 AC8 fix itself (31707ee, "the mark paints last") and is unchanged; the
    # mutation still moves the mark back to right after the pieces, so the capital marker and the
    # city labels paint over it — the exact order shipped at e9a8bfa (measured: top edge 10%).
    ("M3 item3 mark above capital marker and labels", "web/public/render.mjs",
     [("  const groups = paintPieces(ctx, drawnPieces(room && room.pieces, opts.scan, opts.own), view, opts);\n"
       "  const pieces = Array.isArray(room && room.pieces) ? room.pieces.length : 0;",
       "  const groups = paintPieces(ctx, drawnPieces(room && room.pieces, opts.scan, opts.own), view, opts);\n"
       "  const selection = paintSelectionMark(ctx, groups, view, { ...opts, ink: theme.selectionInk });\n"
       "  const pieces = Array.isArray(room && room.pieces) ? room.pieces.length : 0;"),
      ("  const selection = paintSelectionMark(ctx, groups, view, { ...opts, ink: theme.selectionInk });\n"
       "  layers.push(\"selection\");",
       "  layers.push(\"selection\");")],
     ["item 3 the ring is drawn above the capital marker"]),
    # PB-926 batch 7: re-anchored — the PB-224 satellite view added satelliteNote to the chain.
    # The mutation is unchanged: the political tally and the escort line outrank the selection
    # again, and the note stops naming the selection in the political view.
    ("M4 item4 note keeps naming selection", "web/public/app.js",
     [("boardNote.textContent = previewLine(preview) || selectionLine || satelliteNote || politicalNote || escortNote ||",
       "boardNote.textContent = politicalNote || escortNote || previewLine(preview) || selectionLine || satelliteNote ||")],
     ["item 4 the note names the selection in the political view"]),
    # PB-926 batch 7: re-anchored — PB-324 folded the suffix into clearSelectionSuffix() (one
    # producer for the words and the act), so the inline ternary is gone. The mutation is
    # unchanged: the accepted ack no longer says the selection it cleared. The clearing itself
    # still happens, so only the words pin can go red.
    ("M5 item5 ack says the selection cleared", "web/public/app.js",
     [("      say(ackText(message) + clearSelectionSuffix());",
       "      clearSelectionSuffix();\n      say(ackText(message));")],
     ["item 5 an accepted order says the selection it cleared"]),
    # M6 owns AC1 itself: Escape clears the selection but also walks the selected piece one cell,
    # so an `ordered` frame comes back and its ack repaints the "Selection cleared." toast. This is
    # the shape of the defect the PM hit at e9a8bfa, and the only mutant that can bite the two
    # AC1 rule pins (M1 makes the click an order; M6 makes the Escape an order).
    ("M6 item1 escape is an order", "web/public/app.js",
     [("  if (event.key === \"Escape\" && selected) {\n    clearCommand();\n    say(\"Selection cleared.\");",
       "  if (event.key === \"Escape\" && selected) {\n"
       "    const escapeOrder = orderMessage(selected, { x: selected.x + 1, y: selected.y });\n"
       "    if (escapeOrder) sendOrder(escapeOrder);\n    clearCommand();\n    say(\"Selection cleared.\");")],
     ["item 1 a badge click immediately followed by Escape",
      "item 1 the clear still reads as a clear a second later",
      "item 1 Escape clears the selection with no order on the wire"]),
    # M7 (reserved radius shrunk to 1px) removed dead-by-design — see the M1/M7/M8 note at the top
    # of MUTANTS. Its witness pins ("badge click immediately followed by Escape", "half-cell miss
    # on the badge is forgiven") are owned now by pb191_self_order.mjs and selection_hit.mjs.
    # M8 (radius cap too close to the cell boundary) removed dead-by-design — same note. Its
    # witness pin ("item 1 at the fit a 4 px miss is a one-cell move") is owned now by the live
    # e2e leg and pb146_ring.mjs.
]

NODE_PIN = """
import("./web/test/nodes/selection_hit.mjs").then((m) => {
  const errs = [];
  try { m.run({ fail: (s) => { errs.push(s); } }); } catch (e) { errs.push(String(e)); }
  if (errs.length) { console.log("NODE_PIN_FAIL " + errs[0]); process.exit(1); }
  console.log("NODE_PIN_OK");
});
"""



def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def split_legacy(argv):
    """Pull this battery's own flags (--url/--shots/--tree, = and space forms) out of argv;
    everything else goes to the house contract parser."""
    url = shots = tree = None
    rest = []
    i = 0
    while i < len(argv):
        a = argv[i]
        hit = None
        for key in ("url", "shots", "tree"):
            flag = "--" + key
            if a == flag and i + 1 < len(argv) and not argv[i + 1].startswith("--"):
                hit = (key, argv[i + 1], 2)
                break
            if a.startswith(flag + "=") and len(a) > len(flag) + 1:
                hit = (key, a[len(flag) + 1:], 1)
                break
        if hit:
            key, value, step = hit
            if key == "url":
                url = value
            elif key == "shots":
                shots = value
            else:
                tree = value
            i += step
        else:
            rest.append(a)
            i += 1
    return url, shots, tree, rest


def run(url, tree, shots):
    """One e2e pass. Returns (rows, summary, timed_out); a timeout is graded, not raised."""
    try:
        p = subprocess.run(["node", "tests/e2e/t030-ac8-fix.mjs", f"--url={url}", f"--out={shots}"],
                           cwd=tree, capture_output=True, text=True, timeout=E2E_TIMEOUT)
    except subprocess.TimeoutExpired:
        return {}, "T030_AC8_E2E_TIMEOUT after %d s" % E2E_TIMEOUT, True
    out = p.stdout + p.stderr
    rows = {}
    for line in out.splitlines():
        m = re.match(r"^(PASS|FAIL) (.+?) ::", line)
        if m:
            rows[m.group(2).strip()] = m.group(1)
    tail = [l for l in out.splitlines() if l.startswith("t030 ac8 fix summary")]
    return rows, (tail[-1] if tail else out[-300:]), False


def run_node(tree):
    """The whole-pixel rounding invariant, straight through clickIntent at fixed fractional scales.
    Its verdict does not depend on the camera's sub-pixel phase, which is why it owns M8."""
    try:
        p = subprocess.run(["node", "-e", NODE_PIN], cwd=tree, capture_output=True, text=True, timeout=NODE_TIMEOUT)
    except subprocess.TimeoutExpired:
        return 124, "T030_AC8_NODE_TIMEOUT after %d s" % NODE_TIMEOUT
    out = (p.stdout + p.stderr).strip()
    return p.returncode, out


def start_server(tree):
    """PB-1072: the battery's own server when --url is not given. The server reads web/public
    from disk per request, so in-place mutations are served without a restart. Returns
    (server, data_dir, url, up)."""
    port = free_port()
    data = tempfile.mkdtemp(prefix="t030-ac8-mut-", dir=os.environ.get("TMPDIR", "/tmp"))
    env = dict(os.environ)
    env.setdefault("OPENCHQ_DATA", "/mnt/nas/projects/Command HQ/modern/extracted")
    env.update({
        "OPENCHQ_WEB_HOST": "127.0.0.1",
        "OPENCHQ_WEB_PORT": str(port),
        "OPENCHQ_WEB_DATA": data,
        "OPENCHQ_TEST_TOKEN": "***",
    })
    log = open(os.path.join(data, "server.log"), "w", encoding="utf-8")
    server = subprocess.Popen(["node", "web/server/main.mjs"], cwd=str(tree), env=env,
                              stdout=log, stderr=subprocess.STDOUT)
    url = "http://127.0.0.1:%d" % port
    end = time.time() + 60
    up = False
    while time.time() < end:
        try:
            urllib.request.urlopen(url + "/api/version", timeout=2)
            up = True
            break
        except Exception:  # noqa: BLE001
            time.sleep(0.25)
    if not up:
        server.terminate()
        log.close()
    return server, data, url, up, log


def main():
    started = time.time()
    url, shots, tree_arg, rest = split_legacy(sys.argv[1:])
    WT, LOG = battery("t030_ac8_fix_mutants", argv=rest, env_prefix="T030_AC8")
    if tree_arg:
        # legacy alias: must name the same tree the contract resolved
        if pathlib.Path(tree_arg).resolve() != WT:
            sys.stderr.write("FAIL t030_ac8_fix_mutants :: bad invocation: --tree %s != worktree %s\n"
                             % (tree_arg, WT))
            _usage("t030_ac8_fix_mutants")
            sys.exit(64)
    shots = shots or "/mnt/nas/projects/OpenCHQ/local/t030-fix-mutants"
    tree = WT

    server = data = None
    own_server = url is None
    if own_server:
        server, data, url, up, log = start_server(tree)
        if not up:
            print("ABORT: the battery's own server never answered on %s" % url)
            return 2
    try:
        control, summary, timed_out = run(url, tree, os.path.join(shots, "control"))
        if timed_out:
            print("ABORT: the control e2e timed out (%s); nothing below would mean anything" % summary)
            return 2
        fails = [k for k, v in control.items() if v == "FAIL"]
        rc, node_out = run_node(tree)
        print(f"CONTROL {summary} fails={fails} | node pin rc={rc} {node_out.splitlines()[0] if node_out else ''}")
        if fails or rc != 0:
            print("ABORT: control is not GREEN on the fix tree")
            return 2

        bad = 0
        for entry in MUTANTS:
            name, rel, edits, pins = entry[:4]
            needs_node = len(entry) > 4 and entry[4]
            path = tree / rel
            original = path.read_text()
            src = original
            ok = True
            for old, new in edits:
                if src.count(old) != 1:
                    print(f"{name}: ABORT anchor count={src.count(old)} :: {old[:60]!r}")
                    ok = False
                    break
                src = src.replace(old, new)
            if not ok:
                bad += 1
                continue
            path.write_text(src)
            try:
                rows, summary, timed_out = run(url, tree, os.path.join(shots, name.split()[0]))
                node_rc, node_msg = run_node(tree) if needs_node else (None, "")
            finally:
                path.write_text(original)
            if timed_out:
                print(f"{name}: FAIL(e2e timed out: {summary})")
                bad += 1
                continue
            reds = [k for k, v in rows.items() if v == "FAIL"]
            missed = [p for p in pins if not any(k.startswith(p) and v == "FAIL" for k, v in rows.items())]
            node_bad = needs_node and node_rc == 0
            verdict = "RED-AS-EXPECTED" if not missed and not node_bad else "SURVIVED"
            print(f"{name}: {verdict} | {summary}")
            print(f"   red: {reds}")
            if needs_node:
                print(f"   node pin rc={node_rc}: {node_msg.splitlines()[0] if node_msg else ''}")
                if node_bad:
                    print("   MISSED: the node rounding pin stayed green under the mutant")
                    bad += 1
            if missed:
                print(f"   MISSED: {missed}")
                bad += 1
            print(f"   file restored identical: {path.read_text() == original}")
        print("T030_AC8_WALL seconds=%.1f" % (time.time() - started))
        print("MUTANTS_OK" if bad == 0 else f"MUTANTS_FAIL {bad}")
        return 0 if bad == 0 else 1
    finally:
        if own_server and server is not None:
            server.terminate()
            try:
                server.wait(timeout=15)
            except subprocess.TimeoutExpired:
                server.kill()
            log.close()
        if data:
            subprocess.run(["rm", "-rf", data])


if __name__ == "__main__":
    sys.exit(main())