// lib/channelstatus.js — .channelstatus (ported from the DaraTech channelstatus plugin)
// Post temporary text / image / video / audio statuses to WhatsApp Channels you administer.
//
//   .channelstatus -list                       channels you admin (live query, falls back to saved list)
//   .channelstatus <num|jid|all> <text>        text status  (1  1,2  all  <jid>@newsletter)
//   .channelstatus <target> (+media / reply)   image / video / audio status, optional caption
//   .channelstatus --color <name|random> <target> <text>      colour for a text status
//   .channelstatus -color <name|random|reset> <target>        save a default colour for a channel
//
// Needs a Baileys build that can send raw `status` nodes (sock.sendNode). The plugin's original
// "patch Baileys on disk" step was for Baileys 7 rc builds; Baileys 6.7.x uploads channel media natively,
// so this port does NOT edit node_modules.
const fs = require("fs");
const path = require("path");
const { generateMessageIDV2, generateWAMessageContent, getBinaryNodeChild, proto } = require("@whiskeysockets/baileys");
const { unwrap, downloadNode } = require("./message");
const { PREFIX, reply, getContextInfo } = require("./helpers");

const P = PREFIX;
const CHANNEL_JID_RE = /^\d{10,24}@newsletter$/;
const MAX_MEDIA_BYTES = 50 * 1024 * 1024;
const COLOR_MAP = {
  purple: "#9C27B0", violet: "#7B1FA2", pink: "#E91E63", hotpink: "#FF4081", red: "#F44336", orange: "#FF5722",
  amber: "#FF8F00", yellow: "#FFC107", lime: "#8BC34A", green: "#4CAF50", teal: "#009688", cyan: "#00BCD4",
  blue: "#2196F3", navy: "#1565C0", indigo: "#3F51B5", black: "#212121", dark: "#263238", grey: "#607D8B",
  white: "#FAFAFA", brown: "#795548", gold: "#F9A825", maroon: "#880E4F",
};
const COLOR_NAMES = Object.keys(COLOR_MAP).join(", ");

// ── per-session saved channels / colours ────────────────────────────────────
const cfgFile = (session) => path.join(session?.db?.dir || path.resolve(process.env.DATA_DIR || "./data"), "channelstatus.json");
const readConfig = (session) => { try { return JSON.parse(fs.readFileSync(cfgFile(session), "utf8")) || {}; } catch { return {}; } };
const writeConfig = (session, c) => { try { fs.mkdirSync(path.dirname(cfgFile(session)), { recursive: true }); fs.writeFileSync(cfgFile(session), JSON.stringify(c, null, 2)); } catch {} };
function normalizeColor(value) {
  const name = String(value || "").trim().toLowerCase();
  if (COLOR_MAP[name]) return COLOR_MAP[name];
  const hex = name.replace(/^#/, "");
  return /^[0-9a-f]{6}$/i.test(hex) ? `#${hex}` : null;
}
function channelSettings(session, jid) {
  const v = readConfig(session)[jid];
  return typeof v === "string" ? { name: jid, color: v } : { name: v?.name || jid, color: v?.color || null };
}
function saveChannel(session, jid, name) {
  const c = readConfig(session);
  const cur = channelSettings(session, jid);
  c[jid] = { ...cur, name: name || (cur.name !== jid ? cur.name : jid) };
  writeConfig(session, c);
}
function saveColor(session, jid, color) {
  const c = readConfig(session);
  c[jid] = { ...channelSettings(session, jid), color };
  writeConfig(session, c);
}
const savedChannels = (session) => Object.entries(readConfig(session)).map(([jid, v], i) => ({
  index: i + 1, jid, name: typeof v === "string" ? jid : v?.name || jid, color: typeof v === "string" ? v : v?.color || null,
}));
const randomColor = () => `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`;
function colorFor(session, jid, inline) {
  if (inline) return inline === "random" ? randomColor() : inline;
  const saved = channelSettings(session, jid).color;
  if (saved === "random" || !saved) return randomColor();
  return normalizeColor(saved) || COLOR_MAP.purple;
}

// ── WMex (GraphQL-over-IQ) query: minimal local copy so we don't depend on a Baileys internal file ──
async function executeWMexQuery(sock, variables, queryId, dataPath) {
  const result = await sock.query({
    tag: "iq",
    attrs: { id: sock.generateMessageTag(), type: "get", to: "s.whatsapp.net", xmlns: "w:mex" },
    content: [{ tag: "query", attrs: { query_id: queryId }, content: Buffer.from(JSON.stringify({ variables })) }],
  });
  const child = getBinaryNodeChild(result, "result");
  if (child?.content) {
    const data = JSON.parse(child.content.toString());
    if (data.errors?.length) throw new Error(data.errors.map((e) => e.message).join("; "));
    const response = dataPath ? data?.data?.[dataPath] : data?.data;
    if (typeof response !== "undefined") return response;
  }
  throw new Error("WhatsApp returned no data for the channel query");
}

function collectAdminChannels(value, out = new Map()) {
  if (Array.isArray(value)) { for (const it of value) collectAdminChannels(it, out); return out; }
  if (!value || typeof value !== "object") return out;
  const jid = value.jid || value.newsletter_jid || value.newsletter_id || value.id;
  const role = String(value.role || value.viewer_metadata?.role || "").toUpperCase();
  if (typeof jid === "string" && (jid.endsWith("@newsletter") || /^\d{10,24}$/.test(jid)) && ["ADMIN", "OWNER"].includes(role)) {
    const n = jid.endsWith("@newsletter") ? jid : `${jid}@newsletter`;
    out.set(n, { jid: n, name: value.name?.text || value.name || value.thread_metadata?.name?.text || n });
  }
  for (const [k, child] of Object.entries(value)) if (k !== "viewer_metadata") collectAdminChannels(child, out);
  return out;
}

async function fetchAdminChannels(sock, session) {
  try {
    const response = await executeWMexQuery(sock, {}, "6388546374527196", "xwa2_newsletter_subscribed");
    const live = [...collectAdminChannels(response).values()].sort((a, b) => String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()));
    if (live.length) return live.map((c, i) => ({ ...channelSettings(session, c.jid), ...c, index: i + 1 }));
  } catch (err) {
    console.warn("[channelstatus/-list] live channel query failed:", err?.message || err);
  }
  return savedChannels(session);
}

const displayName = (session, jid, channels = []) => {
  const live = channels.find((c) => c.jid === jid);
  const saved = channelSettings(session, jid).name;
  return String(live?.name || (saved && saved !== jid ? saved : "") || jid).replace(/@newsletter$/i, "").trim() || jid;
};

// ── message helpers ─────────────────────────────────────────────────────────
function findMedia(content) {
  const n = unwrap(content) || {};
  for (const [kind, key] of [["image", "imageMessage"], ["video", "videoMessage"], ["audio", "audioMessage"]]) {
    if (n[key]) return { kind, media: n[key] };
  }
  return null;
}
function quotedContext(content) {
  const n = unwrap(content) || {};
  return Object.values(n).find((v) => v?.contextInfo?.quotedMessage)?.contextInfo || null;
}
function originalCaption(media, isDirect) {
  const c = typeof media?.media?.caption === "string" ? media.media.caption.trim() : "";
  if (!c || (isDirect && new RegExp(`^[${P.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}$!/.]?channelstatus(?:\\s|$)`, "i").test(c))) return "";
  return c;
}
function extractFlags(text) {
  let clean = String(text || "").trim();
  let color = null;
  const m = clean.match(/(?:^|\s)--?color(?:=|\s+)([^\s]+)/i);
  if (m) { color = m[1].toLowerCase() === "random" ? "random" : normalizeColor(m[1]); clean = clean.replace(m[0], " ").trim(); }
  return { cleanText: clean, color };
}
function targetsAndText(text, channels) {
  const match = String(text || "").trim().match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!match) return { targets: [], text: "" };
  const token = match[1];
  const rest = (match[2] || "").trim();
  if (token.toLowerCase() === "all") return { targets: channels.map((c) => c.jid), text: rest };
  const targets = [];
  for (const item of token.split(",").map((v) => v.trim()).filter(Boolean)) {
    if (/^\d+$/.test(item) && item.length < 10) { const c = channels[Number(item) - 1]; if (c) targets.push(c.jid); }
    else if (/^\d{10,24}$/.test(item)) targets.push(`${item}@newsletter`);
    else if (CHANNEL_JID_RE.test(item)) targets.push(item);
    else return { targets: [], text: String(text || "").trim(), invalid: item };
  }
  return { targets: [...new Set(targets)], text: rest };
}
const usage = () => [
  "📣 *CHANNEL STATUS*",
  "Post a temporary status to one or more WhatsApp Channels you admin.",
  "",
  "*Commands:*",
  `▸ ${P}channelstatus -list`,
  `▸ ${P}channelstatus <number|jid> <text>`,
  `▸ ${P}channelstatus 1,2 <text>   or   all`,
  `▸ ${P}channelstatus --color <name|random> <target> <text>`,
  `▸ ${P}channelstatus -color <name|random|reset> <target>`,
  "",
  "*Media:*",
  `▸ Send/reply to an image, video or audio with ${P}channelstatus <target> [caption]`,
  "",
  `*Colors:* ${COLOR_NAMES}`,
].join("\n");

// ── sending ─────────────────────────────────────────────────────────────────
async function sendChannelStatus(sock, channelJid, content, options = {}) {
  if (!CHANNEL_JID_RE.test(channelJid)) throw new Error("Target must be a channel JID ending in @newsletter.");
  if (typeof sock?.sendNode !== "function" || typeof sock?.waUploadToServer !== "function") throw new Error("This WhatsApp runtime does not expose the Channel Status sender.");
  const userJid = sock.user?.id || sock.user?.jid;
  if (!userJid) throw new Error("The WhatsApp session is not ready.");
  const message = await generateWAMessageContent(content, { ...options, jid: channelJid, upload: sock.waUploadToServer });
  const id = generateMessageIDV2(userJid);
  const plaintext = proto.Message.encode(proto.Message.fromObject(message)).finish();
  await sock.sendNode({ tag: "status", attrs: { to: channelJid, id, type: "text" }, content: [{ tag: "plaintext", attrs: {}, content: plaintext }] });
  return { id, channelJid };
}

async function channelCapabilities(sock, channelJid) {
  if (typeof sock?.newsletterCanPostStatus === "function") {
    const r = await sock.newsletterCanPostStatus(channelJid);
    return r?.capabilities || (r?.canPost ? ["CHANNEL_STATUS_PRODUCER"] : []);
  }
  if (typeof sock?.query !== "function" || typeof sock?.generateMessageTag !== "function") return null;
  const r = await executeWMexQuery(sock, { newsletter_id: channelJid }, "9801384413216421", "xwa2_newsletter_admin");
  return Array.isArray(r?.capabilities) ? r.capabilities : [];
}

async function getMediaSource(msg, chatJid) {
  const direct = findMedia(msg.message);
  if (direct) return { key: msg.key, ...direct };
  const ctx = quotedContext(msg.message);
  const quoted = findMedia(ctx?.quotedMessage);
  if (!quoted) return null;
  return { key: { remoteJid: chatJid, id: ctx.stanzaId, participant: ctx.participant }, ...quoted };
}

async function run(ctx) {
  const { sock, msg, jid, rawText, session, isOwner } = ctx;
  if (!isOwner) return reply(sock, msg, "✪ Only the bot owner can publish a Channel Status.");
  try {
    const args = String(rawText || "").replace(/^\S+\s*/, "").trim();
    const hasMedia = findMedia(msg.message) || quotedContext(msg.message);
    if (!args && !hasMedia) return reply(sock, msg, usage());
    if (/^-list$/i.test(args)) {
      const channels = await fetchAdminChannels(sock, session);
      if (!channels.length) return reply(sock, msg, "📋 *CHANNEL STATUS LIST*\n\nNo channels where the bot is an admin were found.");
      return reply(sock, msg, ["📋 *CHANNEL STATUS LIST*", `Total: *${channels.length}*`, "", ...channels.map((c) => `*${c.index}.* ${c.name}\n   ${c.jid}`), "", `Use a number as the target, e.g. ${P}channelstatus 1 Hello`].join("\n"));
    }
    const channels = await fetchAdminChannels(sock, session);

    const colorCmd = args.match(/^--?color\s+(\S+)(?:\s+(\S+))?$/i);
    if (colorCmd) {
      const value = colorCmd[1].toLowerCase();
      const parsed = targetsAndText(colorCmd[2] || "", channels);
      const target = parsed.targets[0];
      if (!target || (value !== "random" && value !== "reset" && !normalizeColor(value))) {
        return reply(sock, msg, `❌ Usage: ${P}channelstatus -color <name|random|reset> <channel number|jid>\n\nAvailable: ${COLOR_NAMES}`);
      }
      saveColor(session, target, value === "reset" ? null : value);
      return reply(sock, msg, `✅ Channel status color ${value === "reset" ? "reset to purple" : `set to ${value}`} for ${target}.`);
    }

    const { cleanText, color: inlineColor } = extractFlags(args);
    const parsed = targetsAndText(cleanText, channels);
    if (parsed.invalid || !parsed.targets.length || (!parsed.text && !hasMedia)) return reply(sock, msg, usage());

    const media = await getMediaSource(msg, jid);
    let content;
    if (media) {
      const buffer = await downloadNode(sock, media.key, media.kind, media.media);
      if (!Buffer.isBuffer(buffer) || !buffer.length) throw new Error("Could not download the attached/replied media.");
      if (buffer.length > MAX_MEDIA_BYTES) throw new Error("Media is too large (maximum 50 MB).");
      const mimetype = media.media.mimetype || (media.kind === "image" ? "image/jpeg" : media.kind === "video" ? "video/mp4" : "audio/ogg; codecs=opus");
      const caption = parsed.text || originalCaption(media, media.key === msg.key);
      if (media.kind === "image") content = { image: buffer, mimetype, ...(caption ? { caption } : {}) };
      else if (media.kind === "video") content = { video: buffer, mimetype, ...(caption ? { caption } : {}) };
      else content = { audio: buffer, mimetype, ptt: Boolean(media.media.ptt) };
    } else content = { text: parsed.text };

    const results = [];
    for (const target of parsed.targets) {
      const name = displayName(session, target, channels);
      try {
        const caps = await channelCapabilities(sock, target).catch(() => null);
        if (caps && !caps.includes("CHANNEL_STATUS_PRODUCER")) {
          results.push(`❌ *${name}* — Channel Status is not enabled for this channel (missing CHANNEL_STATUS_PRODUCER).`);
          continue;
        }
        saveChannel(session, target, name);
        await sendChannelStatus(sock, target, content, media ? {} : { backgroundColor: colorFor(session, target, inlineColor) });
        results.push(`✅ *${name}* — Posted`);
      } catch (err) {
        results.push(`❌ *${name}* — ${String(err.message || err).slice(0, 180)}`);
      }
    }
    const ok = results.filter((l) => l.startsWith("✅")).length;
    return reply(sock, msg, ["📣 *CHANNEL STATUS RESULTS*", `Sent to *${ok}/${parsed.targets.length}* channels:`, "", ...results].join("\n"));
  } catch (err) {
    console.error("[channelstatus]", err?.message || err);
    return reply(sock, msg, `❌ Channel Status failed.\n\n_${String(err?.message || "Unknown error").slice(0, 400)}_`);
  }
}

module.exports = { run, sendChannelStatus, extractFlags, targetsAndText, normalizeColor, collectAdminChannels };
