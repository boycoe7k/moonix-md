// lib/message.js — message normalisation helpers shared by index.js and commands.
const pino = require("pino");
const { downloadMediaMessage, downloadContentFromMessage } = require("./baileys-bridge.js");

const silentLogger = pino({ level: "silent" });

// Containers WhatsApp wraps real content in (disappearing chats, view-once, captioned docs).
const WRAPPERS = ["ephemeralMessage", "viewOnceMessage", "viewOnceMessageV2", "viewOnceMessageV2Extension", "documentWithCaptionMessage", "deviceSentMessage", "editedMessage"];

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
    if (m.deviceSentMessage?.message) { m = m.deviceSentMessage.message; continue; }
    if (m.editedMessage?.message) { m = m.editedMessage.message; continue; }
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
async function downloadNode(sock, key, kind, node, originalMessage = null) {
  // Prefer the intact WhatsApp message. For view-once media, Baileys may need
  // the original wrapper + message key to request a fresh media path.
  let message = originalMessage && originalMessage.message
    ? { ...originalMessage, key: originalMessage.key || key }
    : { key, message: { [`${kind}Message`]: node } };

  const getNode = (candidate) => {
    const detected = getViewOnce(candidate?.message);
    if (detected?.kind === kind) return detected.node;
    const plain = unwrap(candidate?.message);
    return plain?.[`${kind}Message`] || node;
  };

  let media = getNode(message);
  if (!media?.url && !media?.directPath && !media?.thumbnailDirectPath && media?.mediaKey && typeof sock.updateMediaMessage === "function") {
    try {
      const refreshed = await sock.updateMediaMessage(message);
      if (refreshed?.message) message = refreshed;
      media = getNode(message);
    } catch (firstError) {
      // Some Baileys builds expect the unwrapped media node in the update request.
      try {
        const fallback = { key, message: { [`${kind}Message`]: media || node } };
        const refreshed = await sock.updateMediaMessage(fallback);
        if (refreshed?.message) {
          message = refreshed;
          media = getNode(message);
        }
      } catch {
        // Keep the original error path below; it gives a clearer user-facing message.
      }
    }
  }

  if (media?.directPath && !media.url) {
    media.url = /^https?:\/\//i.test(media.directPath)
      ? media.directPath
      : `https://mmg.whatsapp.net${media.directPath.startsWith("/") ? "" : "/"}${media.directPath}`;
  }
  if (!media?.url && !media?.directPath && !media?.thumbnailDirectPath) {
    throw new Error("WhatsApp did not return a usable media path. The media may have expired or the sender's device may be offline. Ask them to resend it and try .vv again.");
  }

  // Download directly from the refreshed media node. This avoids Baileys losing
  // the view-once wrapper when downloadMediaMessage receives a synthetic message.
  try {
    const stream = await downloadContentFromMessage(media, kind, { logger: silentLogger });
    const chunks = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const buffer = Buffer.concat(chunks);
    if (buffer.length) return buffer;
  } catch (directError) {
    // Keep Baileys' built-in re-upload fallback as a final attempt.
    try {
      return await downloadMediaMessage(
        message,
        "buffer",
        {},
        { logger: silentLogger, reuploadRequest: sock.updateMediaMessage }
      );
    } catch (fallbackError) {
      throw fallbackError || directError;
    }
  }
  throw new Error("WhatsApp returned an empty media stream. Ask the sender to resend the media and try again.");
}

module.exports = { unwrap, getViewOnce, downloadNode, silentLogger };
