// lib/ssstik.js — SSSTik.io TikTok scraper (ported from the DaraTech ssstik plugin; the standalone HTTP
// server was dropped — the bot calls scrape() directly). Returns no-watermark / HD / SD / MP3 / photo links.
// NOTE: unlike .tt (which runs yt-dlp locally), this talks to the third-party site ssstik.io.
const http = require("http");
const https = require("https");
const { URL, URLSearchParams } = require("url");

const BASE = "https://ssstik.io";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const TIKTOK_RE = /https?:\/\/(?:(?:www|m|vm|vt|lite)\.)?tiktok\.com\/[^\s]+|https?:\/\/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9]+/i;

function req(url, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === "https:" ? https : http;
    const r = lib.request({
      hostname: u.hostname, family: 4, port: u.port || (u.protocol === "https:" ? 443 : 80),
      path: u.pathname + u.search, method: opts.method || "GET", headers: opts.headers || {}, timeout: opts.timeout || 25000,
    }, (res) => {
      const chunks = [];
      res.on("data", (d) => chunks.push(d));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    r.on("error", reject);
    r.on("timeout", () => { r.destroy(); reject(new Error("timeout")); });
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

async function getToken() {
  const { status, body } = await req(BASE + "/", { headers: { "User-Agent": UA, Accept: "text/html", "Accept-Language": "en-US,en;q=0.9" } });
  if (status !== 200) throw new Error("homepage HTTP " + status);
  const m = body.match(/s_tt\s*=\s*'([^']+)'/i) || body.match(/name=["']tt["']\s+value=["']([^"']+)["']/i);
  if (!m || !m[1]) throw new Error("tt token not found");
  return m[1];
}

function classify(cls, text) {
  const c = (cls || "").toLowerCase();
  const t = (text || "").toLowerCase();
  if (/\bmusic\b/.test(c) || /mp3|audio|music/.test(t)) return "audio_mp3";
  if (/\bphoto\b|\bslider\b|\bimage\b/.test(c)) return "photo";
  if (/\bhd\b|high_quality|high-quality/.test(c) || /\bhd\b|1080|720/.test(t)) return "video_hd";
  if (/without_watermark/.test(c)) return "video_no_watermark";
  return "video_sd";
}

/** @returns {{author, description, thumbnail, downloads: {video_hd?, video_no_watermark?, video_sd?, audio_mp3?, photo?: string|object[]}, all: object[]}} */
async function scrape(tiktokUrl) {
  const tt = await getToken();
  const form = new URLSearchParams({ id: tiktokUrl, locale: "en", tt }).toString();
  const { status, body } = await req(BASE + "/abc?url=dl", {
    method: "POST", body: form, timeout: 30000,
    headers: {
      "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8", Origin: BASE, Referer: BASE + "/en",
      "HX-Request": "true", "HX-Target": "target", "HX-Current-URL": BASE + "/en", Accept: "*/*", "Accept-Language": "en-US,en;q=0.9",
    },
  });
  if (status !== 200) throw new Error("ssstik HTTP " + status);

  const authorM = body.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i);
  const author = authorM ? authorM[1].replace(/<[^>]+>/g, "").trim() : null;
  const descM = body.match(/class=["'][^"']*maintext[^"']*["'][^>]*>([\s\S]*?)<\//i);
  const description = descM ? descM[1].replace(/<[^>]+>/g, "").trim() : null;

  const links = [];
  const seen = new Set();
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(body))) {
    const attrs = m[1];
    const hrefM = attrs.match(/href=["']([^"']+)["']/i);
    if (!hrefM) continue;
    const href = hrefM[1];
    if (!href || href === "#" || href.startsWith("javascript:")) continue;
    const cls = (attrs.match(/class=["']([^"']+)["']/i) || [])[1] || "";
    if (!/download_link/.test(cls)) continue;
    const text = m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (seen.has(href)) continue;
    seen.add(href);
    links.push({ type: classify(cls, text), label: text, url: href });
  }

  const grouped = {};
  for (const l of links) (grouped[l.type] = grouped[l.type] || []).push({ label: l.label, url: l.url });
  const downloads = {};
  for (const [k, arr] of Object.entries(grouped)) downloads[k] = k === "photo" && arr.length > 1 ? arr : arr[0].url;
  if (!Object.keys(downloads).length) throw new Error("no download links in response");

  return {
    author, description,
    thumbnail: (body.match(/#mainpicture\s*\.result_overlay\s*\{[^}]*background-image\s*:\s*url\(["']?([^"')]+)/i) || [])[1] || null,
    downloads,
    all: links,
  };
}

module.exports = { scrape, TIKTOK_RE, UA };
