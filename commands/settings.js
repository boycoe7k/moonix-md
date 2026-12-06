// commands/settings.js — settings commands (split out of the old commands.js).
const { PREFIX, isOwnerMsg, reply, senderIsAdminOrOwner } = require("../lib/helpers");

const handlers = {};


const { CHAT_DEFAULTS, GLOBAL_DEFAULTS } = require("../lib/db");

// Per-chat settings live in the settings DB keyed by chat JID, so turning something on in
// Group A never affects Group B or any DM. Bot-wide ones (status feed, calls) are separate.
const ALIASES = { autoviewonce: "autovv" };
const CHAT_KEYS = Object.keys(CHAT_DEFAULTS);
const GLOBAL_KEYS = Object.keys(GLOBAL_DEFAULTS);
const OWNER_ONLY_CHAT = new Set(["autovv", "antidelete"]); // these forward other people's content to the owner

const stateLabel = (key, value) => {
  if (key === "antidelete") return value === "dm" ? "ON (→ owner DM)" : value ? "ON (resend in chat)" : "OFF";
  return value ? "ON" : "OFF";
};

const toggle = async ({ sock, msg, jid, cmd, text, db }) => {
  const key = ALIASES[cmd] || cmd;
  const isGlobal = GLOBAL_KEYS.includes(key);
  const arg = text.trim().toLowerCase();
  const current = isGlobal ? db.global()[key] : db.chat(jid)[key];
  const scope = isGlobal ? "bot-wide" : "this chat only";
  const usage = key === "antidelete"
    ? `❓ *Usage:* ${PREFIX}antidelete on|dm|off\n\n• *on* → deleted messages are re-sent in this chat\n• *dm* → deleted messages are sent to the owner's DM\n\n📌 Now: *${stateLabel(key, current)}* (${scope})`
    : `❓ *Usage:* ${PREFIX}${cmd} on/off\n\n📌 Now: *${stateLabel(key, current)}* (${scope})`;

  let value;
  if (key === "antidelete") {
    if (["on", "chat"].includes(arg)) value = "chat";
    else if (["dm", "owner"].includes(arg)) value = "dm";
    else if (arg === "off") value = false;
  } else if (arg === "on") value = true;
  else if (arg === "off") value = false;
  if (value === undefined) return reply(sock, msg, usage);

  if (isGlobal || OWNER_ONLY_CHAT.has(key)) {
    if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ *Owner only!*");
  } else if (!(await senderIsAdminOrOwner(sock, msg, jid))) {
    return reply(sock, msg, "❌ *Admins only!*");
  }

  if (isGlobal) db.setGlobal(key, value); else db.setChat(jid, key, value);
  const on = Boolean(value);
  let out = `${on ? "✅" : "❌"} *${key.toUpperCase()}* is now ${stateLabel(key, value)} — ${scope}.`;
  if (key === "autovv" && on) out += `\n\n👻 View-once media sent in this chat will be saved to the owner's DM automatically, without opening it.`;
  if (key === "autostatus" && on) out += `\n\n⚠️ Auto-status sends a "seen" receipt. Turn it OFF to keep Ghost Status invisible.`;
  reply(sock, msg, out);
};

for (const name of [...CHAT_KEYS, ...GLOBAL_KEYS, ...Object.keys(ALIASES)]) handlers[name] = toggle;

handlers["settings"] = async ({ sock, msg, jid, db }) => {
  const chat = db.chat(jid);
  const glob = db.global();
  let out = `⚙️ *Settings for this chat:*\n\n`;
  for (const key of CHAT_KEYS) out += `${chat[key] ? "✅" : "❌"} *${key.toUpperCase()}*${key === "antidelete" && chat[key] ? ` — ${stateLabel(key, chat[key])}` : ""}\n`;
  out += `\n🌐 *Bot-wide:*\n\n`;
  for (const key of GLOBAL_KEYS) out += `${glob[key] ? "✅" : "❌"} *${key.toUpperCase()}*\n`;
  out += `\n_Chat settings apply only to this chat. Change with ${PREFIX}<setting> on/off._`;
  reply(sock, msg, out);
};


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['setprefix', 'setbotname', 'setbio', 'setpp', 'language', 'timezone', 'autobio', 'autoblock']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }

module.exports = Object.assign({
  category: "settings",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
