// commands/channel.js — channel commands (split out of the old commands.js).
const { PREFIX, reply } = require("../lib/helpers");

const handlers = {};


const channelStatusLib = require("../lib/channelstatus");

// .channelstatus — post a temporary status to WhatsApp Channels you admin
handlers["channelstatus"] = (ctx) => channelStatusLib.run(ctx);

// .newsletter <channel link|code> — look up a channel's JID, name and followers (handy for .channelstatus)
handlers["newsletter"] = async ({ sock, msg, text }) => {
  const code = (text.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i) || [])[1] || (/^[A-Za-z0-9_-]{15,}$/.test(text.trim()) ? text.trim() : null);
  if (!code) return reply(sock, msg, `❓ *Usage:* ${PREFIX}newsletter <channel link>`);
  try {
    const fn = sock.newsletterMetadata || sock.newsletterFetchMetadata;
    const meta = await fn.call(sock, "invite", code);
    if (!meta?.id) throw new Error("channel not found");
    const name = meta.name || meta.thread_metadata?.name?.text || "Channel";
    const subs = meta.subscribers ?? meta.thread_metadata?.subscribers_count;
    await reply(sock, msg, `📣 *${name}*\n\n🆔 ${meta.id}${subs ? `\n👥 ${subs} followers` : ""}\n🔗 https://whatsapp.com/channel/${code}`);
  } catch (err) {
    await reply(sock, msg, `❌ *Couldn't look up that channel:* ${err.message}`);
  }
};

module.exports = Object.assign({
  category: "channel",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
