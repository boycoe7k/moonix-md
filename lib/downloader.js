// lib/downloader.js — LOCAL, self-hosted media downloader.
//
// This is video-download-api/src/server.js moved INSIDE the bot: no HTTP API, no API key,
// no external download service. Everything is done by spawning yt-dlp on this machine.
//   • platform detection (YouTube, TikTok, Facebook, Instagram)
//   • per-platform player-client fallbacks + retry on bot-check / transient errors
//   • optional proxy support (YTDLP_PROXY, or opt-in free-proxy rotation)
//   • YouTube search (scrapes youtube.com directly, yt-dlp "ytsearch" as fallback)
//   • size limit, temp-file cleanup, bounded concurrency
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawn, execFile } = require("child_process");
const axios = require("axios");

const DOWNLOAD_DIR = path.resolve(process.env.DOWNLOAD_DIR || path.join(os.tmpdir(), "moonix-downloads"));
const MAX_FILE_SIZE = Number(process.env.MAX_FILE_SIZE_MB || 100) * 1024 * 1024;
const JOB_TTL = Number(process.env.JOB_TTL_SECONDS || 3600) * 1000;
const MAX_CONCURRENT = Math.max(1, Number(process.env.DL_CONCURRENCY || 2));
const BIN_DIR = path.resolve(process.env.YTDLP_BIN_DIR || path.join(__dirname, "..", "bin"));
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
fs.mkdirSync(DOWNLOAD_DIR, { recursive: true });

// ── Platforms ────────────────────────────────────────────────────────────────
// To support another site yt-dlp can handle (Twitter/X, CapCut, ...) just add its hosts here.
const PLATFORMS = {
  youtube: { hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be", "youtube-nocookie.com", "www.youtube-nocookie.com"] },
  tiktok: { hosts: ["tiktok.com", "www.tiktok.com", "vm.tiktok.com", "vt.tiktok.com", "m.tiktok.com"] },
  facebook: { hosts: ["facebook.com", "www.facebook.com", "fb.watch", "m.facebook.com", "web.facebook.com"] },
  instagram: { hosts: ["instagram.com", "www.instagram.com", "m.instagram.com"] },
};

function detectPlatform(value) {
  try {
    const u = new URL(value);
    if (!["http:", "https:"].includes(u.protocol)) return null;
    const host = u.hostname.toLowerCase();
    for (const [name, cfg] of Object.entries(PLATFORMS)) {
      if (cfg.hosts.some((h) => host === h || host.endsWith("." + h))) return name;
    }
    return null;
  } catch {
    return null;
  }
}
const validUrl = (value) => detectPlatform(value) !== null;

// ── yt-dlp / ffmpeg discovery ────────────────────────────────────────────────
let ytdlpBin = null;
let ytdlpReady = null;

function run(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: opts.timeout || 20000 }, (err, stdout, stderr) => (err ? reject(err) : resolve({ stdout, stderr })));
  });
}

function releaseAsset() {
  const { platform, arch } = process;
  if (platform === "win32") return "yt-dlp.exe";
  if (platform === "darwin") return "yt-dlp_macos";
  if (platform === "linux") return arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
  return "yt-dlp";
}

/** Find yt-dlp (env path → PATH → ./bin) and download the official standalone build if missing. */
async function ensureYtDlp() {
  if (ytdlpBin) return ytdlpBin;
  if (ytdlpReady) return ytdlpReady;
  ytdlpReady = (async () => {
    const candidates = [process.env.YTDLP_PATH, "yt-dlp", path.join(BIN_DIR, releaseAsset())].filter(Boolean);
    for (const c of candidates) {
      try { await run(c, ["--version"], { timeout: 10000 }); ytdlpBin = c; return c; } catch {}
    }
    const asset = releaseAsset();
    const target = path.join(BIN_DIR, asset);
    console.log(`[downloader] yt-dlp not found — downloading ${asset} ...`);
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const res = await axios.get(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, {
      responseType: "arraybuffer", timeout: 120000, maxRedirects: 5,
    });
    fs.writeFileSync(target, Buffer.from(res.data), { mode: 0o755 });
    await run(target, ["--version"], { timeout: 15000 });
    ytdlpBin = target;
    console.log("[downloader] yt-dlp installed at", target);
    return target;
  })().catch((err) => {
    ytdlpReady = null;
    throw new Error(`yt-dlp is not available (${err.message}). Install it (pip install -U yt-dlp / apt install yt-dlp) or set YTDLP_PATH.`);
  });
  return ytdlpReady;
}

function ffmpegLocation() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { return require("ffmpeg-static") || null; } catch { return null; }
}

// Flags shared by every yt-dlp call.
function commonArgs(platform) {
  const a = ["--no-warnings", "--no-playlist"];
  const ff = ffmpegLocation();
  if (ff) a.push("--ffmpeg-location", ff);
  if (process.env.YTDLP_COOKIES && fs.existsSync(process.env.YTDLP_COOKIES)) a.push("--cookies", process.env.YTDLP_COOKIES);
  if (platform === "youtube") {
    a.push("--extractor-args", "youtube:player_skip=webpage,config,js");
    // Recent yt-dlp needs a JS runtime for some YouTube formats; the bot already runs on Node.
    if ((process.env.YTDLP_JS_RUNTIME || "node") !== "none") a.push("--js-runtimes", process.env.YTDLP_JS_RUNTIME || "node");
  }
  return a;
}

function runYtDlp(args, { timeoutMs = 15 * 60 * 1000 } = {}) {
  return new Promise(async (resolve, reject) => {
    let bin;
    try { bin = await ensureYtDlp(); } catch (e) { return reject(e); }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("yt-dlp timed out")); }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve({ stdout, stderr });
      // An older yt-dlp without --js-runtimes: retry once without it.
      if (/no such option: --js-runtimes|unrecognized arguments: --js-runtimes/i.test(stderr) && args.includes("--js-runtimes")) {
        const i = args.indexOf("--js-runtimes");
        const trimmed = args.slice(0, i).concat(args.slice(i + 2));
        return runYtDlp(trimmed, { timeoutMs }).then(resolve, reject);
      }
      reject(new Error(stderr.trim() || `yt-dlp exited with code ${code}`));
    });
  });
}

// ── Optional proxy support (ported from the API repo) ────────────────────────
// YTDLP_PROXY=http://user:pass@host:port always wins. Free-proxy rotation talks to a
// third-party list, so it is OFF unless you set YTDLP_FREE_PROXIES=1.
const FREE_PROXY_LIST_URL = "https://api.proxyscrape.com/v2/?request=displayproxies&protocol=http&timeout=5000&country=all&ssl=yes&anonymity=all";
let cachedProxies = { list: [], at: 0, fetchedAt: 0 };
const badProxies = new Map();
const PROXY_BAD_TTL = 15 * 60_000;

async function getProxyList() {
  if (cachedProxies.list.length && Date.now() - cachedProxies.fetchedAt < 10 * 60_000) return cachedProxies.list;
  try {
    const res = await axios.get(FREE_PROXY_LIST_URL, { timeout: 8000, responseType: "text" });
    const list = String(res.data).split(/\r?\n/).map((l) => l.trim()).filter((l) => /^\d+\.\d+\.\d+\.\d+:\d{2,5}$/.test(l)).slice(0, 25);
    cachedProxies = { list, at: 0, fetchedAt: Date.now() };
    return list;
  } catch {
    return cachedProxies.list;
  }
}

function probeProxy(proxyUrl) {
  return new Promise((resolve) => {
    try {
      const u = new URL(proxyUrl);
      const net = require("net");
      const sock = net.connect(Number(u.port), u.hostname, () => {
        sock.write(`CONNECT ${u.hostname}:${u.port} HTTP/1.1\r\nHost: ${u.hostname}:${u.port}\r\n\r\n`);
      });
      let buf = "";
      sock.on("data", (data) => {
        buf += data.toString();
        if (/HTTP\/1\.\d 2\d\d/.test(buf)) { sock.destroy(); resolve(true); }
        else if (/HTTP\/1\.\d (?!2\d\d)/.test(buf) || buf.length > 200) { sock.destroy(); resolve(false); }
      });
      sock.on("error", () => resolve(false));
      setTimeout(() => { sock.destroy(); resolve(false); }, 8000);
    } catch { resolve(false); }
  });
}

function verifyProxyFunctionally(proxyUrl) {
  return new Promise((resolve) => {
    try {
      const net = require("net");
      const tls = require("tls");
      const u = new URL(proxyUrl);
      const sock = net.connect(Number(u.port), u.hostname, () => {
        sock.write("CONNECT www.youtube.com:443 HTTP/1.1\r\nHost: www.youtube.com:443\r\n\r\n");
      });
      let buf = "";
      sock.on("data", (data) => {
        buf += data.toString();
        if (/HTTP\/1\.\d 2\d\d/.test(buf)) {
          sock.removeAllListeners("data");
          const tlsSock = tls.connect({ host: "www.youtube.com", servername: "www.youtube.com", socket: sock }, () => {
            tlsSock.write(`GET / HTTP/1.1\r\nHost: www.youtube.com\r\nUser-Agent: ${UA}\r\nAccept: text/html\r\nConnection: close\r\n\r\n`);
            let tbuf = "";
            tlsSock.on("data", (d) => {
              tbuf += d.toString();
              const m = tbuf.match(/HTTP\/1\.\d (\d+)/);
              if (m) { tlsSock.destroy(); resolve(m[1] === "403" ? "banned" : true); }
              if (tbuf.length > 2000) { tlsSock.destroy(); resolve(true); }
            });
            tlsSock.on("error", () => resolve(false));
            setTimeout(() => { tlsSock.destroy(); resolve(false); }, 8000);
          });
          tlsSock.on("error", () => resolve(false));
          setTimeout(() => { tlsSock.destroy(); resolve(false); }, 12000);
        } else if (/HTTP\/1\.\d (?!2\d\d)/.test(buf) || buf.length > 200) { sock.destroy(); resolve(false); }
      });
      sock.on("error", () => resolve(false));
      setTimeout(() => { sock.destroy(); resolve(false); }, 15000);
    } catch { resolve(false); }
  });
}

async function pickWorkingProxy() {
  if (process.env.YTDLP_PROXY) return process.env.YTDLP_PROXY;
  if (process.env.YTDLP_FREE_PROXIES !== "1") return "";
  const list = await getProxyList();
  if (!list.length) return "";
  const now = Date.now();
  for (let n = 0; n < Math.min(6, list.length); n++) {
    const candidate = list[cachedProxies.at % list.length];
    cachedProxies.at += 1;
    const bad = badProxies.get(candidate);
    if (bad && now - bad < PROXY_BAD_TTL) continue;
    if (!(await probeProxy(`http://${candidate}`))) continue;
    const check = await verifyProxyFunctionally(`http://${candidate}`);
    if (check === "banned") { badProxies.set(candidate, now); continue; }
    if (check) return `http://${candidate}`;
  }
  return "";
}

// ── Info ─────────────────────────────────────────────────────────────────────
const RETRYABLE = /(sign in|not a bot|reloaded|timed out|blocked|403|429|rehydration|connection aborted|remote end closed)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function infoClients(pf) {
  if (pf === "youtube") return ["android,web_embedded", "tv,web_safari", "web_embedded", null];
  if (pf === "tiktok") return ["tiktok", "tiktok_embedded", null];
  return [null];
}
function downloadClients(pf) {
  if (pf === "youtube") return ["android,web_embedded", "web_embedded", "tv,web_safari"];
  if (pf === "tiktok") return ["tiktok", "tiktok_embedded"];
  return [null];
}

function extractMediaInfo(info, platform) {
  return {
    id: info.id,
    platform,
    title: info.title,
    uploader: info.uploader || info.channel || info.uploader_id,
    duration: info.duration,
    thumbnail: info.thumbnail,
    webpageUrl: info.webpage_url,
    isLive: Boolean(info.is_live),
  };
}

async function mediaInfo(url) {
  const platform = detectPlatform(url);
  if (!platform) throw new Error("Unsupported link. Supported: YouTube, TikTok, Facebook, Instagram.");
  let lastErr = null;
  let proxy = process.env.YTDLP_PROXY || "";
  for (const [attempt, client] of infoClients(platform).entries()) {
    const args = [...commonArgs(platform), "--dump-single-json", "--skip-download", "--extractor-retries", "2", "--socket-timeout", "12"];
    if (attempt > 0 && !proxy) proxy = await pickWorkingProxy().catch(() => "");
    if (proxy) args.push("--proxy", proxy);
    if (client && platform === "youtube") args.push("--extractor-args", `youtube:player_client=${client}`);
    args.push(url);
    try {
      const { stdout } = await runYtDlp(args, { timeoutMs: 60000 });
      return extractMediaInfo(JSON.parse(stdout), platform);
    } catch (err) {
      lastErr = err;
      if (RETRYABLE.test(err.message || "")) continue;
      throw err;
    }
  }
  throw lastErr;
}

// ── Download ─────────────────────────────────────────────────────────────────
let active = 0;
const waiting = [];
async function withSlot(fn) {
  if (active >= MAX_CONCURRENT) await new Promise((r) => waiting.push(r));
  active++;
  try { return await fn(); } finally { active--; waiting.shift()?.(); }
}

function buildFormat(type, quality) {
  if (type === "audio") return "bestaudio/best";
  if (quality === "best") return "bv*+ba/b";
  const q = Number(String(quality).replace(/\D/g, "")) || 720;
  // Prefer H.264/AAC so the mp4 plays everywhere in WhatsApp, then fall back to the API repo's selector.
  return `bv*[height<=${q}][vcodec~='^(avc|h264)']+ba[ext=m4a]/bv*[height<=${q}]+ba/b[height<=${q}]/b`;
}

/**
 * Download a link to a temp file.
 * @param {string} url
 * @param {{type?: "video"|"audio", quality?: string}} opts
 * @returns {Promise<{file: string, size: number, title: string, ext: string, platform: string, cleanup: () => void}>}
 */
function download(url, { type = "video", quality = "720p" } = {}) {
  return withSlot(async () => {
    const platform = detectPlatform(url);
    if (!platform) throw new Error("Unsupported link. Supported: YouTube, TikTok, Facebook, Instagram.");
    const id = crypto.randomBytes(7).toString("hex");
    const output = path.join(DOWNLOAD_DIR, `${id}.%(ext)s`);
    const isAudio = type === "audio";
    const outputExists = () => fs.readdirSync(DOWNLOAD_DIR).filter((f) => f.startsWith(`${id}.`) && !f.endsWith(".part")).map((f) => path.join(DOWNLOAD_DIR, f));
    const cleanupAll = () => outputExists().forEach((f) => { try { fs.unlinkSync(f); } catch {} });

    const baseArgs = () => {
      const a = [
        ...commonArgs(platform),
        "-f", buildFormat(type, quality),
        "-o", output,
        "--extractor-retries", "5",
        "--socket-timeout", "20",
        "--retries", "5",
        "--fragment-retries", "5",
        "--max-filesize", `${Math.floor(MAX_FILE_SIZE / 1024 / 1024)}M`,
        "--print", "after_move:%(title).150B",
        "--print", "after_move:filepath",
      ];
      // The API repo spaces out requests to avoid YouTube rate limits; other sites don't need it.
      if (platform === "youtube") a.push("--sleep-interval", "1", "--max-sleep-interval", "4");
      if (isAudio) a.push("-x", "--audio-format", "mp3", "--audio-quality", "0");
      else a.push("--merge-output-format", "mp4");
      return a;
    };

    const clients = downloadClients(platform);
    const attempts = 3;
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      const client = clients[i % clients.length];
      const args = baseArgs();
      let proxy = process.env.YTDLP_PROXY || "";
      if (!proxy && i > 0) proxy = await pickWorkingProxy().catch(() => "");
      if (proxy) args.push("--proxy", proxy);
      if (client && platform === "youtube") args.push("--extractor-args", `youtube:player_client=${client}`);
      args.push(url);
      try {
        const { stdout } = await runYtDlp(args);
        const lines = stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        let file = lines.length ? lines[lines.length - 1] : "";
        if (!file || !fs.existsSync(file)) file = outputExists()[0];
        if (!file) throw new Error("yt-dlp finished but produced no file");
        const stat = fs.statSync(file);
        if (stat.size > MAX_FILE_SIZE) {
          cleanupAll();
          throw Object.assign(new Error(`File is larger than the ${Math.round(MAX_FILE_SIZE / 1048576)}MB limit`), { fatal: true });
        }
        const title = lines.length > 1 ? lines[lines.length - 2] : "";
        return {
          file, size: stat.size, title: title && !title.includes(path.sep) ? title : "", ext: path.extname(file).slice(1), platform,
          cleanup: () => { try { fs.unlinkSync(file); } catch {} },
        };
      } catch (err) {
        lastErr = err;
        cleanupAll();
        if (err.fatal) throw err;
        if (/File is larger than|max-filesize/i.test(err.message || "")) throw new Error(`File is larger than the ${Math.round(MAX_FILE_SIZE / 1048576)}MB limit`);
        if (i < attempts - 1) await sleep(RETRYABLE.test(err.message || "") ? 1500 + Math.random() * 2000 : 2000 + Math.random() * 2000);
      }
    }
    throw lastErr || new Error("Download failed after all attempts");
  });
}

// Friendly one-line reason for the chat, instead of a raw yt-dlp stack of text.
function explainError(err) {
  const m = String(err?.message || err || "");
  if (/larger than/i.test(m)) return m;
  if (/yt-dlp is not available/i.test(m)) return "Downloader engine (yt-dlp) is not installed on this server.";
  if (/sign in|not a bot|confirm you’re not a bot|confirm you're not a bot/i.test(m)) return "YouTube temporarily blocked this request with a bot check. Moonix cannot complete this YouTube download right now. Try again later; other download platforms should continue working.";
  if (/private|login required|requires login|age/i.test(m)) return "That video is private, age-restricted or needs a login.";
  if (/unsupported url|unsupported link/i.test(m)) return "That link isn't supported. Supported: YouTube, TikTok, Facebook, Instagram.";
  if (/not available|unavailable|removed|404/i.test(m)) return "That video is unavailable.";
  if (/ffmpeg|ffprobe/i.test(m)) return "ffmpeg is missing on the server (needed to merge/convert).";
  return m.split("\n").pop().slice(0, 200) || "Download failed.";
}

// ── YouTube search ───────────────────────────────────────────────────────────
async function fetchYTSearchResults(query) {
  const res = await axios.get("https://www.youtube.com/results", {
    params: { search_query: query },
    headers: { "User-Agent": UA, "Accept-Language": "en-US,en;q=0.9", Cookie: "SOCS=CAI" },
    timeout: 15000,
    responseType: "text",
    transformResponse: (r) => r,
  });
  const m = String(res.data).match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!m) throw new Error("YouTube search response could not be parsed");
  const data = JSON.parse(m[1]);
  const items = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    const vr = node.videoRenderer || node.richItemRenderer?.content?.videoRenderer || null;
    if (vr) {
      const videoId = vr.videoId;
      const title = (vr.title?.runs || []).map((r) => r.text).join("");
      const thumbs = vr.thumbnail?.thumbnails || [];
      if (videoId && title) {
        items.push({
          videoId,
          title,
          channel: (vr.ownerText?.runs || []).map((r) => r.text).join(""),
          views: vr.viewCountText?.simpleText || "",
          published: vr.publishedTimeText?.simpleText || "",
          duration: vr.lengthText?.simpleText || "",
          thumbnail: [...thumbs].sort((a, b) => (b.width || 0) - (a.width || 0))[0]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          url: `https://www.youtube.com/watch?v=${videoId}`,
        });
      }
    }
    for (const key of Object.keys(node)) walk(node[key]);
  };
  walk(data);
  return items;
}

function fmtDuration(sec) {
  if (!sec) return "";
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** Search YouTube: direct scrape first, yt-dlp "ytsearch" if YouTube changed its page layout. */
async function searchYouTube(query, limit = 8) {
  try {
    const items = await fetchYTSearchResults(query);
    if (items.length) return items.slice(0, limit);
  } catch (err) {
    console.error("[search] scrape failed:", err.message);
  }
  const { stdout } = await runYtDlp([...commonArgs("youtube"), "--flat-playlist", "--dump-json", `ytsearch${limit}:${query}`], { timeoutMs: 45000 });
  return stdout.split(/\r?\n/).filter(Boolean).map((l) => {
    const v = JSON.parse(l);
    return {
      videoId: v.id,
      title: v.title,
      channel: v.channel || v.uploader || "",
      views: v.view_count ? String(v.view_count) : "",
      published: "",
      duration: fmtDuration(v.duration),
      thumbnail: v.thumbnails?.[v.thumbnails.length - 1]?.url || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${v.id}`,
    };
  });
}

// ── Housekeeping ─────────────────────────────────────────────────────────────
function sweep() {
  try {
    const cutoff = Date.now() - JOB_TTL;
    for (const f of fs.readdirSync(DOWNLOAD_DIR)) {
      const p = path.join(DOWNLOAD_DIR, f);
      try { if (fs.statSync(p).mtimeMs < cutoff) fs.unlinkSync(p); } catch {}
    }
  } catch {}
}
sweep();
setInterval(sweep, 10 * 60_000).unref();

module.exports = { detectPlatform, validUrl, mediaInfo, download, searchYouTube, explainError, ensureYtDlp, fmtDuration, DOWNLOAD_DIR, MAX_FILE_SIZE };
