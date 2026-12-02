// commands/download.js — download commands (split out of the old commands.js).
const { BOT_NAME, PREFIX, pickQuality, react, reply, resolveTargetJid, sendButtons, urlToBuffer, wrapCaption } = require("../lib/helpers");

const handlers = {};

handlers["getpp"] = handlers["fullpp"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const target = resolveTargetJid(msg, text);
    try {
      const url = await sock.profilePictureUrl(target, "image");
      const buf = await urlToBuffer(url);
      const cap = wrapCaption(`🖼️ *Profile picture of* @${target.split("@")[0]}`);
      if (cmd === "fullpp") {
        await sock.sendMessage(jid, { document: buf, mimetype: "image/jpeg", fileName: `${target.split("@")[0]}-profile.jpg`, caption: cap, mentions: [target] }, { quoted: msg });
      } else {
        await sock.sendMessage(jid, { image: buf, caption: cap, mentions: [target] }, { quoted: msg });
      }
    } catch (err) {
      await reply(sock, msg, "❌ *No profile picture found* (none set, or their privacy settings hide it).");
    }
    return;
  }
};

const dl = require("../lib/downloader");
const apiLib = require("../lib/api");
const fsx = require("fs");

const BIG_FILE = 60 * 1024 * 1024; // WhatsApp is happier receiving anything bigger than this as a document

// Download locally (yt-dlp, no external API) and send the file to the chat.
async function downloadMedia(sock, msg, url, type = "video", quality = "720p") {
  const jid = msg.key.remoteJid;
  await reply(sock, msg, `⏳ *Moonix MD is processing your request...*\n🛠️ *Type:* ${type.toUpperCase()}`);
  let job;
  try {
    if (!dl.validUrl(url)) throw new Error("Unsupported link. Supported: YouTube, TikTok, Facebook, Instagram.");
    job = await dl.download(url, { type, quality });
    if (type === "audio") {
      await sock.sendMessage(jid, { audio: { url: job.file }, mimetype: job.ext === "mp3" ? "audio/mpeg" : "audio/mp4" }, { quoted: msg });
    } else if (job.size > BIG_FILE) {
      const name = (job.title || "video").replace(/[^\w.\- ]+/g, "_").slice(0, 80);
      await sock.sendMessage(jid, { document: { url: job.file }, mimetype: "video/mp4", fileName: `${name}.mp4`, caption: wrapCaption(`✅ *Download Complete*`) }, { quoted: msg });
    } else {
      await sock.sendMessage(jid, { video: { url: job.file }, mimetype: "video/mp4", caption: wrapCaption(`✅ *Download Complete*${job.title ? `\n🎬 ${job.title}` : ""}`) }, { quoted: msg });
    }
    await react(sock, msg, "✅");
    const more = type === "video"
      ? [
          { text: "🎵 Get Audio", id: `${PREFIX}song ${url}` },
          ...(quality !== "360p" ? [{ text: "📉 Smaller (360p)", id: `${PREFIX}video ${url} 360p` }] : []),
          ...(quality !== "1080p" ? [{ text: "📈 HD (1080p)", id: `${PREFIX}video ${url} 1080p` }] : []),
        ]
      : [{ text: "🎥 Get Video", id: `${PREFIX}video ${url}` }];
    await sendButtons(sock, jid, msg, { text: "✅ *Done.* Want another format?", footer: BOT_NAME, buttons: more });
  } catch (err) {
    console.error("[download]", err.message);
    await reply(sock, msg, `❌ *Error:* ${dl.explainError(err)}`);
    await react(sock, msg, "❌");
  } finally {
    if (job) job.cleanup();
  }
}

async function youtubeSearch(sock, msg, query, autoDownloadType = null) {
  const jid = msg.key.remoteJid;
  await reply(sock, msg, `🔎 *Searching for:* ${query}...`);
  try {
    const results = await dl.searchYouTube(query);
    if (results.length === 0) return reply(sock, msg, "❌ No results found.");
    const first = results[0];
    const info = `🎬 *YouTube Search Results*\n\n📌 *Title:* ${first.title}\n⏱️ *Duration:* ${first.duration}`;
    try {
      const buf = await urlToBuffer(first.thumbnail);
      await sock.sendMessage(jid, { image: buf, caption: wrapCaption(info) }, { quoted: msg });
    } catch (_) {
      await reply(sock, msg, info);
    }
    // Real tappable buttons (stacked) for picking audio or video.
    await sendButtons(sock, jid, msg, {
      text: autoDownloadType
        ? `*${first.title}*\n⏬ Downloading the first result as ${autoDownloadType}...`
        : `*${first.title}*\nChoose a download format below 👇`,
      footer: BOT_NAME,
      buttons: [
        { text: "🎵 Audio", id: `${PREFIX}song ${first.url}` },
        { text: "🎥 Video", id: `${PREFIX}video ${first.url}` },
      ],
    });
    if (autoDownloadType) await downloadMedia(sock, msg, first.url, autoDownloadType);
  } catch (err) {
    console.error("[search]", err.message);
    reply(sock, msg, "❌ Error fetching search results.");
  }
}

handlers["yt"] = async ({ sock, msg, parts, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}yt <url or search query>`);
  if (/^https?:\/\//i.test(text)) await downloadMedia(sock, msg, parts[0], "video", pickQuality(parts[1]));
  else await youtubeSearch(sock, msg, text);
};

handlers["play"] = handlers["song"] = handlers["mp3"] = async ({ sock, msg, parts, text, cmd }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <query|url>`);
  if (text.startsWith("http")) await downloadMedia(sock, msg, parts[0], "audio");
  else await youtubeSearch(sock, msg, text, "audio");
};

handlers["video"] = handlers["mp4"] = async ({ sock, msg, parts, text, cmd }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <query|url>`);
  if (text.startsWith("http")) await downloadMedia(sock, msg, parts[0], "video", pickQuality(parts[1]));
  else await youtubeSearch(sock, msg, text, "video");
};

// TikTok / Instagram / Facebook (+ .reel) — straight link downloads
handlers["tt"] = handlers["tiktok"] = handlers["ig"] = handlers["instagram"] = handlers["igstory"] =
handlers["reel"] = handlers["fb"] = handlers["facebook"] = async ({ sock, msg, parts, text, cmd }) => {
  if (!text || !/^https?:\/\//i.test(text)) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <url>`);
  await downloadMedia(sock, msg, parts[0], "video", pickQuality(parts[1]));
};

// .dl <url> [audio|video] [quality] — auto-detects the platform, then offers other formats with buttons
handlers["dl"] = async ({ sock, msg, parts, text }) => {
  const url = parts.find((p) => /^https?:\/\//i.test(p));
  if (!url) {
    return reply(sock, msg, `❓ *Usage:* ${PREFIX}dl <url> [audio|video] [360p|720p|1080p]\n\nSupported: YouTube, TikTok, Facebook, Instagram.`);
  }
  const rest = parts.filter((p) => p !== url).map((p) => p.toLowerCase());
  const type = rest.includes("audio") || rest.includes("mp3") ? "audio" : "video";
  await downloadMedia(sock, msg, url, type, pickQuality(rest.find((p) => /^\d+p$/.test(p))));
};

handlers["wallpaper"] = handlers["wallpaper4k"] = async ({ sock, msg, jid, text, cmd }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <query>`);
  if (!apiLib.UNSPLASH_KEY) {
    reply(sock, msg, `🖼️ *Wallpaper search:* ${text}\nhttps://unsplash.com/s/photos/${encodeURIComponent(text)}\n\n_Set UNSPLASH_KEY to have images sent directly._`);
  } else {
    try {
      const buf = await urlToBuffer(await apiLib.unsplashRandom(text));
      await sock.sendMessage(jid, { image: buf, caption: wrapCaption(`🖼️ *${text}*`) }, { quoted: msg });
    } catch { reply(sock, msg, `❌ *Couldn't fetch a wallpaper for:* ${text}`); }
  }
};

// .ssstik <tiktok url> [hd|sd|nowm|mp3|photo] — TikTok via ssstik.io (HD / no-watermark / MP3 / photo slideshows).
// Unlike .tt (local yt-dlp), this contacts the third-party site ssstik.io.
const ssstikLib = require("../lib/ssstik");
const axiosS = require("axios");
const SS_LABEL = { video_hd: ["📈 HD", "hd"], video_no_watermark: ["💧 No watermark", "nowm"], video_sd: ["📉 SD", "sd"], audio_mp3: ["🎵 MP3", "mp3"] };

handlers["ssstik"] = async ({ sock, msg, jid, parts }) => {
  const url = parts.find((p) => ssstikLib.TIKTOK_RE.test(p));
  if (!url) return reply(sock, msg, `❓ *Usage:* ${PREFIX}ssstik <tiktok link> [hd|sd|nowm|mp3|photo]`);
  const want = (parts.find((p) => ["hd", "sd", "nowm", "mp3", "audio", "photo"].includes(p.toLowerCase())) || "").toLowerCase();
  await react(sock, msg, "⏳");
  try {
    const r = await ssstikLib.scrape(url);
    const d = r.downloads;
    const caption = wrapCaption(`🎵 *${r.author || "TikTok"}*${r.description ? `\n${r.description.slice(0, 300)}` : ""}`);
    const key = want === "mp3" || want === "audio" ? "audio_mp3" : want === "hd" ? "video_hd" : want === "sd" ? "video_sd" : want === "nowm" ? "video_no_watermark"
      : ["video_hd", "video_no_watermark", "video_sd"].find((k) => d[k]);
    const fetchBuf = async (u) => Buffer.from((await axiosS.get(u, { responseType: "arraybuffer", timeout: 60000, maxContentLength: 100 * 1024 * 1024, headers: { "User-Agent": ssstikLib.UA, Referer: "https://ssstik.io/" } })).data);

    if ((want === "photo" || !key || !d[key]) && d.photo) {
      const photos = (Array.isArray(d.photo) ? d.photo.map((p) => p.url) : [d.photo]).slice(0, 10);
      for (const [i, u] of photos.entries()) await sock.sendMessage(jid, { image: await fetchBuf(u), ...(i === 0 ? { caption } : {}) }, { quoted: msg });
    } else if (key && d[key]) {
      const buf = await fetchBuf(d[key]);
      if (key === "audio_mp3") await sock.sendMessage(jid, { audio: buf, mimetype: "audio/mpeg" }, { quoted: msg });
      else await sock.sendMessage(jid, { video: buf, mimetype: "video/mp4", caption }, { quoted: msg });
    } else {
      throw new Error("no downloadable media found for that link");
    }
    await react(sock, msg, "✅");
    const others = Object.keys(SS_LABEL).filter((k) => d[k] && k !== key);
    if (others.length) await sendButtons(sock, jid, msg, { text: "✅ *Done.* Want another format?", footer: BOT_NAME, buttons: others.map((k) => ({ text: SS_LABEL[k][0], id: `${PREFIX}ssstik ${url} ${SS_LABEL[k][1]}` })) });
  } catch (err) {
    await react(sock, msg, "❌");
    await reply(sock, msg, `❌ *SSSTik failed:* ${err.message}`);
  }
};

const exportsExtra = { downloadMedia };

module.exports = Object.assign({
  category: "download",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
