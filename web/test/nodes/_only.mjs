// Census driver: run ONE node file without the full suite (used by pb245 mutant census).
// PB-1020: a pure pin is handed run.mjs's makeHelperCtx - the suite's own fail - not the bare
// {} this driver used to hand. A pure pin that binds `const { fail } = ctx` and refuses now
// prints the node's own assertion message instead of crashing "fail is not a function", so the
// 192-node fail census is fixed here at the harness and not node-by-node. skip is deliberately
// not handed: the conditional-skip guards probe `typeof ctx.skip` and would flip their standalone
// verdict (see makeHelperCtx in run.mjs). A pin whose arms are ALL wire-level declares
// `requiresWire` (pb205_save_slots, PB-1007) and is handed the suite's own server-backed
// ctx through run.mjs's lifecycle, so its standalone verdict matches the in-suite one
// instead of crashing on ctx.register at first contact.
// PB-1008: a pin that reads ctx.config / ctx.dataDir in-process declares `requiresCtx`
// (pb593_sub_visibility, pb452a_carrier, sight, resources) and is handed run.mjs's makeContext
// with an empty base/port - the PB-417 ctx shape run-one-node.mjs uses, no server. Their missing
// member is config/dataDir, not the URL: "give them ctx.base" would leave them red. The PB-908
// guard (pid-scoped OPENCHQ_WEB_DATA) is set before the import for these pins, because a ctx
// pin may import the server chain and db.mjs resolves the store root at import time.
// Wire and requiresCtx pins keep their exact PB-1007/PB-1008 behavior; pure pins move from the
// bare {} to the helper ctx (PB-1020) - the census's fail class is fixed, its wire and ctx
// classes are unchanged.
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const file = process.argv[2];
const src = readFileSync(new URL("./" + file, import.meta.url), "utf8");
const isCtxPin = /export const requiresCtx\b/.test(src);
let webDataDir = null;
let ownsWebData = false;
if (isCtxPin) {
  webDataDir = join(tmpdir(), "openchq-only-node-" + process.pid);
  ownsWebData = !process.env.OPENCHQ_WEB_DATA;
  if (ownsWebData) process.env.OPENCHQ_WEB_DATA = webDataDir;
}
const mod = await import("./" + file);
// PB-1025: the wire route's skip class. A wire pin whose precondition is suite-internal state
// (the board extract that render/site_assets/pb804/pb163 grade against) skips honestly through
// ctx.skip when the extract is absent; before this seam the SkipError escaped the census driver
// as an uncaught dump. The driver now reports that verdict the way the suite's own runner does -
// a named line, not a crash - and no pin's arms are touched. Pure pins cannot reach this: the
// helper ctx carries no skip (PB-1020), and the requiresCtx route is unchanged.
let skipLine = null;
try {
  if (mod && mod.requiresWire) {
    const { runWireNodeStandalone } = await import("../run.mjs");
    try {
      await runWireNodeStandalone(file);
    } catch (err) {
      if (!err || !err.skip) throw err;
      skipLine = "SKIP " + file + ": " + (err.message || String(err));
    }
  } else if (mod && mod.requiresCtx) {
    const { makeContext } = await import("../run.mjs");
    await mod.run(makeContext("", 0, { dataDir: webDataDir }));
  } else {
    // PB-1020: the suite's own fail, not the bare {} this driver used to hand - a pure pin
    // that refuses prints its own assertion message instead of "fail is not a function".
    const { makeHelperCtx } = await import("../run.mjs");
    await mod.run(makeHelperCtx());
  }
} finally {
  if (ownsWebData) rmSync(webDataDir, { recursive: true, force: true });
}
if (skipLine) console.log(skipLine);
else console.log("ONE_OK " + file);
