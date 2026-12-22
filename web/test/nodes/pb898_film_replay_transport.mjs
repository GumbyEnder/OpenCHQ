// PB-898: War Films replay and fog-off playback (manual p.30-31, functionality sweep / T-034) -
// the CLIENT replay transport in app.js: the timeline, the windowed frame pull, the speed/step
// controls, the fog-off paint, and the film-to-game hand-off from the page's side.
//
// Verify-first (the card's rule) - what this ground is NOT, cited instead of re-pinned:
//   t031_film_view        the film.mjs view model: FILM_SHOWS toggle semantics, emptyFilm,
//                         filmRoomAt, frameCount, frameDelayMs, nextSpeed, stepFilm's clamp/stop
//                         and the event rows. This node grades the page's transport around it.
//   t031_history          the recorder itself (server side): what a war writes into its film.
//   t031_films            the film API: permissions and the 200-frame window (server side).
//   t031_film_file /      the .film envelope, file lifecycle, pruning and the seams (server side).
//   t031_file_io
//   pb305_film_to_game    Film to Game measured over real HTTP/WS: the to-game endpoint, the
//                         seat placement and the sync path (server side). This node grades only
//                         the page's half: the last-round refusal, the POST body and the exit.
//   pb591_film_handover   the film header a handover carries.
//   pb748_film_money_generation  the money generation a film records.
//   pb172_mission_replay  the mission ack replay - NOT a war film; named here because the card's
//                         sweep can confuse the two.
//   Card correction: the card's example list names pb484b/pb488/pb490 as replay/film guards. At
//                         this sha they are seat-sites, mission-redact and capital-conceal - not
//                         film guards. The film guards that exist are the t031_* nodes plus
//                         pb305/pb591/pb748 above, and every one of them is server-side or
//                         model-side: no node in web/test/nodes reads the replay transport.
//   camera_zoom/camera_pan  a film frame paints through the same canvas and camera; the camera
//                         itself is theirs, not this node's.
//
// What the port is: a film is a finished war read back from /api/matches (meta + rounds windows
// of 200). drawMatch() paints the film INSTEAD of the room while one is open - the live room, the
// socket and the clock are untouched (T-031 step 3). The film is always painted fog-off
// (viewMode "terrain", own null): T-034's "fog-off playback" - a replay never hides ground the
// player already fought over. The Show toggles (t031_film_view) choose whose pieces are drawn,
// not whether the fog is on.
//
// Arms:
//   (p898-open-two-fetches)    opening a film is exactly two reads - the meta and the first
//                              rounds window - and the frames are the server's rows mapped
//                              through, the window total is the server's count, the playhead
//                              starts at 0, and a failed read says so and opens nothing.
//   (p898-window-continuation) a 400-round war is three windows: playback pulls the next window
//                              when the held one runs out, a closed window is never re-fetched,
//                              an empty page closes the window, and the film pauses itself at
//                              the true end instead of running off the last frame.
//   (p898-play-pause-rewind)   Play pauses (timer cleared) and resumes; pressing Play at the
//                              film's end rewinds to the first frame instead of stalling on the
//                              last one.
//   (p898-step-stops-playback) stepping is a manual act: it advances one frame AND stops the
//                              playback timer, so a stepped film does not keep playing.
//   (p898-speed-cycle-reschedule) the speed button cycles the model's speed table and reschedules
//                              the pending frame at the new speed - only while playing.
//   (p898-exit-restores-lobby) closing a film stops the timer, drops the film, hides the bar,
//                              takes the filming class off the body, and - with no room open -
//                              repaints the lobby instead of leaving the last frame on the map.
//   (p898-fog-off-playback)    while a film is open drawMatch paints the FILM, not the room;
//                              the film paints fog-off (terrain view, no own-side highlight).
//   (p898-to-game-client)      the page's half of Film to Game: the war's last round is refused,
//                              playback is stopped before the POST, the POST carries the round
//                              on screen, a 401 says sign in, a refused round says why, and a
//                              successful hand-off exits the film and asks for sync.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = readFileSync(path.join(here, "..", "..", "public", "app.js"), "utf8");

export const name = "pb898_film_replay_transport";

function fail(message) {
  throw new Error(message);
}

// The text of a top-level function, comments stripped so prose cannot satisfy a pin.
function functionBlock(startPattern) {
  const at = SRC.search(startPattern);
  if (at < 0) fail("(p898-source) the " + startPattern.source + " function is gone from app.js");
  const rest = SRC.slice(at);
  const end = rest.indexOf("\n}");
  if (end < 0) fail("(p898-source) " + startPattern.source + " is not closed");
  return rest.slice(0, end).replace(/\/\/[^\n]*/g, "");
}

function needle(haystack, text, label) {
  if (!haystack.includes(text)) fail(label + ": the source no longer reads `" + text + "`");
}

export async function run() {
  // --- (p898-open-two-fetches): a film opens from exactly two reads, and failure opens nothing
  {
    const block = functionBlock(/function openFilmById\(id\)/);
    needle(block, 'const metaResponse = await fetch("/api/matches/" + encodeURIComponent(name), { headers: { accept: "application/json" } });',
      "(p898-open-two-fetches) opening reads the film's meta");
    needle(block, 'const pageResponse = await fetch("/api/matches/" + encodeURIComponent(name) + "/rounds?from=0", { headers: { accept: "application/json" } });',
      "(p898-open-two-fetches) opening reads the FIRST rounds window");
    needle(block, "film.frames = (Array.isArray(page && page.frames) ? page.frames : []).map((row) => row.frame);",
      "(p898-open-two-fetches) the frames are the server's rows mapped through, not re-derived");
    needle(block, "filmMoreFrames = Number(page && page.rounds) || film.frames.length;",
      "(p898-open-two-fetches) the window total is the server's count");
    needle(block, "film.at = 0;",
      "(p898-open-two-fetches) a freshly opened film starts at the first frame");
    needle(block, "closeDialog();\n    buildFilmBar();\n    syncFilmBar();\n    drawMatch();",
      "(p898-open-two-fetches) an opened film closes the dialog, raises the bar and paints");
    needle(block, 'say("That film could not be opened: "',
      "(p898-open-two-fetches) a failed read says why and opens no film");
    if (!/if \(metaResponse\.status !== 200\) throw/.test(block) || !/if \(pageResponse\.status !== 200\) throw/.test(block)) {
      fail("(p898-open-two-fetches) a non-200 meta or rounds read must throw into the error path - a partial film must not open");
    }
  }

  // --- (p898-window-continuation): the 200-frame window is pulled as the playhead nears its end
  {
    const schedule = functionBlock(/function scheduleFilm\(\)/);
    needle(schedule, "if (film.at + 1 < frameCount(film) || await loadMoreFrames()) {",
      "(p898-window-continuation) playback pulls the next window when the held one runs out");
    needle(schedule, "}, frameDelayMs(film.speed));",
      "(p898-window-continuation) the next frame is delayed by the model's speed table");
    needle(schedule, "film.playing = false;\n    syncFilmBar();",
      "(p898-window-continuation) at the true end the film pauses itself instead of running off");
    const more = functionBlock(/function loadMoreFrames\(\)/);
    needle(more, "if (frameCount(film) >= filmMoreFrames) return false;",
      "(p898-window-continuation) a closed window is never re-fetched");
    needle(more, "filmMoreFrames = frameCount(film);\n      return false;",
      "(p898-window-continuation) an empty page closes the window");
    needle(more, "film.frames.push(...more);",
      "(p898-window-continuation) the pulled frames are appended, not replaced");
  }

  // --- (p898-play-pause-rewind): Play pauses, and Play at the end rewinds
  {
    const block = functionBlock(/function filmPlay\(\)/);
    needle(block, "film.playing = false;\n    clearTimeout(filmTimer);\n    filmTimer = null;\n  } else {",
      "(p898-play-pause-rewind) pausing clears the pending frame");
    needle(block, "if (film.at + 1 >= frameCount(film)) film.at = 0;",
      "(p898-play-pause-rewind) Play at the film's end rewinds to the first frame");
    needle(block, "film.playing = true;\n    scheduleFilm();",
      "(p898-play-pause-rewind) resuming schedules the next frame");
  }

  // --- (p898-step-stops-playback): stepping is manual - it stops the timer
  {
    const block = functionBlock(/function filmStep\(delta\)/);
    needle(block, "stepFilm(film, delta);\n  clearTimeout(filmTimer);\n  filmTimer = null;",
      "(p898-step-stops-playback) stepping stops the playback timer");
  }

  // --- (p898-speed-cycle-reschedule): the speed button cycles and reschedules while playing
  {
    const block = functionBlock(/function filmSpeed\(\)/);
    needle(block, "film.speed = nextSpeed(film.speed);",
      "(p898-speed-cycle-reschedule) the speed button cycles the model's speed table");
    needle(block, "if (film.playing) scheduleFilm();",
      "(p898-speed-cycle-reschedule) a pending frame is rescheduled at the new speed");
  }

  // --- (p898-exit-restores-lobby): closing a film hands the page back to the lobby
  {
    const block = functionBlock(/function exitFilm\(\)/);
    needle(block, "film.playing = false;\n  clearTimeout(filmTimer);\n  filmTimer = null;\n  film = null;",
      "(p898-exit-restores-lobby) exiting stops the timer and drops the film");
    needle(block, 'if (filmBarEl) filmBarEl.classList.add("hidden");',
      "(p898-exit-restores-lobby) exiting hides the film bar");
    needle(block, 'document.body.classList.remove("filming");',
      "(p898-exit-restores-lobby) exiting takes the filming class off the body");
    needle(block, 'if (!room) {',
      "(p898-exit-restores-lobby) with no room open the lobby is repainted");
    needle(block, 'document.body.classList.remove("in-match");',
      "(p898-exit-restores-lobby) with no room open the in-match layout is dropped");
    needle(block, "paintMatch(ctx, boardPayload, null, {",
      "(p898-exit-restores-lobby) the lobby is repainted from the board payload, not the film");
  }

  // --- (p898-fog-off-playback): a film paints instead of the room, and it paints fog-off
  {
    needle(SRC, "if (film) {\n    drawFilmFrame();\n    return;\n  }",
      "(p898-fog-off-playback) while a film is open the film is painted instead of the room");
    const block = functionBlock(/function drawFilmFrame\(\)/);
    needle(block, "own: null,",
      "(p898-fog-off-playback) the film paints fog-off: no own-side highlight");
    needle(block, 'viewMode: "terrain",',
      "(p898-fog-off-playback) the film paints fog-off: terrain view, never the room's fog");
  }

  // --- (p898-to-game-client): the page's half of Film to Game (PB-305's server leg is its own)
  {
    const block = functionBlock(/function filmToGame\(\)/);
    needle(block, "const frame = filmFrame(film, film.at);",
      "(p898-to-game-client) the hand-off plays the round on screen");
    needle(block, "if (frame.state && frame.state.over) {",
      "(p898-to-game-client) the war's last round is refused for Film to Game");
    needle(block, 'say("That is the war\'s last round; there is nothing left to play.");',
      "(p898-to-game-client) the refusal says why");
    needle(block, "film.playing = false;\n  clearTimeout(filmTimer);\n  filmTimer = null;\n  try {",
      "(p898-to-game-client) playback is stopped before the hand-off is asked for");
    needle(block, 'body: JSON.stringify({ round: frame.round }),',
      "(p898-to-game-client) the POST carries the round on screen");
    needle(block, 'if (response.status === 401) { say("Sign in to play a film."); return; }',
      "(p898-to-game-client) a 401 says sign in");
    needle(block, "exitFilm();\n    send({ op: \"sync\" });",
      "(p898-to-game-client) a successful hand-off exits the film and asks for sync");
    needle(block, 'say("Film to Game: "',
      "(p898-to-game-client) the hand-off reports what it started");
  }
}