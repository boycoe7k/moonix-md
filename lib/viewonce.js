// lib/viewonce.js — .vv (reveal) and autovv (silently save to the owner's DM).
//
// Why .vv used to fail: it only looked at the media inside the *quoted* message, and recent
// WhatsApp versions strip/alter the media of a quoted view-once. Now every incoming view-once
// is remembered by message id (session.voCache) the moment it arrives, so .vv/autovv work from
// the intact original and only fall back to the quote if the original wasn't seen.
//
// Nothing here ever sends a read/played receipt, so the sender's view-once is NOT marked as opened.
const { getViewOnce, downloadNode } = require("./message");
const { downloadContentFromMessage, downloadMediaMessage } = require("./baileys-bridge");
const { PREFIX, reply, wrapCaption, getContextInfo, numberOfJid } = require("./helpers");
const registry = require("./registry");

/** Remember an incoming view-once (called for every message that carries one). */
function remember(session, msg, vo) {
  session.voCache.set(msg.key.id, { msg, kind: vo.kind, node: vo.node, savedAt: Date.now() });
}

async function sendMedia(sock, target, kind, node, buffer, caption, quoted, mentions) {
  const opts = quoted ? { quoted } : undefined;
  if (kind === "image") return sock.sendMessage(target, { image: buffer, caption, ...(mentions ? { mentions } : {}) }, opts);
  if (kind === "video") return sock.sendMessage(target, { video: buffer, mimetype: "video/mp4", caption, ...(mentions ? { mentions } : {}) }, opts);
  return sock.sendMessage(target, { audio: buffer, mimetype: node?.mimetype || "audio/ogg; codecs=opus", ptt: true }, opts);
}

async function downloadViewOnce(sock, source) {
  // Newer WhatsApp payloads often download successfully when the wrapped
  // view-once container is removed and the inner media node is passed directly.
  try {
    const stream = await downloadContentFromMessage(source.node, source.kind, { logger: sock.logger });
    const chunks = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    const buffer = Buffer.concat(chunks);
    if (buffer.length) return buffer;
  } catch {}

  try { return await downloadNode(sock, source.key, source.kind, source.node, source.originalMessage); }
  catch (originalError) {
    let node = source.node;
    if (typeof sock.updateMediaMessage === "function") {
      try {
        const refreshed = await sock.updateMediaMessage({ key: source.key, message: { [`${source.kind}Message`]: node } });
        node = refreshed?.message?.[`${source.kind}Message`] || node;
      } catch {}
    }
    try {
      const stream = await downloadContentFromMessage(node, source.kind, { logger: sock.logger });
      const chunks = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      const buffer = Buffer.concat(chunks);
      if (buffer.length) return buffer;
    } catch {}

    // Some Baileys builds only succeed through their complete-message helper,
    // especially after WhatsApp has refreshed a view-once media URL.
    if (source.originalMessage) {
      return downloadMediaMessage(
        source.originalMessage,
        "buffer",
        {},
        { logger: sock.logger, reuploadRequest: sock.updateMediaMessage }
      );
    }
    throw originalError;
  }
}

/** .vv — reply to a view-once photo / video / voice note to reveal it in this chat. */
async function revealViewOnce({ sock, msg, jid, session }) {
  const ctx = getContextInfo(msg);
  const quoted = ctx?.quotedMessage;
  if (!quoted) return reply(sock, msg, `❌ *Reply to a view-once photo, video, or voice note with* \`${PREFIX}vv\``);

  const sources = [];
  const cached = session?.voCache?.get(ctx.stanzaId);
  if (cached) sources.push({ key: cached.msg.key, kind: cached.kind, node: cached.node, originalMessage: cached.msg });
  const fromQuote = getViewOnce(quoted);
  if (fromQuote) sources.push({ key: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, ...fromQuote });

  if (!sources.length) {
    return reply(sock, msg, `❌ *That's not a view-once photo, video, or voice note* (or I wasn't online when it was sent).\n\n💡 Turn on \`${PREFIX}autovv on\` to save view-once media automatically.`);
  }
  let lastErr;
  for (const s of sources) {
    try {
      const buffer = await downloadViewOnce(sock, s);
      return await sendMedia(sock, jid, s.kind, s.node, buffer, wrapCaption("👁️ Revealed"), msg);
    } catch (err) {
      lastErr = err;
    }
  }
  reply(sock, msg, `❌ *Couldn't reveal:* ${lastErr?.message || "media is no longer available"}`);
}

async function groupLabel(session, jid) {
  const cached = session.db.group(jid);
  if (cached.subject && Date.now() - (cached.updatedAt || 0) < 3600_000) return cached.subject;
  try {
    const meta = await session.sock.groupMetadata(jid);
    session.db.touchGroup(jid, { subject: meta.subject, size: meta.participants.length });
    return meta.subject;
  } catch {
    return cached.subject || jid;
  }
}

/** autovv — download the view-once WITHOUT opening it and send it to the owner's DM. */
async function saveToOwner(session, msg, vo) {
  const sock = session.sock;
  const target = registry.ownerJid(sock);
  if (!target) return;
  const chatJid = msg.key.remoteJid;
  const sender = msg.key.participant || chatJid;
  const buffer = await downloadNode(sock, msg.key, vo.kind, vo.node, msg);
  const where = chatJid.endsWith("@g.us") ? `👥 Group: ${await groupLabel(session, chatJid)}` : "💬 Private chat";
  const label = { image: "Photo", video: "Video", audio: "Voice note" }[vo.kind];
  const info =
    `👻 *VIEW ONCE SAVED*\n\n*From:* @${numberOfJid(sender)}${msg.pushName ? ` (${msg.pushName})` : ""}\n${where}\n*Type:* ${label}` +
    (vo.node.caption ? `\n*Caption:* ${vo.node.caption}` : "") +
    `\n\n_Saved without opening it._`;
  if (vo.kind === "audio") {
    await sock.sendMessage(target, { text: info, mentions: [sender] });
    await sendMedia(sock, target, vo.kind, vo.node, buffer, undefined);
  } else {
    await sendMedia(sock, target, vo.kind, vo.node, buffer, info, undefined, [sender]);
  }
}

module.exports = { remember, revealViewOnce, saveToOwner, groupLabel };
