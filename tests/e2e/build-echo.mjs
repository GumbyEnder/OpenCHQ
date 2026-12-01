// PB-434: every long-running *-live leg echoes the build it graded, at the start and again at the end.
//
// The defect this closes: seven legs (pb409, 410, 412, 414, 416, 421, t031) printed no /api/version
// line of their own, so the sha a run graded was witnessed only by the window it happened to sit in
// (PB-432 named this in room 11624). A deploy landing mid-run then produces a log that reads like one
// green run over one build when it is two halves of two builds. So each leg now:
//
//   1. prints  BUILD <LEG> start <base> /api/version <short> commit=<sha> source=<source>
//   2. prints  BUILD <LEG> end   <base> /api/version <short> commit=<sha> source=<source>
//   3. if the two commits differ, prints the named error E_BUILD_CHANGED (stderr) and exits non-zero;
//      its rows are still in the evidence file, but the marker is RED, never OK.
//
// The marker is one final line:  <LEG> OK n/m  (n = rows that did not fail, m = rows that carried a
// verdict; a leg's UNPROBED rows are named in its own detail and are not counted in m, because an
// unprobed row is neither a pass nor a red).
//
// Call shape, inside main() once BASE is known and the server answers:
//   START_BUILD = await echoStart(LEG, BASE);
//   ... the leg's work, pushing { ok, label, detail } rows ...
//   const sameBuild = await echoEnd(LEG, BASE, START_BUILD);
//   process.exit(legMarker(LEG, rows, sameBuild));

const TIMEOUT_MS = 10000;

// The reason the last echoEnd refused the run: E_BUILD_CHANGED (two commits) or E_BUILD_UNREADABLE
// (the end read did not answer, which is what a deploy restart looks like from the leg's side). The
// marker carries the same name, so a reader never has to guess which of the two happened.
let lastBuildError = "";

const apiBase = (base) => String(base || "").replace(/\/+$/, "");

export async function readVersion(base) {
  const url = apiBase(base) + "/api/version";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: "application/json" } });
    if (!res.ok) throw new Error("E_VERSION_HTTP " + res.status + " from " + url);
    const body = await res.json().catch(() => null);
    if (!body || typeof body.commit !== "string" || body.commit.length < 7) {
      throw new Error("E_VERSION_SHAPE " + url + " -> " + JSON.stringify(body));
    }
    return {
      commit: body.commit,
      short: typeof body.short === "string" && body.short ? body.short : body.commit.slice(0, 7),
      source: typeof body.source === "string" && body.source ? body.source : "unknown",
    };
  } finally {
    clearTimeout(timer);
  }
}

const describe = (v) => " /api/version " + v.short + " commit=" + v.commit + " source=" + v.source;

export async function echoStart(leg, base) {
  let v;
  try {
    v = await readVersion(base);
  } catch (err) {
    throw new Error("E_VERSION_UNREADABLE " + leg + " start " + String((err && err.message) || err));
  }
  console.log("BUILD " + leg + " start " + apiBase(base) + describe(v));
  return v;
}

export async function echoEnd(leg, base, start) {
  let v;
  try {
    v = await readVersion(base);
  } catch (err) {
    console.error("BUILD_ECHO E_BUILD_UNREADABLE " + leg + " end " + String((err && err.message) || err));
    lastBuildError = "E_BUILD_UNREADABLE";
    return false;
  }
  console.log("BUILD " + leg + " end   " + apiBase(base) + describe(v));
  if (!start || v.commit !== start.commit) {
    console.error("BUILD_ECHO E_BUILD_CHANGED " + leg + " start=" + (start ? start.short : "none")
      + " end=" + v.short + " - the served build moved during this run; no row here is a verdict on one build");
    lastBuildError = "E_BUILD_CHANGED";
    return false;
  }
  lastBuildError = "";
  return true;
}

// The one final marker. `sameBuild === false` reds it even when every row passed: rows measured
// across a deploy are not a verdict on either build.
export function legMarker(leg, rows, sameBuild = true, extra = "") {
  const graded = (rows || []).filter((r) => r && r.ok !== null && r.ok !== undefined);
  const failed = graded.filter((r) => !r.ok).length;
  const passed = graded.length - failed;
  const ok = sameBuild && failed === 0 && graded.length > 0;
  const why = extra || (sameBuild ? "" : (lastBuildError || "E_BUILD_CHANGED"));
  console.log(leg + " " + (ok ? "OK" : "RED") + " " + passed + "/" + graded.length + (why ? " " + why : ""));
  return ok ? 0 : 1;
}
