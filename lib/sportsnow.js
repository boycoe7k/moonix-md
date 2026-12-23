// lib/sportsnow.js — keyless sports data from the sportsnow.top API
// (ported from the DaraTech sportsnow_fetch plugin: the CLI dumper is kept as dump(), and chat-friendly
//  live/news/league helpers were added on top of the same endpoints).
const fs = require("fs");
const path = require("path");

const BASE = "https://h5-sport-api.aoneroom.com/wefeed-h5api-bff";
const SITE = "https://sportsnow.top";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";
const HEADERS = {
  "user-agent": UA,
  accept: "application/json, text/plain, */*",
  "accept-language": "en-US,en;q=0.9",
  referer: SITE + "/",
  origin: SITE,
};

// ── Light calls used by the chat commands ───────────────────────────────────
async function api(pathAndQuery) {
  const res = await fetch(BASE + pathAndQuery, { headers: HEADERS, signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`sportsnow returned HTTP ${res.status} (not JSON)`); }
  if (json.code !== 0) throw new Error(json.message || `sportsnow error code ${json.code}`);
  return json.data;
}

/** Live/current matches, optionally one sport ("football" | "basketball"). */
async function liveMatches(sport) {
  const data = await api("/live/match-list-v5?sportType=football");
  const list = data?.list || [];
  return sport ? list.filter((m) => String(m.type || "").toLowerCase() === sport) : list;
}
/** Scheduled fixtures from the same mixed match feed, optionally filtered by sport. */
async function fixtureMatches(sport) {
  const data = await api("/live/match-list-v5?sportType=football");
  const list = data?.list || [];
  const now = Date.now();
  const filtered = list.filter((m) => {
    if (sport && String(m.type || "").toLowerCase() !== sport) return false;
    const status = String(m.statusText || m.matchStatus || m.status || m.state || "").toLowerCase();
    if (/live|playing|finished|ended|full.?time|\bft\b/.test(status)) return false;
    const rawTime = m.matchTime || m.startTime || m.startTimestamp || m.matchTimeStamp || m.timestamp;
    if (rawTime != null && rawTime !== "") {
      let stamp = Number(rawTime);
      if (!Number.isFinite(stamp)) stamp = Date.parse(rawTime);
      else if (stamp < 1e12) stamp *= 1000;
      if (Number.isFinite(stamp)) return stamp >= now - 5 * 60 * 1000;
    }
    return /upcoming|not started|scheduled|未开始/i.test(status);
  });
  return filtered.sort((a, b) => {
    const time = (m) => { let v = m.matchTime || m.startTime || m.startTimestamp || m.matchTimeStamp || m.timestamp || 0; let n = Number(v); if (!Number.isFinite(n)) n = Date.parse(v) || 0; else if (n && n < 1e12) n *= 1000; return n; };
    return time(a) - time(b);
  });
}
/** League directory grouped by sport: [{ leagueType, leagueList: [{ leagueId, leagueName }] }] */
async function leagueBoard() { return (await api("/live/match-board-league"))?.list || []; }
async function trendingNews(page) { return api(`/news/trending${page && page > 1 ? `?page=${page}` : ""}`); }
async function newsDetail(id) { return api(`/news/detail?id=${encodeURIComponent(id)}`); }

// ── Full data dump (the original script) ────────────────────────────────────
/** Pull everything into <outDir> as JSON files. onLog receives progress lines. Returns the summary object. */
async function dump({ outDir, live = true, news = true, sport = null, onLog = () => {} }) {
  const OUT = outDir;
  const log = (...a) => onLog(a.join(" "));
  fs.mkdirSync(OUT, { recursive: true });
  async function getJSON(url, label) {
    const started = Date.now();
    let res, text;
    try {
      res = await fetch(url, { headers: HEADERS });
      text = await res.text();
    } catch (err) {
      log(`  ${label || url}: NETWORK FAIL ${err.message}`);
      return null;
    }
    const ms = Date.now() - started;
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (err) {
      log(`  ${label || url}: HTTP ${res.status} but not JSON (${text.slice(0, 80)})`);
      return null;
    }
    if (json.code !== 0) {
      log(`  ${label || url}: HTTP ${res.status} code=${json.code} ${json.message || ""}`);
    } else {
      log(`  ${label || url}: ok ${res.status} ${ms}ms ${text.length}b`);
    }
    return { url, status: res.status, json, raw: text, fetchedAt: new Date().toISOString() };
  }

  function save(name, payload) {
    const file = path.join(OUT, name);
    fs.writeFileSync(file, JSON.stringify(payload, null, 2));
    return file;
  }

  function saveRaw(name, text) {
    const file = path.join(OUT, name);
    fs.writeFileSync(file, text);
    return file;
  }

  // --- live ---------------------------------------------------------------------

  async function pullLive(sportFilter) {
    log("\n[live]");

    const leagueTab = await getJSON(`${BASE}/live/league-tab`, "league-tab");
    if (leagueTab) save("live.league-tab.json", leagueTab.json);

    // full league directory, already grouped by sport
    const board = await getJSON(`${BASE}/live/match-board-league`, "match-board-league");
    if (board) {
      save("live.match-board-league.json", board.json);
      const groups = (board.json.data && board.json.data.list) || [];
      for (const g of groups) {
        const t = (g.leagueType || "other").toLowerCase();
        save(`live.match-board-league.${t}.json`, { leagueType: g.leagueType, count: (g.leagueList || []).length, leagues: g.leagueList || [] });
      }
      log(`  league board groups: ${groups.map(g => g.leagueType + "=" + (g.leagueList || []).length).join(" ")}`);
    }

    // aggregate carries the cross-sport match list
    const aggregate = await getJSON(`${BASE}/sport/aggregate-v1?leagueId=0`, "aggregate-v1");
    if (aggregate) save("sport.aggregate-v1.json", aggregate.json);

    // the app requests match-list-v5 per sport, but the server answers the same mixed
    // list either way, so pull once and split by each item's own type field.
    const matchList = await getJSON(`${BASE}/live/match-list-v5?sportType=football`, "match-list-v5");
    if (matchList) save("live.match-list-v5.json", matchList.json);

    const items =
      (matchList && matchList.json && matchList.json.data && matchList.json.data.list) || [];

    const bySport = { football: [], basketball: [], other: [] };
    for (const m of items) {
      const t = (m.type || "").toLowerCase();
      if (t === "football") bySport.football.push(m);
      else if (t === "basketball") bySport.basketball.push(m);
      else bySport.other.push(m);
    }

    save("live.match-list.football.json", { count: bySport.football.length, matches: bySport.football });
    save("live.match-list.basketball.json", { count: bySport.basketball.length, matches: bySport.basketball });
    if (bySport.other.length) save("live.match-list.other.json", { count: bySport.other.length, matches: bySport.other });
    log(`  split: football=${bySport.football.length} basketball=${bySport.basketball.length} other=${bySport.other.length}`);

    // detail for each match, both sports, in its own file
    const wants = (t) => !sportFilter || t === sportFilter;
    const detailsDir = path.join(OUT, "match-detail");
    fs.mkdirSync(detailsDir, { recursive: true });

    const toFetch = [];
    for (const t of ["football", "basketball"]) {
      if (!wants(t)) continue;
      for (const m of bySport[t]) toFetch.push({ id: m.id, type: t, name: `${m.team1?.name || "?"} vs ${m.team2?.name || "?"}` });
    }
    log(`  match-detail: ${toFetch.length} matches`);

    const details = { football: [], basketball: [] };
    const events = [];
    const lineups = [];
    const h2h = [];
    for (const m of toFetch) {
      const d = await getJSON(`${BASE}/live/match-detail?id=${m.id}`, `detail ${m.type} ${m.id}`);
      if (d) {
        const entry = { id: m.id, type: m.type, name: m.name, ...d.json };
        details[m.type].push(entry);
        saveRaw(path.join("match-detail", `${m.type}-${m.id}.json`), d.raw);
      }
      const ev = await getJSON(`${BASE}/live/match-events?match_id=${m.id}`, `events ${m.type} ${m.id}`);
      if (ev) { events.push({ matchId: m.id, type: m.type, name: m.name, ...ev.json }); saveRaw(path.join("match-detail", `${m.type}-${m.id}.events.json`), ev.raw); }
      const lu = await getJSON(`${BASE}/live/match-lineup?match_id=${m.id}`, `lineup ${m.type} ${m.id}`);
      if (lu) { lineups.push({ matchId: m.id, type: m.type, name: m.name, ...lu.json }); saveRaw(path.join("match-detail", `${m.type}-${m.id}.lineup.json`), lu.raw); }
      const hh = await getJSON(`${BASE}/live/match-h2h?match_id=${m.id}`, `h2h ${m.type} ${m.id}`);
      if (hh) { h2h.push({ matchId: m.id, type: m.type, name: m.name, ...hh.json }); saveRaw(path.join("match-detail", `${m.type}-${m.id}.h2h.json`), hh.raw); }
      await new Promise((r) => setTimeout(r, 120));
    }
    save("live.match-events.json", { count: events.length, matches: events });
    save("live.match-lineup.json", { count: lineups.length, matches: lineups });
    save("live.match-h2h.json", { count: h2h.length, matches: h2h });
    log(`  events=${events.length} lineups=${lineups.length} h2h=${h2h.length}`);
    save("live.match-detail.football.json", { count: details.football.length, matches: details.football });
    save("live.match-detail.basketball.json", { count: details.basketball.length, matches: details.basketball });
    log(`  detail saved: football=${details.football.length} basketball=${details.basketball.length}`);

    // league rankings for every league in the tab, football and basketball
    const leagues = (leagueTab && leagueTab.json && leagueTab.json.data && leagueTab.json.data.list) || [];
    log(`  league-ranking-list: ${leagues.length} leagues`);
    const rankings = [];
    for (const lg of leagues) {
      if (lg.id === "0") continue;
      const r = await getJSON(`${BASE}/live/league-ranking-list?leagueId=${lg.id}`, `ranking ${lg.localName || lg.id}`);
      if (r) rankings.push({ leagueId: lg.id, league: lg.localName || lg.name, ...r.json });
      await new Promise((res) => setTimeout(res, 120));
    }
    save("live.league-ranking-list.json", { count: rankings.length, leagues: rankings });
    log(`  rankings saved: ${rankings.length}`);

    // teams per league with vote counts and stats
    log(`  league-team-vote-list: ${leagues.length} leagues`);
    const teamLists = [];
    for (const lg of leagues) {
      if (lg.id === "0") continue;
      const tl = await getJSON(`${BASE}/live/league-team-vote-list?leagueId=${lg.id}`, `teams ${lg.localName || lg.id}`);
      if (tl) teamLists.push({ leagueId: lg.id, league: lg.localName || lg.name, ...tl.json });
      await new Promise((res) => setTimeout(res, 120));
    }
    save("live.league-team-vote-list.json", { count: teamLists.length, leagues: teamLists });
    log(`  team lists saved: ${teamLists.length}`);

    // full league standings per league from the board directory
    const boardGroups = (board && board.json && board.json.data && board.json.data.list) || [];
    const boardLeagues = [];
    for (const g of boardGroups) for (const l of (g.leagueList || [])) boardLeagues.push({ id: l.leagueId, name: l.leagueName, type: g.leagueType });
    log(`  league-team-list: ${boardLeagues.length} leagues`);
    const standings = [];
    for (const lg of boardLeagues) {
      const st = await getJSON(`${BASE}/live/league-team-list?leagueId=${lg.id}`, `standings ${lg.name}`);
      if (st) standings.push({ leagueId: lg.id, league: lg.name, type: lg.type, ...st.json });
      await new Promise((r) => setTimeout(r, 120));
    }
    save("live.league-team-list.json", { count: standings.length, leagues: standings });
    log(`  standings saved: ${standings.length}`);

    // aggregate-v2: highlights, replays, betting odds, latest finished matches
    const agg2 = await getJSON(`${BASE}/sport/aggregate-v2`, "aggregate-v2");
    if (agg2 && agg2.json && agg2.json.data) {
      const d = agg2.json.data;
      save("sport.aggregate-v2.json", agg2.json);
      save("sport.aggregate-v2.highlights.json", { count: (d.highlightList || []).length, items: d.highlightList || [] });
      save("sport.aggregate-v2.replays.json", { count: (d.replayList || []).length, items: d.replayList || [] });
      save("sport.aggregate-v2.odds.json", { count: (d.marketOddsList || []).length, items: d.marketOddsList || [] });
      save("sport.aggregate-v2.latest.json", { count: (d.latestMatchList || []).length, items: d.latestMatchList || [] });
      log(`  aggregate-v2: highlights=${(d.highlightList||[]).length} replays=${(d.replayList||[]).length} odds=${(d.marketOddsList||[]).length} latest=${(d.latestMatchList||[]).length}`);
    }

    return { leagueTab, aggregate, matchList, bySport, details, rankings, events, lineups, h2h, standings, agg2 };
  }

  // --- news ---------------------------------------------------------------------

  async function pullNews() {
    log("\n[news]");

    const trending = await getJSON(`${BASE}/news/trending`, "news/trending");
    if (!trending) return;
    save("news.trending.json", trending.json);

    const items = (trending.json.data && trending.json.data.items) || [];
    log(`  trending items: ${items.length}`);

    const detailDir = path.join(OUT, "news-detail");
    fs.mkdirSync(detailDir, { recursive: true });

    const details = [];
    for (const it of items) {
      const d = await getJSON(`${BASE}/news/detail?id=${it.id}`, `news ${it.id}`);
      if (!d) continue;
      details.push({ id: it.id, title: it.title, ...d.json });
      saveRaw(path.join("news-detail", `${it.id}.json`), d.raw);
      await new Promise((r) => setTimeout(r, 120));
    }
    save("news.detail.json", { count: details.length, items: details });
    log(`  news detail saved: ${details.length}`);

    // tag directory and a feed per tag
    const tags = await getJSON(`${BASE}/news/tags`, "news/tags");
    if (tags) {
      save("news.tags.json", tags.json);
      const tagList = (tags.json.data && tags.json.data.tags) || [];
      log(`  news tags: ${tagList.length}`);
      const perTag = [];
      for (const t of tagList) {
        const res = await fetch(`${BASE}/news/trending-tag`, {
          method: "POST",
          headers: { ...HEADERS, "content-type": "application/json" },
          body: JSON.stringify({ tagName: t.tagName }),
        }).then(r => r.text()).catch(() => null);
        if (!res) continue;
        try {
          const j = JSON.parse(res);
          perTag.push({ tag: t.tagName, ...j });
          log(`  tag ${t.tagName}: ${(j.data && j.data.items && j.data.items.length) || 0} items`);
        } catch (e) {
          log(`  tag ${t.tagName}: bad json`);
        }
        await new Promise(r => setTimeout(r, 120));
      }
      save("news.by-tag.json", { count: perTag.length, tags: perTag });
    }

    // pager: keep pulling while hasMore, cap at 5 pages to stay polite
    let page = trending.json.data.pager && trending.json.data.pager.nextPage;
    const extra = [];
    for (let i = 0; i < 5 && page; i++) {
      const next = await getJSON(`${BASE}/news/trending?page=${page}`, `news/trending page ${page}`);
      if (!next) break;
      const list = (next.json.data && next.json.data.items) || [];
      extra.push(...list);
      page = next.json.data.pager && next.json.data.pager.nextPage;
      if (!list.length) break;
    }
    if (extra.length) {
      save("news.trending.more.json", { count: extra.length, items: extra });
      log(`  more news: ${extra.length}`);
    }
  }


  const summary = { fetchedAt: new Date().toISOString(), base: BASE };
  if (live) {
    const l = await pullLive(sport);
    summary.live = {
      leagues: l.leagueTab?.json?.data?.list?.length || 0,
      football: l.bySport.football.length,
      basketball: l.bySport.basketball.length,
      footballDetails: l.details.football.length,
      basketballDetails: l.details.basketball.length,
      rankings: l.rankings.length,
      events: l.events.length,
      lineups: l.lineups.length,
      h2h: l.h2h.length,
      standings: l.standings.length,
    };
  }
  if (news) await pullNews();
  save("summary.json", summary);
  log("done. files in " + OUT);
  return summary;
}

module.exports = { api, liveMatches, fixtureMatches, leagueBoard, trendingNews, newsDetail, dump };
