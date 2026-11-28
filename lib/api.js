// lib/api.js — every command that talks to an EXTERNAL service lives behind this file.
// (Video/audio downloading is NOT here: it runs locally in lib/downloader.js with yt-dlp.)
const axios = require("axios");
const FormData = require("form-data");
const { OpenAI } = require("openai");

// ── Keys / endpoints (env only, never hard-coded) ────────────────────────────
// NEXA_VDL_API_KEY is now only used for the Nexora temp-numbers / editor services.
const API_KEY = process.env.NEXA_VDL_API_KEY || process.env.API_KEY || "";
const EDITOR_API = "https://nexaeditor.onrender.com";
const NUMBERS_API = "https://nexa-numbers.onrender.com";
const REMOVEBG_KEY = process.env.REMOVEBG_KEY || "";
const UNSPLASH_KEY = process.env.UNSPLASH_KEY || "";
const IMGBB_API_KEY = process.env.IMGBB_API_KEY || "";
const IMGBB_UPLOAD_URL = "https://api.imgbb.com/1/upload";
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_API_KEY || "";
const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || "";
const AI_PROVIDER = (process.env.AI_PROVIDER || "auto").toLowerCase();
const POLLINATIONS_API_KEY = process.env.POLLINATIONS_API_KEY || "";
const POLLINATIONS_MODEL = process.env.POLLINATIONS_MODEL || "flux";

const headers = {
  "Content-Type": "application/json",
  ...(API_KEY && API_KEY !== "Nexora_YOUR_KEY_HERE" ? { "x-api-key": API_KEY } : {}),
};

// ── Darkroom (Nexa Editor) ───────────────────────────────────────────────────
async function callImageEditor(imageBuffer, operations, format = "jpeg") {
  const form = new FormData();
  form.append("image", imageBuffer, "input.jpg");
  form.append("operations", JSON.stringify(operations));
  form.append("format", format);
  const res = await axios.post(`${EDITOR_API}/api/edit`, form, { headers: form.getHeaders(), responseType: "arraybuffer", timeout: 60000 });
  return Buffer.from(res.data);
}

async function callVideoEditor(videoBuffer, operations, format = "mp4") {
  const form = new FormData();
  form.append("video", videoBuffer, "input.mp4");
  form.append("operations", JSON.stringify(operations));
  form.append("format", format);
  const res = await axios.post(`${EDITOR_API}/api/video/edit`, form, { headers: form.getHeaders(), responseType: "arraybuffer", timeout: 180000 });
  return Buffer.from(res.data);
}

// ── Temp numbers ─────────────────────────────────────────────────────────────
async function getCountries() {
  const res = await axios.get(`${NUMBERS_API}/api/countries`, { headers });
  return res.data.countries || ["UK", "USA", "Russia", "Nigeria"];
}
async function getNumbers(country) {
  const res = await axios.get(`${NUMBERS_API}/api/numbers/${encodeURIComponent(country.toLowerCase())}?page=1`, { headers });
  return res.data.numbers || [];
}
async function getSms(number) {
  const res = await axios.get(`${NUMBERS_API}/api/receive-sms?phoneNumber=${encodeURIComponent(number)}`, { headers });
  return res.data.messages || [];
}

// ── AI providers ─────────────────────────────────────────────────────────────
let openai;
try {
  if (process.env.OPENAI_API_KEY) openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
} catch (e) {
  console.error("OpenAI init error:", e.message);
}

async function askGemini(prompt, { system } = {}) {
  if (!GEMINI_API_KEY) throw new Error("Gemini is not configured. Set GEMINI_API_KEY in the deployment environment.");
  const response = await axios.post(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent",
    {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: "user", parts: [{ text: prompt }] }],
    },
    { headers: { "Content-Type": "application/json", "X-goog-api-key": GEMINI_API_KEY }, timeout: 60000 }
  );
  const text = response.data?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!text) throw new Error("Gemini returned no text.");
  return text;
}

async function askDeepSeek(prompt, { system } = {}) {
  if (!DEEPSEEK_API_KEY) throw new Error("DeepSeek is not configured. Set DEEPSEEK_API_KEY in the deployment environment.");
  const messages = system ? [{ role: "system", content: system }, { role: "user", content: prompt }] : [{ role: "user", content: prompt }];
  const response = await axios.post(
    "https://api.deepseek.com/chat/completions",
    {
      model: process.env.DEEPSEEK_MODEL || "deepseek-v4-flash",
      messages,
      thinking: { type: "enabled" },
      reasoning_effort: process.env.DEEPSEEK_REASONING_EFFORT || "high",
      stream: false,
    },
    { headers: { "Content-Type": "application/json", Authorization: `Bearer ${DEEPSEEK_API_KEY}` }, timeout: 90000 }
  );
  const text = response.data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("DeepSeek returned no text.");
  return text;
}

async function askOpenAI(prompt, { system } = {}) {
  if (!openai) throw new Error("OpenAI is not configured. Set OPENAI_API_KEY in the deployment environment.");
  const messages = system ? [{ role: "system", content: system }, { role: "user", content: prompt }] : [{ role: "user", content: prompt }];
  const response = await openai.chat.completions.create({ model: process.env.OPENAI_MODEL || "gpt-4o-mini", messages });
  const text = response.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("OpenAI returned no text.");
  return text;
}

async function askTextAI(prompt, options = {}, preferredProvider = AI_PROVIDER) {
  const providers = preferredProvider === "auto" ? ["openai", "gemini", "deepseek"] : [preferredProvider];
  let lastError = null;
  for (const provider of providers) {
    const configured = provider === "openai" ? Boolean(openai) : provider === "gemini" ? Boolean(GEMINI_API_KEY) : provider === "deepseek" ? Boolean(DEEPSEEK_API_KEY) : false;
    if (!configured) continue;
    try {
      if (provider === "gemini") return await askGemini(prompt, options);
      if (provider === "deepseek") return await askDeepSeek(prompt, options);
      return await askOpenAI(prompt, options);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("No AI provider is configured. Set OPENAI_API_KEY, GEMINI_API_KEY, or DEEPSEEK_API_KEY.");
}

async function generateImage(prompt) {
  if (!POLLINATIONS_API_KEY) throw new Error("Image generation unavailable: set `POLLINATIONS_API_KEY` in the deployment environment.");
  const imageUrl = `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?model=${encodeURIComponent(POLLINATIONS_MODEL)}`;
  const response = await axios.get(imageUrl, { responseType: "arraybuffer", headers: { Authorization: `Bearer ${POLLINATIONS_API_KEY}` }, timeout: 120000 });
  return Buffer.from(response.data);
}

async function textToSpeech(text) {
  if (!openai) throw new Error("TTS unavailable: set `OPENAI_API_KEY` in your env.");
  const res = await openai.audio.speech.create({ model: "tts-1", voice: "alloy", input: text.slice(0, 800) });
  return Buffer.from(await res.arrayBuffer());
}

async function transcribeAudio(buf) {
  if (!openai) throw new Error("Transcription unavailable: set `OPENAI_API_KEY` in your env.");
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const tmpFile = path.join(os.tmpdir(), `nexora-audio-${Date.now()}.ogg`);
  fs.writeFileSync(tmpFile, buf);
  try {
    const transcript = await openai.audio.transcriptions.create({ file: fs.createReadStream(tmpFile), model: "whisper-1" });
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
  headers, openai, AI_PROVIDER, UNSPLASH_KEY, REMOVEBG_KEY, IMGBB_API_KEY,
  callImageEditor, callVideoEditor,
  getCountries, getNumbers, getSms,
  askTextAI, generateImage, textToSpeech, transcribeAudio,
  wikiSummary, dictionaryLookup, weatherLine, randomJoke, randomQuote, randomFact,
  unsplashRandom, removeBackground, imgbbUpload, pinterestSearch,
  playStoreSearch, playStoreApp,
};
