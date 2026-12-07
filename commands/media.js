// commands/media.js — media commands (split out of the old commands.js).
const { PREFIX, getQuotedOrDirectMedia, reply, wait } = require("../lib/helpers");
const { runImageOp } = require("../lib/editor");
const sharp = require("sharp");

const handlers = {};

handlers["sticker"] = handlers["s"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const buf = await getQuotedOrDirectMedia(msg, "image", sock);
    if (!buf) return reply(sock, msg, `❌ *Reply to an image with* \`${PREFIX}sticker\``);
    try {
      const webp = await sharp(buf).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer();
      await sock.sendMessage(jid, { sticker: webp }, { quoted: msg });
    } catch (err) { reply(sock, msg, `❌ *Sticker failed:* ${err.message}`); }
    return;
  }
};

handlers["compress"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    await runImageOp(sock, msg, "resize", { width: 800 }, {});
    return;
  }
};

handlers["enhance"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    await runImageOp(sock, msg, "sharpen", { value: 40 });
    return;
  }
};

const fs = require("fs");
const path = require("path");
const api = require("../lib/api");
const { downloadNode, unwrap } = require("../lib/message");
const { toMp3, videoToStickerWebp } = require("../lib/ffmpeg");
const { getContextInfo } = require("../lib/helpers");

// Pull media from the replied-to message or the command message itself, with its kind.
function pickMedia(msg, kinds) {
  const ctx = getContextInfo(msg);
  const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
  const direct = unwrap(msg.message);
  for (const kind of kinds) {
    const node = quoted?.[`${kind}Message`] || direct?.[`${kind}Message`];
    if (node) return { kind, node, id: quoted?.[`${kind}Message`] ? ctx.stanzaId : msg.key.id };
  }
  return null;
}
async function fetchPicked(sock, msg, picked) {
  return downloadNode(sock, { remoteJid: msg.key.remoteJid, id: picked.id }, picked.kind, picked.node);
}

handlers["toimg"] = async ({ sock, msg, jid }) => {
  const picked = pickMedia(msg, ["sticker"]);
  if (!picked) return reply(sock, msg, `❌ *Reply to a sticker with* \`${PREFIX}toimg\``);
  try {
    const buffer = await fetchPicked(sock, msg, picked);
    const png = await sharp(buffer).png().toBuffer();
    await sock.sendMessage(jid, { image: png }, { quoted: msg });
  } catch (err) { reply(sock, msg, `❌ *Conversion failed:* ${err.message}`); }
};

// .tosticker — image → static sticker, short video/gif → animated sticker (ffmpeg)
handlers["tosticker"] = async ({ sock, msg, jid }) => {
  const picked = pickMedia(msg, ["image", "video"]);
  if (!picked) return reply(sock, msg, `*🏷️ TOSTICKER*\n\nReply to an image or short video with *${PREFIX}tosticker*`);
  try {
    const buffer = await fetchPicked(sock, msg, picked);
    const webp = picked.kind === "image"
      ? await sharp(buffer).resize(512, 512, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp().toBuffer()
      : await videoToStickerWebp(buffer);
    await sock.sendMessage(jid, { sticker: webp }, { quoted: msg });
  } catch (err) { reply(sock, msg, `❌ *Failed:* ${String(err.message).slice(0, 120)}`); }
};

// .toaudio — video/audio → mp3 (ffmpeg)
handlers["toaudio"] = async ({ sock, msg, jid }) => {
  const picked = pickMedia(msg, ["video", "audio"]);
  if (!picked) return reply(sock, msg, `❌ *Reply to a video or audio with* \`${PREFIX}toaudio\``);
  try {
    const buffer = await fetchPicked(sock, msg, picked);
    const mp3 = await toMp3(buffer, picked.kind === "video" ? "mp4" : "ogg");
    await sock.sendMessage(jid, { audio: mp3, mimetype: "audio/mpeg", ptt: false }, { quoted: msg });
  } catch (err) { reply(sock, msg, `❌ *Failed:* ${String(err.message).slice(0, 120)}`); }
};

handlers["removebg"] = async ({ sock, msg, jid }) => {
  if (!api.REMOVEBG_KEY) return reply(sock, msg, "❌ *Not configured:* set `REMOVEBG_KEY` in your env (get one free at remove.bg) to enable this.");
  const buf = await getQuotedOrDirectMedia(msg, "image", sock);
  if (!buf) return reply(sock, msg, `❌ *Reply to an image with* \`${PREFIX}removebg\``);
  try {
    await sock.sendMessage(jid, { image: await api.removeBackground(buf) }, { quoted: msg });
  } catch (err) { reply(sock, msg, "❌ *Background removal failed.*"); }
};

handlers["tourl"] = async ({ sock, msg }) => {
  if (!api.IMGBB_API_KEY || api.IMGBB_API_KEY === "YOUR_IMGBB_API_KEY_HERE") {
    return reply(sock, msg, "❌ *ImgBB is not configured.* Set `IMGBB_API_KEY` in the bot environment first.");
  }
  const image = await getQuotedOrDirectMedia(msg, "image", sock);
  if (!image) return reply(sock, msg, `❓ *Usage:* Reply to an image with ${PREFIX}tourl`);
  try {
    const publicUrl = await api.imgbbUpload(image);
    await reply(sock, msg, `✅ *Image uploaded successfully.*\n🔗 ${publicUrl}`);
  } catch (err) {
    await reply(sock, msg, `❌ *Image upload failed:* ${err.response?.data?.error?.message || err.message}`);
  }
};

// ── Saved stickers: .savesticker / .stickreact / .stickerlist / .delsticker (ported from bot-x) ──
const STICKER_DIR = path.join(path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data")), "stickers");
const STICKER_DB = path.join(STICKER_DIR, "stickers.json");
fs.mkdirSync(STICKER_DIR, { recursive: true });
const loadStickers = () => { try { return JSON.parse(fs.readFileSync(STICKER_DB, "utf-8")); } catch { return {}; } };
const saveStickers = (db) => fs.writeFileSync(STICKER_DB, JSON.stringify(db, null, 2));
function nextStickerId(db) {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no I, O, 0, 1
  let id;
  do { id = "MX" + Array.from({ length: 5 }, () => chars[Math.floor(Math.random() * chars.length)]).join(""); } while (db[id]);
  return id;
}

handlers["savesticker"] = async ({ sock, msg, jid }) => {
  const picked = pickMedia(msg, ["sticker"]);
  if (!picked) {
    return sock.sendMessage(jid, { text: `*🏷️ HOW TO SAVE STICKER*\n\n1. Reply to any sticker\n2. Send *${PREFIX}savesticker*\n\nMoonix will give you an ID like *MX14DAQ*\n\nThen use it with:\nReply to message + *${PREFIX}stickreact MX14DAQ 5*` }, { quoted: msg });
  }
  try {
    const buffer = await fetchPicked(sock, msg, picked);
    const db = loadStickers();
    const id = nextStickerId(db);
    fs.writeFileSync(path.join(STICKER_DIR, `${id}.webp`), buffer);
    db[id] = { id, file: `${id}.webp`, savedBy: msg.key.participant || jid, savedAt: Date.now(), uses: 0 };
    saveStickers(db);
    await sock.sendMessage(jid, { sticker: buffer }, { quoted: msg });
    await sock.sendMessage(jid, { text: `*✅ STICKER SAVED!*\n\n*ID:* ${id}\n\nUse it:\nReply to message + *${PREFIX}stickreact ${id} 5*\n\nMax: 10 at once\nList: *${PREFIX}stickerlist*` }, { quoted: msg });
  } catch (e) {
    await sock.sendMessage(jid, { text: `❌ Save failed: ${String(e.message).slice(0, 100)}` }, { quoted: msg });
  }
};

handlers["stickreact"] = async ({ sock, msg, jid, parts }) => {
  const ctx = getContextInfo(msg);
  const quotedId = ctx?.stanzaId;
  const quotedParticipant = ctx?.participant;
  const id = (parts[0] || "").toUpperCase();
  let count = parseInt(parts[1]) || 1;
  if (!id) {
    return sock.sendMessage(jid, { text: `*🏷️ HOW TO STICKREACT*\n\nReply to a message +\n*${PREFIX}stickreact MX14DAQ 5*\n\n*MX14DAQ* = sticker ID\n*5* = how many times (1-10)\n\nSave first: Reply sticker + ${PREFIX}savesticker\nList: ${PREFIX}stickerlist` }, { quoted: msg });
  }
  if (!quotedId) return sock.sendMessage(jid, { text: `❌ Reply to a message first!\n\nExample:\nReply to their message + ${PREFIX}stickreact ${id} 5` }, { quoted: msg });
  if (count < 1) count = 1;
  if (count > 10) {
    await sock.sendMessage(jid, { text: `⚠️ Max is 10! Using 10 instead of ${count}` }, { quoted: msg });
    count = 10;
  }
  const db = loadStickers();
  const sticker = db[id];
  if (!sticker) return sock.sendMessage(jid, { text: `❌ Sticker *${id}* not found!\n\nCheck with *${PREFIX}stickerlist*` }, { quoted: msg });
  const filePath = path.join(STICKER_DIR, sticker.file);
  if (!fs.existsSync(filePath)) return sock.sendMessage(jid, { text: `❌ Sticker file deleted for ${id}` }, { quoted: msg });
  const buffer = fs.readFileSync(filePath);
  await sock.sendMessage(jid, { text: `⏳ Sending *${id}* x${count}...` }, { quoted: msg });
  for (let i = 0; i < count; i++) {
    try {
      await sock.sendMessage(jid, { sticker: buffer }, {
        quoted: { key: { remoteJid: jid, id: quotedId, participant: quotedParticipant, fromMe: false }, message: { conversation: "" } },
      });
      await wait(800 + Math.random() * 700);
    } catch (e) { console.log(`Stickreact fail ${i}:`, String(e.message).slice(0, 50)); }
  }
  sticker.uses += count;
  saveStickers(db);
  return sock.sendMessage(jid, { text: `✅ Done! Sent *${id}* x${count} 👻` }, { quoted: msg });
};

handlers["stickerlist"] = async ({ sock, msg, jid }) => {
  const db = loadStickers();
  const ids = Object.keys(db);
  if (!ids.length) return sock.sendMessage(jid, { text: `No stickers saved yet 🏷️\n\nReply to sticker + ${PREFIX}savesticker` }, { quoted: msg });
  let txt = `*🏷️ SAVED STICKERS - ${ids.length}*\n\n`;
  for (const id of ids) txt += `*${id}* - Used ${db[id].uses}x - ${new Date(db[id].savedAt).toLocaleDateString()}\n`;
  txt += `\nUse: Reply + ${PREFIX}stickreact MX14DAQ 5\nDelete: ${PREFIX}delsticker MX14DAQ`;
  return sock.sendMessage(jid, { text: txt }, { quoted: msg });
};

handlers["delsticker"] = async ({ sock, msg, jid, parts }) => {
  const id = (parts[0] || "").toUpperCase();
  if (!id) return sock.sendMessage(jid, { text: `Send: ${PREFIX}delsticker MX14DAQ` }, { quoted: msg });
  const db = loadStickers();
  if (!db[id]) return sock.sendMessage(jid, { text: `❌ ${id} not found` }, { quoted: msg });
  try { fs.unlinkSync(path.join(STICKER_DIR, db[id].file)); } catch {}
  delete db[id];
  saveStickers(db);
  return sock.sendMessage(jid, { text: `✅ Deleted ${id}` }, { quoted: msg });
};

// .tostickervid — sound sticker (sticker + its own audio)
handlers["tostickervid"] = (ctx) => require("../lib/soundsticker").run(ctx);
handlers["saudio"] = (ctx) => require("../lib/soundsticker").runAudioSticker(ctx);

module.exports = Object.assign({
  category: "media",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
