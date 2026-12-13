// commands/channel.js — WhatsApp Channel commands.
const { PREFIX, getContextInfo, getMessageText, isOwnerMsg, reply } = require("../lib/helpers");
const handlers = {};
const channelStatusLib = require("../lib/channelstatus");

handlers["channelstatus"] = (ctx) => channelStatusLib.run(ctx);

handlers["makech"] = handlers["createch"] = async (ctx) => {
  if (!ctx.isOwner && !isOwnerMsg(ctx.msg)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const [rawName, ...descriptionParts] = String(ctx.text || "").split("|");
  const name = rawName.trim();
  const description = descriptionParts.join("|").trim();
  if (!name) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}${ctx.cmd || "makech"} Channel name | optional description`);
  if (typeof ctx.sock.newsletterCreate !== "function") return reply(ctx.sock, ctx.msg, "❌ This Baileys connection does not support channel creation.");
  try {
    const channel = await ctx.sock.newsletterCreate(name.slice(0, 100), description ? description.slice(0, 500) : undefined);
    const id = channel?.id || channel?.jid || "";
    const invite = channel?.invite || channel?.inviteCode || channel?.invite_code || "";
    const link = /^https?:\/\//i.test(invite) ? invite : invite ? `https://whatsapp.com/channel/${invite}` : "";
    return reply(ctx.sock, ctx.msg, `✅ *Channel created:* ${channel?.name || name}${id ? `\nID: ${id}` : ""}${link ? `\nLink: ${link}` : "\nThe API did not return an invite link; retrieve one from WhatsApp Channel settings."}`);
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Channel creation failed: ${err.message}`); }
};

function getInviteCode(input = "") {
  const value = String(input).trim();
  return (value.match(/whatsapp\.com\/channel\/([A-Za-z0-9_-]+)/i) || [])[1]
    || (/^[A-Za-z0-9_-]{15,}$/.test(value) ? value : null);
}

async function resolveChannel(sock, input) {
  const jid = String(input || "").trim();
  if (/^\d{10,24}@newsletter$/.test(jid)) {
    const fn = sock.newsletterMetadata || sock.newsletterFetchMetadata;
    if (typeof fn === "function") {
      try { return await fn.call(sock, "jid", jid); } catch {}
    }
    return { id: jid, name: jid };
  }
  const code = getInviteCode(input);
  if (!code) throw new Error(`Provide a WhatsApp Channel link, invite code, or channel JID. Usage: ${PREFIX}chinfo <channel link>`);
  const fn = sock.newsletterMetadata || sock.newsletterFetchMetadata;
  if (typeof fn !== "function") throw new Error("Channel lookup is not supported by this Baileys build.");
  const meta = await fn.call(sock, "invite", code);
  if (!meta?.id) throw new Error("Channel not found or invite link is invalid.");
  return { ...meta, inviteCode: code };
}

// .chtransfere <channel link|invite code|JID> <phone number|@mention>
handlers["chtransfere"] = async (ctx) => {
  const { sock, msg, parts } = ctx;
  if (!ctx.isOwner && !isOwnerMsg(msg)) return reply(sock, msg, "❌ *Owner only.* Channel ownership transfer is irreversible.");
  const targetChannel = parts[0];
  const mentionedJid = getContextInfo(msg)?.mentionedJid?.[0];
  const targetInput = parts[1];
  if (!targetChannel || (!targetInput && !mentionedJid)) {
    return reply(sock, msg, `Usage: ${PREFIX}chtransfere <channel link|invite code|JID> <phone number|@mention>`);
  }
  const digits = String(targetInput || "").replace(/\D/g, "");
  const newOwnerJid = mentionedJid || (digits.length >= 7 && digits.length <= 15 ? `${digits}@s.whatsapp.net` : null);
  if (!newOwnerJid) return reply(sock, msg, "❌ Provide the new owner's full phone number with country code or mention them.");
  if (typeof sock.newsletterChangeOwner !== "function") return reply(sock, msg, "❌ This Baileys connection does not support channel ownership transfer.");
  try {
    const meta = await resolveChannel(sock, targetChannel);
    await sock.newsletterChangeOwner(meta.id, newOwnerJid);
    const chatJid = msg.key?.remoteJid;
    if (chatJid) return sock.sendMessage(chatJid, { text: `✅ Channel ownership transferred for *${meta.name || meta.id}* to @${newOwnerJid.split("@")[0]}.`, mentions: [newOwnerJid] }, { quoted: msg });
    return reply(sock, msg, `✅ Channel ownership transferred for *${meta.name || meta.id}* to ${newOwnerJid}.`);
  } catch (err) { return reply(sock, msg, `❌ *Couldn't transfer channel ownership:* ${err.message}`); }
};

async function fetchPosts(sock, jid, count = 5) {
  if (typeof sock.newsletterFetchMessages !== "function") throw new Error("Fetching channel posts is not supported by this Baileys build.");
  let posts;
  try { posts = await sock.newsletterFetchMessages("jid", jid, count); } catch {}
  if (!Array.isArray(posts)) {
    try { posts = await sock.newsletterFetchMessages(jid, count); } catch (err) { throw err; }
  }
  return Array.isArray(posts) ? posts : [];
}

function postText(post) {
  const message = post?.message || post?.content || post;
  const text = message?.conversation
    || message?.extendedTextMessage?.text
    || message?.imageMessage?.caption
    || message?.videoMessage?.caption
    || message?.documentMessage?.caption
    || post?.text || post?.caption;
  return String(text || "[Media or unsupported post format]").replace(/\s+/g, " ").slice(0, 240);
}

// .newsletter — legacy channel metadata lookup.
handlers["newsletter"] = async ({ sock, msg, text }) => {
  try {
    const meta = await resolveChannel(sock, text);
    const code = meta.inviteCode || "";
    const name = meta.name || meta.thread_metadata?.name?.text || "Channel";
    const subs = meta.subscribers ?? meta.thread_metadata?.subscribers_count;
    await reply(sock, msg, `📣 *${name}*\n\n🆔 ${meta.id}${subs != null ? `\n👥 ${subs} followers` : ""}${code ? `\n🔗 https://whatsapp.com/channel/${code}` : ""}`);
  } catch (err) { await reply(sock, msg, `❌ *Couldn't look up that channel:* ${err.message}`); }
};

// .chinfo <link|code|jid> — detailed channel information.
handlers["chinfo"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}chinfo <channel link|invite code|JID>`);
  try {
    const meta = await resolveChannel(sock, text);
    const name = meta.name || meta.thread_metadata?.name?.text || "Unknown";
    const description = meta.description || meta.thread_metadata?.description?.text || "Not available";
    const followers = meta.subscribers ?? meta.thread_metadata?.subscribers_count;
    return reply(sock, msg, `📣 *CHANNEL INFORMATION*\n\n✧ Name: ${name}\n✧ JID: ${meta.id}\n✧ Followers: ${followers ?? "Not available"}\n✧ Description: ${description}${meta.inviteCode ? `\n✧ Link: https://whatsapp.com/channel/${meta.inviteCode}` : ""}`);
  } catch (err) { return reply(sock, msg, `❌ ${err.message}`); }
};

// .follow / .chfollow — follow a channel using an argument or a quoted invite link.
handlers["follow"] = handlers["chfollow"] = async ({ sock, msg, text }) => {
  const quoted = getContextInfo(msg)?.quotedMessage;
  const target = String(text || (quoted ? getMessageText({ message: quoted }) : "")).trim();
  if (!target) return reply(sock, msg, `Reply to a message containing a WhatsApp Channel link with \`${PREFIX}follow\`, or use \`${PREFIX}follow <channel link|invite code|JID>\`.`);
  try {
    const meta = await resolveChannel(sock, target);
    if (typeof sock.newsletterFollow !== "function") throw new Error("Following channels is not supported by this Baileys build.");
    await sock.newsletterFollow(meta.id);
    return reply(sock, msg, `✅ *Followed:* ${meta.name || "WhatsApp Channel"}`);
  } catch (err) { return reply(sock, msg, `❌ *Couldn't follow channel:* ${err.message}`); }
};

// .chunfollow <link|code|jid> — unfollow a channel from this connected account.
handlers["chunfollow"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}chunfollow <channel link|invite code|JID>`);
  try {
    const meta = await resolveChannel(sock, text);
    if (typeof sock.newsletterUnfollow !== "function") throw new Error("Unfollowing channels is not supported by this Baileys build.");
    await sock.newsletterUnfollow(meta.id);
    return reply(sock, msg, `✅ *Unfollowed:* ${meta.name || "WhatsApp Channel"}`);
  } catch (err) { return reply(sock, msg, `❌ *Couldn't unfollow channel:* ${err.message}`); }
};

// .chposts <link|code|jid> [count] — show recent posts as a compact text digest.
handlers["chposts"] = async ({ sock, msg, text }) => {
  const match = text.match(/^(.*?)(?:\s+(\d{1,2}))?\s*$/);
  const target = (match?.[1] || "").trim();
  const count = Math.min(10, Math.max(1, Number(match?.[2] || 5)));
  if (!target) return reply(sock, msg, `❓ *Usage:* ${PREFIX}chposts <channel link|invite code|JID> [1-10]`);
  try {
    const meta = await resolveChannel(sock, target);
    const posts = await fetchPosts(sock, meta.id, count);
    if (!posts.length) return reply(sock, msg, "ℹ️ *No recent posts were returned for this channel.*");
    const lines = posts.slice(0, count).map((post, index) => {
      const id = post?.server_id ?? post?.key?.server_id ?? post?.id ?? post?.key?.id ?? "n/a";
      return `*${index + 1}.* ${postText(post)}\n   ID: ${id}`;
    });
    return reply(sock, msg, `📣 *RECENT POSTS — ${meta.name || "CHANNEL"}*\n\n${lines.join("\n\n")}`);
  } catch (err) { return reply(sock, msg, `❌ *Couldn't fetch channel posts:* ${err.message}`); }
};

// .chreact <link|code|jid> [emoji] — react to the newest post.
handlers["chreact"] = async ({ sock, msg, text }) => {
  const parts = text.trim().split(/\s+/);
  const target = parts[0] || "";
  const emoji = parts.slice(1).join(" ") || "❤️";
  if (!target) return reply(sock, msg, `❓ *Usage:* ${PREFIX}chreact <channel link|invite code|JID> [emoji]`);
  if ([...emoji].length > 8) return reply(sock, msg, "❌ *Please use a single reaction emoji.*");
  try {
    const meta = await resolveChannel(sock, target);
    const posts = await fetchPosts(sock, meta.id, 1);
    const post = posts[0];
    if (!post) return reply(sock, msg, "ℹ️ *No recent post found to react to.*");
    const serverId = post.server_id ?? post.key?.server_id ?? post.id;
    const messageId = post.key?.id ?? post.id ?? serverId;
    if (typeof sock.newsletterReactMessage === "function" && serverId != null) {
      await sock.newsletterReactMessage(meta.id, String(serverId), emoji);
    } else if (messageId) {
      await sock.sendMessage(meta.id, { react: { text: emoji, key: { remoteJid: meta.id, id: String(messageId) } } });
    } else throw new Error("The latest post did not include a usable message ID.");
    return reply(sock, msg, `✅ *Reacted ${emoji} to the latest post* in ${meta.name || "the channel"}.`);
  } catch (err) { return reply(sock, msg, `❌ *Couldn't react to channel post:* ${err.message}`); }
};


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['chsearch', 'chpreview', 'chstats', 'chshare', 'chreactall']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }
const requestedCommands = require("../lib/requested-support").featureCommands;
if (!handlers.chtransfer && requestedCommands.chtransfer) handlers.chtransfer = requestedCommands.chtransfer;

module.exports = { category: "channel", commands: handlers, buttons: [], resolveChannel, fetchPosts };
