// commands/tools.js — tools commands (split out of the old commands.js).
const { BOT_NAME, PREFIX, botJid, getContextInfo, getRuntime, numberOfJid, reply, senderIsAdminOrOwner } = require("../lib/helpers");

const handlers = {};

handlers["calc"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}calc 2+2`);
    if (!/^[0-9+\-*/().\s%]+$/.test(text)) return reply(sock, msg, "❌ *Only numbers and + - * / ( ) % are allowed.*");
    try {
      // eslint-disable-next-line no-new-func
      const result = Function(`"use strict"; return (${text})`)();
      reply(sock, msg, `📊 *Result:* ${result}`);
    } catch { reply(sock, msg, "❌ *Invalid expression.*"); }
    return;
  }
};

handlers["reverse"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}reverse <text>`);
    reply(sock, msg, text.split("").reverse().join(""));
    return;
  }
};

handlers["upper"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}upper <text>`);
    reply(sock, msg, text.toUpperCase());
    return;
  }
};

handlers["lower"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}lower <text>`);
    reply(sock, msg, text.toLowerCase());
    return;
  }
};

handlers["whoami"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    reply(sock, msg, `👤 *Name:* ${msg.pushName || "Unknown"}\n📱 *Number:* ${(msg.key.participant || jid).split("@")[0]}`);
    return;
  }
};

handlers["ping"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const sentAt = msg.messageTimestamp ? Number(msg.messageTimestamp) * 1000 : Date.now();
    reply(sock, msg, `🏓 *Pong!* ${Date.now() - sentAt}ms`);
    return;
  }
};

handlers["alive"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    reply(sock, msg, `✅ *${BOT_NAME} is alive!*\n⏱️ *Uptime:* ${getRuntime(startTime)}\n⚙️ *Prefix:* ${PREFIX}`);
    return;
  }
};

handlers["uptime"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    reply(sock, msg, `⏱️ *Uptime:* ${getRuntime(startTime)}`);
    return;
  }
};

const registryLib = require("../lib/registry");

handlers["id"] = async ({ sock, msg, jid, isGroup, isOwner }) => {
  const sender = msg.key.participant || jid;
  reply(sock, msg, `🆔 *Chat ID:* ${jid}\n👤 *You:* ${sender}\n💬 *Type:* ${isGroup ? "Group" : "DM"}\n👑 *Owner:* ${isOwner ? "yes" : "no"}`);
};

// .delete / .del — remove one of the BOT'S OWN messages (reply to it)
handlers["delete"] = handlers["del"] = async ({ sock, msg, jid, isGroup }) => {
  const info = getContextInfo(msg);
  if (!info?.stanzaId) return reply(sock, msg, `❓ *Usage:* reply to one of my messages with ${PREFIX}delete`);
  if (!(await senderIsAdminOrOwner(sock, msg, jid))) return reply(sock, msg, "❌ *Only group admins or the owner can delete my messages here.*");
  const author = info.participant || "";
  // @lid participants can't be compared to our number, so only reject a clear mismatch.
  if (author && !author.endsWith("@lid") && numberOfJid(author) !== numberOfJid(sock.user?.id)) {
    return reply(sock, msg, "❌ *I can only delete my own messages.* Reply to one of mine.");
  }
  try {
    await sock.sendMessage(jid, {
      delete: { remoteJid: jid, fromMe: true, id: info.stanzaId, ...(isGroup ? { participant: registryLib.botJid(sock) } : {}) },
    });
  } catch (err) {
    reply(sock, msg, `❌ *Couldn't delete:* ${err.message}`);
  }
};


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['screenshot', 'ocr', 'imgsearch', 'passwordgen', 'base64', 'json', 'npm', 'ipinfo']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }
if (handlers.screenshot && !handlers.ss) handlers.ss = handlers.screenshot;

module.exports = Object.assign({
  category: "tools",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
