// T-034 step 5: the public pages. Server-rendered, no session required, no user id in the markup.
//
// The game itself is a canvas app served at `/`; these two pages are plain documents that read the
// same module the JSON route reads, so a page and the API cannot disagree about a number. Everything
// is escaped on the way in: a handle is attacker-controlled text.
//
// `/leaderboard` returns 200 with the empty state when nothing is ranked (card §6 AC) AND still
// paints the versus-the-computer table's header, so the page is not an error and not a blank.
// `/player/<username>` is one account's public record: rating, W/L, the three match totals, the era
// they play most, and the films the ledger graded. A film opens only for the player who fought it
// (T-031 room 7683), so the page says that instead of handing a visitor a 401.

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

function dash(value) {
  return value === null || value === undefined ? "—" : String(value);
}

function shell(title, body) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — OpenCHQ</title>
<link rel="stylesheet" href="/app.css">
<style>
  main { padding-bottom: 56px; }
  a { color: var(--accent); text-decoration: none; }
  a:hover { text-decoration: underline; }
  h2 { margin: 30px 0 6px; font-size: 17px; letter-spacing: .04em; }
  table { width: 100%; border-collapse: collapse; margin: 8px 0 10px; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; padding: 7px 10px; border-bottom: 1px solid var(--line); }
  th:first-child, td:first-child, th.pl, td.pl { text-align: left; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .07em; }
  tr.me td { color: var(--accent); }
  .lvl { color: var(--muted); font-size: 12px; }
  .era { display: inline-block; margin: 0 8px 8px 0; padding: 4px 11px; border: 1px solid var(--line); border-radius: 999px; color: var(--ink); text-decoration: none; }
  .era.on { border-color: var(--accent); color: var(--accent); }
  .empty { color: var(--muted); margin: 10px 0 22px; }
  .prov { color: var(--muted); font-size: 11px; border: 1px solid var(--line); border-radius: 4px; padding: 0 4px; margin-left: 6px; }
  .fine { color: var(--muted); font-size: 13px; }
  .stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin: 18px 0 8px; }
  .stat { border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; background: var(--panel); }
  .stat b { display: block; font-size: 22px; margin-top: 2px; }
  .stat span { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: .07em; }
  .films { list-style: none; padding: 0; }
  .films li { padding: 7px 0; border-bottom: 1px solid var(--line); }
</style>
</head>
<body>
<div class="top">
  <div><p class="mark">OPENCHQ</p><p class="sub">Command HQ, in the browser</p></div>
  <p class="account"><a href="/">Play</a> · <a href="/leaderboard">Leaderboards</a></p>
</div>
<main>
${body}
</main>
</body>
</html>`;
}

// PB-428: an era ID is not a player's word for an era. 9999 is the concealed scenario and the lobby
// already names it "Concealed (fog of war)" in its setup select; the chips, the ?era= subtitle, a
// profile's favourite era and a film's era all print that name. The ID stays in the href and in the
// JSON: the ID is the contract, the name is the page's. The node pin reads the lobby's own option
// text and asserts it equals this table, so the two cannot drift.
const ERA_LABELS = Object.freeze({ "9999": "Concealed (fog of war)" });

export function eraLabel(era) {
  const value = String(era ?? "");
  return ERA_LABELS[value] || value;
}

function eraChips(eras, selected) {
  const chips = [`<a class="era${selected ? "" : " on"}" href="/leaderboard">All eras</a>`];
  for (const era of eras) {
    const value = String(era);
    const on = selected === value ? " on" : "";
    chips.push(`<a class="era${on}" href="/leaderboard?era=${encodeURIComponent(value)}">${escapeHtml(eraLabel(value))}</a>`);
  }
  return `<nav aria-label="Era filter">${chips.join("")}</nav>`;
}

function playerLink(username) {
  return `<a href="/player/${encodeURIComponent(username)}">${escapeHtml(username)}</a>`;
}

// The rated table. Rank, name, rating, rated wars, W, L - the card's six columns, nothing else.
function ratedSection(rated) {
  const head = `<tr><th>#</th><th>Player</th><th>Rating</th><th>Rated</th><th>W</th><th>L</th></tr>`;
  if (!rated.rows.length) {
    return `<h2>Rated wars</h2>
<p class="empty" id="rated-empty">No ranked matches yet.</p>
<table id="rated"><thead>${head}</thead><tbody></tbody></table>`;
  }
  const rows = rated.rows.map((row) => {
    const me = rated.you && rated.you.rank === row.rank && rated.you.username === row.username ? " class=\"me\"" : "";
    const prov = row.rated < rated.provisionalUnder ? `<span class="prov">provisional</span>` : "";
    return `<tr${me}><td>${row.rank}</td><td class="pl">${playerLink(row.username)}${prov}</td>` +
      `<td>${row.rating}</td><td>${row.rated}</td><td>${row.wins}</td><td>${row.losses}</td></tr>`;
  }).join("");
  return `<h2>Rated wars</h2>
<table id="rated"><thead>${head}</thead><tbody>${rows}</tbody></table>
<p class="fine">One rated war puts a player on this table; the rating is shown as provisional until ${rated.provisionalUnder}. Wars against the computer are not rated.</p>`;
}

// The versus-the-computer table: one row per player, a column per level the data holds. Each cell is
// W–L and the fastest win in rounds; a level never played in this era is an em dash.
function botSection(bot) {
  const levelHeads = bot.levels.map((level) => `<th title="Level ${level}">Lv ${level}</th>`).join("");
  const head = `<tr><th class="pl">Player</th><th>W</th><th>L</th>${levelHeads}</tr>`;
  if (!bot.rows.length) {
    return `<h2>Against the computer</h2>
<p class="empty" id="vsbot-empty">No wars against the computer yet.</p>
<table id="vsbot"><thead>${head}</thead><tbody></tbody></table>`;
  }
  const rows = bot.rows.map((row) => {
    const me = bot.you && bot.you.username === row.username ? " class=\"me\"" : "";
    const cells = bot.levels.map((level) => {
      const one = row.levels[String(level)];
      if (!one) return `<td class="lvl">—</td>`;
      const fastest = one.fastest === null ? "" : ` · best ${one.fastest}`;
      return `<td>${one.wins}–${one.losses}<span class="lvl">${fastest}</span></td>`;
    }).join("");
    return `<tr${me}><td class="pl">${playerLink(row.username)}</td><td>${row.wins}</td><td>${row.losses}</td>${cells}</tr>`;
  }).join("");
  return `<h2>Against the computer</h2>
<table id="vsbot"><thead>${head}</thead><tbody>${rows}</tbody></table>
<p class="fine">Not rated. The fastest win is in rounds, wins only.</p>`;
}

export function leaderboardPage({ rated, bot } = {}) {
  if (!rated || !bot) throw new Error("leaderboardPage needs both tables");
  const selected = rated.era || "";
  const body = `<h1>Leaderboards</h1>
<p class="sub">${selected ? "Wars in " + escapeHtml(eraLabel(selected)) + "." : "All eras."}</p>
${eraChips(rated.eras || [], selected)}
${ratedSection(rated)}
${botSection(bot)}`;
  return shell("Leaderboards", body);
}

function filmList(profile, viewer) {
  if (!profile.films.length) {
    return `<p class="empty" id="films-empty">No War Films yet.</p>`;
  }
  const owner = viewer && viewer === profile.username;
  const items = profile.films.map((film) => {
    const label = `${escapeHtml(film.era ? eraLabel(film.era) : "—")} · ${escapeHtml(film.ended_at || "—")} · ${film.rounds} rounds` +
      (film.winner ? ` · ${film.winner} won` : "");
    return owner
      ? `<li><a href="/api/matches/${encodeURIComponent(film.id)}">${label}</a></li>`
      : `<li>${label} <span class="fine">— opens for the player who fought it</span></li>`;
  }).join("");
  return `<ul class="films" id="films">${items}</ul>` +
    `<p class="fine">${owner ? "Each film opens in the game's War Film view." : "War Films open only for the account that fought them."}</p>`;
}

export function playerPage(profile, { viewer = null } = {}) {
  const body = `<h1>${escapeHtml(profile.username)}</h1>
<p class="sub">${profile.favouriteEra ? "Favourite era: " + escapeHtml(eraLabel(profile.favouriteEra)) + "." : "No finished wars yet."}</p>
<div class="stats">
  <div class="stat"><span>Rating</span><b id="rating">${profile.rating}</b></div>
  <div class="stat"><span>Rated wars</span><b id="rated">${profile.rated}</b></div>
  <div class="stat"><span>Wins</span><b id="wins">${profile.wins}</b></div>
  <div class="stat"><span>Losses</span><b id="losses">${profile.losses}</b></div>
  <div class="stat"><span>Cities captured</span><b id="cities">${dash(profile.cities)}</b></div>
  <div class="stat"><span>Units lost</span><b id="units-lost">${dash(profile.unitsLost)}</b></div>
  <div class="stat"><span>Units killed</span><b id="units-killed">${dash(profile.unitsKilled)}</b></div>
  <div class="stat"><span>vs computer</span><b id="bot-record">${profile.bot.wins}–${profile.bot.losses}</b></div>
</div>
<h2>War Films</h2>
${filmList(profile, viewer)}`;
  return shell(profile.username, body);
}

export function missingPlayerPage() {
  const body = `<h1>No such player</h1>
<p class="empty" id="no-player">There is no player with that name. The leaderboard lists everyone who has finished a rated war.</p>
<p><a href="/leaderboard">Back to the leaderboards</a></p>`;
  return shell("No such player", body);
}

// A store that cannot be read is not a player that does not exist: the 500 keeps its own sentence,
// so a reader is not told a lie about a name.
export function errorPage(message) {
  const body = `<h1>That page could not be read</h1>
<p class="empty" id="page-error">${escapeHtml(message || "The record could not be read just now.")}</p>
<p><a href="/leaderboard">Back to the leaderboards</a></p>`;
  return shell("Could not read", body);
}
