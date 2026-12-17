// PB-823: the load gate is RELATIVE to a base sha measured on the same bench cores in one sitting.
//
// Why this replaces the absolute verdict (PM ruling, room 16806): the 10x number is our own
// engineering target, not a rule recovered from the original game, and this box's honest samples sit
// at 9.1-10.2x - so a floor at 10x grades the host's mood, not the tree. Measured evidence on the
// card: FOUR different shas (8ba70dc, 5755830, 0236850, 352a3e5) read 12 RED rows out of 12 samples
// in one window, with no sha separable from another. A gate that cannot tell any tree apart from any
// other tree is not a gate; it is a coin that always lands red.
//
// So the rule is one sitting, alternating: base sample, tip sample, base, tip ... on ONE bench pair
// (the pair the load leg itself picked, printed in its log), N=5 per sha. The gate fails when the
// tip's MEDIAN tick or round headroom is below 0.90x the base's median. The absolute 10x stays in the
// output as a WARN line, with host busy, iowait and load1 beside it, and it never fails the suite on
// its own.
//
// The margin is a calibration, not a knob: it sits below the spread base-vs-base shows on this host
// (the card's 20-sample calibration reads base/tip at 0.97-1.03x on both metrics) and far above the
// ~0.5x a doubled tick cost measures. Below the margin the tree is slower than the tree it replaces;
// above it, the difference is inside what two runs of the SAME tree show each other.
//
// This module is the only place that DECIDES either number: median, margin, sample floor and the
// verdict. load_test.mjs calls it, and web/test/nodes/pb823_relative_gate.mjs grades it, so the bench
// script and the node cannot drift apart.

import { readFileSync, statSync } from "node:fs";

// Tip median / base median must be at least this, on BOTH the tick arm and the round arm.
export const RELATIVE_MARGIN = 0.9;
// The margin describes medians of this many samples. Fewer than this on either side is not a gate
// run: it is refused by name rather than graded on a coin flip.
export const MIN_SAMPLES = 5;
// PB-823 gate condition (PM, room 16820): a base file is only a base if it came from the SAME
// sitting as the tip it is graded against. The host's own mood moves 9.1-10.2x between windows, so a
// base measured hours earlier grades two different machines and calls the difference a regression.
// Past this age the door REFUSES by name; the operator re-benchmarks the base instead of reusing it.
export const MAX_BASE_AGE_HOURS = 2;
// Both arms are graded, and both must clear the margin.
export const METRICS = ["tick", "round"];

// Median of the readings, ignoring anything that is not a finite number. Null when there is nothing
// to take a median OF - never 0, because 0 would read as an infinite regression.
export function median(values) {
  const list = (Array.isArray(values) ? values : [])
    .map(Number)
    .filter((value) => Number.isFinite(value))
    .sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
}

// One side of the sitting: { sha, pair, tick: [...], round: [...] } -> its counts and medians.
export function sideReadings(side, fallbackSha = "unread") {
  const tick = Array.isArray(side && side.tick) ? side.tick.map(Number).filter(Number.isFinite) : [];
  const round = Array.isArray(side && side.round) ? side.round.map(Number).filter(Number.isFinite) : [];
  return {
    sha: (side && side.sha) || fallbackSha,
    pair: (side && side.pair) || null,
    tick,
    round,
    n: { tick: tick.length, round: round.length },
    median: { tick: median(tick), round: median(round) },
  };
}

const x = (value) => (Number.isFinite(value) ? (Math.round(value * 1000) / 1000) + "x" : "unknown");
const ratioText = (value) => (Number.isFinite(value) ? (Math.round(value * 1000) / 1000) + "x" : "unknown");

// PB-835: what the bench threw away, in the shape the verdict names. Accepts the sitting's own
// `skipped` list (objects with side/reason, or plain strings), or a bare count when the bench only
// kept a number - a count with no reason is still named as an unnamed skip, never dropped.
function normalizeSkipped(value) {
  const list = Array.isArray(value) ? value : (Number.isFinite(Number(value)) && Number(value) > 0 ? [Number(value)] : []);
  return list.map((row) => {
    if (row && typeof row === "object") {
      return { side: String(row.side || "side?"), reason: String(row.reason || row.why || "no reason given") };
    }
    if (typeof row === "number") return { side: "unknown", reason: row + " sample(s), no reason given" };
    return { side: "unknown", reason: String(row) };
  });
}

// The verdict. `base` and `tip` are the two sides of one sitting; `options.margin` exists so a pin can
// drive the edge, and defaults to the calibrated number.
//
// Fails, in the order they are worth reading:
//   - a pair mismatch between the two sides: the sitting is refused whole, before any sample
//     arithmetic, because a tip on pair 0,1 against a base on pair 2,3 measures a machine change
//     and not a code change (PB-838);
//   - a missing/under-sampled side: the margin describes medians of MIN_SAMPLES, so a 2-sample side is
//     refused as under-sampled, not graded on two numbers that the same tree would not repeat;
//   - a metric whose tip median is below margin x base median.
// Everything else passes, and the line names both medians, both ratios and both counts, so a reader
// never has to trust a bare PASS.
export function relativeVerdict(base, tip, options = {}) {
  const margin = Number.isFinite(Number(options.margin)) && Number(options.margin) > 0
    ? Number(options.margin)
    : RELATIVE_MARGIN;
  const need = Number.isFinite(Number(options.minSamples)) && Number(options.minSamples) > 0
    ? Math.floor(Number(options.minSamples))
    : MIN_SAMPLES;
  // A suite run measures its own tip side shorter than the gate bench does (best-of-2 by default), so
  // the tip floor can be named separately; the base side always needs the gate's N.
  const needTip = Number.isFinite(Number(options.minTip)) && Number(options.minTip) > 0
    ? Math.floor(Number(options.minTip))
    : need;
  const b = sideReadings(base, "base");
  const t = sideReadings(tip, "tip");
  const pair = t.pair || b.pair || "unread";
  // PB-835: a sample that was thrown away is part of the verdict. "n tip 4/base 5" is honest about the
  // count but silent about WHY the fifth is missing, and the reader cannot tell a bench that dropped a
  // busy sample from one that never took it. A skip is either retaken (and then it is a kept sample
  // like any other) or named here; `sitting.skipped` / `options.skipped` carries what the bench threw
  // away, and the line says so per side with the reason the bench gave.
  const skipped = normalizeSkipped(options.skipped);
  const skippedText = skipped.length
    ? `, skipped ${skipped.length} named: ${skipped.map((row) => row.side + " " + row.reason).join(" | ")}`
    : "";
  const fails = [];
  const rows = [];

  // PB-838: the pair guard. A relative gate compares CODE, so both sides of one sitting must have
  // been measured on ONE bench pair. A tip measured on pair 0,1 against a base measured on pair 2,3
  // is a machine change wearing a code change's clothes - the same shape as the freshness door, on
  // the bench axis: refuse BY NAME, printing both pairs and both shas, instead of grading the delta
  // and falling back to t.pair || b.pair as if one pair had carried both sides. A pair is a set of
  // cores, so "3,2" and "2,3" are one pair and never a mismatch. A side that never wrote a pair is
  // the "unread" fallback, not a mismatch: the guard fires only when BOTH sides name a pair.
  const pairSet = (value) =>
    String(value).split(",").map((core) => core.trim()).filter(Boolean).sort().join(",");
  const pairMismatch = b.pair !== null && t.pair !== null && pairSet(b.pair) !== pairSet(t.pair);
  if (pairMismatch) {
    const fail =
      `bench pair mismatch: base ${b.sha} measured on pair ${b.pair}, tip ${t.sha} measured on pair ${t.pair} - ` +
      `one sitting must be measured on ONE bench pair, so this delta is a machine change and not a code change; ` +
      `re-bench both sides on one pair`;
    // Refuse the whole sitting here and now: every sample below compares two different benches, so
    // a margin table over them would be noise next to the one thing worth reading - the refusal.
    const line =
      `relative gate FAIL: tip ${t.sha} vs base ${b.sha} on bench pair ${t.pair} != ${b.pair} - ${fail}`;
    return { ok: false, margin, minSamples: need, pair, skipped, base: b, tip: t, rows: [], fails: [fail], line };
  }

  for (const metric of METRICS) {
    if (b.n[metric] < need) {
      fails.push(`base ${b.sha} has ${b.n[metric]} ${metric} samples, not the ${need} the ${margin}x margin is calibrated on`);
    }
    if (t.n[metric] < needTip) {
      fails.push(`tip ${t.sha} has ${t.n[metric]} ${metric} samples, not the ${needTip} the ${margin}x margin is calibrated on`);
    }
    const ratio = b.median[metric] !== null && t.median[metric] !== null && b.median[metric] > 0
      ? t.median[metric] / b.median[metric]
      : null;
    const pass = Number.isFinite(ratio) ? ratio >= margin : null;
    rows.push({ metric, base: b.median[metric], tip: t.median[metric], ratio, pass });
    if (pass === null) {
      fails.push(`${metric} arm unreadable: base median ${x(b.median[metric])}, tip median ${x(t.median[metric])}`);
    } else if (!pass) {
      fails.push(
        `${metric} ${x(t.median[metric])} / base ${x(b.median[metric])} = ${ratioText(ratio)} is below the ` +
        `${margin}x margin`
      );
    }
  }

  const table = `${rows.map((row) => row.metric + " " + x(row.tip) + "/" + x(row.base) + " = " + ratioText(row.ratio)).join("; ")}`;
  const nText = `n tip ${t.n.tick}/base ${b.n.tick}`;
  const ok = fails.length === 0;
  const line = ok
    ? `relative gate PASS: tip ${t.sha} vs base ${b.sha} on bench pair ${pair} - ${table} (margin ${margin}x, ` +
      `${nText}, median of each side's own samples in one sitting${skippedText})`
    : `relative gate FAIL: tip ${t.sha} vs base ${b.sha} on bench pair ${pair} - ${fails.join("; ")} ` +
      `(${table}; ${nText}; margin ${margin}x${skippedText})`;

  return { ok, margin, minSamples: need, pair, skipped, base: b, tip: t, rows, fails, line };
}

// The sitting file the bench script writes, in the shape relativeVerdict takes:
//   { margin?, pair, base: { sha, tick: [...], round: [...] }, tip: { sha, tick: [...], round: [...] } }
// Returns { sitting } or { error } - a malformed file is named, never silently graded as empty.
export function readSitting(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    return { error: `cannot read ${file}: ${err.message}` };
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { error: `${file} is not JSON: ${err.message}` };
  }
  if (!json || typeof json !== "object" || !json.base || !json.tip) {
    return { error: `${file} has no base/tip sides` };
  }
  return { sitting: json };
}

// The base-only file the suite run is handed: the base's samples from the same sitting, so the node's
// own tip samples can be graded against a median the base actually produced.
//   { sha, pair, tick: [...], round: [...] }
//
// PB-823 gate condition (room 16820): the file must also be FRESH. A base older than
// MAX_BASE_AGE_HOURS is refused with the age and the limit in the message, because grading a tip
// taken now against a base taken hours ago compares two host moods and calls the gap a regression.
// `options.maxAgeHours` / `options.now` exist so a pin can drive the edge without waiting.
export function readBase(file, options = {}) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    return { error: `cannot read ${file}: ${err.message}` };
  }
  const maxAgeHours = Number(options.maxAgeHours) > 0 ? Number(options.maxAgeHours) : MAX_BASE_AGE_HOURS;
  const now = Number.isFinite(Number(options.now)) ? Number(options.now) : Date.now();
  let ageMs;
  try {
    ageMs = now - statSync(file).mtimeMs;
  } catch (err) {
    return { error: `cannot stat ${file} for its age: ${err.message}` };
  }
  if (ageMs > maxAgeHours * 3600 * 1000) {
    const age = Math.round((ageMs / 3600000) * 10) / 10;
    return {
      error: `${file} is ${age} h old, past the ${maxAgeHours} h limit - the base must come from the same ` +
        `sitting as this tip; re-bench the base instead of reusing it`,
    };
  }
  let json;
  try {
    json = JSON.parse(text);
  } catch (err) {
    return { error: `${file} is not JSON: ${err.message}` };
  }
  if (!json || typeof json !== "object" || (!Array.isArray(json.tick) && !Array.isArray(json.round))) {
    return { error: `${file} has no tick/round readings` };
  }
  return { base: json };
}
