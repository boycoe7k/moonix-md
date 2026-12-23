// commands/sports.js — sports commands (split out of the old commands.js).
const { PREFIX, reply, wrapCaption, relayNative } = require("../lib/helpers");
const { generateWAMessageContent, proto } = require("../lib/baileys-bridge.js");

const handlers = {};


const sportsApi = require("../lib/sportsapi");
const sportsNow = require("../lib/sportsnow");
const fsS = require("fs");
const pathS = require("path");

// ═══ Runflix API (needs APIMOVIE_KEY): football f*, basketball b*, and .sports ═══
// (Live-stream link commands from the original plugin are intentionally not included.)
const dtFetch = (p, params = {}) => sportsApi.get(p, { timeout: 25000, params });
const lastMatches = new Map(); // chatId -> [{ id, sport }]  so users can reply with a list NUMBER
const LINE = "▬".repeat(20);

function cacheMatches(chatId, sport, matches) {
  lastMatches.delete(chatId);
  lastMatches.set(chatId, matches.map((m) => ({ id: String(m.id), sport })));
  if (lastMatches.size > 500) lastMatches.delete(lastMatches.keys().next().value);
}
function resolveMatchArg(chatId, raw, sport) {
  const q = (raw || "").trim();
  if (!q) return null;
  if (/^\d+$/.test(q)) {
    const cached = lastMatches.get(chatId) || [];
    const idx = parseInt(q, 10) - 1;
    return idx >= 0 && idx < cached.length ? cached[idx] : null;
  }
  return { id: q, sport };
}
function statusBar(m) {
  const s = (m.status || "").toLowerCase();
  if (s.includes("live") || s === "1h" || s === "2h" || s === "ht") return "🔴 LIVE";
  if (s.includes("ft") || s.includes("ended") || s.includes("finished")) return "🏁 FT";
  return "📅 " + (m.time || m.status || "Upcoming");
}
const fmtScore = (m) => `${m.homeTeam}  *${m.homeScore ?? "–"} — ${m.awayScore ?? "–"}*  ${m.awayTeam}`;
const matchLine = (m, i) => `*${i}.* ${fmtScore(m)}\n     ${m.league ? `🏆 ${m.league} · ` : ""}${statusBar(m)}\n`;
const listHeader = (emoji, title, n) => `${emoji} *${title}*\n📊 ${n} match${n === 1 ? "" : "es"}\n${LINE}\n\n`;

function standingsBlock(data, emoji, fallbackLabel) {
  let text = `${emoji} *${data.league || fallbackLabel} STANDINGS*\n`;
  if (data.season) text += `_Season ${data.season}_\n`;
  text += `${LINE}\n\n`;
  if (!data.available || !data.groups?.length) return text + "📭 No table published for this season yet.";
  for (const g of data.groups) {
    if (data.groups.length > 1) text += `*${g.name}*\n`;
    text += `\`${"Pos".padStart(3)} ${"Team".padEnd(20)} ${"P".padStart(2)} ${"W".padStart(2)} ${"D".padStart(2)} ${"L".padStart(2)} ${"GD".padStart(4)} ${"Pts".padStart(3)}\`\n`;
    for (const r of g.standings) {
      const name = (r.team || r.abbreviation || "").slice(0, 20);
      text += `\`${String(r.position).padStart(3)} ${name.padEnd(20)} ${String(r.played).padStart(2)} ${String(r.won).padStart(2)} ${String(r.drawn).padStart(2)} ${String(r.lost).padStart(2)} ${String(r.goalDifference).padStart(4)} ${String(r.points).padStart(3)}\`\n`;
    }
    text += "\n";
  }
  return text;
}

async function safe(ctx, fn) {
  try { await fn(); } catch (err) {
    console.error("[sports]", err.message);
    await reply(ctx.sock, ctx.msg, `⚠️ ${err.message}${sportsApi.hasKey() ? "\n_Try again in a moment._" : ""}`);
  }
}

async function findLeague(sport, nameOrId) {
  if (/^\d+$/.test(nameOrId)) return { leagueId: nameOrId };
  const data = await dtFetch(`/${sport}/leagues`);
  const hit = (data.leagues || []).find((l) => (l.name || "").toLowerCase().includes(nameOrId.toLowerCase()));
  return hit ? { leagueId: hit.leagueId || hit.id, name: hit.name } : null;
}

function defineSport(sport, pre, emoji) {
  const up = sport.toUpperCase();
  const list = (segment, label, e) => (ctx) => safe(ctx, async () => {
    const data = await dtFetch(`/${sport}/${segment}`);
    const matches = data?.matches || [];
    if (!matches.length) throw new Error(`No ${label.toLowerCase()} right now`);
    cacheMatches(ctx.jid, sport, matches);
    let text = listHeader(e, label, matches.length);
    matches.slice(0, 15).forEach((m, i) => { text += matchLine(m, i + 1); });
    text += `\n💡 ${P_}${pre}matchdetails 1 — info for match #1\n💡 ${P_}${pre}matchscore 1 — score breakdown`;
    await reply(ctx.sock, ctx.msg, text);
  });
  handlers[`${pre}live`] = list("live", `LIVE ${up}`, emoji);
  handlers[`${pre}upcoming`] = list("upcoming", sport === "football" ? "UPCOMING FIXTURES" : "UPCOMING GAMES", "📅");
  handlers[`${pre}finished`] = list("finished", "RECENT RESULTS", "🏁");

  handlers[`${pre}leagues`] = (ctx) => safe(ctx, async () => {
    const leagues = (await dtFetch(`/${sport}/leagues`))?.leagues || [];
    if (!leagues.length) throw new Error("No leagues data");
    let text = `🏆 *${up} LEAGUES*\n${LINE}\n\n`;
    leagues.forEach((l, i) => { text += `*${i + 1}.* ${l.inBoard ? "★ " : ""}*${l.name}*${l.area ? ` _(${l.area})_` : ""}\n     🆔 \`${l.leagueId || l.id}\`\n`; });
    text += `\n💡 ${P_}${pre}stand <leagueId> — standings for a league`;
    await reply(ctx.sock, ctx.msg, text);
  });

  handlers[`${pre}stand`] = (ctx) => safe(ctx, async () => {
    const q = ctx.text.trim();
    if (!q) return reply(ctx.sock, ctx.msg, `⚠️ *Usage:* ${P_}${pre}stand <leagueId or name>\nGet IDs from *${P_}${pre}leagues*`);
    const league = await findLeague(sport, q);
    if (!league) throw new Error(`League "${q}" not found — check ${P_}${pre}leagues`);
    const data = await dtFetch(`/${sport}/standings/${league.leagueId}`);
    await reply(ctx.sock, ctx.msg, standingsBlock(data, "🏆", league.name || "LEAGUE"));
  });

  handlers[`${pre}news`] = (ctx) => safe(ctx, async () => {
    const page = parseInt(ctx.parts[0], 10) || 1;
    let items = [], hasMore = false;
    try { const d = await dtFetch(`/${sport}/news`, { page }); items = d?.news || []; hasMore = !!d?.hasMore; } catch {}
    if (!items.length) { const t = await dtFetch(`/${sport}/news/tagged`, { page }); items = t?.news || []; hasMore = !!t?.hasMore; }
    if (!items.length) throw new Error("No news available right now");
    let text = `📰 *${up} NEWS*\n${LINE}\n\n`;
    items.slice(0, 10).forEach((n, i) => {
      text += `*${i + 1}.* *${n.title}*\n`;
      if (n.summary) text += `   _${n.summary.slice(0, 110)}${n.summary.length > 110 ? "…" : ""}_\n`;
      const ts = new Date(n.publishedAt || n.createdAt || NaN);
      if (!isNaN(ts)) text += `   🕐 ${ts.toISOString().slice(0, 10)}\n`;
      text += "\n";
    });
    if (hasMore) text += `💡 ${P_}${pre}news ${page + 1} — next page`;
    await reply(ctx.sock, ctx.msg, text);
  });

  handlers[`${pre}matchdetails`] = (ctx) => safe(ctx, async () => {
    const res = resolveMatchArg(ctx.jid, ctx.text, sport);
    if (!res) return reply(ctx.sock, ctx.msg, `⚠️ *Usage:* ${P_}${pre}matchdetails <number or id>\n_Pick a number from the last ${P_}${pre}live / ${P_}${pre}upcoming / ${P_}${pre}finished list._`);
    const data = await dtFetch(`/${sport}/match/${encodeURIComponent(res.id)}`);
    const md = data.match || data;
    let text = `📋 *MATCH DETAILS*\n${LINE}\n\n🏟️ *${md.homeTeam}* ${md.homeScore ?? ""} — ${md.awayScore ?? ""} *${md.awayTeam}*\n`;
    if (md.league || md.competition) text += `🏆 ${md.league || md.competition}\n`;
    text += `⏱ ${statusBar(md)}`;
    await reply(ctx.sock, ctx.msg, text);
  });

  handlers[`${pre}matchscore`] = (ctx) => safe(ctx, async () => {
    const res = resolveMatchArg(ctx.jid, ctx.text, sport);
    if (!res) return reply(ctx.sock, ctx.msg, `⚠️ *Usage:* ${P_}${pre}matchscore <number or id>\n_Pick a number from the last list._`);
    const data = await dtFetch(`/${sport}/match/${encodeURIComponent(res.id)}/score`);
    const md = data.match || data;
    const r = md.result || {};
    const home = md.homeTeam || "Home", away = md.awayTeam || "Away";
    const hs = md.homePoints ?? md.homeScore ?? r.homeScore ?? "–";
    const as = md.awayPoints ?? md.awayScore ?? r.awayScore ?? "–";
    let text = `📊 *MATCH SCORE*\n${LINE}\n\n${home}  *${hs} — ${as}*  ${away}\n`;
    if (md.status) text += `⏱ ${statusBar(md)}\n`;
    if (r.regularTime) text += `\nRegular time: *${r.regularTime.home} — ${r.regularTime.away}*\n`;
    if (r.winner) text += `🏆 Winner: *${r.winner}*\n`;
    else if (r.leader) text += `🎯 Leader: *${r.leader === "home" ? home : away}*\n`;
    if (md.combinedPoints != null) text += `Σ Total: *${md.combinedPoints}* · Margin: *${md.margin}*\n`;
    await reply(ctx.sock, ctx.msg, text);
  });
}
const P_ = PREFIX;
defineSport("football", "f", "⚽");
defineSport("basketball", "b", "🏀");

handlers["sports"] = (ctx) => safe(ctx, async () => {
  let txt = `🏟️ *LIVE SCOREBOARD*\n${LINE}\n\n`;
  let any = false, lastErr = null;
  for (const [sport, emoji] of [["football", "⚽"], ["basketball", "🏀"]]) {
    try {
      const matches = (await dtFetch(`/${sport}/live`)).matches || [];
      if (matches.length) {
        any = true;
        txt += `${emoji} *${sport.toUpperCase()} — ${matches.length} live*\n\n`;
        matches.slice(0, 8).forEach((m, i) => { txt += matchLine(m, i + 1); });
        txt += "\n";
      }
    } catch (e) { lastErr = e; }
  }
  if (!any && lastErr && !sportsApi.hasKey()) throw lastErr;
  if (!any) txt += "📭 No live games right now. Check back later!";
  await reply(ctx.sock, ctx.msg, txt);
});

// ═══ SportsNow (no key): .snlive .snleagues .snnews .snfetch ═══
const guess = (o, ...paths) => {
  for (const p of paths) {
    const v = p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
};
function snMatchLine(m, i) {
  const home = guess(m, "team1.name", "homeTeam.name", "homeTeam") || "?";
  const away = guess(m, "team2.name", "awayTeam.name", "awayTeam") || "?";
  const s1 = guess(m, "team1.score", "homeScore", "score1");
  const s2 = guess(m, "team2.score", "awayScore", "score2");
  const score = s1 !== undefined && s2 !== undefined ? `*${s1} — ${s2}*` : "vs";
  const league = guess(m, "leagueName", "league.name", "league");
  const status = guess(m, "statusText", "matchStatus", "status", "state", "startTimeText");
  return `*${i}.* ${home}  ${score}  ${away}\n     ${league ? `🏆 ${league}` : ""}${league && status ? " · " : ""}${status ? `⏱ ${status}` : ""}\n`;
}


// SportsNow fixtures are sent as a thumbnail carousel. Team crests are preferred;
// league artwork is used as a fallback when the feed provides it.
const snGuess = (o, ...paths) => {
  for (const p of paths) {
    const v = p.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return undefined;
};
const snImage = (m) => {
  const value = snGuess(m,
    "team1.logoUrl", "team1.logo", "team1.icon", "team1.image",
    "team2.logoUrl", "team2.logo", "team2.icon", "team2.image",
    "leagueLogo", "league.logoUrl", "league.logo", "league.icon", "cover", "thumbnail", "image");
  let url = typeof value === "string" ? value : snGuess(value || {}, "url", "imageUrl", "src");
  if (!url) return null;
  if (url.startsWith("//")) return `https:${url}`;
  if (url.startsWith("/")) return `https://sportsnow.top${url}`;
  return url;
};
const snTeam = (m, n) => snGuess(m, `team${n}.name`, `${n === 1 ? "homeTeam" : "awayTeam"}.name`, n === 1 ? "homeTeam" : "awayTeam") || (n === 1 ? "Home" : "Away");
const snFixtureTime = (m) => snGuess(m, "matchTimeText", "startTimeText", "timeText", "matchTime", "startTime", "matchDate") || "Time TBA";

handlers["snfixtures"] = handlers["fixtures"] = handlers["fx"] = (ctx) => safe(ctx, async () => {
  const sport = ["football", "basketball"].includes((ctx.parts[0] || "").toLowerCase()) ? ctx.parts[0].toLowerCase() : null;
  const fixtures = await sportsNow.fixtureMatches(sport);
  if (!fixtures.length) throw new Error("No upcoming fixtures found right now");
  const IM = proto.Message.InteractiveMessage;
  const cards = [];
  for (const m of fixtures.slice(0, 10)) {
    const thumbnail = snImage(m);
    if (!thumbnail) continue;
    try {
      const media = await generateWAMessageContent({ image: { url: thumbnail } }, { upload: ctx.sock.waUploadToServer });
      const league = snGuess(m, "leagueName", "league.name", "league") || "SportsNow";
      const status = snGuess(m, "statusText", "matchStatus", "status") || "Upcoming";
      const body = `⚽ ${snTeam(m, 1)}

🆚

${snTeam(m, 2)}

🏆 ${league}
🗓 ${snFixtureTime(m)}
${status}`;
      cards.push({
        header: IM.Header.create({ hasMediaAttachment: true, imageMessage: media.imageMessage }),
        body: IM.Body.create({ text: body.slice(0, 900) }),
        footer: IM.Footer.create({ text: "SPORTSNOW • FIXTURES" }),
        nativeFlowMessage: IM.NativeFlowMessage.create({ buttons: [{
          name: "cta_url",
          buttonParamsJson: JSON.stringify({ display_text: "Open SportsNow", url: "https://sportsnow.top/", merchant_url: "https://sportsnow.top/" }),
        }] }),
      });
    } catch (e) { console.warn("[sportsnow fixtures] thumbnail skipped:", e.message); }
  }
  if (!cards.length) {
    let text = `📅 *SPORTSNOW UPCOMING FIXTURES*\n${LINE}\n\n`;
    fixtures.slice(0, 15).forEach((m, i) => { text += `*${i + 1}.* ${snTeam(m, 1)} vs ${snTeam(m, 2)}\n   🗓 ${snFixtureTime(m)}\n\n`; });
    return reply(ctx.sock, ctx.msg, text + "\n_The feed did not provide thumbnail images for these fixtures._");
  }
  await relayNative(ctx.sock, ctx.jid, ctx.msg, IM.create({
    body: IM.Body.create({ text: `📅 SPORTSNOW FIXTURES\n${cards.length} upcoming matches • swipe to browse →` }),
    footer: IM.Footer.create({ text: "MOONIX MD" }),
    header: IM.Header.create({ title: "UPCOMING FIXTURES", hasMediaAttachment: false }),
    carouselMessage: IM.CarouselMessage.create({ cards, messageVersion: 1 }),
  }));
});

handlers["snlive"] = (ctx) => safe(ctx, async () => {
  const sport = ["football", "basketball"].includes((ctx.parts[0] || "").toLowerCase()) ? ctx.parts[0].toLowerCase() : null;
  const matches = await sportsNow.liveMatches(sport);
  if (!matches.length) throw new Error("No matches listed right now");
  let text = `📡 *SPORTSNOW ${sport ? sport.toUpperCase() : "MATCHES"}*\n📊 ${matches.length} match${matches.length === 1 ? "" : "es"}\n${LINE}\n\n`;
  matches.slice(0, 20).forEach((m, i) => { text += snMatchLine(m, i + 1); });
  text += `\n💡 ${P_}snlive football | basketball — filter by sport`;
  await reply(ctx.sock, ctx.msg, text);
});

handlers["snleagues"] = (ctx) => safe(ctx, async () => {
  const groups = await sportsNow.leagueBoard();
  if (!groups.length) throw new Error("No leagues listed right now");
  let text = `🏆 *SPORTSNOW LEAGUES*\n${LINE}\n\n`;
  for (const g of groups) {
    const leagues = g.leagueList || [];
    text += `*${String(g.leagueType || "other").toUpperCase()}* (${leagues.length})\n`;
    text += leagues.slice(0, 25).map((l) => `• ${l.leagueName}`).join("\n") + (leagues.length > 25 ? `\n…and ${leagues.length - 25} more` : "") + "\n\n";
  }
  await reply(ctx.sock, ctx.msg, text);
});

handlers["snnews"] = (ctx) => safe(ctx, async () => {
  const arg = ctx.parts[0];
  if (arg && /^\d{4,}$/.test(arg)) { // .snnews <id> → article
    const d = await sportsNow.newsDetail(arg);
    const title = guess(d, "title", "item.title", "detail.title") || "News";
    const body = String(guess(d, "content", "summary", "description", "item.content", "detail.content") || "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return reply(ctx.sock, ctx.msg, `📰 *${title}*\n\n${body ? body.slice(0, 1500) + (body.length > 1500 ? "…" : "") : "_No article text available._"}`);
  }
  const page = parseInt(arg, 10) || 1;
  const data = await sportsNow.trendingNews(page);
  const items = data?.items || [];
  if (!items.length) throw new Error("No news right now");
  let text = `📰 *SPORTSNOW TRENDING*\n${LINE}\n\n`;
  items.slice(0, 12).forEach((n, i) => { text += `*${i + 1}.* ${n.title}\n     🆔 \`${n.id}\`\n`; });
  text += `\n💡 ${P_}snnews <id> — read an article · ${P_}snnews ${page + 1} — next page`;
  await reply(ctx.sock, ctx.msg, text);
});

// .snfetch [live|news] [football|basketball] — owner only: dump everything to JSON files and send the summary
let snFetching = false;
handlers["snfetch"] = async (ctx) => {
  const { sock, msg, jid, parts, isOwner } = ctx;
  if (!isOwner) return reply(sock, msg, "❌ *Owner only!*");
  if (snFetching) return reply(sock, msg, "⏳ A SportsNow fetch is already running.");
  const args = parts.map((p) => p.toLowerCase());
  const live = !args.includes("news") || args.includes("live");
  const news = !args.includes("live") || args.includes("news");
  const sport = args.find((a) => ["football", "basketball"].includes(a)) || null;
  const outDir = pathS.join(pathS.resolve(process.env.DATA_DIR || "./data"), "sportsnow-data");
  snFetching = true;
  await reply(sock, msg, `⏳ *SportsNow fetch started* (${[live && "live", news && "news"].filter(Boolean).join(" + ")}${sport ? `, ${sport}` : ""}).\nThis makes hundreds of requests and can take several minutes — I'll message you when it's done.`);
  try {
    const summary = await sportsNow.dump({ outDir, live, news, sport });
    const file = pathS.join(outDir, "summary.json");
    await sock.sendMessage(jid, { document: fsS.readFileSync(file), mimetype: "application/json", fileName: "sportsnow-summary.json", caption: wrapCaption(`✅ *SportsNow fetch complete*\n📁 Files saved on the server in:\n${outDir}`) }, { quoted: msg });
  } catch (err) {
    await reply(sock, msg, `❌ *SportsNow fetch failed:* ${err.message}`);
  } finally {
    snFetching = false;
  }
};

// Short aliases for frequently used SportsNow commands.
handlers["slive"] = handlers["snlive"];
handlers["snews"] = handlers["snnews"];
handlers["sleagues"] = handlers["snleagues"];

module.exports = Object.assign({
  category: "sports",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
