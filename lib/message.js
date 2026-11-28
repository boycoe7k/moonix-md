// lib/message.js — message normalisation helpers shared by index.js and commands.
const pino = require("pino");
const { downloadMediaMessage } = require("@whiskeysockets/baileys");

const silentLogger = pino({ level: "silent" });

// Containers WhatsApp wraps real content in (disappearing chats, view-once, captioned docs).
const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage"];

/** Strip every wrapper so callers always see the real content node. */
function unwrap(message) {
  let m = message;
  for (let i = 0; i < 6 && m; i++) {
    let next = null;
    for (const k of WRAPPERS) {
      if (m[k]?.message) { next = m[k].message; break; }
    }
    if (!next) break;
    m = next;
  }
  return m || null;
}

const VO_WRAPPERS = ["viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension"];
const MEDIA_KINDS = [["imageMessage", "image"], ["videoMessage", "video"], ["audioMessage", "audio"]];

/**
 * Detect a view-once photo/video/voice note. Handles both shapes WhatsApp uses:
 *  - wrapped:  viewOnceMessage / viewOnceMessageV2 / viewOnceMessageV2Extension { message }
 *  - flagged:  the media node itself carries `viewOnce: true`
 * Returns { kind, node } or null.
 */
function getViewOnce(message) {
  let m = message;
  let wrapped = false;
  for (let i = 0; i < 6 && m; i++) {
    const wrapper = VO_WRAPPERS.find((k) => m[k]?.message);
    if (wrapper) { m = m[wrapper].message; wrapped = true; continue; }
    if (m.ephemeralMessage?.message) { m = m.ephemeralMessage.message; continue; }
    break;
  }
  if (!m) return null;
  for (const [key, kind] of MEDIA_KINDS) {
    const node = m[key];
    if (node && (wrapped || node.viewOnce)) return { kind, node };
  }
  return null;
}

/**
 * Download a media node WITHOUT sending any read/played receipt, so the sender's
 * view-once is never marked as opened. Uses Baileys' re-upload fallback for expired media.
 */
async function downloadNode(sock, key, kind, node) {
  return downloadMediaMessage(
    { key, message: { [`${kind}Message`]: node } },
    "buffer",
    {},
    { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
  );
}

module.exports = { unwrap, getViewOnce, downloadNode, silentLogger };
