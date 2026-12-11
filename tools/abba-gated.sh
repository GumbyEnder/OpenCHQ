#!/usr/bin/env bash
# PB-712 window, ORDER-BALANCED (A B B A) and INTERFERENCE-GATED.
# PB-729: the gate's reference is the WINDOW, not the first arm. Read "The gate" below.
#
# Why the gate: this host has 16 P-core threads (CPUs 0-15, two threads on cores 0-7) and 16
# E-cores (CPUs 16-31, one thread each, 4.3 GHz). Other agents' suites share it. An arm taken
# while a neighbour owns the core reads up to +60% on the tick with nothing changed (measured on
# one pinned core, tree untouched: tick 12.41, then 15.83, then 12.42). An arm taken on an E-core
# reads ~6.1x on the load headroom for the same tree. The AC asks for a QUIET window, so an arm
# is admitted only when its calibration is inside the gate.
#
# The gate (PB-729). A fixed CPU-work loop, pinned and timed, immediately BEFORE and AFTER each
# arm; the arm's calibration is the WORSE of the two. An arm is refused when
#
#     calib > 1.10 * min(REF, MEDIAN)
#
# where REF is the median of a calibration sweep taken at the top of the window (CALIB_SWEEP
# probes, default 7) and MEDIAN is the median of the arm calibrations taken so far, the arm
# itself included. The FIRST arm is gated like every other arm: it is not the reference.
#
#   * Seeding the bar from the first arm alone (the PB-712 harness) let a slow first arm set it:
#     a 239.2 ms first probe made the bar 263 ms and admitted itself, and a whole window on a
#     slow core class read as "quiet" because every arm agreed with the slow first one.
#   * The sweep REF is fixed before any arm runs, so a slow window cannot widen its own bar; the
#     running MEDIAN keeps the bar honest if the host drifts mid-window. Taking the min of the
#     two can only make the gate stricter, never looser.
#   * A pair with any refused arm is re-taken whole (ABBA order preserved, up to 3 attempts) and
#     counted as discarded, so the window cannot be read as "keep re-running until the wanted side
#     passes". If the FINAL window still carries a refused arm the harness prints WINDOW_RED and
#     exits 1: that window may not be quoted.
#
#   bash abba-gated.sh [pairs] [cpus] [gate_pct]     default: 4 pairs, cpu 3, 10%
#   SELF_TEST=1 bash abba-gated.sh                   gate self-test, no arms, no product code
#
# Output: $OUT/window.csv (one row per arm, `admitted` recomputed over the final window).
set -u
PAIRS="${1:-4}"
CPUS="${2:-3}"
GATE_PCT="${3:-10}"
SWEEP="${CALIB_SWEEP:-7}"
A="${A_DIR:-/home/gumbyender/agents/game/wt-pb712-base}"
B="${B_DIR:-/home/gumbyender/agents/game/wt-pb712-perf}"
OUT="${OUT_DIR:-/mnt/nas/host-ops/openchq/pb729/abba-gated-$(date +%Y%m%dT%H%M%S)}"
HDR="pair,arm,side,roundMs,tickMs,roundHeadroom,tickHeadroom,fullSnapshotMs,sites,load1,calibMs,admitted,busy,iowait"

read_cpu() { awk '/^cpu /{idle=$5; iow=$6; total=0; for(i=2;i<=NF;i++) total+=$i; print total, idle, iow}' /proc/stat; }
gov() { cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null || echo unknown; }

# A fixed amount of CPU work, timed. Same binary, same affinity, same JIT: the only variable is
# whether the core was ours for the ~150 ms it ran.
calib() {
  taskset -c "$CPUS" node -e '
    const N = 2e7; let x = 0.5;
    const t = process.hrtime.bigint();
    for (let i = 0; i < N; i++) x += Math.sqrt(x + 1) * 0.999;
    console.log((Number(process.hrtime.bigint() - t) / 1e6).toFixed(1));
  ' 2>/dev/null
}

median_stdin() {
  python3 -c 'import sys,statistics
v=[float(x) for x in sys.stdin if x.strip()]
print("%.1f" % statistics.median(v) if v else "nan")'
}

# decide <csv> <ref_ms>  -> rewrites the `admitted` column over that csv, prints:
#   "<median> <ref> <refused> <limit>"
decide() {
  python3 - "$1" "$2" "$GATE_PCT" <<'PY'
import csv, statistics, sys
path, ref, pct = sys.argv[1], float(sys.argv[2]), float(sys.argv[3])
rows = list(csv.DictReader(open(path)))
cal = []
for r in rows:
    try: cal.append(float(r["calibMs"]))
    except (TypeError, ValueError): pass
med = statistics.median(cal) if cal else float("nan")
limit = min(ref, med) * (1 + pct / 100.0)
refused = 0
for r in rows:
    try: ok = float(r["calibMs"]) <= limit
    except (TypeError, ValueError): ok = False
    r["admitted"] = "1" if ok else "0"
    if not ok:
        refused += 1
    # name the rule that refused it, so a reader never has to re-derive it
    try:
        c = float(r["calibMs"])
        r["admitted"] = "1" if ok else ("0-over-ref" if c > ref * (1 + pct / 100.0) and ref <= med
                                       else "0-over-median")
    except (TypeError, ValueError):
        r["admitted"] = "0-nan"
fields = list(rows[0].keys()) if rows else []
with open(path, "w", newline="") as f:
    w = csv.DictWriter(f, fieldnames=fields)
    w.writeheader()
    w.writerows(rows)
print("%.1f %.1f %d %.1f" % (med, ref, refused, limit))
PY
}

refused_rows() { awk -F, 'NR>1 && $12 != "1" {n++} END {print n+0}' "$1"; }
admitted_word() { awk -F, 'NR>1 {printf "%s%s", (NR>2?",":""), ($12=="1"?"A":"R")}' "$1"; }

sweep_ref() {
  local n="${SWEEP}" i vals
  vals=""
  for i in $(seq 1 "$n"); do vals="$vals$(calib)"$'\n'; done
  printf '%s' "$vals" | median_stdin
}

# one <side> <dir> <pair>  -> appends one csv row (admitted left blank; decide fills it)
one() {
  local side="$1" dir="$2" pair="$3" pre post worst ok t0 i0 w0 t1 i1 w1 dt busy iow line rnd
  pre=$(calib)
  ARM=$((ARM + 1))
  sync; sleep 2
  read -r t0 i0 w0 < <(read_cpu)
  ( cd "$dir" && taskset -c "$CPUS" node tools/bench-rooms.mjs 1000 8 > "$OUT/arm-$ARM-$side.log" 2>&1 )
  read -r t1 i1 w1 < <(read_cpu)
  post=$(calib)
  dt=$((t1 - t0))
  busy=$(awk -v dt="$dt" -v di=$((i1-i0)) -v dw=$((w1-w0)) 'BEGIN{printf "%.3f", 1-(di+dw)/dt}')
  iow=$(awk -v dt="$dt" -v dw=$((w1-w0)) 'BEGIN{printf "%.3f", dw/dt}')
  worst=$(awk -v a="$pre" -v b="$post" 'BEGIN{print (a>b)?a:b}')
  line=$(grep -o 'BENCH_JSON .*' "$OUT/arm-$ARM-$side.log" | sed 's/^BENCH_JSON //')
  if [ -z "$line" ]; then
    echo "$pair,$ARM,$side,nan,nan,nan,nan,nan,nan,nan,$worst,,$busy,$iow" >> "$ROWSFILE"
    return
  fi
  rnd=$(echo "$line" | python3 -c "
import json,sys
r=json.load(sys.stdin)
print('%s,%s,%s,%s,%s,%s,%s' % (r['roundMs'],r['tickMs'],r['roundHeadroom'],r['tickHeadroom'],r['fullSnapshotMs'],r['sites'],open('/proc/loadavg').read().split()[0]))
")
  echo "$pair,$ARM,$side,$rnd,$worst,,$busy,$iow" >> "$ROWSFILE"
}

print_stats() {
  python3 - "$1" <<'PY'
import csv, statistics, sys
rows = list(csv.DictReader(open(sys.argv[1])))
def num(x):
    try: return float(x)
    except (TypeError, ValueError): return None
for label, sel in (("admitted", lambda r: r["admitted"] == "1" and num(r["roundMs"]) is not None),
                   ("all",      lambda r: num(r["roundMs"]) is not None)):
    for side in ("A", "B"):
        xs = [num(r["roundMs"]) for r in rows if sel(r) and r["side"] == side]
        ts = [num(r["tickMs"]) for r in rows if sel(r) and r["side"] == side]
        if xs:
            print(f"{label:9s} {side} (n={len(xs)}): round median {statistics.median(xs):.3f} "
                  f"slowest {max(xs):.3f} fastest {min(xs):.3f} | tick median {statistics.median(ts):.3f}")
PY
}

# ---------------------------------------------------------------------------------------------
# Self-test: drives decide() on fixture windows. No nodes, no arms, no product code.
# ---------------------------------------------------------------------------------------------
self_test() {
  local tmp rc=0
  tmp=$(mktemp -d)
  printf '%s\n' "$HDR" > "$tmp/base.csv"

  fixture() { # <file> <calib1> <calib2> <calib3> <calib4>
    printf '%s\n' "$HDR" > "$1"
    local i=0 c
    for c in "$2" "$3" "$4" "$5"; do
      i=$((i + 1))
      echo "1,$i,$([ $((i % 2)) -eq 1 ] && echo A || echo B),10,10,10,10,10,84,1.00,$c,,0.08,0.12" >> "$1"
    done
  }
  word() { awk -F, 'NR>1 {printf "%s", ($12=="1"?"A":"R")}' "$1"; }

  # 1. SLOW FIRST ARM. The old harness seeded its bar from this arm (240 -> bar 264) and admitted
  #    it; the window median is ~179.8, so 240 is 33% over and must be refused.
  fixture "$tmp/f1.csv" 240.0 180.2 179.4 178.1
  out=$(decide "$tmp/f1.csv" 179.0)
  got=$(word "$tmp/f1.csv")
  if [ "$got" = "RAAA" ]; then echo "SELF_TEST PASS slow-first-arm: first arm refused, in-family arms admitted ($got, $out)"
  else echo "SELF_TEST FAIL slow-first-arm: expected RAAA, got $got ($out)"; rc=1; fi
  oldbar=$(awk 'BEGIN{printf "%.1f", 240.0*1.10}')
  if awk 'BEGIN{exit !(240.0 <= 240.0*1.10)}'; then
    echo "SELF_TEST PASS old-seeding contrast: a bar seeded from the first arm ($oldbar ms) admits the 240 ms arm; the window bar refuses it"
  else echo "SELF_TEST FAIL old-seeding contrast"; rc=1; fi

  # 2. An in-family window is still admitted: the gate must not refuse ordinary noise.
  fixture "$tmp/f2.csv" 181.0 180.2 182.4 179.4
  out=$(decide "$tmp/f2.csv" 179.0)
  got=$(word "$tmp/f2.csv")
  if [ "$got" = "AAAA" ]; then echo "SELF_TEST PASS in-family window: all four admitted ($got, $out)"
  else echo "SELF_TEST FAIL in-family window: expected AAAA, got $got ($out)"; rc=1; fi

  # 3. A UNIFORMLY SLOW window (the T191002 shape): every arm agrees with every other at ~240 ms
  #    while the fixed sweep says the core is a 179 ms core. The old rule admitted all of it
  #    (BEST_CALIB = 230.7 from arm 1); every arm must be refused now.
  fixture "$tmp/f3.csv" 230.7 230.1 230.0 230.1
  out=$(decide "$tmp/f3.csv" 179.0)
  got=$(word "$tmp/f3.csv")
  if [ "$got" = "RRRR" ]; then echo "SELF_TEST PASS slow-window: all four refused against the sweep reference ($got, $out)"
  else echo "SELF_TEST FAIL slow-window: expected RRRR, got $got ($out)"; rc=1; fi

  # 4. A fast first arm must not raise the bar against the others (the gate is one-sided):
  #    160 and 178 are both inside 1.10 * 179.
  fixture "$tmp/f4.csv" 160.0 178.0 179.0 180.0
  out=$(decide "$tmp/f4.csv" 179.0)
  got=$(word "$tmp/f4.csv")
  if [ "$got" = "AAAA" ]; then echo "SELF_TEST PASS fast-first-arm: no over-refusal ($got, $out)"
  else echo "SELF_TEST FAIL fast-first-arm: expected AAAA, got $got ($out)"; rc=1; fi

  echo "SELF_TEST $( [ "$rc" -eq 0 ] && echo PASS || echo FAIL )"
  [ "${KEEP_FIXTURES:-0}" = "1" ] && echo "fixtures kept at $tmp" || rm -rf "$tmp"
  return "$rc"
}

if [ "${SELF_TEST:-0}" = "1" ]; then
  self_test
  exit $?
fi

mkdir -p "$OUT"
export OPENCHQ_DATA="/mnt/nas/Projects/Command HQ/modern/extracted"
REF=$(sweep_ref)
echo "calibration sweep: ${SWEEP} probes on cpu ${CPUS}, governor $(gov) -> REF ${REF} ms (median)"
echo "gate: arm calib (max of pre/post) <= ${GATE_PCT}% over min(REF, window median); first arm included"

echo "$HDR" > "$OUT/window.csv"
ROWSFILE="$OUT/pair.tmp"
ARM=0
discarded=0
for p in $(seq 1 "$PAIRS"); do
  rej=1
  for attempt in 1 2 3; do
    : > "$ROWSFILE"
    one A "$A" "$p"
    one B "$B" "$p"
    one B "$B" "$p"
    one A "$A" "$p"
    cat "$OUT/window.csv" "$ROWSFILE" > "$OUT/pair.all"
    out=$(decide "$OUT/pair.all" "$REF")
    rej=$(refused_rows "$OUT/pair.all")
    if [ "$rej" -eq 0 ]; then
      cp "$OUT/pair.all" "$OUT/window.csv"
      break
    fi
  done
  # a pair that exhausted its attempts keeps its last rows (carrying refused marks) so the
  # final WINDOW_RED is visible, and is counted as discarded.
  if [ "$rej" -ne 0 ]; then
    discarded=$((discarded + 1))
    cp "$OUT/pair.all" "$OUT/window.csv"
  fi
  echo "pair $p: attempt $attempt, refused $rej, calib median/ref/limit $out"
done

out=$(decide "$OUT/window.csv" "$REF")
final_rej=$(refused_rows "$OUT/window.csv")
echo "pairs taken: $PAIRS, pairs with at least one gated-out arm: $discarded, REF ${REF} ms, ${GATE_PCT}% gate"
echo "final window: calib median/ref/limit $out, refused rows $final_rej"
echo "OUT=$OUT"
print_stats "$OUT/window.csv"
if [ "$final_rej" -ne 0 ]; then
  echo "WINDOW_RED: $final_rej arm(s) outside the gate in the final window - this window may not be quoted"
  exit 1
fi
echo "WINDOW_GREEN"
