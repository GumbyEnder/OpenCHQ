// PB-560 (PM 13041): the per-leg build pin.
//
// Every live leg compares CHQ_EXPECT with the commit /api/version returns for the SAME run, and
// fails by name BEFORE it measures anything. Without this a leg told one build grades whatever the
// host happens to serve, and a green line is a claim about a tree nobody ran.
//
//   CHQ_EXPECT unset  -> "pin: absent SKIP <leg>" (a NAMED skip of the pin; the leg still measures)
//   served mismatch   -> "PIN_FAIL <leg> served: <sha> expect: <literal>" exit 2, before the first check
//   served matches    -> "pin: <leg> <sha> (CHQ_EXPECT <literal>)" and the leg runs
//
// Two ways in, one comparison:
//
//   * pinAtStartup(import.meta.url) is the module-head form: it reads the host from CHQ_BASE (the
//     runner) or --url / E2E_URL (a hand run) and CHQ_EXPECT (or the leg's own --expect), so the pin
//     is settled before the leg's own code runs. `import` is hoisted and the top-level await holds
//     the rest of the module until the compare answers.
//   * pinOrExit(base, leg) is for a leg that computes its base in its own body (pb296b starts a
//     server when no host is named), so the pin runs as soon as the base is known and still before
//     the browser, the account or the first check.
//
// A prefix match is deliberate: the legs are run with short literals (--expect=74d500b) and
// /api/version returns the full sha. The comparison is still exact about what it means - the served
// commit must START with the literal - and the failure prints both values in full so a gate can see
// the difference instead of trusting a boolean.
import path from "node:path";
import { fileURLToPath } from "node:url";

export function legName(legUrl) {
  try {
    return path.basename(fileURLToPath(legUrl));
  } catch {
    return String(legUrl || "leg");
  }
}

// The host this leg was told to grade: the runner's CHQ_BASE first (it is the one that read the
// board), then the leg's own --url, then E2E_URL. A leg that names none starts its own server and
// the pin is absent by construction, not by accident.
export function namedBase(argv = process.argv, env = process.env) {
  const fromArg = argv.find((value) => value.startsWith("--url="));
  const raw = String(env.CHQ_BASE || "").trim() || (fromArg ? fromArg.slice("--url=".length) : "") ||
    String(env.E2E_URL || "").trim();
  return raw.replace(/\/+$/, "");
}

export function expectedCommit(argv = process.argv, env = process.env) {
  const fromArg = argv.find((value) => value.startsWith("--expect="));
  return String(env.CHQ_EXPECT || "").trim() || (fromArg ? fromArg.slice("--expect=".length).trim() : "");
}

export async function pinOrExit(base, leg = "leg", argv = process.argv, env = process.env) {
  const expect = expectedCommit(argv, env);
  const where = String(base || "").replace(/\/+$/, "");
  const source = where || (String(env.CHQ_BASE || "").trim() || "no host named");
  let served = "";
  try {
    const res = await fetch(source + "/api/version", { cache: "no-store" });
    const body = await res.json();
    served = String((body && body.commit) || "");
  } catch (err) {
    served = "";
    if (expect) {
      console.error("PIN_FAIL " + leg + " served: (no /api/version answer at " + source + ") expect: " +
        expect + " - " + (err && err.message ? err.message : err));
      process.exit(2);
    }
  }
  if (!expect) {
    console.log("pin: absent SKIP " + leg + " (CHQ_EXPECT unset; served " + (served || "unknown") + ")");
    return null;
  }
  if (!served) {
    console.error("PIN_FAIL " + leg + " served: (no commit in /api/version at " + source + ") expect: " + expect);
    process.exit(2);
  }
  if (!served.startsWith(expect)) {
    console.error("PIN_FAIL " + leg + " served: " + served + " expect: " + expect + " at " + source);
    process.exit(2);
  }
  console.log("pin: " + leg + " " + served + " (CHQ_EXPECT " + expect + ")");
  return served;
}

// The module-head form. Returns the served commit (or null when the pin is absent), so a leg that
// already printed the served sha can keep using it.
export async function pinAtStartup(legUrl) {
  const leg = legName(legUrl);
  const base = namedBase();
  if (!base) {
    console.log("pin: absent SKIP " + leg + " (no host named: this leg starts its own server)");
    return null;
  }
  return pinOrExit(base, leg);
}
