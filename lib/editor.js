// lib/editor.js — image/video editing helpers (moved from commands.js, API calls via lib/api.js).
const { PREFIX, reply, wrapCaption, getQuotedOrDirectMedia } = require("./helpers");
const { callImageEditor, callVideoEditor } = require("./api");

async function runImageOp(sock, msg, op, params = {}, { caption } = {}) {
  const buf = await getQuotedOrDirectMedia(msg, "image", sock);
  if (!buf) return reply(sock, msg, `❌ *Reply to (or send with caption) an image with* \`${PREFIX}${op}\``);
  try {
    const out = await callImageEditor(buf, [{ op, ...params }], "jpeg");
    await sock.sendMessage(msg.key.remoteJid, { image: out, caption: wrapCaption(caption || `✅ *${op}* applied.`) }, { quoted: msg });
  } catch (err) {
    const detail = err.response?.data ? Buffer.from(err.response.data).toString().slice(0, 200) : err.message;
    await reply(sock, msg, `❌ *Edit failed:* ${detail}\n\nIf this is a parameter error, try:\n\`${PREFIX}imgedit ${op} key=value\``);
  }
}

async function runVideoOp(sock, msg, op, params = {}, format = "mp4") {
  const buf = await getQuotedOrDirectMedia(msg, "video", sock);
  if (!buf) return reply(sock, msg, `❌ *Reply to (or send with caption) a video with* \`${PREFIX}${op}\``);
  try {
    await reply(sock, msg, `⏳ *Processing video (${op})...* this can take a moment.`);
    const out = await callVideoEditor(buf, [{ op, ...params }], format);
    await sock.sendMessage(msg.key.remoteJid, { video: out, mimetype: "video/mp4", caption: wrapCaption(`✅ *${op}* applied.`) }, { quoted: msg });
  } catch (err) {
    const detail = err.response?.data ? Buffer.from(err.response.data).toString().slice(0, 200) : err.message;
    await reply(sock, msg, `❌ *Video edit failed:* ${detail}\n\nIf this is a parameter error, try:\n\`${PREFIX}videdit ${op} key=value\``);
  }
}

module.exports = { runImageOp, runVideoOp };
