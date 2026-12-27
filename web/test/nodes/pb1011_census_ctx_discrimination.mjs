// PB-1011: the census-ctx discrimination pin. PURE - it declares neither requiresWire nor
// requiresCtx - and it grades the routing contract PB-1007/PB-1008 established for the census
// driver (_only.mjs):
//
//   _only.mjs calling a PURE pin directly hands it the bare {} ctx: no base, no register, no
//   socket, no keys at all. The wire/ctx opt-in is per-pin; it is not a blanket rewrite.
//   The in-suite runner (run.mjs runNodeTests) hands every pin the suite's full makeContext
//   ctx - that is the suite's own contract, and this pin passes on it without asserting shape.
//
//   A pure pin can only reach runWireNodeStandalone when _only.mjs's routing has become
//   BLANKET (every pin to the wire ctx, ignoring requiresWire/requiresCtx) - the PB-1008
//   blast-radius class. The wire ctx itself is a strict superset of {}, so a ctx-only
//   assertion can never redden it (frodo #19785 s5); the detection therefore reads the
//   CALLER off the synchronous stack frame: census-direct shows the _only.mjs top-level
//   await frame, wire-standalone shows "at runWireNodeStandalone (run.mjs:...)", in-suite
//   shows "at runNodeTests (run.mjs:...)". Caller shapes measured at 0ea2de1; evidence
//   host-ops pb1011/stack-probe/. An unrecognised caller with a non-bare ctx reddens arm A
//   - a harness refactor bounces loudly instead of silently passing.
//
// Arms (the battery grades the exact set, joined with " | "):
//   A  census-direct call: the ctx must be bare {} - no base/register/socket, no keys
//   B  the pin was called via runWireNodeStandalone without declaring requiresWire
//      (blanket delegation - this pin is the regression control for it)
export const name = "pb1011 census-ctx discrimination";

export async function run(ctx) {
  const stack = String(new Error().stack || "");
  const viaWireStandalone = /runWireNodeStandalone/.test(stack);
  const viaRunNodeTests = /runNodeTests/.test(stack);
  const arms = [];

  if (viaWireStandalone) {
    // This file exports no requiresWire, so the ONLY way a census run reaches
    // runWireNodeStandalone is blanket delegation in _only.mjs.
    arms.push("B: pure pin called via runWireNodeStandalone - _only.mjs routing is blanket (the PB-1008 blast radius)");
  } else if (viaRunNodeTests) {
    // In-suite: the full suite ctx is the contract; nothing to discriminate here.
  } else {
    // Census-direct (or an unrecognised caller): a pure pin must get the bare {} ctx.
    const isObj = ctx !== null && typeof ctx === "object";
    const keys = isObj ? Object.keys(ctx).sort() : [];
    for (const k of ["base", "register", "socket"]) {
      if (isObj && k in ctx) {
        arms.push("A: census ctx for a pure pin carries " + k);
      }
    }
    if (keys.length > 0) {
      arms.push("A: census ctx is not bare: " + keys.join(","));
    }
  }

  if (arms.length) throw new Error(arms.join(" | "));
}