// lib/helpers.js — shared helpers for every command file (formerly the top of commands.js).
const axios = require("axios");
const path = require("path");
const {
  downloadMediaMessage,
  generateWAMessageFromContent,
  generateWAMessageContent,
  proto,
} = require("./baileys-bridge.js");
const { unwrap, silentLogger } = require("./message");
const registry = require("./registry");
const { AsyncLocalStorage } = require("async_hooks");

const prefixContext = new AsyncLocalStorage();
const DEFAULT_PREFIX = process.env.PREFIX || ".";
const getPrefix = () => prefixContext.getStore()?.prefix || DEFAULT_PREFIX;
// Keep the long-standing imported PREFIX binding, but resolve it for the active
// message's session whenever JavaScript coerces it to a string.
const PREFIX = new Proxy(Object.create(null), {
  get(_target, key) {
    const value = getPrefix();
    if (key === "length") return value.length;
    if (key === Symbol.toPrimitive || key === "toString" || key === "valueOf") return () => value;
    return Reflect.get(value, key);
  },
  [Symbol.toPrimitive]: () => getPrefix(),
});
function runWithPrefix(prefix, callback) { return prefixContext.run({ prefix: prefix || DEFAULT_PREFIX }, callback); }
const BOT_NAME = "MOONIX MD";
const AUTHOR = "Boycoe x Prime";
const OWNER = (process.env.OWNER_NUMBER || "").replace(/\D/g, "");
const MENU_IMAGE_PATH = path.join(path.resolve(process.env.DATA_DIR || path.join(__dirname, "..", "data")), "moonix-menu.jpg");
const DEFAULT_MENU_IMAGE_PATH = path.join(__dirname, "..", "public", "moonix.jpg");

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ── Text / identity ──────────────────────────────────────────────────────────
function getMessageText(msg) {
  const m = unwrap(msg.message);
  if (!m) return "";
  if (m.conversation) return m.conversation;
  if (m.extendedTextMessage?.text) return m.extendedTextMessage.text;
  if (m.imageMessage?.caption) return m.imageMessage.caption;
  if (m.videoMessage?.caption) return m.videoMessage.caption;
  if (m.buttonsResponseMessage?.selectedButtonId) return m.buttonsResponseMessage.selectedButtonId;
  if (m.templateButtonReplyMessage?.selectedId) return m.templateButtonReplyMessage.selectedId;
  if (m.interactiveResponseMessage?.nativeFlowResponseMessage?.paramsJson) {
    try {
      const params = JSON.parse(m.interactiveResponseMessage.nativeFlowResponseMessage.paramsJson);
      const id = params.id || params.selectedId || params.selectedRowId || params.row_id || params.buttonId;
      if (id) return String(id);
    } catch (_) {}
  }
  if (m.interactiveResponseMessage?.body?.text) return String(m.interactiveResponseMessage.body.text);
  if (m.listResponseMessage?.singleSelectReply?.selectedRowId) return m.listResponseMessage.singleSelectReply.selectedRowId;
  return "";
}

function isInteractiveReply(msg) {
  const m = unwrap(msg?.message);
  return Boolean(m?.buttonsResponseMessage || m?.templateButtonReplyMessage || m?.listResponseMessage || m?.interactiveResponseMessage);
}

function getContextInfo(msg) {
  const m = unwrap(msg.message);
  if (!m) return undefined;
  for (const node of Object.values(m)) {
    if (node && typeof node === "object" && node.contextInfo) return node.contextInfo;
  }
  return undefined;
}

function getSender(msg) { return msg.key.participant || msg.key.remoteJid; }
function numberOfJid(jid) { return String(jid || "").split(":")[0].split("@")[0]; }
function isOwnerMsg(msg) { return Boolean(msg.key.fromMe || (OWNER && numberOfJid(getSender(msg)) === OWNER)); }

// ── Replying ─────────────────────────────────────────────────────────────────
function wrapCaption(text) {
  return `*「 ${BOT_NAME} 」*\n\n${text}\n\n> _By ${AUTHOR}_`;
}

async function reply(sock, msg, text) {
  await sock.sendMessage(msg.key.remoteJid, { text: wrapCaption(text) }, { quoted: msg });
}

async function react(sock, msg, emoji) {
  try { await sock.sendMessage(msg.key.remoteJid, { react: { text: emoji, key: msg.key } }); } catch (_) {}
}

// ── Buttons ──────────────────────────────────────────────────────────────────
// Every button in the bot goes through these two helpers. They build a native-flow
// interactiveMessage, which WhatsApp renders as full-width buttons STACKED vertically
// (the legacy `buttons:[]` template renders side-by-side chips / plain text).
// No forwarding context is attached here: only .menu is allowed to look forwarded.
function nativeButton(b) {
  if (b.sections) {
    // a list picker ("Select Menu Category" style) — opens a bottom sheet with selectable rows
    return {
      name: "single_select",
      buttonParamsJson: JSON.stringify({
        title: b.text,
        sections: b.sections.map((s) => ({
          title: s.title,
          ...(s.highlight ? { highlight_label: s.highlight } : {}),
          rows: s.rows.map((r) => ({ header: "", title: r.title, description: r.description || "", id: r.id })),
        })),
      }),
    };
  }
  if (b.copyCode !== undefined) {
    return { name: "cta_copy", buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id || "copy_text", copy_code: b.copyCode }) };
  }
  return b.url
    ? { name: "cta_url", buttonParamsJson: JSON.stringify({ display_text: b.text, url: b.url, merchant_url: b.url }) }
    : { name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: b.text, id: b.id }) };
}

// WhatsApp only draws native-flow buttons when the relay also carries the biz/interactive/native_flow
// nodes (and a `bot` node in 1:1 chats). Without them the message arrives as plain text with NO buttons.
// This is the same structure used by working bots (see the SubZero payload you sent).
function interactiveNodes(jid) {
  const nodes = [{
    tag: "biz", attrs: {},
    content: [{ tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{ tag: "native_flow", attrs: { v: "9", name: "mixed" }, content: undefined }] }],
  }];
  if (!jid.endsWith("@g.us")) nodes.push({ tag: "bot", attrs: { biz_bot: "1" }, content: undefined });
  return nodes;
}

/** Relay any proto.Message.InteractiveMessage (buttons, lists, carousels) so it renders. */
async function relayNative(sock, jid, msg, interactiveMessage) {
  const waMsg = generateWAMessageFromContent(
    jid,
    { interactiveMessage },
    { ...(msg ? { quoted: msg } : {}), userJid: sock.user?.id }
  );
  await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id, additionalNodes: interactiveNodes(jid) });
}

async function relayInteractive(sock, jid, msg, { text, footer, raw, image, nativeButtons, contextInfo, messageParams }) {
  const body = raw ? text : wrapCaption(text);
  let header;
  if (image) {
    const media = await generateWAMessageContent({ image }, { upload: sock.waUploadToServer });
    header = proto.Message.InteractiveMessage.Header.create({ hasMediaAttachment: true, imageMessage: media.imageMessage });
  }
  await relayNative(sock, jid, msg, proto.Message.InteractiveMessage.create({
    body: proto.Message.InteractiveMessage.Body.create({ text: body }),
    footer: proto.Message.InteractiveMessage.Footer.create({ text: footer || BOT_NAME }),
    ...(header ? { header } : {}),
    nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
      buttons: nativeButtons,
      ...(messageParams ? { messageParamsJson: JSON.stringify(messageParams) } : {}),
    }),
    ...(contextInfo ? { contextInfo } : {}),
  }));
}

/**
 * buttons: [{ text, id }] quick replies, [{ text, url }] link buttons, [{ text, sections }] list picker.
 * Options: image (header picture), raw (skip the Moonix caption wrapper), contextInfo (e.g. forwarded header),
 * messageParams (native-flow messageParamsJson, e.g. bottom_sheet).
 */
async function sendButtons(sock, jid, msg, { text, footer, buttons, image, raw, contextInfo, messageParams }) {
  try {
    await relayInteractive(sock, jid, msg, { text, footer, raw, image, contextInfo, messageParams, nativeButtons: buttons.map(nativeButton) });
  } catch (err) {
    // Fallback for WhatsApp/Baileys combos that can't render native flow: numbered text list.
    const list = buttons.map((b, i) => (b.sections
      ? b.sections.flatMap((s) => s.rows.map((r) => `• ${r.title} → \`${r.id}\``)).join("\n")
      : b.copyCode !== undefined ? `${i + 1}️⃣ ${b.text}: *${b.copyCode}*`
      : `${i + 1}️⃣ ${b.text} → ${b.url ? b.url : `\`${b.id}\``}`)).join("\n");
    const body = `${text}\n\n${list}`;
    if (raw) await sock.sendMessage(jid, { text: body, ...(contextInfo ? { contextInfo } : {}) }, msg ? { quoted: msg } : undefined);
    else await reply(sock, msg || { key: { remoteJid: jid } }, body);
  }
}

/** Single "open list" button. sections: [{ title, rows: [{ title, id, description }] }] */
async function sendList(sock, jid, msg, { text, footer, buttonText, sections, raw }) {
  const params = {
    title: buttonText || "☰ Open Menu",
    sections: sections.map((s) => ({
      title: s.title,
      rows: s.rows.map((r) => ({ header: "", title: r.title, description: r.description || "", id: r.id })),
    })),
  };
  try {
    await relayInteractive(sock, jid, msg, {
      text, footer, raw,
      nativeButtons: [{ name: "single_select", buttonParamsJson: JSON.stringify(params) }],
    });
  } catch (err) {
    const rows = sections.flatMap((s) => s.rows.map((r) => `• ${r.title} → \`${r.id}\``)).join("\n");
    const body = `${text}\n\n${rows}`;
    if (raw) await sock.sendMessage(jid, { text: body }, msg ? { quoted: msg } : undefined);
    else await reply(sock, msg || { key: { remoteJid: jid } }, body);
  }
}

// ── Media ────────────────────────────────────────────────────────────────────
async function urlToBuffer(url, options = {}) {
  const res = await axios.get(url, { responseType: "arraybuffer", timeout: 60000, ...options });
  return Buffer.from(res.data);
}

/** Media from the replied-to message, or from the command message itself. Returns Buffer | null. */
async function getQuotedOrDirectMedia(msg, kind, sock) {
  const ctx = getContextInfo(msg);
  const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
  const direct = unwrap(msg.message);
  const target = quoted?.[`${kind}Message`] || direct?.[`${kind}Message`];
  if (!target) return null;
  return downloadMediaMessage(
    { key: { remoteJid: msg.key.remoteJid, id: ctx?.stanzaId || msg.key.id }, message: { [`${kind}Message`]: target } },
    "buffer",
    {},
    { logger: silentLogger, reuploadRequest: sock?.updateMediaMessage }
  );
}

// ── Groups ───────────────────────────────────────────────────────────────────
// Sender must be a group admin (or the bot owner) to run moderation commands.
async function requireGroupAdmin(sock, msg, jid) {
  const meta = await sock.groupMetadata(jid);
  const senderId = getSender(msg);
  if (isOwnerMsg(msg)) return { ok: true, meta };
  const isAdmin = meta.participants.find((p) => p.id === senderId)?.admin;
  if (!isAdmin) return { ok: false, meta, error: "❌ *Admins only!*" };
  const botIsAdmin = meta.participants.find((p) => p.id === sock.user?.id?.split(":")[0] + "@s.whatsapp.net" || p.id === sock.user?.id)?.admin;
  if (!botIsAdmin) return { ok: false, meta, error: "❌ *I need to be a group admin to do that.*" };
  return { ok: true, meta };
}

/** Is the sender allowed to change settings here? Owner always; groups need an admin. */
async function senderIsAdminOrOwner(sock, msg, jid) {
  if (isOwnerMsg(msg)) return true;
  if (!jid.endsWith("@g.us")) return true;
  try {
    const meta = await sock.groupMetadata(jid);
    return Boolean(meta.participants.find((p) => p.id === getSender(msg))?.admin);
  } catch { return false; }
}

// Group status (the status line shown inside a group).
// Use Baileys' normal sendMessage pipeline and mark the content as a group
// status in contextInfo. Wrapping it in a synthetic groupStatusMessage and
// relaying that proto can resolve locally without creating a visible status.
async function postGroupStatus(sock, groupJid, content, options = {}) {
  const sourceType = content.text
    ? "TEXT"
    : content.image
      ? "IMAGE"
      : content.video
        ? "VIDEO"
        : content.audio
          ? "AUDIO"
          : content.sticker
            ? "IMAGE"
            : "TEXT";

  const { backgroundColor, font, ...rest } = content;
  const contextInfo = {
    ...(rest.contextInfo || {}),
    isGroupStatus: true,
    statusSourceType: sourceType,
    statusAttributions: [{ type: 10 }],
  };
  const sendOptions = { ...options };
  if (backgroundColor) sendOptions.backgroundColor = backgroundColor;
  if (font) sendOptions.font = font;

  return await sock.sendMessage(groupJid, { ...rest, contextInfo }, sendOptions);
}

// ── Misc ─────────────────────────────────────────────────────────────────────
function getRuntime(startTime) {
  const diff = Date.now() - startTime;
  const days = Math.floor(diff / 86400000);
  const hours = Math.floor((diff / 3600000) % 24);
  const minutes = Math.floor((diff / 60000) % 60);
  const seconds = Math.floor((diff / 1000) % 60);
  return `${days}d ${hours}h ${minutes}m ${seconds}s`;
}

function parseKV(text) {
  const params = {};
  (text || "").split(/\s+/).filter(Boolean).forEach((tok) => {
    const eq = tok.indexOf("=");
    if (eq === -1) return;
    const k = tok.slice(0, eq);
    const v = tok.slice(eq + 1);
    const num = Number(v);
    params[k] = v !== "" && !Number.isNaN(num) ? num : v;
  });
  return params;
}

// Resolve whose profile picture a command targets: mention > reply > number > sender.
function resolveTargetJid(msg, text) {
  const ctx = getContextInfo(msg);
  if (ctx?.mentionedJid?.[0]) return ctx.mentionedJid[0];
  if (ctx?.participant) return ctx.participant;
  const digits = (text || "").replace(/\D/g, "");
  if (digits.length >= 7) return `${digits}@s.whatsapp.net`;
  const jid = msg.key.remoteJid;
  if (!jid.endsWith("@g.us")) return jid;
  return msg.key.participant || jid;
}

function pickQuality(q) {
  return ["144p", "240p", "360p", "480p", "720p", "1080p"].includes((q || "").toLowerCase()) ? q.toLowerCase() : "720p";
}

function gamesBase() {
  const b = process.env.GAMES_BASE_URL || (process.env.RAILWAY_PUBLIC_DOMAIN ? `https://${process.env.RAILWAY_PUBLIC_DOMAIN}` : "");
  return b.replace(/\/$/, "");
}

module.exports = {
  PREFIX, getPrefix, runWithPrefix, BOT_NAME, AUTHOR, OWNER, MENU_IMAGE_PATH, DEFAULT_MENU_IMAGE_PATH,
  wait, getMessageText, isInteractiveReply, getContextInfo, getSender, numberOfJid, isOwnerMsg,
  wrapCaption, reply, react, sendButtons, sendList, relayNative,
  urlToBuffer, getQuotedOrDirectMedia,
  requireGroupAdmin, senderIsAdminOrOwner, postGroupStatus,
  getRuntime, parseKV, resolveTargetJid, pickQuality, gamesBase,
  botJid: registry.botJid,
};
