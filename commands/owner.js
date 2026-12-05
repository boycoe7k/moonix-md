// commands/owner.js — owner commands (split out of the old commands.js).
const { AUTHOR, OWNER, PREFIX, botJid, getContextInfo, getQuotedOrDirectMedia, isOwnerMsg, reply, wrapCaption, sendButtons } = require("../lib/helpers");
const pairing = require("../lib/pairing");
const sharp = require("sharp");

const handlers = {};

handlers["pair"] = async ({ sock, msg, jid, text }) => {
  const phone = String(text || "").replace(/\D/g, "").replace(/^00/, "");
  if (!phone) return reply(sock, msg, `Usage: ${PREFIX}pair <phone number with country code>`);
  try {
    const { slot, code } = await pairing.requestPairCode(phone);
    await sendButtons(sock, jid, msg, {
      text: `🔗 *LINK YOUR WHATSAPP ACCOUNT*\n\nSession: ${slot}\nPairing code: *${code}*\n\nOn the phone you want to link, open WhatsApp → Linked devices → Link a device → Link with phone number instead, then enter the code.`,
      footer: "MOONIX MD • Pairing",
      buttons: [{ text: "Copy pairing code", copyCode: code, id: "copy_pairing_code" }],
    });
  } catch (error) {
    return reply(sock, msg, `❌ *Pairing failed:* ${error.message}`);
  }
};

handlers["pairlimit"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const value = Number(ctx.text);
  if (!ctx.text) return reply(ctx.sock, ctx.msg, `Current global session limit: ${pairing.getPairLimit()}\nUsage: ${PREFIX}pairlimit <number>`);
  try {
    pairing.setPairLimit(value);
    return reply(ctx.sock, ctx.msg, `✅ *Global pairing limit set to ${value} sessions.* New users can pair until that total is reached.`);
  } catch (error) {
    return reply(ctx.sock, ctx.msg, `❌ ${error.message}`);
  }
};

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


// Additional owner utilities (all owner-gated).
const ownerOnly = (ctx) => Boolean(ctx.isOwner || isOwnerMsg(ctx.msg));
handlers["uptime"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const sec = Math.floor(process.uptime());
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return reply(ctx.sock, ctx.msg, `⏱️ *MOONIX UPTIME*\n\n${h}h ${m}m ${s}s`);
};
handlers["botstats"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  let groups = 0; try { groups = Object.keys(await ctx.sock.groupFetchAllParticipating()).length; } catch {}
  const users = ctx.session.db.users.keys().length;
  return reply(ctx.sock, ctx.msg, `📊 *MOONIX STATS*\n\n• Version: ${require("../package.json").version}\n• Session: ${ctx.session.slot ?? "active"}\n• Groups: ${groups}\n• Tracked users: ${users}\n• Node: ${process.version}\n• Uptime: ${Math.floor(process.uptime())}s`);
};
handlers["listgroups"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  try {
    const groups = Object.values(await ctx.sock.groupFetchAllParticipating());
    if (!groups.length) return reply(ctx.sock, ctx.msg, "No groups joined.");
    const lines = groups.map((g, i) => `${i + 1}. ${g.subject || "Unnamed group"} · ${g.participants?.length || 0} members`);
    return reply(ctx.sock, ctx.msg, `📂 *JOINED GROUPS (${groups.length})*\n\n${lines.join("\n")}`);
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ ${err.message}`); }
};
handlers["groupcount"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  try { const groups = await ctx.sock.groupFetchAllParticipating(); return reply(ctx.sock, ctx.msg, `👥 *Groups joined:* ${Object.keys(groups).length}`); }
  catch (err) { return reply(ctx.sock, ctx.msg, `❌ ${err.message}`); }
};
handlers["usercount"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  return reply(ctx.sock, ctx.msg, `👤 *Tracked users:* ${ctx.session.db.users.keys().length}`);
};
handlers["sessioninfo"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  return reply(ctx.sock, ctx.msg, `🔌 *SESSION INFO*\n\n• Slot: ${ctx.session.slot ?? "active"}\n• Connection: ${ctx.sock.ws?.readyState === 1 ? "Open" : "Connected/initializing"}\n• Uptime: ${Math.floor(process.uptime())}s`);
};
handlers["setname"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (!ctx.text) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}setname <new bot name>`);
  try { await ctx.sock.updateProfileName(ctx.text.slice(0, 25)); return reply(ctx.sock, ctx.msg, "✅ *Bot profile name updated.*"); }
  catch (err) { return reply(ctx.sock, ctx.msg, `❌ ${err.message}`); }
};
handlers["setstatus"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (!ctx.text) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}setstatus <status text>`);
  try { await ctx.sock.updateProfileStatus(ctx.text.slice(0, 139)); return reply(ctx.sock, ctx.msg, "✅ *Bot profile status updated.*"); }
  catch (err) { return reply(ctx.sock, ctx.msg, `❌ ${err.message}`); }
};
handlers["leavegroup"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "Use this command inside the group to make MOONIX leave it.");
  try { await ctx.sock.groupLeave(ctx.jid); }
  catch (err) { return reply(ctx.sock, ctx.msg, `❌ ${err.message}`); }
};
handlers["announce"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (!ctx.text) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}announce <message>`);
  try {
    const groups = Object.keys(await ctx.sock.groupFetchAllParticipating());
    let sent = 0;
    for (const groupJid of groups) {
      try { await ctx.sock.sendMessage(groupJid, { text: `📢 *MOONIX ANNOUNCEMENT*\n\n${ctx.text}` }); sent++; }
      catch (err) { console.error("announce:", groupJid, err.message); }
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
    return reply(ctx.sock, ctx.msg, `✅ *Announcement delivered to ${sent}/${groups.length} groups.*`);
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ ${err.message}`); }
};

module.exports = Object.assign({
  category: "owner",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
