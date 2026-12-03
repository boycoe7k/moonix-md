// commands/owner.js — owner commands (split out of the old commands.js).
const { AUTHOR, OWNER, PREFIX, botJid, getContextInfo, getQuotedOrDirectMedia, isOwnerMsg, reply, wrapCaption } = require("../lib/helpers");
const sharp = require("sharp");

const handlers = {};

handlers["owner"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const ownerNumber = (OWNER || "263781021754").replace(/\D/g, "");
    const vcard = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      `FN:${AUTHOR}`,
      "ORG:MOONIX MD;Owner",
      `TEL;type=CELL;type=VOICE;waid=${ownerNumber}:+${ownerNumber}`,
      "URL:https://mxbot.netfy.co.zw",
      "END:VCARD",
    ].join("\n");
    await sock.sendMessage(jid, {
      text: wrapCaption(`👑 *OWNER DETAILS*\n\n👤 *Name:* ${AUTHOR}\n🌐 *Site:* https://mxbot.netfy.co.zw\n🛠️ *Role:* Developer and owner`),
    }, { quoted: msg });
    await sock.sendMessage(jid, {
      contacts: { displayName: AUTHOR, contacts: [{ displayName: AUTHOR, vcard }] },
    }, { quoted: msg });
    return;
  }
};

handlers["broadcast"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if ((msg.key.participant || jid).split("@")[0] !== OWNER && !msg.key.fromMe) return reply(sock, msg, "❌ *Owner only!*");
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}broadcast <message>`);
    try {
      const groups = await sock.groupFetchAllParticipating();
      const ids = Object.keys(groups);
      for (const gid of ids) {
        await sock.sendMessage(gid, { text: `📢 *Broadcast:*\n\n${text}` });
        await new Promise((r) => setTimeout(r, 1200));
      }
      reply(sock, msg, `✅ *Broadcast sent to ${ids.length} group(s).*`);
    } catch (err) { reply(sock, msg, `❌ *Broadcast failed:* ${err.message}`); }
    return;
  }
};

handlers["restart"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if ((msg.key.participant || jid).split("@")[0] !== OWNER && !msg.key.fromMe) return reply(sock, msg, "❌ *Owner only!*");
    await reply(sock, msg, "🔄 *Restarting bot...*");
    process.exit(0);
    return;
  }
};

handlers["block"] = handlers["unblock"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if ((msg.key.participant || jid).split("@")[0] !== OWNER && !msg.key.fromMe) return reply(sock, msg, "❌ *Owner only!*");
    const target = getContextInfo(msg)?.mentionedJid?.[0] || getContextInfo(msg)?.participant;
    if (!target) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} @user`);
    await sock.updateBlockStatus(target, cmd === "block" ? "block" : "unblock");
    reply(sock, msg, `✅ *${target.split("@")[0]} ${cmd === "block" ? "blocked" : "unblocked"}.*`);
    return;
  }
};

// .setbotpp — change the bot's profile picture (reply to an image, or send an image with the command)
handlers["setbotpp"] = async ({ sock, msg }) => {
  if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ *Owner only!*");
  const buf = await getQuotedOrDirectMedia(msg, "image", sock);
  if (!buf) return reply(sock, msg, `❌ *Reply to an image with* \`${PREFIX}setbotpp\`\n_or send an image with ${PREFIX}setbotpp as its caption._`);
  try {
    const square = await sharp(buf).resize(640, 640, { fit: "cover" }).jpeg({ quality: 90 }).toBuffer();
    await sock.updateProfilePicture(botJid(sock), square);
    await reply(sock, msg, "✅ *Bot profile picture updated.*");
  } catch (err) {
    await reply(sock, msg, `❌ *Couldn't update the profile picture:* ${err.message}`);
  }
};

module.exports = Object.assign({
  category: "owner",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
