// lib/soundsticker.js — .tostickervid (ported from the DaraTech tostickervid plugin)
// WhatsApp "sound stickers": a sticker that carries its own audio.
//   reply to a video  → .tostickervid                 (the video's own audio is attached)
//   reply to media    → .tostickervid <audio URL>     (attach MP3/audio from a link)
const fsp = require("fs/promises");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");
const {
  downloadMediaMessage, prepareWAMessageMedia, generateWAMessageFromContent, extractImageThumb, proto,
} = require("./baileys-bridge.js");
const { unwrap } = require("./message");
const { PREFIX, BOT_NAME, AUTHOR, reply, react, getContextInfo } = require("./helpers");
const { runFfmpegArgs } = require("./ffmpeg");

const P = PREFIX;
const MAX_DURATION = 25;
const MAX_STICKER_BYTES = 900 * 1024;
const MAX_AUDIO_URL_BYTES = 30 * 1024 * 1024;
const audioStickerSessions = new Map();

function getMediaTarget(msg, chatId) {
  const ctx = getContextInfo(msg);
  if (ctx?.quotedMessage) {
    const quoted = unwrap(ctx.quotedMessage);
    for (const type of ["video", "image", "sticker"]) {
      const media = quoted?.[`${type}Message`];
      if (media) {
        return { message: { message: { [`${type}Message`]: media }, key: { ...msg.key, remoteJid: chatId, id: ctx.stanzaId, participant: ctx.participant } }, media, type };
      }
    }
  }
  const direct = unwrap(msg.message);
  for (const type of ["video", "image", "sticker"]) {
    if (direct?.[`${type}Message`]) return { message: msg, media: direct[`${type}Message`], type };
  }
  return null;
}

function getAudioTarget(msg, chatId) {
  const ctx = getContextInfo(msg);
  const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
  const direct = unwrap(msg.message);
  const media = quoted?.audioMessage || direct?.audioMessage;
  if (!media) return null;
  if (!quoted?.audioMessage) return { message: msg };
  return { message: { key: { ...msg.key, remoteJid: chatId, id: ctx.stanzaId, participant: ctx.participant }, message: { audioMessage: media } } };
}

const getAudioUrl = (text) => {
  const m = String(text || "").match(/https?:\/\/[^\s]+/i);
  return m ? m[0].replace(/[)>.,]+$/, "") : null;
};
const tempPath = (ext, prefix = "moonix-soundsticker") => path.join(os.tmpdir(), `${prefix}-${Date.now()}-${crypto.randomBytes(5).toString("hex")}${ext}`);

function isAnimatedWebp(buf) {
  if (!buf || buf.length < 30 || buf.subarray(0, 4).toString() !== "RIFF" || buf.subarray(8, 12).toString() !== "WEBP") return false;
  return (buf.subarray(12, 16).toString() === "VP8X" && (buf[20] & 0x02) !== 0) || buf.includes(Buffer.from("ANIM"));
}

async function withTemp(input, inExt, outExt, buildArgs, prefix) {
  const i = tempPath(inExt, prefix), o = tempPath(outExt, prefix);
  try {
    await fsp.writeFile(i, input);
    await buildArgs(i, o);
    return await fsp.readFile(o);
  } finally {
    await fsp.unlink(i).catch(() => {});
    await fsp.unlink(o).catch(() => {});
  }
}

async function convertVideoToSticker(buffer) {
  const input = tempPath(".mp4"), output = tempPath(".webp");
  try {
    await fsp.writeFile(input, buffer);
    let result;
    for (const [fps, quality, duration] of [["15", "50", "5"], ["10", "35", "5"], ["8", "25", "4"]]) {
      await runFfmpegArgs(["-y", "-i", input, "-t", duration,
        "-vf", `scale=512:512:force_original_aspect_ratio=decrease,fps=${fps},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`,
        "-an", "-c:v", "libwebp", "-q:v", quality, "-compression_level", "6", "-loop", "0", "-vsync", "0", output]);
      result = await fsp.readFile(output);
      if (result.length <= MAX_STICKER_BYTES) break;
    }
    if (!result?.length) throw new Error("FFmpeg produced an empty animated sticker");
    return result;
  } finally {
    await fsp.unlink(input).catch(() => {});
    await fsp.unlink(output).catch(() => {});
  }
}

const convertImageToSticker = (buffer) => withTemp(buffer, ".image", ".webp", (i, o) => runFfmpegArgs([
  "-y", "-i", i, "-vf", "scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1",
  "-an", "-c:v", "libwebp", "-q:v", "82", o]));

async function compressAnimatedWebp(buffer) {
  if (!buffer || buffer.length <= MAX_STICKER_BYTES) return buffer;
  try {
    const out = await withTemp(buffer, ".webp", ".webp", (i, o) => runFfmpegArgs([
      "-y", "-i", i, "-vf", "scale=384:384:force_original_aspect_ratio=decrease,fps=10,pad=384:384:-1:-1:color=#00000000",
      "-c:v", "libwebp", "-loop", "0", "-t", "3", "-quality", "40", "-an", "-vsync", "0", o]), "moonix-compress");
    return out.length ? out : buffer;
  } catch (err) {
    console.warn("[tostickervid] animated sticker compression failed:", err.message);
    return buffer;
  }
}

const convertAudioToOpus = (buffer) => withTemp(buffer, ".audio", ".ogg", (i, o) => runFfmpegArgs([
  "-y", "-i", i, "-vn", "-map", "0:a:0", "-t", String(MAX_DURATION), "-af", "aresample=48000:async=1:first_pts=0",
  "-c:a", "libopus", "-b:a", "64k", "-vbr", "on", "-compression_level", "10", "-ar", "48000", "-ac", "1",
  "-application", "audio", "-avoid_negative_ts", "make_zero", "-f", "ogg", o])).then((r) => {
  if (r.length < 200) throw new Error("The converted audio is empty or too short");
  return r;
});

function generateWaveform(seed, length = 64) {
  const w = Buffer.alloc(length);
  for (let i = 0; i < length; i++) w[i] = 18 + ((seed?.length ? seed[(i * 19 + 7) % seed.length] : i * 11) % 76);
  return w;
}

// Stamp pack name / publisher into the WebP (needs the optional node-webpmux package).
async function addStickerExif(webpBuffer) {
  let webp;
  try { webp = require("node-webpmux"); } catch { return webpBuffer; }
  const image = new webp.Image();
  await image.load(webpBuffer);
  const json = Buffer.from(JSON.stringify({
    "sticker-pack-id": "com.moonix.tostickervid", "sticker-pack-name": BOT_NAME, "sticker-pack-publisher": AUTHOR, emojis: ["🎬"],
  }), "utf8");
  const exifAttr = Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00]);
  const exif = Buffer.concat([exifAttr, json]);
  exif.writeUIntLE(json.length, 14, 4);
  image.exif = exif;
  return image.save(null);
}

// Baileys' StickerMessage has no audioMessage field: keep it through protobuf encoding (field 26).
function patchStickerAudioProto() {
  const M = proto?.Message;
  if (!M?.StickerMessage || M.StickerMessage.__moonixAudioPatched) return;
  const encode = M.StickerMessage.encode;
  M.StickerMessage.encode = function encodeSticker(message, writer) {
    const audio = message?.audioMessage;
    if (audio && Object.prototype.hasOwnProperty.call(message, "audioMessage")) delete message.audioMessage;
    const result = encode.call(this, message, writer);
    if (audio && M.AudioMessage) {
      message.audioMessage = audio;
      M.AudioMessage.encode(audio, result.uint32(210).fork()).ldelim();
    }
    return result;
  };
  const fromObject = M.StickerMessage.fromObject;
  if (typeof fromObject === "function") {
    M.StickerMessage.fromObject = function (object) {
      const result = fromObject.call(this, object);
      if (object?.audioMessage) result.audioMessage = M.AudioMessage?.fromObject ? M.AudioMessage.fromObject(object.audioMessage) : object.audioMessage;
      return result;
    };
  }
  M.StickerMessage.__moonixAudioPatched = true;
}

async function downloadUrlAudio(url) {
  const res = await axios.get(url, { responseType: "arraybuffer", timeout: 25000, maxContentLength: MAX_AUDIO_URL_BYTES, maxBodyLength: MAX_AUDIO_URL_BYTES, headers: { "User-Agent": "Mozilla/5.0" } });
  const buf = Buffer.from(res.data);
  if (!buf.length) throw new Error("The audio URL returned an empty file");
  return buf;
}

async function buildStickerBuffer(raw, type) {
  let sticker, animated = type === "video";
  if (type === "video") sticker = await convertVideoToSticker(raw);
  else if (type === "image") sticker = await convertImageToSticker(raw);
  else { sticker = raw; animated = isAnimatedWebp(raw); }
  if (!Buffer.isBuffer(sticker) || !sticker.length) throw new Error("Could not create the WebP sticker");
  if (animated && sticker.length > MAX_STICKER_BYTES) sticker = await compressAnimatedWebp(sticker);
  return { buffer: await addStickerExif(sticker), animated };
}

async function sendReferenceAudioSticker(sock, chatId, msg, stickerBuffer, audioBuffer, animated) {
  patchStickerAudioProto();
  const [stickerMedia, audioMedia] = await Promise.all([
    prepareWAMessageMedia({ sticker: stickerBuffer }, { upload: sock.waUploadToServer }),
    prepareWAMessageMedia({ audio: audioBuffer, mimetype: "audio/ogg; codecs=opus", ptt: true }, { upload: sock.waUploadToServer }),
  ]);
  const stickerMessage = stickerMedia.stickerMessage;
  const audioMessage = audioMedia.audioMessage;
  if (!stickerMessage || !audioMessage) throw new Error("WhatsApp media preparation failed");
  stickerMessage.isAnimated = Boolean(animated);
  if (animated) {
    try { const t = await extractImageThumb(stickerBuffer, 64); if (t?.buffer) stickerMessage.pngThumbnail = t.buffer; } catch {}
  }
  stickerMessage.stickerSentTs = Date.now();
  audioMessage.mimetype = "audio/ogg; codecs=opus";
  audioMessage.ptt = true;
  audioMessage.waveform = audioMessage.waveform?.length ? audioMessage.waveform : generateWaveform(audioBuffer);
  stickerMessage.audioMessage = audioMessage;
  const generated = generateWAMessageFromContent(chatId, { stickerMessage }, { quoted: msg, userJid: sock.user?.id });
  await sock.relayMessage(chatId, generated.message, { messageId: generated.key.id });
  return generated;
}

async function run(ctx) {
  const { sock, msg, jid, text } = ctx;
  const target = getMediaTarget(msg, jid);
  const audioUrl = getAudioUrl(text);
  if (!target) {
    return reply(sock, msg, `🔊 *SOUND STICKER MAKER*\n\nReply to a video, GIF, image, or sticker.\n\n• With a video: *${P}tostickervid* attaches its own audio.\n• With any media: *${P}tostickervid <audio URL>* attaches MP3/audio from a link.\n\nMaximum audio duration: ${MAX_DURATION} seconds.`);
  }
  if (target.type !== "video" && !audioUrl) {
    return reply(sock, msg, `❌ For an image or sticker, include an audio URL.\n\nExample: reply to the media with\n*${P}tostickervid https://example.com/audio.mp3*`);
  }
  try {
    await react(sock, msg, "⏳");
    const raw = await downloadMediaMessage(target.message, "buffer", {}, { reuploadRequest: sock.updateMediaMessage?.bind(sock) });
    if (!raw?.length) throw new Error("Could not download the replied media");
    const [{ buffer: sticker, animated }, externalAudio] = await Promise.all([buildStickerBuffer(raw, target.type), audioUrl ? downloadUrlAudio(audioUrl) : Promise.resolve(null)]);
    const audio = await convertAudioToOpus(externalAudio || raw);
    await sendReferenceAudioSticker(sock, jid, msg, sticker, audio, animated);
    await react(sock, msg, "✅");
  } catch (err) {
    console.error("[tostickervid]", err.message);
    await react(sock, msg, "❌");
    await reply(sock, msg, `❌ Could not create the sound sticker.\n_${err.message}_`);
  }
}

async function runAudioSticker(ctx) {
  const { sock, msg, jid, text } = ctx;
  const key = `${ctx.session?.slot || "session"}:${sock.user?.id || "bot"}:${jid}:${msg.key?.participant || msg.key?.remoteJid || "sender"}`;
  const audioTarget = getAudioTarget(msg, jid);
  if (audioTarget) {
    const pending = audioStickerSessions.get(key);
    if (!pending) return reply(sock, msg, `Reply to an image/sticker with ${P}saudio first, then reply to the audio or voice note with ${P}saudio.`);
    clearTimeout(pending.timer);
    audioStickerSessions.delete(key);
    try {
      await react(sock, msg, "⏳");
      const rawAudio = await downloadMediaMessage(audioTarget.message, "buffer", {}, { reuploadRequest: sock.updateMediaMessage?.bind(sock) });
      if (!rawAudio?.length) throw new Error("Could not download the audio message");
      const opus = await convertAudioToOpus(rawAudio);
      await sendReferenceAudioSticker(sock, jid, msg, pending.buffer, opus, pending.animated);
      await react(sock, msg, "✅");
      return;
    } catch (err) {
      console.error("[saudio]", err.message);
      await react(sock, msg, "❌");
      return reply(sock, msg, `❌ Could not create the sound sticker.\n_${err.message}_`);
    }
  }

  const target = getMediaTarget(msg, jid);
  if (!target) return reply(sock, msg, `🔊 *SOUND STICKER MAKER*\n\n1. Reply to an image or sticker with *${P}saudio*.\n2. Reply to an audio/voice note with *${P}saudio*.\n\nA video can be converted directly with its own audio. Maximum audio length: ${MAX_DURATION} seconds.`);
  if (target.type === "video" || getAudioUrl(text)) return run(ctx);
  try {
    await react(sock, msg, "⏳");
    const raw = await downloadMediaMessage(target.message, "buffer", {}, { reuploadRequest: sock.updateMediaMessage?.bind(sock) });
    if (!raw?.length) throw new Error("Could not download the replied media");
    const { buffer, animated } = await buildStickerBuffer(raw, target.type);
    const previous = audioStickerSessions.get(key);
    if (previous) clearTimeout(previous.timer);
    if (!previous && audioStickerSessions.size >= 100) {
      const oldestKey = audioStickerSessions.keys().next().value;
      const oldest = audioStickerSessions.get(oldestKey);
      if (oldest) clearTimeout(oldest.timer);
      audioStickerSessions.delete(oldestKey);
    }
    const session = { buffer, animated, timer: null };
    session.timer = setTimeout(() => audioStickerSessions.delete(key), 90_000);
    session.timer.unref?.();
    audioStickerSessions.set(key, session);
    await react(sock, msg, "✅");
    return reply(sock, msg, `✅ Sticker is ready. Reply to an audio/voice note with *${P}saudio* within 90 seconds to attach it.`);
  } catch (err) {
    console.error("[saudio]", err.message);
    await react(sock, msg, "❌");
    return reply(sock, msg, `❌ Could not prepare the sticker.\n_${err.message}_`);
  }
}

module.exports = { run, runAudioSticker, getMediaTarget, convertVideoToSticker, convertImageToSticker, convertAudioToOpus, isAnimatedWebp };
