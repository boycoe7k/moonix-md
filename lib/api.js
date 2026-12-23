// lib/api.js — external service clients (AI, lookups and uploads). Media editors run locally.
// (Video/audio downloading is NOT here: it runs locally in lib/downloader.js with yt-dlp.)
const axios = require("axios");
const FormData = require("form-data");
const { OpenAI } = require("openai");

// ── Keys / endpoints (env only, never hard-coded) ────────────────────────────
const REMOVEBG_KEY = process.env.REMOVEBG_KEY || "";
const UNSPLASH_KEY = process.env.UNSPLASH_KEY || "";
const IMGBB_API_KEY = process.env.IMGBB_API_KEY || "";
const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";
const CAIMEX_API_KEY = process.env.CAIMEX_API_KEY || "";
const CAIMEX_BASE_URL = (process.env.CAIMEX_BASE_URL || "https://api.caimex.ai/v1").replace(/\/$/, "");
const CAIMEX_MODEL = process.env.CAIMEX_MODEL || "caimex/auto";
const CAIMEX_IMAGE_MODEL = process.env.CAIMEX_IMAGE_MODEL || "gpt-image-1";
const CAIMEX_TTS_MODEL = process.env.CAIMEX_TTS_MODEL || "auto-tts";
const CAIMEX_STT_MODEL = process.env.CAIMEX_STT_MODEL || "auto-stt";
const CAIMEX_WEB_MODEL = process.env.CAIMEX_WEB_MODEL || "gpt-5-search-api";
const AI_PROVIDER = "caimex";

// ── Caimex AI (single provider for all Moonix AI commands) ───────────────────
let openai;
try {
  if (CAIMEX_API_KEY) openai = new OpenAI({ apiKey: CAIMEX_API_KEY, baseURL: CAIMEX_BASE_URL, timeout: 120000, maxRetries: 2 });
} catch (e) {
  console.error("Caimex client init error:", e.message);
}

function requireCaimex() {
  if (!openai) throw new Error("Caimex AI is not configured. Add CAIMEX_API_KEY to your deployment environment.");
  return openai;
}

async function askTextAI(prompt, options = {}) {
  const client = requireCaimex();
  const { system, model, ...params } = options || {};
  const messages = [];
  if (system) messages.push({ role: "system", content: system });
  messages.push({ role: "user", content: prompt });
  const response = await client.chat.completions.create({
    model: model || CAIMEX_MODEL,
    messages,
    ...params,
  });
  const text = response.choices?.[0]?.message?.content;
  const normalized = typeof text === "string" ? text.trim() : Array.isArray(text) ? text.map(x => x.text || "").join("\n").trim() : "";
  if (!normalized) throw new Error("Caimex returned no text.");
  return normalized;
}

async function generateImage(prompt) {
  requireCaimex();
  const response = await axios.post(`${CAIMEX_BASE_URL}/images/generations`, {
    model: CAIMEX_IMAGE_MODEL,
    prompt,
    size: process.env.CAIMEX_IMAGE_SIZE || "1024x1024",
    n: 1,
  }, {
    headers: { Authorization: `Bearer ${CAIMEX_API_KEY}`, "Content-Type": "application/json" },
    timeout: 180000,
  });
  const item = response.data?.data?.[0];
  const encoded = item?.b64_json || response.data?.images?.[0]?.replace(/^data:image\/[^;]+;base64,/, "");
  if (!encoded) throw new Error("Caimex image endpoint returned no image data.");
  return Buffer.from(encoded, "base64");
}

async function textToSpeech(text) {
  const client = requireCaimex();
  const result = await client.audio.speech.create({
    model: CAIMEX_TTS_MODEL,
    voice: process.env.CAIMEX_TTS_VOICE || "alloy",
    input: text.slice(0, 4000),
    response_format: "mp3",
  });
  return Buffer.from(await result.arrayBuffer());
}

async function transcribeAudio(buf) {
  const client = requireCaimex();
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const tmpFile = path.join(os.tmpdir(), `moonix-audio-${Date.now()}.ogg`);
  fs.writeFileSync(tmpFile, buf);
  try {
    const transcript = await client.audio.transcriptions.create({
      file: fs.createReadStream(tmpFile),
      model: CAIMEX_STT_MODEL,
    });
    return transcript.text;
  } finally {
    try { fs.unlinkSync(tmpFile); } catch {}
  }
}

// ── Search / info ────────────────────────────────────────────────────────────
async function wikiSummary(topic) {
  const res = await axios.get(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(topic)}`, { timeout: 10000 });
  return res.data;
}
async function dictionaryLookup(word) {
  const res = await axios.get(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`, { timeout: 10000 });
  return res.data[0];
}
async function weatherLine(city) {
  const res = await axios.get(`https://wttr.in/${encodeURIComponent(city)}?format=3`, { timeout: 10000 });
  return res.data;
}
async function randomJoke() { return (await axios.get("https://official-joke-api.appspot.com/random_joke", { timeout: 10000 })).data; }
async function randomQuote() { return (await axios.get("https://api.quotable.io/random", { timeout: 10000 })).data; }
async function randomFact() { return (await axios.get("https://uselessfacts.jsph.pl/api/v2/facts/random", { timeout: 10000 })).data; }

// ── Images ───────────────────────────────────────────────────────────────────
async function unsplashRandom(query) {
  const res = await axios.get(`https://api.unsplash.com/photos/random?query=${encodeURIComponent(query)}&client_id=${UNSPLASH_KEY}`);
  return res.data.urls.full;
}

async function removeBackground(buf) {
  if (!REMOVEBG_KEY) throw new Error("Not configured: set `REMOVEBG_KEY` in your env (get one free at remove.bg) to enable this.");
  const form = new FormData();
  form.append("image_file", buf, "input.jpg");
  form.append("size", "auto");
  const res = await axios.post("https://api.remove.bg/v1.0/removebg", form, {
    headers: { ...form.getHeaders(), "X-Api-Key": REMOVEBG_KEY },
    responseType: "arraybuffer",
  });
  return Buffer.from(res.data);
}

async function imgbbUpload(image) {
  if (!IMGBB_API_KEY || IMGBB_API_KEY === "YOUR_IMGBB_API_KEY_HERE") throw new Error("ImgBB is not configured. Set `IMGBB_API_KEY` in the bot environment first.");
  const form = new FormData();
  form.append("image", image, { filename: "upload.jpg", contentType: "application/octet-stream" });
  const uploaded = await axios.post(IMGBB_UPLOAD_URL, form, {
    params: { key: IMGBB_API_KEY },
    headers: form.getHeaders(),
    maxContentLength: 34 * 1024 * 1024,
    maxBodyLength: 34 * 1024 * 1024,
    timeout: 60000,
  });
  const publicUrl = uploaded.data?.data?.url || uploaded.data?.data?.display_url;
  if (!uploaded.data?.success || !publicUrl) throw new Error(uploaded.data?.error?.message || "ImgBB upload failed");
  return publicUrl;
}

// Pinterest search (public community endpoints; tries each in turn).
async function pinterestSearch(query) {
  let images = [];
  try {
    const res = await axios.get(`https://api.giftedtech.web.id/api/search/pinterest?query=${encodeURIComponent(query)}`, { timeout: 20000 });
    if (res.data?.result) images = res.data.result;
    else if (res.data?.results) images = res.data.results;
    else if (Array.isArray(res.data)) images = res.data;
  } catch (_) {
    try {
      const res2 = await axios.get(`https://api.siputzx.my.id/api/s/pinterest?query=${encodeURIComponent(query)}`, { timeout: 20000 });
      images = res2.data?.data || res2.data?.result || [];
    } catch (_) {}
  }
  if (!Array.isArray(images)) return [];
  return images.map((v) => (typeof v === "string" ? v : v?.image || v?.url || v?.src)).filter(Boolean);
}

// Play Store search (google-play-scraper is loaded lazily so the bot still boots if it is missing).
function gplay() { return require("google-play-scraper"); }
async function playStoreSearch(term, num = 5) { return gplay().search({ term, num }); }
async function playStoreApp(appId) { return gplay().app({ appId }); }

module.exports = {
  openai, AI_PROVIDER, CAIMEX_API_KEY, CAIMEX_MODEL, CAIMEX_IMAGE_MODEL, CAIMEX_TTS_MODEL, CAIMEX_STT_MODEL, CAIMEX_WEB_MODEL, UNSPLASH_KEY, REMOVEBG_KEY, IMGBB_API_KEY,
  askTextAI, generateImage, textToSpeech, transcribeAudio,
  wikiSummary, dictionaryLookup, weatherLine, randomJoke, randomQuote, randomFact,
  unsplashRandom, removeBackground, imgbbUpload, pinterestSearch,
  playStoreSearch, playStoreApp,
};
