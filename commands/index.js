// commands/index.js — loads every commands/<category>.js file and dispatches messages to them.
//
// A category file exports:
//   { category, commands: { name: async (ctx) => {} }, buttons: [{ prefix, ownerOnly?, run(ctx, buttonId) }] }
// To add a command: drop it in the matching category file (or create a new file here) — no switch to edit.
const fs = require("fs");
const path = require("path");
const { allowCommand } = require("../src/antiban");
const { PREFIX, runWithPrefix, getMessageText, isInteractiveReply, react, reply, isOwnerMsg } = require("../lib/helpers");

const registry = new Map(); // command name -> { run, category }
const buttonHandlers = [];
const modules = {};

for (const file of fs.readdirSync(__dirname).filter((f) => f.endsWith(".js") && f !== "index.js").sort()) {
  const mod = require(path.join(__dirname, file));
  const category = mod.category || path.basename(file, ".js");
  modules[category] = mod;
  for (const [name, run] of Object.entries(mod.commands || {})) {
    if (registry.has(name)) console.warn(`[commands] "${name}" is defined twice (${registry.get(name).category} and ${category}); keeping the first.`);
    else registry.set(name, { run, category });
  }
  for (const b of mod.buttons || []) buttonHandlers.push(b);
}

const AUTOREACT_EMOJIS = ["👍", "❤️", "😂", "😮", "😢", "🙏", "🔥", "✨"];
let lastAutoReactIndex = -1;
function nextAutoReact() {
  let index = Math.floor(Math.random() * AUTOREACT_EMOJIS.length);
  if (index === lastAutoReactIndex) index = (index + 1) % AUTOREACT_EMOJIS.length;
  lastAutoReactIndex = index;
  return AUTOREACT_EMOJIS[index];
}

async function handleCommand(sock, msg, { startTime, session }) {
  try {
    const jid = msg.key.remoteJid;
    const rawText = getMessageText(msg).trim();
    const isGroup = jid.endsWith("@g.us");
    const db = session.db;
    const settings = db.chat(jid); // THIS chat's settings only

    const prefix = session?.portalSettings?.prefix || String(PREFIX);
    const ctx = { sock, msg, jid, rawText, isGroup, parts: [], cmd: "", text: "", db, session, settings, startTime, isOwner: isOwnerMsg(msg), timeZone: session?.portalSettings?.timezone || "UTC", language: session?.portalSettings?.language || "en" };

    if (!msg.key.fromMe && !ctx.isOwner && session?.portalSettings?.mode === "self") return;

    if (settings.autoreact && !msg.key.fromMe && jid !== "status@broadcast") {
      await react(sock, msg, nextAutoReact());
    }
    if (!isGroup && !msg.key.fromMe && (settings.autoread || settings.bluetik)) {
      try { await sock.readMessages([msg.key]); } catch (_) {}
    }

    // Process prefixed commands in DMs sent by the bot account too. WhatsApp marks
    // self-chats as `fromMe`, while group commands from other members are not marked
    // that way; skipping `fromMe` here made the bot appear group-only in self-DMs.
    if (rawText.startsWith(prefix) && !isInteractiveReply(msg) && !allowCommand(msg.key.participant || jid, session?.slot ?? sock.user?.id ?? "session")) return;

    if (!rawText.startsWith(prefix)) {
      // Button / list taps arrive as plain text ids (ps_..., boost_..., status_..., emoji_..., timer_...).
      for (const b of buttonHandlers) {
        if (rawText.startsWith(b.prefix)) {
          if (b.ownerOnly && !ctx.isOwner) return;
          return await b.run(ctx, rawText);
        }
      }
      if (modules.game?.handleText && await modules.game.handleText(ctx)) return;
      if (rawText.includes("https://www.youtube.com/watch?v=")) {
        const url = rawText.match(/https?:\/\/\S+/i)?.[0];
        const { downloadMedia } = modules.download;
        if (rawText.includes(`${prefix}song`)) return downloadMedia(sock, msg, url, "audio");
        if (rawText.includes(`${prefix}video`)) return downloadMedia(sock, msg, url, "video");
      }
      return;
    }

    const parts = rawText.slice(prefix.length).trim().split(/\s+/);
    const cmd = parts.shift().toLowerCase();
    const text = parts.join(" ");
    Object.assign(ctx, { parts, cmd, text });

    const entry = registry.get(cmd);
    if (!entry) return;
    if (session?.portalSettings?.disabledCommands?.includes(cmd)) {
      return reply(sock, msg, `⛔ The *${cmd}* command is disabled for this session.`);
    }
    try { db.touchUser(msg.key.participant || jid, { name: msg.pushName, command: true }); } catch (_) {}
    await runWithPrefix(prefix, () => entry.run(ctx));
  } catch (err) {
    console.error("Handler error:", err.message);
  }
}

module.exports = { handleCommand, registry, modules };
