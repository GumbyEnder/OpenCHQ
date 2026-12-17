// PB-425: the arm that keeps LIVE legs off the plain registration form - widened from PB-424's two.
//
//   node tests/e2e/pb424-live-leg-arms.test.mjs
//
// The rule has two halves and both are asserted here:
//   1. Every leg that has been MEASURED to finish a war against a live base (match_results grew while
//      the leg ran) registers through testaccount.mjs, never through the page's form. `ENDS` carries
//      the measurement for each one: rows added, and where the log lives.
//   2. Every other .mjs leg that takes --url is LISTED BY NAME in `NEVER_ENDS` with its reason, so a
//      new leg cannot join the corpus unclassified: an unlisted file fails A-EXH, and the printed
//      count cannot read as zero by accident.
//
// AC (a) is a grep, and a grep is only evidence when the same predicate can go red: A-FIXTURE feeds a
// plain-form fixture through scan() and demands it be caught. AC (c) is the throw arm (A-NOTOKEN, with
// a page stub that would explode if registerLegAccount reached it) plus A-LWT, which runs
// live-with-token.sh with no token and demands exit 3 before any leg starts.
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { registerLegAccount, isLoopback } from "./testaccount.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const failures = [];
let checks = 0;
function check(ok, label, detail = "") {
  checks += 1;
  console.log((ok ? "PASS " : "FAIL ") + label + (ok || !detail ? "" : " :: " + detail));
  if (!ok) failures.push(label);
}

// A plain-form registration is any page.fill/click against #register. The only place it may appear is
// testaccount.mjs's loopback branch; a leg file must have none.
const FORM = /#register\b/;
function scan(source) {
  return source.split("\n").filter((line) => FORM.test(line));
}

// Measured, not guessed: `rows` is the number of match_results rows the leg added to a server it was
// pointed at (a token-bearing server on a non-loopback base), and `log` is the run's own log. A leg
// lands here only when that number is > 0.
const ENDS = {
  "full-match.mjs": { rows: 0, how: "driven by run.mjs; PB-424's live 66/0/66 wrote no ranked row", log: "web/test: run.mjs live leg" },
  "run.mjs": { rows: 0, how: "the live 66 driver; it registers through full-match's converted path", log: "web/test: run.mjs" },
  "pb414-resign-live.mjs": { rows: 2, how: "measured: two resigns, 2 match_results rows", log: "notes/pb425-classify/pb414-resign-live.mjs.log" },
  "pb199-endgame.mjs": { rows: 2, how: "measured: 2 match_results rows", log: "notes/pb425-classify/pb199-endgame.mjs.log" },
  "pb305-film-to-game.mjs": { rows: 2, how: "measured: one war per width, 2 match_results rows", log: "notes/pb425-classify/pb305-film-to-game.mjs.log" },
  "t031-film-shows.mjs": { rows: 1, how: "measured: 1 match_results row", log: "notes/pb425-classify/t031-film-shows.mjs.log" },
  "t031-leaderboard-live.mjs": { rows: 1, how: "measured: 1 match_results row; token path (registerTestAccount + liveTestToken)", log: "notes/pb425-classify/t031-leaderboard-live.mjs.log" },
  "pb421-opponent-split-live.mjs": { rows: 1, how: "measured in the live-mode control run: you.played 1 / resigns 1 on a test account, 14/0/14", log: "notes/pb421-livemode-leg.log" },
  // PB-508: the two legs that were still unclassified and DO finish a rated war. Measured on a
  // non-loopback base (10.10.10.3, token path) with a throwaway store, so the row count is the store's
  // own match_results delta, not a reading of the leaderboard (which filters test accounts and prints
  // 0 -> 0 for both).
  "pb465-end-banner.mjs": { rows: 2, how: "measured: one human 1986 resignation ends the war, 2 rows (blue resign / red win, end_reason resign)", log: "host-ops/openchq/pb508/pb465-end-banner.after.log" },
  "t034-absence-live.mjs": { rows: 2, how: "measured: leaving a live 1942 war is a rated abandonment, 2 rows (blue loss / red win, end_reason abandon)", log: "host-ops/openchq/pb508/t034-absence-live.after.log" },
  // PB-511's five-room live leg (f550ba1) rides this same ship, so its row rides with it: the moment
  // the leg lands in tests/e2e/ the corpus scan counts it, and an entry added later would be a red
  // nobody scheduled.
  "pb511-capital-dist-live.mjs": { rows: 5, how: "measured: five fresh 9999 bot rooms, one round then resign, each room's film read back; /api/health finished +6 across the run (5 resigned by the leg, one abandoned by the failed instrument attempt before it)", log: "host-ops/openchq/pb511-liveleg/leg.log" },
};

// The instrument's own files talk about --url without being legs. PB-506 added base.mjs (the one
// resolver) and its two arms; they are named here so the corpus scan stays about LEGS.
const NOT_A_LEG = new Set(["testaccount.mjs", "pb424-live-leg-arms.test.mjs", "base.mjs",
  "pb506-leg-url-arms.mjs", "pb506-mutants.mjs",
  // PB-508: the PB-435 pair is the runner's own instrument - a stub leg that asserts the env/token
  // contract and the shell arms that hand it to live-with-token.sh. Neither opens a browser.
  "pb435-arm-leg.mjs", "pb435-readiness.test.mjs", "pb508-classify-mutants.mjs",
  // PB-560: the pin's own instrument - the arm that grades it and the stub leg it hands to the
  // runner. Neither ends a war.
  "pb560-arm-leg.mjs", "pb560-pin-arms.test.mjs", "pin.mjs"]);

// Every other .mjs leg that takes --url, by name, with the reason it may keep the page's form.
const NEVER_ENDS = {
  "backlog-shots.mjs": "no match-ending action in source; never run against a live board",
  "badge-board.mjs": "no match-ending action in source; never run against a live board",
  "combat-handcheck.mjs": "no match-ending action in source; never run against a live board",
  "drop-buy.mjs": "no match-ending action in source; never run against a live board",
  "frame-time.mjs": "no match-ending action in source; never run against a live board",
  "pb073-capital-withhold.mjs": "no match-ending action in source; never run against a live board",
  "pb083-camera.mjs": "no match-ending action in source; never run against a live board",
  "pb126-era-capital-ink.mjs": "no match-ending action in source; never run against a live board",
  "pb143-speed-row.mjs": "no match-ending action in source; never run against a live board",
  "pb148-wheel-latch.mjs": "no match-ending action in source; never run against a live board",
  "pb157-158-handcheck.mjs": "no match-ending action in source; never run against a live board",
  "pb157a-air-bomb.mjs": "no match-ending action in source; never run against a live board",
  "pb165-readiness-boxes.mjs": "no match-ending action in source; never run against a live board",
  "pb167b-toast-status.mjs": "no match-ending action in source; never run against a live board",
  "pb169-late-order-settle.mjs": "no match-ending action in source; never run against a live board",
  "pb170-selection-note.mjs": "no match-ending action in source; never run against a live board",
  "pb172-mission-replay.mjs": "no match-ending action in source; never run against a live board",
  "pb173-speed-slots.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 84 lines; the strip's clock-toggle widths and the readouts' whole strings at the widths the cards name. Its run failed on the current build - the speed axis no longer starts on the war-state readout (cold-war clause gone) and one click timed out - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb173-speed-slots.log - no ending order",
  "pb175-fit-zoom-inspect.mjs": "no match-ending action in source; never run against a live board",
  "pb177-bomb-note.mjs": "no match-ending action in source; never run against a live board",
  "pb178-bomb-radius.mjs": "no match-ending action in source; never run against a live board",
  "pb179-header-boxes.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 2 in 21 lines - both the confirm sentence the leg asserts and dismisses (\"Start a new game? This one is abandoned.\"), the match still running on the same room id after; the strip's controls never overlap and New asks before it abandons. Its run was green, 15/15; evidence: host-ops/openchq/pb834/run/pb179-header-boxes.log - no ending order",
  "pb181b-signout-1024.mjs": "no match-ending action in source; never run against a live board",
  "pb182-armed-decay.mjs": "no match-ending action in source; never run against a live board",
  "pb188-strike-radius.mjs": "no match-ending action in source; never run against a live board",
  "pb191-self-order-inspect.mjs": "no match-ending action in source; never run against a live board",
  "pb192-time-left.mjs": "no match-ending action in source; never run against a live board",
  "pb205-save-resume.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 17 lines; Save Game, the overwrite confirmation and Resume Saved War at 1280x800 and 1024x768. Its run failed on the current build - a waitForFunction timed out at :232 in the resume flow (9 passed, 2 failed) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb205-save-resume.log - no ending order",
  "pb205-two-human.mjs": "no match-ending action in source; never run against a live board",
  "pb226-aid-target.mjs": "no match-ending action in source; never run against a live board",
  "pb239-oil-flash.mjs": "no match-ending action in source; never run against a live board",
  "pb240-shop-text.mjs": "no match-ending action in source; never run against a live board",
  "pb242-refusal-ground.mjs": "no match-ending action in source; never run against a live board",
  "pb245b-coldwar.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 20 lines; a 1986 open shows the cold war, the enemy hidden, a transfer works and Begin Hostilities leaves the peace. Its run failed on the current build - the seat no longer reads its own act (PB245B_E2E FAILED 4) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb245b-coldwar.log - no ending order",
  "pb245b-ship-peace.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 36 lines; the peace control played from the page at 1280x800, manual p.31-32. Its run failed on the current build - the cold-war counter no longer leaves the strip while the war runs (3 failed / 30 checks) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb245b-ship-peace.log - no ending order",
  "pb247-oil-word.mjs": "no match-ending action in source; never run against a live board",
  "pb250-bot-ceasefire.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 18 lines; a human proposes a cease fire to the bot seat and the page reads the answer. Its run was green; evidence: host-ops/openchq/pb834/run/pb250-bot-ceasefire.log - no ending order",
  "pb263-message-level.mjs": "no match-ending action in source; never run against a live board",
  "pb272-show-paths.mjs": "no match-ending action in source; never run against a live board",
  "pb273-chat.mjs": "no match-ending action in source; never run against a live board",
  "pb274-macros.mjs": "no match-ending action in source; never run against a live board",
  "pb275-capital-alarm.mjs": "no match-ending action in source; never run against a live board",
  "pb276-strip-geometry.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 8 in 41 lines - every match is the elementFromPoint geometry line itself (quit->quitBtn new->newBtn resign->resignBtn), button ids the leg measures, not actions it took; the right cluster never sits under the Sign out ghost, at both widths and all four eras. Its run was green; evidence: host-ops/openchq/pb834/run/pb276-strip-geometry.log - no ending order",
  "pb279-caption-vs-chat.mjs": "no match-ending action in source; never run against a live board",
  "pb280-canvas-recentre.mjs": "no match-ending action in source; never run against a live board",
  "pb281-macro-zoom-recall.mjs": "no match-ending action in source; never run against a live board",
  "pb283-sub-hide.mjs": "no match-ending action in source; never run against a live board",
  "pb289-resize-keep.mjs": "no match-ending action in source; never run against a live board",
  "pb291-header-fit.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 19 lines; every header control fully visible and clickable at 1024x768 and 1280x800. Its run was green; evidence: host-ops/openchq/pb834/run/pb291-header-fit.log - no ending order",
  "pb293-air-inactive-page.mjs": "no match-ending action in source; never run against a live board",
  "pb296a-transfer-load.mjs": "no match-ending action in source; never run against a live board",
  "pb296b-paradrop.mjs": "no match-ending action in source; never run against a live board",
  "pb298-airmissions-fit.mjs": "no match-ending action in source; never run against a live board",
  "pb299-plane-label.mjs": "no match-ending action in source; never run against a live board",
  "pb300-refusal-labels.mjs": "no match-ending action in source; never run against a live board",
  "pb304-layouts.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 1 in 23 lines - the single match is the hidden-controls JSON on a PASS line, not an action; Layout Armies and Saved Layouts at 1280x800 and 1024x768. Its run failed on the current build - no friendly neighbour accepted a transfer - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb304-layouts.log - no ending order",
  "pb308-layout-copy.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 44 lines; a layout sandbox must not offer War as the way out, at 1280x800 and 1024x768. Its run was green; evidence: host-ops/openchq/pb834/run/pb308-layout-copy.log - no ending order",
  "pb309-switch-sides.mjs": "no match-ending action in source; never run against a live board",
  "pb310-show-common.mjs": "no match-ending action in source; never run against a live board",
  "pb311-layout-strip.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 32 lines; a layout's header strip must not describe a cold war, at 1280x800 and 1024x768. Its run failed on the current build - the full cold-war suffix is no longer in the readout's title, at both widths - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb311-layout-strip.log - no ending order",
  "pb312-no-opponent.mjs": "no match-ending action in source; never run against a live board",
  "pb314-password-gate.mjs": "no match-ending action in source; never run against a live board",
  "pb315-pause-handshake.mjs": "no match-ending action in source; never run against a live board",
  "pb316-mission-log-at-order.mjs": "no match-ending action in source; never run against a live board",
  "pb317-show-common-flag.mjs": "no match-ending action in source; never run against a live board",
  "pb321-destination-one-seat.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 35 lines; the peacetime starting destination through the page with two human seats. Its run failed on the current build - the server no longer acked the destination with the stored cell (null) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb321-destination-one-seat.log - no ending order",
  "pb323-round-readout.mjs": "no match-ending action in source; never run against a live board",
  "pb326-save-row-pick.mjs": "no match-ending action in source; never run against a live board",
  "pb327-lobby-fit.mjs": "no match-ending action in source; never run against a live board",
  "pb328-footer-slot.mjs": "no match-ending action in source; never run against a live board",
  "pb329-toast-legend.mjs": "no match-ending action in source; never run against a live board",
  "pb330-log-dupe.mjs": "no match-ending action in source; never run against a live board",
  "pb332-opponent-note.mjs": "no match-ending action in source; never run against a live board",
  "pb333-air-help.mjs": "no match-ending action in source; never run against a live board",
  "pb336-save-exists-meta.mjs": "no match-ending action in source; never run against a live board",
  "pb337-purse-rate.mjs": "no match-ending action in source; never run against a live board",
  "pb338-air-rounds.mjs": "no match-ending action in source; never run against a live board",
  "pb339-signin-inline.mjs": "no match-ending action in source; never run against a live board",
  "pb340-signedout-controls.mjs": "no match-ending action in source; never run against a live board",
  "pb346-crossing.mjs": "no match-ending action in source; never run against a live board",
  "pb367-foe-income.mjs": "no match-ending action in source; never run against a live board",
  "pb368-oil-demand.mjs": "no match-ending action in source; never run against a live board",
  "pb370-buy-known.mjs": "no match-ending action in source; never run against a live board",
  "pb371-buy-flow.mjs": "no match-ending action in source; never run against a live board",
  "pb372-opponent-compare.mjs": "no match-ending action in source; never run against a live board",
  "pb373-repair-cue.mjs": "no match-ending action in source; never run against a live board",
  "pb374-aid-sway.mjs": "no match-ending action in source; never run against a live board",
  "pb375-hover-nation.mjs": "no match-ending action in source; never run against a live board",
  "pb376-nuke.mjs": "no match-ending action in source; never run against a live board",
  "pb377-killer-sat.mjs": "no match-ending action in source; never run against a live board",
  "pb378-crisis-jump.mjs": "no match-ending action in source; never run against a live board",
  "pb385-oil-nations.mjs": "no match-ending action in source; never run against a live board",
  "pb386-peace-names-firer.mjs": "no match-ending action in source; never run against a live board",
  "pb394-intel-bar.mjs": "no match-ending action in source; never run against a live board",
  "pb400-quit-live-scan.mjs": "no match-ending action in source; never run against a live board",
  "pb402-airstrip-capture.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 14 lines; a captured air strip destroys the aircraft based on it, from a player's seat. Its run failed on the current build - Bonn's own cell was not on the mask (PB402_E2E FAIL) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb402-airstrip-capture.log - no ending order",
  "pb409-reveal-live.mjs": "no match-ending action in source; never run against a live board",
  "pb410-economy-live.mjs": "no match-ending action in source; never run against a live board",
  "pb412-combat-capture-live.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 317 lines; a seat attacks a red-held city and the fight reads on the panel. Its run failed on the current build - no capture row was read for (d) and the map carried no flip for (c) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb412-combat-capture-live.log - no ending order",
  "pb416-ceasefire-live.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 31 lines; the cease-fire OFFER played from two real seats at 1280x800, manual L1032. Its run failed on the current build - blue no longer stages one cell short of contact with the clock running (1 failed / 20 checks) - and still wrote no ranked row; evidence: host-ops/openchq/pb834/run/pb416-ceasefire-live.log - no ending order",
  "placement-handcheck.mjs": "no match-ending action in source; never run against a live board",
  "ship-live.mjs": "no match-ending action in source; never run against a live board",
  // PB-628: the connection soak (T-007 AC6) that used to carry the soak.mjs name. It opens one bot
  // war, runs its clock for N minutes without an order, counts lost-connection toasts, then Quits -
  // a bot-room quit discards and writes no row, and no order ends the war.
  "soak-connection.mjs": "read: one bot war of wall clock with no orders (:99-:125), then Quit (:132); a bot quit writes no row, and no order ends the war",
  // PB-628: the full-game soak. It plays a solo war to its end and, when the round cap is reached,
  // resigns it - so it DOES end a war, and it registers through the helper like every live leg.
  // Measured on the leg's own loopback store: one run, match_results +1 (the human seat's row; a bot
  // war writes one row per account, not the two rows a human-vs-human war writes).
  "soak.mjs": { rows: 1, how: "measured: one local 1942 soak, cap-resign at round 600 -> 1 match_results row (blue resign)", log: "notes/pb628-1942/report.json" },
  "speed-handcheck.mjs": "no match-ending action in source; never run against a live board",
  "t014-ac7-placement.mjs": "no match-ending action in source; never run against a live board",
  "t014-ac7-wash-live.mjs": "measured: BOARD line total 2 -> 2, ending-token scan 0 in 335 lines; the cyan placement wash with unit badges captured on the production URL while the mask is armed. Its run was green; evidence: host-ops/openchq/pb834/run/t014-ac7-wash-live.log - no ending order",
  "t014-shots.mjs": "no match-ending action in source; never run against a live board",
  "t015-garrison-handcheck.mjs": "no match-ending action in source; never run against a live board",
  "t017-placement-click.mjs": "no match-ending action in source; never run against a live board",
  "t018-ownership.mjs": "no match-ending action in source; never run against a live board",
  "t019-shots.mjs": "no match-ending action in source; never run against a live board",
  "t020-shots.mjs": "no match-ending action in source; never run against a live board",
  "t021-coastal-placement.mjs": "no match-ending action in source; never run against a live board",
  "t021-marker-shots.mjs": "no match-ending action in source; never run against a live board",
  "t028-selection-hit.mjs": "no match-ending action in source; never run against a live board",
  "t030-ac8-fix.mjs": "no match-ending action in source; never run against a live board",
  "t030-selection-feedback.mjs": "no match-ending action in source; never run against a live board",
  // PB-508: the 12 --url legs PB-425 left unclassified that do not end a war - each read, not assumed.
  // Of the 16 the scan found at c70a3f9, two DO finish a rated war (pb465, t034-absence) and are in ENDS
  // above; the PB-435 pair are the runner's instrument and are in NOT_A_LEG. Every file below was
  // opened and followed; the reason names the action it does NOT take.
  "pb427-copy-live.mjs": "read: greps the served document/JS for player copy and opens the film dialog; starts no match",
  "pb428-era-name-live.mjs": "read: reads the leaderboard page, its chips and the ?era= subtitle; starts no match",
  "pb429-levels-live.mjs": "read: reads the vs-bot table's columns/rows and the payload whitelist; starts no match",
  "pb437-lobby-clean.mjs": "read: holds a throwaway BOT room to look busy, then Quit returns to the lobby; a bot quit discards with no row (t034 b2)",
  "pb438-oil-warning.mjs": "read: opens a 2023 war and runs its clock to the oil edge; gives no order that ends the war",
  "pb452a-carrier-engaged.mjs": "read: provokes crisis lines in a held room; no ending action",
  "pb458-previous-message.mjs": "read: drives the message ring and message-level control; no ending action",
  "pb490-seat-view.mjs": "read: reads the 9999/1942 seat payload and Quits a bot room for teardown (no row)",
  "pb491-peace-air-live.mjs": "read: opens a bot war (Begin Hostilities) and flies one mission; never ends the war",
  "pb502-worldgen-live.mjs": "read: opens a 9999 room and samples the oil row for 21 rounds; no ending action",
  "pb507-peaceclock-live.mjs": "read: runs the 1986 peace window to zero and opens the war; no ending action",
  "pb544-paradrop-1986.mjs": "measured: two live runs at 7870ca8, ranked rows 0 -> 0 (/api/leaderboard total unchanged both runs) - it opens a 1986 bot room, drops once and never ends the war",
  "t034-pages-live.mjs": "read: reads /leaderboard and /player and registers one marked account; starts no match",
  // PB-553: four legs that predate PB-544 landed after the PB-508 sweep and were never read. Each was
  // opened and followed; none gives an order that ends a war, so none carries a match_results delta.
  "pb528-transfer-live.mjs": "read: a 1986 Blue bot room buys an Aircraft and arms Transfer (:8-:12, :115), then grades the bar's Rebases-to line and its out-of-range refusal (:199-:250); no resign or quit order",
  "pb534-peace-nuke-live.mjs": "read: a 1986 Blue bot room fires one nuke inside the live peace window (:9, :162) and asserts Begin Hostilities stays refused (:204); the war is never ended",
  "pb535-oil-flash-live.mjs": "read: opens four bot rooms (9999/2023/1986/1942) and reads each oil chip once (:7-:18, :85-:129); no order that ends a war",
  "pb538-acknotes.mjs": "read: flies one drop and one CAP-while-inactive in a 9999 war and counts the bar notes (:273, :334) with the clock held (:190); no ending order",
  // PB-560: three legs that landed after PB-553's sweep without an entry here, so A-EXH was red at
  // web head 2fab3ad (148 legs, 3 unclassified - measured before this card touched the file). Each was
  // scanned by notes/pb560-exh-measure.py on 2026-12-05: ZERO resign/quit/abandon/end_reason tokens,
  // and the actions it does take are listed with their lines. No ending order means no match_results
  // delta on the host it grades, so each is NEVER_ENDS by measurement, not by its name.
  "pb562-seed-nuke-live.mjs": "measured: 0 ending orders in 253 lines; spends the 1986 peace at :130-:140, arms Nuke at :155, clicks one foreign city at :176, grades the nuke_attitude ack at :195-:230, then closes the page at :250 - no resign, quit or finish order",
  "pb563-switch-log-live.mjs": "measured: 0 ending orders in 217 lines; spends the 1986 peace at :112-:121, arms Nuke at :136, clicks one foreign city at :154, reads the seat Log row and lets the toast expire at :177-:200, then closes the page at :214 - no ending order",
  "pb568-ownerless-live.mjs": "measured: 0 ending orders in 271 lines; spends the 1986 peace at :112-:121, arms Nuke at :141, clicks one RED city at :159, grades owner/type/paint at :171-:214, reloads the seat at :231, then closes the page at :268 - no ending order",
  // PM 13762 §5: the five --url legs that landed after PB-560 batch 6 (four page legs plus PB-590's
  // live leg). Same method as PB-553/PB-560: ending-token scan over each file (resign|abandon|
  // end_reason|surrender|finish) returns ZERO matches in all five, and the action list below is read
  // from the source with its lines. A-EXH was red on exactly these five before this entry.
  "pb584-solo-to-two-live.mjs": "measured: 0 ending orders in 289 lines; opens a 1942 solo war at :168, runs its clock to round 2+ and holds it (:174-:181), presses Solo to Two-Player and names B (:197-:203), B accepts at :213 and presses the clock for one round (:240-:264) - no ending order",
  "pb590-combat-log-live.mjs": "measured: 0 ending orders in 271 lines; opens a 1942 Blue seat (:160-:163), orders one land piece onto a red-held city each round (:218-:226) and reads the exchange + militia rows from the seat buffer (:206-:213) - no ending order",
  "pb604-invite-handover-live.mjs": "measured: 0 ending orders in 291 lines; an ordinary-form invite A->B (:201-:210), B declines (:219-:223), A opens a 1942 solo war (:225), names B and B accepts (:231-:250) - no ending order",
  "pb607-capital-live.mjs": "measured: 0 ending orders in 287 lines; a 2023 room opens with one drawn capital per side (:177-:180) and red captures ONE of blue's two (:232-:261, counts 2/2 -> 1/3), so the war continues - no ending order",
  "pb611-coldwar-held.mjs": "measured: 0 ending orders in 213 lines; a 2023 room is dealt held at round 0 (:153-:165) and Solo to Two-Player hands the untouched seat over (:185-:197) - no ending order",
  // PB-829: the nine --url legs that landed after the last sweep. Each is classified from its OWN
  // pinned run against 8ba70dc on 2026-12-16 (logs /mnt/nas/host-ops/openchq/pb829/game-run/*.log),
  // and every one of those runs answered "BOARD ... total 2 -> 2" - no ranked row was written by any
  // of them. The ending-token scan (resign|abandon|end_reason|surrender|finish) returns ZERO matches
  // in every file; a failing run is named with its own failure, never smoothed into a pass.
  //
  // The basis for every entry below is the BOARD line and that scan, not the process rc: an rc says
  // how the run ended, not whether a ranked row was written, and pb756's rc MOVED between two runs of
  // the same leg on the same tree (1, then 0). So no entry quotes an rc - a number that changes under
  // you is not evidence. Rows are written as "BOARD line total 2 -> 2" plus the scan's own count.
  "pb670-meter-live.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 319 lines; protocol-level 1986 deal, the peace window, resume_war and land orders walking/halting one cell a round (:10-:18). Its run failed on its own fixture - PB670_LIVE_FAIL 'no piece could be staged beside expensive ground (six candidates)' - and still wrote no ranked row",
  "pb679-facility-seat.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 347 lines; a local-server fixture room (fuel.inPerWell 130) opened from the launch form (:117-:119), the owner seat's bot_facility row and the other seat's frames read through the debug pane (:283, :321) - no ending order",
  "pb679-live-leak.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 195 lines; a served 1986 red seat opened from the launch form (:87-:89) and the seat log plus Debug pane read for facility text (:141) - no ending order",
  "pb693-combat-live.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 301 lines; protocol-level 1942 one-exchange leg that orders a blue tank into contact and reads both hit lines (:10-:18). Its run failed on the live host - 0 hit lines at rounds 4 and 5 and its debug door answered 404 'debug is off' - and still wrote no ranked row",
  "pb740-sight-memory.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 773 lines; a crafted saved war with both seats human, red ordering its destroyer away so blue watches a lost contact at its last-seen cell (:1-:11) - no ending order",
  "pb756-setclock-mutants.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 193 lines; a mutant battery around the ship leg's clock assertions (M-1 release skipped, M-2 runner green while the leg is red), grading the leg's own verdict line (:11-:15) - no ending order; its rc moved between two runs of the same leg on the same tree (1, then 0), so no rc is quoted",
  "pb765-berlin-shot.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 144 lines; the 1280x800 round-0 blue frames for 1918, 1942 and 1986 with one screenshot per era and the capital label set asserted (:1-:12) - no ending order",
  "pb788-air-live.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 497 lines; the RED bot's flight read from ONE surface, the service log's air line, which needs tools/pinned-leg.mjs --server-log (:1-:12). Run through the plain live runner it SKIPPED its witness arm (no server stdout: witness=null, 14 arms 1 failed), so the run is not a pass - and it wrote no ranked row",
  "pb809-idle-hold-live.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 77 lines; stage A of the idle-hold shell - opens a real 1942 room, starts the clock at speed 6, proves the round advancing and prints the room id and two rounds (:1-:5) - no ending order",
  // PB-829 rider: PB-824 landed pb824-ai-turns.mjs at 352a3e5 with no entry here, so the 823 tip read
  // TEN unclassified --url legs, not the nine PB-829 was handed. Classified from its own live --url run
  // on 8ba70dc (log host-ops/openchq/pb829/game-run/pb824-ai-turns.log, 10/10 checks, BOARD line total 2 -> 2);
  // ending-token scan returns ZERO matches in 415 lines. This entry cannot ride PB-829's own branch -
  // that branch is cut from 8ba70dc, where the leg file does not exist yet, and A-EXH's ghost arm would
  // red the entry as naming a file that is gone - so it rides this branch on the 823 tip, where PB-829's nine entries are re-cut beside it.
  "pb824-ai-turns.mjs": "measured, BOARD line total 2 -> 2, ending-token scan 0 in 415 lines; a solo 1942 human-blue / bot-red war at L3 is opened from the launch form (:309-:312) on a registered test account (:299) and played to round 20 at speed 4, with red's visible pieces, moves, order spells and sight lines sampled in-page (:355-:384) - no ending order",
  // PB-827: measured the same way. Ending-token scan (resign|abandon|end_reason|surrender|finish)
  // reads 395 lines with ONE prose match and no code token: the word "finished" in the :24 comment
  // about pb199's result line. The actions are read from the source with their lines.
  "pb827-save-reload-live.mjs": "measured: 0 ending orders in 395 lines (scan: 1 prose match, \"finished\" in the :24 comment; 0 code tokens); opens a 1942 Blue bot war (:271-:274), runs the clock to round 3+ and holds it (:285-:297), reloads the seat in place (:306), saves at that round (:322-:331), Quits to the lobby (:335), reloads (:337) and resumes the slot (:338-:366), so the war is left by Quit, not by an ending order - no ending order",
  // PB-828: measured the same way. Ending-token scan (resign|abandon|end_reason|surrender|finish)
  // returns ZERO matches in 251 lines; the actions are read from the source with their lines.
  "pb828-landing-smoke-live.mjs": "measured: 0 ending orders in 251 lines; reads GET / (:128) and /api/version (:136), opens the signed-out landing page (:150-:190) and the ?debug=1 door (:206-:225), and registers no account or room at all - no ending order",
  // PB-830: measured the same way. Ending-token scan (resign|abandon|end_reason|surrender|finish)
  // returns ZERO matches in 273 lines; the actions are read from the source with their lines.
  "pb830-past-coldwar-live.mjs": "measured: 0 ending orders in 273 lines; opens a 1986 Blue bot war (:160-:163), proves the clock running (:175) and lets the mandatory window elapse on its own (:180), presses Begin Hostilities in the War panel (:188-:200), then watches rounds and red orders for ten rounds (:243-:252) and closes the page - the press starts a war, it does not end one, and the run's BOARD total read 2 -> 2",
};

const urlLegs = readdirSync(here)
  .filter((name) => name.endsWith(".mjs") && !NOT_A_LEG.has(name))
  .filter((name) => /--url|E2E_URL/.test(readFileSync(path.join(here, name), "utf8")))
  .sort();

// ---- 1. the measured set registers through the helper, and only through it ----------------------
for (const [file, why] of Object.entries(ENDS)) {
  const source = readFileSync(path.join(here, file), "utf8");
  const hits = scan(source);
  check(hits.length === 0, "A-ENDS " + file + " registers through no plain form", JSON.stringify(hits));
  if (file === "t031-leaderboard-live.mjs") {
    // The one leg that predates the helper: it presents the token itself and throws without it, so it
    // is compliant in substance. Named here rather than silently accepted.
    check(/registerTestAccount\(/.test(source) && /liveTestToken\(\)/.test(source),
      "A-ENDS " + file + " presents the token directly and refuses without one");
  } else {
    check(/import\s*\{[^}]*registerLegAccount[^}]*\}\s*from\s*"\.\/testaccount\.mjs"/.test(source),
      "A-ENDS " + file + " imports registerLegAccount from ./testaccount.mjs");
    check(/await registerLegAccount\(page, \{[^}]*base: BASE/.test(source),
      "A-ENDS " + file + " calls it with the leg's own base");
  }
  check(why.rows > 0 || file === "full-match.mjs" || file === "run.mjs",
    "A-ENDS " + file + " carries a match_results measurement", JSON.stringify(why));
}

// ---- 2. exhaustive classification: nothing that takes --url may go unlisted --------------------
const unclassified = urlLegs.filter((name) => !(name in ENDS) && !(name in NEVER_ENDS));
check(unclassified.length === 0, "A-EXH every --url leg is classified (ENDS or NEVER_ENDS by name)", JSON.stringify(unclassified));
const ghost = Object.keys(NEVER_ENDS).filter((name) => !NOT_A_LEG.has(name) && !urlLegs.includes(name));
check(ghost.length === 0, "A-EXH no NEVER_ENDS entry names a file that is gone or does not take --url", JSON.stringify(ghost));
const overlap = urlLegs.filter((name) => name in ENDS && name in NEVER_ENDS);
check(overlap.length === 0, "A-EXH no leg is in both tables", JSON.stringify(overlap));

// PB-834 (PM 16925 / 17025): no NEVER_ENDS row may rest on a bare "(rc=N)" from an old sweep. An rc
// is not a fact about the leg - pb756's moved between two runs of the same leg on the same tree
// (1, then 0) - so the 829 ruling (room 16910) rests each classification on the BOARD line and the
// ending-token scan instead, and the sixteen pre-829 rows were re-measured live at f1263e2
// (evidence: host-ops/openchq/pb834/run/). The guard reds any row that still quotes a bare rc; the
// two fixture arms prove the predicate can both red and green.
const PB834_BARE_RC = /\(rc=\d+\)/;
const pb834BareRc = (reason) => PB834_BARE_RC.test(String(reason));
const bareRcRows = Object.entries(NEVER_ENDS).filter(([, why]) => pb834BareRc(why));
check(bareRcRows.length === 0, "PB834 no NEVER_ENDS row rests on a bare (rc=N)",
  JSON.stringify(bareRcRows.map(([name]) => name)));
check(pb834BareRc("measured: 0 match_results rows added (rc=0)"),
  "PB834-FIXTURE the guard reddens a bare rc row");
check(!pb834BareRc(NEVER_ENDS["pb173-speed-slots.mjs"]),
  "PB834 control a re-measured row reads clean");

// ---- 3. AC (c): a live base with no token throws before any page work --------------------------
const realToken = process.env.OPENCHQ_TEST_TOKEN;
delete process.env.OPENCHQ_TEST_TOKEN;
let thrown = null;
try {
  await registerLegAccount({}, { username: "x", password: "y", base: "https://openchq-web-production.up.railway.app" });
} catch (error) {
  thrown = error;
}
if (realToken !== undefined) process.env.OPENCHQ_TEST_TOKEN = realToken;
check(Boolean(thrown), "A-NOTOKEN a live leg with no token throws instead of registering");
check(
  Boolean(thrown) && /OPENCHQ_TEST_TOKEN/.test(thrown.message) && /live-with-token\.sh/.test(thrown.message),
  "A-NOTOKEN the throw names the token and the runner",
  thrown && thrown.message
);

// ---- 4. the runner itself refuses without a token, by running it --------------------------------
const runner = path.join(here, "live-with-token.sh");
check(statSync(runner).mode & 0o111, "A-LWT live-with-token.sh is executable");
const bare = spawnSync("bash", [runner, "--url=https://openchq-web-production.up.railway.app", "--", "node", "-e", "process.exit(0)"], {
  env: { ...process.env, OPENCHQ_TEST_TOKEN: "", OPENCHQ_TEST_TOKEN_FILE: "/nonexistent/openchq-test-token" },
  encoding: "utf8",
});
check(bare.status === 3, "A-LWT the runner exits 3 with no token (before any leg runs)", "status=" + bare.status + " stderr=" + String(bare.stderr || "").trim());

// Loopback is the one base class allowed to use the form, and it must not swallow a live host.
check(isLoopback("http://127.0.0.1:8094"), "A6 127.0.0.1 is loopback");
check(isLoopback("http://localhost:8094/"), "A7 localhost is loopback");
check(!isLoopback("https://openchq-web-production.up.railway.app"), "A8 the live host is not loopback");
check(!isLoopback("https://127.0.0.1.example.com"), "A9 a lookalike host is not loopback");

// The fixture control: if scan cannot see a plain form, every A-ENDS pass above is decoration.
check(scan('await page.fill("#register input[name=username]", name);').length === 1, "A-FIXTURE the grep sees a plain form when one exists");

// INFO, printed every run so the number cannot be mistaken for zero: how many --url legs were
// classified by measurement and how many only by source.
const measured = urlLegs.filter((name) => name in NEVER_ENDS && /^measured:/.test(NEVER_ENDS[name])).length;
console.log("INFO --url legs: " + urlLegs.length + " (ENDS " + Object.keys(ENDS).length + ", NEVER_ENDS " + Object.keys(NEVER_ENDS).length +
  ", of which measured with 0 rows: " + measured + ", unclassified: " + unclassified.length + ")");

// PB-560 (PM 13041): the per-leg BUILD PIN census. A leg is pinned when it calls pin.mjs (or reads
// CHQ_EXPECT itself); blind is the rest. Printed every run so the number cannot read as zero by
// accident and so each batch's move is a number a gate can read rather than a claim.
//
// Baseline PM 13353 at 2fab3ad on 2026-12-05: 148 legs / 9 pinned / 139 blind under the string
// predicate (the 8 hand readers plus pb296b). This scan uses the stricter helper predicate, so the
// same tree reads 1 / 147 (pb296b alone): eight legs read CHQ_EXPECT by hand before this card and
// four of them graded a mismatch instead of reddening (pb544 marked it). Batch 2 reports both numbers.
//
// PB-560 AC4 is the END state (blind 0); it is enforced by the final batch's commit, not here. Mid-card
// each batch asserts only that it moved the corpus and that the predicate can still see a blind leg.
const PIN_READER = /pinAtStartup\(|pinOrExit\(/;
const pinned = urlLegs.filter((name) => PIN_READER.test(readFileSync(path.join(here, name), "utf8")));
const blind = urlLegs.filter((name) => !PIN_READER.test(readFileSync(path.join(here, name), "utf8")));
console.log("INFO pins: legs " + urlLegs.length + " / pinned " + pinned.length + " / blind " + blind.length +
  (blind.length ? " (blind head: " + blind.slice(0, 12).join(", ") + (blind.length > 12 ? ", ..." : "") + ")" : ""));
// Batch 2 pins 27 legs on top of pb296b: 28/148 through the helper. Later batches raise this number;
// the final batch replaces this threshold with blind 0.
check(pinned.length >= 28, "PIN-CENSUS batch 2 moved the corpus: " + pinned.length + "/" + urlLegs.length + " legs pin", JSON.stringify(blind));
check(PIN_READER.test(readFileSync(path.join(here, "pb296b-paradrop.mjs"), "utf8")),
  "PIN-296B the first gated leg compares CHQ_EXPECT");
check(!PIN_READER.test("const expect = 1;"), "PIN-FIXTURE the pin scan does not match a file with no reader");

console.log("");
if (failures.length) {
  console.log("PB425_ARMS FAIL " + failures.length + " (" + failures.join(", ") + ")");
  process.exit(1);
}
console.log("PB425_ARMS OK " + (checks - failures.length) + "/" + checks);
