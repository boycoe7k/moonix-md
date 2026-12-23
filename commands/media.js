// commands/media.js — media commands (split out of the old commands.js).
const { PREFIX, getQuotedOrDirectMedia, getContextInfo, numberOfJid, isOwnerMsg, reply, wait } = require("../lib/helpers");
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

handlers["savesticker"] = handlers["setsticker"] = handlers["salvarfig"] = async ({ sock, msg, jid }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ Owner only.");
  const picked = pickMedia(msg, ["sticker"]);
  if (!picked) {
    return sock.sendMessage(jid, { text: `*🏷️ HOW TO SAVE STICKER*\n\nReply to a sticker with *${PREFIX}setsticker* (or *${PREFIX}salvarfig*).\n\nTo annotate a message, reply to it and use *${PREFIX}stickreact 5*.` }, { quoted: msg });
  }
  try {
    const buffer = await fetchPicked(sock, msg, picked);
    const db = loadStickers();
    const duplicate = Object.values(db).find((item) => item?.file && fs.existsSync(path.join(STICKER_DIR, item.file)) && fs.readFileSync(path.join(STICKER_DIR, item.file)).equals(buffer));
    if (duplicate) return sock.sendMessage(jid, { text: `📦 That sticker is already saved as *${duplicate.id}*.` }, { quoted: msg });
    const id = nextStickerId(db);
    const file = `${id}.webp`;
    const animated = picked.node.isAnimated === true || (picked.node.firstFrameLength != null && picked.node.firstFrameLength > 0);
    fs.writeFileSync(path.join(STICKER_DIR, file), buffer);
    db[id] = { id, file, savedBy: msg.key.participant || jid, savedAt: Date.now(), uses: 0, isAnimated: animated, isLottie: Boolean(picked.node.isLottie), mimetype: picked.node.mimetype || "image/webp", size: buffer.length };
    const savedIds = Object.keys(db).sort((a, b) => (db[a].savedAt || 0) - (db[b].savedAt || 0));
    while (savedIds.length > 50) {
      const oldestId = savedIds.shift();
      try { fs.unlinkSync(path.join(STICKER_DIR, db[oldestId].file)); } catch {}
      delete db[oldestId];
    }
    saveStickers(db);
    await sock.sendMessage(jid, { sticker: buffer }, { quoted: msg });
    await sock.sendMessage(jid, { text: `*✅ STICKER SAVED!*\n\n*ID:* ${id}\n🎬 Animated: ${animated ? "Yes" : "No"}\n📏 Size: ${(buffer.length / 1024).toFixed(1)} KB\n\nSaved stickers are used in rotation. Reply to a message + *${PREFIX}stickreact 5* to annotate it.\n\nList: *${PREFIX}liststickers*` }, { quoted: msg });
  } catch (e) {
    await sock.sendMessage(jid, { text: `❌ Save failed: ${String(e.message).slice(0, 100)}` }, { quoted: msg });
  }
};

handlers["stickreact"] = handlers["reactmsg"] = async ({ sock, msg, jid, parts, rawText }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ Owner only.");
  const ctx = getContextInfo(msg);
  const quotedId = ctx?.stanzaId;
  const quotedParticipant = ctx?.participant;
  const channelMatch = String(rawText || "").match(/https:\/\/whatsapp\.com\/channel\/([^/\s]+)\/(\d+)/i);
  const quantityText = channelMatch
    ? String(rawText).slice(String(rawText).indexOf(channelMatch[0]) + channelMatch[0].length).trim().split(/\s+/)[0]
    : parts[0];
  let quantity = parseInt(quantityText, 10) || 1;
  if (quantity < 1 || quantity > 15) return reply(sock, msg, "⚠️ Use a quantity from 1 to 15.");
  if (!channelMatch && !quotedId) return sock.sendMessage(jid, { text: `Reply to a message, then use *${PREFIX}stickreact 5*; or provide a channel post link:\n*${PREFIX}stickreact https://whatsapp.com/channel/<id>/<post-id> 5*` }, { quoted: msg });
  const db = loadStickers();
  const stickers = Object.values(db).filter((item) => item?.file && fs.existsSync(path.join(STICKER_DIR, item.file)));
  if (!stickers.length) return reply(sock, msg, `❌ No saved stickers. Reply to a sticker with ${PREFIX}savesticker first.`);

  const targetJid = channelMatch ? `${channelMatch[1]}@newsletter` : jid;
  const ownParticipantIds = new Set([sock.user?.id, sock.user?.lid, sock.user?.id?.split(":")[0] + "@s.whatsapp.net"].filter(Boolean).map(numberOfJid));
  const parentFromMe = Boolean(quotedParticipant && ownParticipantIds.has(numberOfJid(quotedParticipant)));
  const parentMessageKey = channelMatch
    ? { remoteJid: targetJid, fromMe: false, id: channelMatch[2] }
    : {
        remoteJid: jid,
        fromMe: parentFromMe,
        id: quotedId,
        ...(quotedParticipant ? { participant: quotedParticipant } : {}),
      };
  const lockKey = `moonix_stickreact_${sock.user?.id || "account"}_${targetJid}`;
  if (global[lockKey]) return reply(sock, msg, "⏳ A sticker-reaction sequence is already running here.");
  global[lockKey] = true;
  let successful = 0;
  let failed = 0;
  try {
    const { generateWAMessageContent, generateWAMessageFromContent } = require("../lib/baileys-bridge");
    for (let i = 0; i < quantity; i++) {
      const sticker = stickers[i % stickers.length];
      try {
        const stickerContent = await generateWAMessageContent(
          { sticker: fs.readFileSync(path.join(STICKER_DIR, sticker.file)) },
          { upload: sock.waUploadToServer }
        );
        stickerContent.messageContextInfo = {
          messageAssociation: { associationType: 11, parentMessageKey },
        };
        const generated = await generateWAMessageFromContent(
          targetJid,
          stickerContent,
          { userJid: sock.user.id }
        );
        await sock.relayMessage(targetJid, generated.message, { messageId: generated.key.id });
        sticker.uses = (sticker.uses || 0) + 1;
        successful++;
      } catch (error) {
        failed++;
        console.error("[STICKREACT] Sticker send failed:", error.message);
        if (/connection|disconnect/i.test(error.message || "")) break;
      }
      if (i < quantity - 1) await wait(1000);
    }
    saveStickers(db);
  } finally {
    global[lockKey] = false;
  }
  return reply(sock, msg, `✅ Sticker annotation sequence completed.\n\n📨 Successful: ${successful}\n❌ Failed: ${failed}`);
};

handlers["stickerlist"] = handlers["liststickers"] = handlers["listarfig"] = async ({ sock, msg, jid }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ Owner only.");
  const db = loadStickers();
  const ids = Object.keys(db).filter((id) => db[id]?.file && fs.existsSync(path.join(STICKER_DIR, db[id].file)));
  if (!ids.length) return sock.sendMessage(jid, { text: `📭 No stickers saved. Reply to a sticker with ${PREFIX}setsticker.` }, { quoted: msg });
  let txt = `📦 *STICKER COLLECTION* (${ids.length})\n\n`;
  ids.forEach((id, index) => {
    const sticker = db[id];
    const size = sticker.size || fs.statSync(path.join(STICKER_DIR, sticker.file)).size;
    txt += `${index + 1}. *ID:* \`${id}\`\n   Animated: ${sticker.isAnimated ? "Yes" : "No"}\n   Size: ${(size / 1024).toFixed(1)} KB\n   Saved: ${new Date(sticker.savedAt || 0).toLocaleString("en-US")}\n\n`;
  });
  txt += `Use: Reply to a message + ${PREFIX}stickreact 5\nDelete: reply to a sticker + ${PREFIX}delsticker, or use ${PREFIX}delsticker <ID>`;
  return sock.sendMessage(jid, { text: txt }, { quoted: msg });
};

handlers["delsticker"] = async ({ sock, msg, jid, parts }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ Owner only.");
  const db = loadStickers();
  const ids = Object.keys(db);
  if (!ids.length) return sock.sendMessage(jid, { text: "📭 No stickers saved to delete." }, { quoted: msg });
  let id = (parts[0] || "").toUpperCase();
  const picked = !id ? pickMedia(msg, ["sticker"]) : null;
  if (picked) {
    try {
      const buffer = await fetchPicked(sock, msg, picked);
      id = ids.find((savedId) => db[savedId]?.file && fs.existsSync(path.join(STICKER_DIR, db[savedId].file)) && fs.readFileSync(path.join(STICKER_DIR, db[savedId].file)).equals(buffer));
      if (!id) return sock.sendMessage(jid, { text: "❌ That sticker is not in your saved list." }, { quoted: msg });
    } catch {
      return sock.sendMessage(jid, { text: "❌ Failed to process the replied sticker." }, { quoted: msg });
    }
  } else if (!id) {
    id = ids.sort((a, b) => (db[a].savedAt || 0) - (db[b].savedAt || 0)).at(-1);
  }
  if (!db[id]) return sock.sendMessage(jid, { text: `❌ ${id} is not in the saved list.` }, { quoted: msg });
  try { fs.unlinkSync(path.join(STICKER_DIR, db[id].file)); } catch {}
  delete db[id];
  saveStickers(db);
  return sock.sendMessage(jid, { text: `✅ Deleted sticker *${id}*. ${Object.keys(db).length} remaining.` }, { quoted: msg });
};

// .tostickervid — sound sticker (sticker + its own audio)
handlers["tostickervid"] = (ctx) => require("../lib/soundsticker").run(ctx);
handlers["saudio"] = (ctx) => require("../lib/soundsticker").runAudioSticker(ctx);

const requestedSupport = require("../lib/requested-support");
const requestedCommands = requestedSupport.featureCommands;
for (const name of ["tourl2", "tolink", "audiotrim", "audiocut"]) {
  if (!handlers[name] && requestedCommands[name]) handlers[name] = requestedCommands[name];
}

module.exports = Object.assign({
  category: "media",
  commands: handlers,
  buttons: [...(typeof buttons === "undefined" ? [] : buttons), ...requestedSupport.buttons.filter((b) => b.prefix === "trimselect:")],
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
