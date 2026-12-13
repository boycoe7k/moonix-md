// commands/owner.js — owner commands (split out of the old commands.js).
const { AUTHOR, OWNER, PREFIX, botJid, getContextInfo, getQuotedOrDirectMedia, isOwnerMsg, reply, wrapCaption, sendButtons } = require("../lib/helpers");
const pairing = require("../lib/pairing");
const sharp = require("sharp");
const fs = require("node:fs/promises");
const path = require("node:path");
const { unwrap } = require("../lib/message");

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
  const currentLimit = pairing.getPairLimit();
  const raw = String(ctx.text || "").trim();
  if (!raw) return reply(ctx.sock, ctx.msg, `Current global session limit: ${currentLimit ?? "unlimited"}\nUsage: ${PREFIX}pairlimit <number|unlimited>`);
  try {
    const value = pairing.setPairLimit(/^unlimited$/i.test(raw) ? null : Number(raw));
    return reply(ctx.sock, ctx.msg, value == null
      ? "✅ *Session pairing is unlimited.* The VPS’s available resources are the practical limit."
      : `✅ *Global pairing limit set to ${value} sessions.* New accounts can pair until that total is reached.`);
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

handlers["setmenuimg"] = handlers["setmi"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const image = await getQuotedOrDirectMedia(ctx.msg, "image", ctx.sock);
  if (!image) return reply(ctx.sock, ctx.msg, `Reply to an image or send one with \`${PREFIX}setmenuimg\` as its caption.`);
  if (image.length > 15 * 1024 * 1024) return reply(ctx.sock, ctx.msg, "❌ Menu image must be 15 MB or smaller.");
  try {
    const output = await sharp(image, { limitInputPixels: 20_000_000 }).rotate().resize(1280, 720, { fit: "cover" }).jpeg({ quality: 88 }).toBuffer();
    const sessionDir = ctx.session?.db?.dir;
    if (!sessionDir) throw new Error("The active account's session storage is unavailable.");
    const menuImagePath = path.join(sessionDir, "moonix-menu.jpg");
    await fs.mkdir(path.dirname(menuImagePath), { recursive: true });
    const temp = `${menuImagePath}.${process.pid}.tmp`;
    await fs.writeFile(temp, output);
    await fs.rename(temp, menuImagePath);
    return reply(ctx.sock, ctx.msg, `✅ *Menu image updated for this linked account only* (session ${ctx.session.slot ?? "active"}).`);
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Could not update the menu image: ${err.message}`); }
};

handlers["getcode"] = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (ctx.isGroup) return reply(ctx.sock, ctx.msg, "For privacy, use .getcode in a private chat and reply to the message you want to inspect.");
  const quoted = getContextInfo(ctx.msg)?.quotedMessage;
  if (!quoted) return reply(ctx.sock, ctx.msg, `Reply to a message with \`${PREFIX}getcode\`.`);
  const message = unwrap(quoted) || {};
  const type = Object.keys(message).find((key) => /Message$/.test(key)) || (message.conversation ? "conversation" : "unknown");
  const node = message[type] || {};
  const payload = {
    messageId: getContextInfo(ctx.msg)?.stanzaId || null,
    type,
    text: String(message.conversation || node.text || node.caption || "").slice(0, 1200) || null,
    textTruncated: String(message.conversation || node.text || node.caption || "").length > 1200,
    mimetype: node.mimetype || null,
    fileName: node.fileName || null,
    seconds: node.seconds || null,
    fileLength: node.fileLength ? String(node.fileLength) : null,
    timestamp: getContextInfo(ctx.msg)?.quotedMessage?.messageTimestamp || null,
  };
  return reply(ctx.sock, ctx.msg, `📦 *MESSAGE DATA*\n\n\`\`\`json\n${JSON.stringify(payload, null, 2)}\n\`\`\``);
};



// .setdefaultmenu / .sdm — choose which menu .menu opens by default.
handlers.setdefaultmenu = handlers.sdm = async (ctx) => {
  if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const current = ctx.db.global().defaultMenu || "menu";
  const labels = { menu: "Original Menu", menu2: "Menu 2", menu3: "Menu 3", menu4: "Menu 4", menu5: "Menu 5" };
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, {
    text: `⚙️ *DEFAULT MENU SETTINGS*\n\nCurrent default: *${labels[current] || "Original Menu"}*\n\nChoose which menu should open when someone sends ${PREFIX}menu. Your choice can be changed any time.`,
    footer: "MOONIX MD • Owner Settings",
    buttons: [
      { text: "Keep Existing Menu", id: "sdm_keep" },
      { text: "Original Menu (Reset)", id: "sdm_menu" },
      { text: "Menu 2", id: "sdm_menu2" },
      { text: "Menu 3", id: "sdm_menu3" },
      { text: "Menu 4", id: "sdm_menu4" },
      { text: "Menu 5", id: "sdm_menu5" },
    ],
  });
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
handlers["leavegc"] = handlers["leavegroup"];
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


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['pluginlist', 'pluginadd', 'pluginremove', 'sysinfo', 'apistatus', 'backup', 'maintenance']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }
const requestedCommands = require("../lib/requested-support").featureCommands;
for (const name of ["wafrp", "leaveallgc", "setmode", "prefix", "pairme"]) {
  if (!handlers[name] && requestedCommands[name]) handlers[name] = requestedCommands[name];
}

module.exports = Object.assign({
  category: "owner",
  commands: handlers,
  buttons: [{
    prefix: "sdm_",
    ownerOnly: true,
    async run(ctx, buttonId) {
      if (!ownerOnly(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
      const selected = buttonId.slice("sdm_".length);
      if (selected === "keep") {
        const current = ctx.db.global().defaultMenu || "menu";
        const names = { menu: "Original Menu", menu2: "Menu 2", menu3: "Menu 3", menu4: "Menu 4", menu5: "Menu 5" };
        return reply(ctx.sock, ctx.msg, `✅ Keeping *${names[current] || "Original Menu"}* as the default. No changes made.`);
      }
      // Resetting to the original menu requires an explicit confirmation.
      if (selected === "menu") {
        return sendButtons(ctx.sock, ctx.jid, ctx.msg, {
          text: "⚠️ *RESET DEFAULT MENU?*\n\nThis will change the default menu back to the Original Menu. The .menu2, .menu3, .menu4 and .menu5 commands will remain available.\n\nDo you want to continue?",
          footer: "MOONIX MD • Confirm Reset",
          buttons: [
            { text: "Confirm Reset", id: "sdm_confirm_reset" },
            { text: "Cancel", id: "sdm_cancel_reset" },
          ],
        });
      }
      if (selected === "confirm_reset") {
        ctx.db.setGlobal("defaultMenu", "menu");
        return reply(ctx.sock, ctx.msg, `✅ *Default menu reset to Original Menu.*\n\n${PREFIX}menu will now open the Original Menu. You can change it anytime with ${PREFIX}sdm.`);
      }
      if (selected === "cancel_reset") {
        const current = ctx.db.global().defaultMenu || "menu";
        const names = { menu: "Original Menu", menu2: "Menu 2", menu3: "Menu 3", menu4: "Menu 4", menu5: "Menu 5" };
        return reply(ctx.sock, ctx.msg, `↩️ *Reset cancelled.*\n\nYour default menu remains *${names[current] || "Original Menu"}*. No changes made.`);
      }
      if (!["menu2", "menu3", "menu4", "menu5"].includes(selected)) return;
      ctx.db.setGlobal("defaultMenu", selected);
      const names = { menu: "Original Menu", menu2: "Menu 2", menu3: "Menu 3", menu4: "Menu 4", menu5: "Menu 5" };
      return reply(ctx.sock, ctx.msg, `✅ *Default menu updated to ${names[selected]}.*\n\nFrom now on, ${PREFIX}menu will open this menu. You can change it anytime with ${PREFIX}sdm.\n\nThe direct commands ${PREFIX}menu2–${PREFIX}menu5 still work.`);
    }
  }],
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
