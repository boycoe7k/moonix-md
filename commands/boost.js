// commands/boost.js — boost commands (split out of the old commands.js).
const { PREFIX, getContextInfo, isOwnerMsg, reply } = require("../lib/helpers");

const handlers = {};


const boostLib = require("../lib/boost");
const registryB = require("../lib/registry");

handlers["boost"] = async ({ sock, msg, parts }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ *Owner only!* Boost drives every linked bot account.");
  return boostLib.run(sock, msg, parts);
};

// .gpreact / .gpvote — reply to a group message (or poll) and every bot reacts / votes with drip timing
const groupBoost = async ({ sock, msg, jid, parts, cmd }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ *Owner only!*");
  const ctx = getContextInfo(msg);
  if (!ctx?.quotedMessage) {
    return sock.sendMessage(jid, { text: `Reply to a message + ${PREFIX}${cmd} ${cmd === "gpreact" ? "🔥" : "1"} 5-10` }, { quoted: msg });
  }
  const emoji = parts.find((a) => /[\p{Emoji}]/u.test(a)) || boostLib.boostState.lastEmojiChoice || "🔥";
  const mode = parts.find((a) => ["instant", "5-10", "10-15", "20-24"].includes(a)) || "5-10";
  const totalBots = Math.max(1, registryB.list().length);

  if (cmd === "gpreact") {
    const job = boostLib.createJob({ type: "gpreact", name: `Group React ${emoji}`, code: "", target: jid, total: totalBots, modeStr: mode, extra: { emoji, msgKey: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant } } });
    return sock.sendMessage(jid, { text: `*🚀 GPREACT SCHEDULED!*\nEmoji: ${emoji}\nBots: ${totalBots}\nMode: ${job.mode}\nEnds: ${new Date(job.endTime).toLocaleString()}` }, { quoted: msg });
  }
  const pollMsg = ctx.quotedMessage?.pollCreationMessage || ctx.quotedMessage?.pollCreationMessageV2 || ctx.quotedMessage?.pollCreationMessageV3;
  if (!pollMsg) return sock.sendMessage(jid, { text: `Reply to a POLL, not normal message` }, { quoted: msg });
  const idx = parseInt(parts[0]) || 0;
  const option = pollMsg.options[idx];
  if (!option) return sock.sendMessage(jid, { text: `Option ${idx} not found. Poll has ${pollMsg.options.length} options (0-${pollMsg.options.length - 1})` }, { quoted: msg });
  const job = boostLib.createJob({ type: "gpvote", name: `Group Vote ${option.optionName}`, code: "", target: jid, total: totalBots, modeStr: mode, extra: { pollKey: { remoteJid: jid, id: ctx.stanzaId, participant: ctx.participant }, optionName: option.optionName, optionHash: option.optionHash } });
  return sock.sendMessage(jid, { text: `*🗳️ GPVOTE SCHEDULED!*\nOption: ${option.optionName}\nBots: ${totalBots}\nMode: ${job.mode}` }, { quoted: msg });
};
handlers["gpreact"] = handlers["gpvote"] = groupBoost;

const buttons = ["boost_", "emoji_", "timer_"].map((prefix) => ({
  prefix,
  ownerOnly: true,
  run: async ({ sock, msg }, buttonId) => boostLib.handleButton(sock, msg, buttonId),
}));

module.exports = Object.assign({
  category: "boost",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
