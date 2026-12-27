// Census driver: run ONE node file without the full suite (used by pb245 mutant census).
// A pure pin gets the bare {} census ctx. A pin whose arms are ALL wire-level declares
// `requiresWire` (pb205_save_slots, PB-1007) and is handed the suite's own server-backed
// ctx through run.mjs's lifecycle, so its standalone verdict matches the in-suite one
// instead of crashing on ctx.register at first contact.
const file = process.argv[2];
const mod = await import("./" + file);
if (mod && mod.requiresWire) {
  const { runWireNodeStandalone } = await import("../run.mjs");
  await runWireNodeStandalone(file);
} else {
  await mod.run({});
}
console.log("ONE_OK " + file);
