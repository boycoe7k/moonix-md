// lib/message.js — message normalisation helpers shared by index.js and commands.
const pino = require("pino");
const { downloadMediaMessage } = require("./baileys-bridge.js");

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
  let message = { key, message: { [`${kind}Message`]: node } };
  const media = message.message[`${kind}Message`];

  // WhatsApp sometimes delivers view-once messages with the encryption key but
  // without a usable URL/directPath. Ask the original sender's device to re-upload
  // the media, then download using the refreshed path returned by Baileys.
  if (!media.url && !media.directPath && !media.thumbnailDirectPath && media.mediaKey && typeof sock.updateMediaMessage === "function") {
    message = await sock.updateMediaMessage(message) || message;
  }

  const refreshed = message.message?.[`${kind}Message`];
  if (refreshed?.directPath && !refreshed.url) {
    refreshed.url = /^https?:\/\//i.test(refreshed.directPath)
      ? refreshed.directPath
      : `https://mmg.whatsapp.net${refreshed.directPath.startsWith("/") ? "" : "/"}${refreshed.directPath}`;
  }
  if (!refreshed?.url && !refreshed?.directPath && !refreshed?.thumbnailDirectPath) {
    throw new Error("WhatsApp did not provide a media URL. Ask the sender to resend the view-once media, then reply with .vv.");
  }

  return downloadMediaMessage(
    message,
    "buffer",
    {},
    { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
  );
}

module.exports = { unwrap, getViewOnce, downloadNode, silentLogger };
