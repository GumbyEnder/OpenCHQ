// PB-560 (PM 13041): the per-leg build pin.
//
// Every live leg compares CHQ_EXPECT with the commit /api/version returns for the SAME run, and
// fails by name BEFORE it measures anything. Without this a leg told one build grades whatever the
// host happens to serve, and a green line is a claim about a tree nobody ran.
//
//   const expect = String(process.env.CHQ_EXPECT || "").trim();
//   CHQ_EXPECT unset  -> "pin: absent" (a NAMED skip of the pin; the leg still measures)
//   served mismatch   -> PIN_FAIL with both shas, exit 2, before the first check
//   served matches    -> "pin: <sha> (CHQ_EXPECT <value>)" and the leg runs
//
// A prefix match is deliberate: the legs are run with short literals (--expect=74d500b) and
// /api/version returns the full sha. The comparison is still exact about what it means - the served
// commit must START with the literal - and the failure prints both values in full so a gate can see
// the difference instead of trusting a boolean.
export async function pinOrExit(base, env = process.env) {
  const expect = String(env.CHQ_EXPECT || "").trim();
  let served = "";
  try {
    const res = await fetch(String(base).replace(/\/+$/, "") + "/api/version", { cache: "no-store" });
    const body = await res.json();
    served = String((body && body.commit) || "");
  } catch (err) {
    served = "";
    if (expect) {
      console.error("PIN_FAIL no /api/version answer at " + base + " (expect " + expect + "): " +
        (err && err.message ? err.message : err));
      process.exit(2);
    }
  }
  if (!expect) {
    console.log("pin: absent - CHQ_EXPECT is not set, so this leg did not compare the build (served " +
      (served || "unknown") + ")");
    return null;
  }
  if (!served) {
    console.error("PIN_FAIL served: (no commit in /api/version) expect: " + expect + " at " + base);
    process.exit(2);
  }
  if (!served.startsWith(expect)) {
    console.error("PIN_FAIL served: " + served + " expect: " + expect + " at " + base);
    process.exit(2);
  }
  console.log("pin: " + served + " (CHQ_EXPECT " + expect + ")");
  return served;
}
