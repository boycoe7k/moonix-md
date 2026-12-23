// commands/group.js — group commands (split out of the old commands.js).
const { OWNER, PREFIX, getContextInfo, getMessageText, getSender, numberOfJid, reply, requireGroupAdmin, wrapCaption, sendButtons } = require("../lib/helpers");
const { runVideoOp } = require("../lib/editor");
const KICKALL_DELAY_MS = parseInt(process.env.KICKALL_DELAY_MS || "4000", 10);

// Tracks an in-progress .kickall per group so .kill can interrupt it between
// removals. Spacing removals out (KICKALL_DELAY_MS) avoids a burst of
// group-removal actions that can get the bot's WhatsApp account flagged.
const activeKicks = new Map(); // jid -> { cancelled, removed, total }
const pendingKicks = new Map(); // token -> { jid, targets, requester, createdAt }
const pendingClones = new Map();
const pendingDeletes = new Map();

const handlers = {};

handlers["kick"] = handlers["promote"] = handlers["demote"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);
    const users = getContextInfo(msg)?.mentionedJid || [];
    if (users.length === 0) return reply(sock, msg, `❌ *Mention the user(s) to ${cmd}!*`);
    await sock.groupParticipantsUpdate(jid, users, cmd === "kick" ? "remove" : cmd);
    reply(sock, msg, `✅ *${cmd} completed for ${users.length} user(s).*`);
    return;
  }
};

// .toadmin is a friendly alias for .promote; keep the API action as "promote".
handlers["toadmin"] = async (ctx) => handlers["promote"]({ ...ctx, cmd: "promote" });

handlers["add"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);
    const num = text.replace(/[^0-9]/g, "");
    if (!num) {
      return require("../lib/requested-support").featureCommands.addbyname(ctx);
    }
    await sock.groupParticipantsUpdate(jid, [`${num}@s.whatsapp.net`], "add");
    reply(sock, msg, `✅ *Added* ${num}.`);
    return;
  }
};

function extractGroupInviteCode(input = "") {
  const value = String(input).trim();
  const fromLink = value.match(/(?:https?:\/\/)?chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9_-]{10,64})/i)?.[1];
  if (fromLink) return fromLink;
  return /^[A-Za-z0-9_-]{10,64}$/.test(value) ? value : null;
}

handlers["join"] = async (ctx) => {
  if (!ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ *Owner only.* The bot can only join groups when its owner requests it.");
  const quoted = getContextInfo(ctx.msg)?.quotedMessage;
  const input = String(ctx.text || (quoted ? getMessageText({ message: quoted }) : "")).trim();
  const inviteCode = extractGroupInviteCode(input);
  if (!inviteCode) return reply(ctx.sock, ctx.msg, `Reply to a message containing a WhatsApp group invite link with \`${PREFIX}join\`, or use \`${PREFIX}join <invite link>\`.`);
  if (typeof ctx.sock.groupAcceptInvite !== "function") return reply(ctx.sock, ctx.msg, "❌ This Baileys connection does not support joining groups by invite link.");
  try {
    const groupJid = await ctx.sock.groupAcceptInvite(inviteCode);
    return reply(ctx.sock, ctx.msg, `✅ MOONIX joined the group${groupJid ? ` (${groupJid})` : ""}.`);
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Couldn't join that group: ${err.message}`); }
};

// .creategc <group name> | <phone> <phone> ... — create a group from a DM or group.
handlers["creategc"] = async function (ctx) {
  const { sock, msg, text, isOwner, cmd } = ctx;
  if (!isOwner) return reply(sock, msg, "❌ *Owner only.*");

  const [rawName, rawMembers = ""] = String(text || "").split("|");
  const members = rawMembers.match(/\d{7,15}/g) || [];
  const name = rawName.trim();
  if (!name) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd || "creategc"} Group Name | 15551234567 15557654321`);

  try {
    const unique = [...new Set(members)].map((number) => `${number}@s.whatsapp.net`);
    const created = await sock.groupCreate(name, unique);
    const groupJid = created?.id;
    let link = "";
    if (groupJid && typeof sock.groupInviteCode === "function") {
      try { link = `\n🔗 https://chat.whatsapp.com/${await sock.groupInviteCode(groupJid)}`; } catch {}
    }
    return reply(sock, msg, `✅ *Group created:* ${created?.subject || name}${groupJid ? `\n🆔 ${groupJid}` : ""}${link}`);
  } catch (error) {
    return reply(sock, msg, `❌ *Group creation failed:* ${error.message}`);
  }
};
handlers["makegc"] = handlers["creategc"];

async function runKickProcess(sock, jid, msg, targets) {
  if (activeKicks.has(jid)) return reply(sock, msg, `⚠️ *A kick process is already running in this group.* Use \`${PREFIX}kill\` to stop it first.`);
  const state = { cancelled: false, removed: 0, total: targets.length };
  activeKicks.set(jid, state);
  await reply(sock, msg, `🚀 *Starting the confirmed removal of ${targets.length} member(s).* Use \`${PREFIX}kill\` to stop.`);
  for (const p of targets) {
    if (state.cancelled) break;
    try { await sock.groupParticipantsUpdate(jid, [p.id], "remove"); state.removed++; }
    catch (err) { console.error(`kickall: failed to remove ${p.id}:`, err.message); }
    if (state.cancelled) break;
    await new Promise((r) => setTimeout(r, KICKALL_DELAY_MS));
  }
  activeKicks.delete(jid);
  await reply(sock, msg, state.cancelled
    ? `🛑 *Stopped.* Removed ${state.removed}/${state.total} before cancellation.`
    : `✅ *Done.* Removed ${state.removed}/${state.total} member(s).`);
  return state;
}

const isBotParticipant = (participant, sock) => {
  const ownIds = new Set([sock.user?.id, sock.user?.lid, sock.user?.id?.split(":")[0] + "@s.whatsapp.net"].filter(Boolean));
  const ownNumbers = new Set([sock.user?.id, sock.user?.lid].filter(Boolean).map(numberOfJid));
  return [participant?.id, participant?.phoneNumber, participant?.lid].some((id) => ownIds.has(id) || ownNumbers.has(numberOfJid(id)));
};
const cloneParticipantJid = (participant) => participant?.phoneNumber || participant?.id || participant?.lid || "";
const isGroupBotAdmin = (meta, sock) => meta.participants.some((p) => isBotParticipant(p, sock) && Boolean(p.admin));
const randomActionToken = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}`;

handlers["gcclone"] = async (ctx) => {
  if (!ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "Use .gcclone inside the group you want to copy.");
  try {
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    const seen = new Set();
    const members = meta.participants
      .filter((p) => !isBotParticipant(p, ctx.sock))
      .map((p) => ({ jid: cloneParticipantJid(p), name: p.notify || p.name || "" }))
      .filter((p) => p.jid.includes("@") && !seen.has(numberOfJid(p.jid)) && seen.add(numberOfJid(p.jid)));
    if (!members.length) return reply(ctx.sock, ctx.msg, "No other members were found to include in the clone.");
    const name = (ctx.text || `${meta.subject || "Group"} (copy)`).trim().slice(0, 100);
    const token = randomActionToken();
    pendingClones.set(token, { jid: ctx.jid, name, requester: getSender(ctx.msg), members });
    setTimeout(() => pendingClones.delete(token), 2 * 60 * 1000).unref?.();
    return sendButtons(ctx.sock, ctx.jid, ctx.msg, {
      text: `⚠️ *CONFIRM GROUP CLONE*\n\nCreate *${name}* using the saved contact snapshot of ${members.length} member(s) from *${meta.subject || "this group"}*? Members whose privacy settings block direct addition will receive an invite link where possible.\n\nConfirm only if you have permission to invite those members.`,
      footer: "MOONIX MD • Group Clone",
      buttons: [{ text: "Confirm clone", id: `gcclone_confirm:${token}` }, { text: "Cancel", id: `gcclone_cancel:${token}` }],
    });
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Could not prepare group clone: ${err.message}`); }
};

handlers["delgc"] = async (ctx) => {
  if (!ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "Use .delgc inside the group to remove MOONIX from it.");
  try {
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    if (!isGroupBotAdmin(meta, ctx.sock)) return reply(ctx.sock, ctx.msg, "❌ MOONIX must be a group admin to remove members. Promote it first.");
    const ownerNumber = numberOfJid(OWNER || "");
    const requesterNumber = numberOfJid(getSender(ctx.msg));
    const targets = meta.participants.filter((p) => !p.admin && !isBotParticipant(p, ctx.sock) && numberOfJid(p.id) !== ownerNumber && numberOfJid(p.id) !== requesterNumber);
    const token = randomActionToken();
    pendingDeletes.set(token, { jid: ctx.jid, requester: getSender(ctx.msg), count: targets.length });
    setTimeout(() => pendingDeletes.delete(token), 2 * 60 * 1000).unref?.();
    return sendButtons(ctx.sock, ctx.jid, ctx.msg, {
      text: `⚠️ *CONFIRM GROUP CLEANUP*\n\nThis will remove ${targets.length} non-admin member(s) (excluding MOONIX, the requester, and configured owner), then make MOONIX leave. WhatsApp has no single API to delete a group; remaining admins/owner may keep it active.\n\nProceed?`,
      footer: "MOONIX MD • Destructive Action",
      buttons: [{ text: "Confirm cleanup", id: `delgc_confirm:${token}` }, { text: "Cancel", id: `delgc_cancel:${token}` }],
    });
  } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Could not prepare group cleanup: ${err.message}`); }
};

handlers["kickall"] = async function (ctx) {
  const { sock, msg, jid, isGroup } = ctx;
  if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
  const check = await requireGroupAdmin(sock, msg, jid);
  if (!check.ok) return reply(sock, msg, check.error);
  if (activeKicks.has(jid)) return reply(sock, msg, `⚠️ *A kick process is already running.* Use \`${PREFIX}kill\` to stop it.`);
  const botNum = sock.user?.id?.split(":")[0];
  const targets = check.meta.participants.filter((p) => !p.admin && p.id.split("@")[0] !== botNum && p.id.split("@")[0] !== OWNER);
  if (!targets.length) return reply(sock, msg, "✅ *No removable non-admin members found.*");
  const token = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  pendingKicks.set(token, { jid, targets, requester: getSender(msg), createdAt: Date.now() });
  // Expire stale confirmations automatically.
  setTimeout(() => pendingKicks.delete(token), 2 * 60 * 1000).unref?.();
  await sendButtons(sock, jid, msg, {
    text: `⚠️ *KICKALL CONFIRMATION*\n\nThis will remove *${targets.length} non-admin member(s)*. Group admins, the bot, and the owner are excluded.\n\nDo you want to continue?`,
    buttons: [
      { text: "✅ Confirm", id: `kickall_confirm:${token}` },
      { text: "✖ Cancel", id: `kickall_cancel:${token}` },
    ],
  });
};

handlers["kill"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);
    const state = activeKicks.get(jid);
    if (!state) return reply(sock, msg, "ℹ️ *No kick process is running in this group.*");
    state.cancelled = true;
    reply(sock, msg, "🛑 *Stopping after the current removal...*");
    return;
  }
};

handlers["link"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);
    const code = await sock.groupInviteCode(jid);
    reply(sock, msg, `🔗 *Group Link:* https://chat.whatsapp.com/${code}`);
    return;
  }
};

handlers["revoke"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);
    await sock.groupRevokeInvite(jid);
    reply(sock, msg, "✅ *Group link revoked.*");
    return;
  }
};

handlers["groupinfo"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const meta = await sock.groupMetadata(jid);
    reply(sock, msg, `📊 *GROUP INFO*\n📌 *Name:* ${meta.subject}\n👥 *Members:* ${meta.participants.length}\n📢 *Announce-only:* ${meta.announce ? "Yes" : "No"}\n🔒 *Locked settings:* ${meta.restrict ? "Yes" : "No"}\n📝 *Description:* ${meta.desc || "None"}\n🆔 *ID:* ${meta.id}`);
    return;
  }
};

handlers["tag"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const tagMeta = await sock.groupMetadata(jid);
    const tagIds = tagMeta.participants.map((p) => p.id).filter(Boolean);
    const tagLines = tagIds.map((participantId) => `@${participantId.split("@")[0]}`).join("\n");
    const tagText = text ? `${text}\n\n${tagLines}` : `📢 *SUMMONING EVERYONE!*\n\n${tagLines}`;
    await sock.sendMessage(jid, { text: tagText, mentions: tagIds }, { quoted: msg });
    return;
  }
};

handlers["tagall"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const meta = await sock.groupMetadata(jid);
    const participantIds = meta.participants.map((p) => p.id).filter(Boolean);
    const heading = text || "📢 *Everyone has been tagged.*";
    const chunks = [];
    let chunkText = heading;
    let chunkMentions = [];

    // WhatsApp only creates visible tags when each JID also has an @token
    // in the message text. The previous list-message payload supplied the
    // mentions array without those tokens, so nobody was actually tagged.
    for (const participantId of participantIds) {
      const token = `@${participantId.split("@")[0]}`;
      const nextText = chunkMentions.length ? `${chunkText}\n${token}` : `${chunkText}\n${token}`;
      if (chunkMentions.length && nextText.length > 3500) {
        chunks.push({ text: chunkText, mentions: chunkMentions });
        chunkText = "📢 *Everyone else has been tagged.*";
        chunkMentions = [];
      }
      chunkText = `${chunkText}\n${token}`;
      chunkMentions.push(participantId);
    }
    if (chunkMentions.length || !chunks.length) chunks.push({ text: chunkText, mentions: chunkMentions });

    for (const chunk of chunks) {
      await sock.sendMessage(jid, chunk, { quoted: msg });
    }
    return;
  }
};

handlers["mute"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (isGroup && !text) {
      const check = await requireGroupAdmin(sock, msg, jid);
      if (!check.ok) return reply(sock, msg, check.error);
      await sock.groupSettingUpdate(jid, "announcement");
      return reply(sock, msg, "🔇 *Group muted* — only admins can send messages.");
    }
    await runVideoOp(sock, msg, "mute");
    return;
  }
};

handlers["unmute"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (isGroup) {
      const check = await requireGroupAdmin(sock, msg, jid);
      if (!check.ok) return reply(sock, msg, check.error);
      await sock.groupSettingUpdate(jid, "not_announcement");
      return reply(sock, msg, "🔊 *Group unmuted* — everyone can send messages.");
    }
    return;
  }
};

const { revealViewOnce } = require("../lib/viewonce");
const groupStatusLib = require("../lib/groupstatus");
const chatThemeLib = require("../lib/chattheme");
const ghostLib = require("../lib/ghost");
const metaAiLib = require("../lib/metaai");

// .vv — reveal a view-once photo / video / voice note (reply to it)
handlers["vv"] = async (ctx) => revealViewOnce(ctx);

// .vvt <text> — send text wrapped as a native WhatsApp view-once message.
handlers["vvt"] = async ({ sock, msg, jid, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}vvt Your text here`);
  try {
    const { generateWAMessageFromContent } = require("../lib/baileys-bridge");
    const waMsg = generateWAMessageFromContent(
      jid,
      { viewOnceMessage: { message: { extendedTextMessage: { text } } } },
      { quoted: msg, userJid: sock.user?.id }
    );
    await sock.relayMessage(jid, waMsg.message, { messageId: waMsg.key.id });
  } catch (error) {
    return reply(sock, msg, `❌ *Text view-once failed:* ${error.message}`);
  }
};

// .gcstatus — post text/media as a group status (upgraded: lists, multi-group, colours, audience)
handlers["gcstatus"] = (ctx) => groupStatusLib.run(ctx);

// Shared chat themes, handled by the replacement theme implementation.
handlers["wtheme"] = ({ sock, jid, msg }) => chatThemeLib.chatThemeCommand(sock, jid, msg, "wtheme");
handlers["btheme"] = ({ sock, jid, msg }) => chatThemeLib.chatThemeCommand(sock, jid, msg, "btheme");
handlers["wallpaper"] = ({ sock, jid, msg }) => chatThemeLib.chatThemeCommand(sock, jid, msg, "wallpaper");
handlers["theme"] = ({ sock, jid, msg }) => chatThemeLib.chatThemeCommand(sock, jid, msg, "theme");
handlers["bubblecolor"] = ({ sock, jid, msg }) => chatThemeLib.chatThemeCommand(sock, jid, msg, "bubblecolor");
handlers["themecheck"] = ({ sock, jid, msg }) => chatThemeLib.themeCheck(sock, jid, msg);

// Meta AI membership commands. Keep .meta reserved for the existing group-meta watcher.
handlers["addmeta"] = (ctx) => metaAiLib.add(ctx);
handlers["removemeta"] = handlers["rmeta"] = (ctx) => metaAiLib.remove(ctx);

// ── group admin helpers (pending / accept / reject / meta) ──
const isAdminP = (p) => Boolean(p && (p.admin === "admin" || p.admin === "superadmin"));
async function adminStatus(sock, groupJid, senderId) {
  const meta = await sock.groupMetadata(groupJid);
  const find = (id) => meta.participants.find((p) => numberOfJid(p.id) === numberOfJid(id) || (p.lid && numberOfJid(p.lid) === numberOfJid(id)));
  return { meta, isSenderAdmin: isAdminP(find(senderId)), isBotAdmin: isAdminP(find(sock.user?.id)) };
}
async function requestList(sock, jid) {
  const list = await sock.groupRequestParticipantsList(jid);
  return Array.isArray(list) ? list : [];
}
const sendMention = (sock, jid, msg, text, mentions = []) =>
  sock.sendMessage(jid, { text: wrapCaption(text), mentions }, { quoted: msg });

// .pending — join requests in a group. (In a DM it still opens the ghost-status inbox, for the owner.)
handlers["pending"] = async ({ sock, msg, jid, isGroup, isOwner, parts, cmd }) => {
  if (!isGroup) {
    if (!isOwner) return reply(sock, msg, "❌ *Use this in a group to see its join requests.*");
    return ghostLib.runSV(sock, msg, parts, cmd);
  }
  try {
    const { isSenderAdmin, isBotAdmin } = await adminStatus(sock, jid, getSender(msg));
    if (!isSenderAdmin && !isOwner) return reply(sock, msg, "❌ *Only group admins can view pending requests.*");
    if (!isBotAdmin) return reply(sock, msg, "❌ *I need to be a group admin to view pending requests.*");
    const requests = await requestList(sock, jid);
    if (!requests.length) return reply(sock, msg, "✅ *No pending join requests.*");
    const mentions = requests.map((r) => r.jid || r.id).filter(Boolean);
    let text = `⏳ *PENDING JOIN REQUESTS (${requests.length})*\n\n`;
    requests.forEach((r, i) => {
      const id = r.jid || r.id;
      const when = r.request_time ? new Date(Number(r.request_time) * 1000).toLocaleString() : "";
      text += `*${i + 1}.* @${numberOfJid(id)}${when ? `\n    🕐 ${when}` : ""}\n`;
    });
    text += `\n${PREFIX}accept all | 1,2,3   ·   ${PREFIX}reject all | 1,2,3`;
    await sendMention(sock, jid, msg, text, mentions);
  } catch (err) {
    await reply(sock, msg, `❌ *Failed to fetch pending requests:* ${err.message}`);
  }
};

const processRequests = (action) => async ({ sock, msg, jid, isGroup, isOwner, parts, text }) => {
  if (!isGroup) return reply(sock, msg, "❌ *This command works only in groups.*");
  const verb = action === "approve" ? "accept" : "reject";
  try {
    const { isSenderAdmin, isBotAdmin } = await adminStatus(sock, jid, getSender(msg));
    if (!isSenderAdmin && !isOwner) return reply(sock, msg, "❌ *Only group admins can manage join requests.*");
    if (!isBotAdmin) return reply(sock, msg, "❌ *I need to be a group admin to do that.*");
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${verb} all  |  ${PREFIX}${verb} 1,2,3\n_Use ${PREFIX}pending to see the list._`);
    const requests = await requestList(sock, jid);
    if (!requests.length) return reply(sock, msg, "✅ *No pending join requests.*");
    const all = parts.length === 1 && parts[0].toLowerCase() === "all";
    const picks = all ? requests : text.split(/[,\s]+/).map((n) => requests[parseInt(n, 10) - 1]).filter(Boolean);
    if (!picks.length) return reply(sock, msg, `❌ *No matching request numbers.* There are ${requests.length} pending.`);
    const ids = [...new Set(picks.map((r) => r.jid || r.id).filter(Boolean))];
    const results = await sock.groupRequestParticipantsUpdate(jid, ids, action);
    const ok = (Array.isArray(results) ? results : ids.map(() => ({ status: "200" }))).filter((r) => !r.status || String(r.status) === "200").length;
    await sendMention(sock, jid, msg, `${action === "approve" ? "✅" : "🚫"} *${ok}/${ids.length} request(s) ${action === "approve" ? "approved" : "rejected"}.*`, ids);
  } catch (err) {
    await reply(sock, msg, `❌ *Failed to ${verb} requests:* ${err.message}`);
  }
};
handlers["accept"] = processRequests("approve");
handlers["acceptall"] = async (ctx) => { ctx.text = "all"; ctx.parts = ["all"]; return processRequests("approve")(ctx); };
handlers["reject"] = processRequests("reject");
handlers["rejectedall"] = async (ctx) => { ctx.text = "all"; ctx.parts = ["all"]; return processRequests("reject")(ctx); };

// .meta — watch a group's admin/settings changes (-add / -remove); works in a group, or in DM with a group JID
handlers["meta"] = async ({ sock, msg, jid, isGroup, isOwner, parts, session }) => {
  const flag = (parts[0] || "").toLowerCase();
  const metaDb = session.db.settings;
  const targetJid = isGroup ? jid : (parts[1] || "").endsWith("@g.us") ? parts[1] : null;
  if (!isOwner) return reply(sock, msg, "❌ *Owner only!*");
  if (!["-add", "-remove", "add", "remove"].includes(flag) || !targetJid) {
    const watched = Object.keys(metaDb.get("_meta") || {});
    return reply(sock, msg, `📋 *GROUP META WATCH*\n\n${PREFIX}meta -add  — start watching this group\n${PREFIX}meta -remove  — stop watching\n_(from a DM: ${PREFIX}meta -add <group jid>)_\n\nWatching: *${watched.length}* group(s)`);
  }
  const list = { ...(metaDb.get("_meta") || {}) };
  if (flag.endsWith("add")) {
    try {
      const meta = await sock.groupMetadata(targetJid);
      list[targetJid] = { name: meta.subject, addedAt: Date.now() };
      metaDb.set("_meta", list);
      return reply(sock, msg, `✅ *Now watching* ${meta.subject}.`);
    } catch (err) { return reply(sock, msg, `❌ *Couldn't read that group:* ${err.message}`); }
  }
  delete list[targetJid];
  metaDb.set("_meta", list);
  return reply(sock, msg, `✅ *Stopped watching* ${targetJid}.`);
};


// WhatsApp disappearing messages. Durations accepted by groupToggleEphemeral: 0, 86400, 604800, 7776000.
handlers["vanish"] = handlers["disappear"] = async (ctx) => {
  const { sock, msg, jid, isGroup, text } = ctx;
  if (!isGroup) return reply(sock, msg, "❌ *Use this command in a group.*");
  const check = await requireGroupAdmin(sock, msg, jid);
  if (!check.ok) return reply(sock, msg, check.error);
  const value = (text || "24h").trim().toLowerCase();
  const durations = { off: 0, "24h": 86400, "7d": 604800, "90d": 7776000 };
  if (!(value in durations)) return reply(sock, msg, `Usage: ${PREFIX}vanish <off|24h|7d|90d>`);
  try {
    if (typeof sock.groupToggleEphemeral !== "function") throw new Error("This Baileys build does not expose groupToggleEphemeral.");
    await sock.groupToggleEphemeral(jid, durations[value]);
    return reply(sock, msg, value === "off" ? "✅ *Disappearing messages disabled.*" : `✅ *Disappearing messages set to ${value}.*`);
  } catch (err) { return reply(sock, msg, `❌ *Couldn't update disappearing messages:* ${err.message}`); }
};

// WhatsApp does not provide a silent per-message after-read deletion API. Deleting for everyone
// always leaves WhatsApp's deleted-message placeholder, so this command explains the limitation.
handlers["afterread"] = async ({ sock, msg }) => reply(sock, msg,
  "ℹ️ *After-read auto-delete isn't supported by WhatsApp/Baileys.*\n\nDeleting a message for everyone always displays WhatsApp's deleted-message notice. MOONIX won't pretend it can remove that notice. Use .vanish 24h / 7d / 90d for supported disappearing messages.");

const kickButtons = [
  { prefix: "gcclone_confirm:", run: async (ctx, id) => {
    const token = id.slice("gcclone_confirm:".length), pending = pendingClones.get(token);
    if (!pending || pending.jid !== ctx.jid) return reply(ctx.sock, ctx.msg, "⌛ This group-clone confirmation expired. Run .gcclone again.");
    if (getSender(ctx.msg) !== pending.requester && !ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ Only the requester or bot owner can confirm.");
    pendingClones.delete(token);
    try {
      const members = pending.members || [];
      if (!members.length) return reply(ctx.sock, ctx.msg, "No saved contacts remain for this clone. Run .gcclone again.");

      const requesterNumber = numberOfJid(OWNER || pending.requester);
      const requesterJid = requesterNumber ? `${requesterNumber}@s.whatsapp.net` : pending.requester;
      const memberJids = [...new Set(members.map((member) => member.jid).filter(Boolean))];
      const seeds = [...new Set([requesterJid, ...memberJids])].filter((jid) => jid && !isBotParticipant({ id: jid }, ctx.sock));
      let created = null, seedJid = null, createError = null;
      for (const candidate of seeds) {
        try {
          created = await ctx.sock.groupCreate(pending.name, [candidate]);
          if (created?.id || created?.jid) { seedJid = candidate; break; }
        } catch (err) { createError = err; }
      }
      if (!created?.id && !created?.jid) {
        try { created = await ctx.sock.groupCreate(pending.name, []); }
        catch (err) { createError = err; }
      }
      if (!created?.id && !created?.jid) throw createError || new Error("WhatsApp did not create the new group.");
      const groupJid = created?.id;
      const cloneJid = groupJid || created?.jid;
      const seededNumber = numberOfJid(seedJid);
      const pendingMembers = members;
      let addResults = [];
      if (pendingMembers.length) {
        try {
          addResults = await ctx.sock.groupParticipantsUpdate(cloneJid, pendingMembers.map((member) => member.jid), "add");
        } catch (batchError) {
          for (const member of pendingMembers) {
            try {
              const result = await ctx.sock.groupParticipantsUpdate(cloneJid, [member.jid], "add");
              addResults.push(...(Array.isArray(result) ? result : []));
            } catch (err) { addResults.push({ jid: member.jid, status: String(err.output?.statusCode || err.status || "error") }); }
          }
        }
      }
      const statusByNumber = new Map((Array.isArray(addResults) ? addResults : []).map((result) => [numberOfJid(result.jid), String(result.status || "")]));
      const addedNumbers = new Set([...statusByNumber].filter(([, status]) => status === "200" || status === "201").map(([number]) => number).filter(Boolean));
      try {
        const cloneMetadata = await ctx.sock.groupMetadata(cloneJid);
        for (const participant of cloneMetadata.participants || []) {
          const participantNumber = numberOfJid(cloneParticipantJid(participant));
          if (participantNumber) addedNumbers.add(participantNumber);
        }
      } catch {
        if (seededNumber) addedNumbers.add(seededNumber);
      }
      const needsInvite = pendingMembers.filter((member) => !addedNumbers.has(numberOfJid(member.jid)));

      let inviteUrl = "";
      if (typeof ctx.sock.groupInviteCode === "function") {
        try { inviteUrl = `https://chat.whatsapp.com/${await ctx.sock.groupInviteCode(cloneJid)}`; } catch {}
      }
      let invitesSent = 0, inviteDmsFailed = 0;
      if (inviteUrl) {
        for (const member of needsInvite) {
          try {
            await ctx.sock.sendMessage(member.jid, { text: `You are invited to join *${created?.subject || pending.name}*:\n${inviteUrl}` });
            invitesSent++;
          } catch { inviteDmsFailed++; }
        }
        try {
          await ctx.sock.sendMessage(requesterJid, { text: `Group invite for *${created?.subject || pending.name}*:\n${inviteUrl}` });
        } catch {}
      }
      const memberAddedCount = members.filter((member) => addedNumbers.has(numberOfJid(member.jid))).length;
      return reply(ctx.sock, ctx.msg, `✅ Created *${created?.subject || pending.name}* from the saved contact snapshot. Added ${memberAddedCount}/${members.length} source members.${needsInvite.length ? `\nInvite DMs sent: ${invitesSent}/${needsInvite.length}${inviteDmsFailed ? ` (could not DM ${inviteDmsFailed})` : ""}.` : ""}${!inviteUrl && needsInvite.length ? "\nWhatsApp did not provide an invite link for the members who could not be added." : ""}`);
    } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Group clone failed: ${err.message}`); }
  }},
  { prefix: "gcclone_cancel:", run: async (ctx, id) => {
    const token = id.slice("gcclone_cancel:".length), pending = pendingClones.get(token);
    if (!pending || pending.jid !== ctx.jid) return reply(ctx.sock, ctx.msg, "⌛ This confirmation expired or is invalid.");
    if (getSender(ctx.msg) !== pending.requester && !ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ Only the requester or bot owner can cancel.");
    pendingClones.delete(token);
    return reply(ctx.sock, ctx.msg, "✖ Group clone cancelled; no group was created.");
  }},
  { prefix: "delgc_confirm:", run: async (ctx, id) => {
    const token = id.slice("delgc_confirm:".length), pending = pendingDeletes.get(token);
    if (!pending || pending.jid !== ctx.jid) return reply(ctx.sock, ctx.msg, "⌛ This cleanup confirmation expired. Run .delgc again.");
    if (getSender(ctx.msg) !== pending.requester && !ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ Only the requester or bot owner can confirm.");
    pendingDeletes.delete(token);
    try {
      if (activeKicks.has(ctx.jid)) return reply(ctx.sock, ctx.msg, "❌ Another removal process is active in this group; no cleanup was started. Run .delgc again afterward.");
      const meta = await ctx.sock.groupMetadata(ctx.jid);
      if (!isGroupBotAdmin(meta, ctx.sock)) return reply(ctx.sock, ctx.msg, "❌ MOONIX is no longer a group admin; nothing was removed.");
      const ownerNumber = numberOfJid(OWNER || "");
      const requesterNumber = numberOfJid(pending.requester || "");
      const targets = meta.participants.filter((p) => !p.admin && !isBotParticipant(p, ctx.sock) && numberOfJid(p.id) !== ownerNumber && numberOfJid(p.id) !== requesterNumber);
      if (targets.length !== pending.count) return reply(ctx.sock, ctx.msg, "The eligible membership changed. Run .delgc again to review the new count.");
      if (targets.length) {
        const result = await runKickProcess(ctx.sock, ctx.jid, ctx.msg, targets);
        if (!result) return reply(ctx.sock, ctx.msg, "❌ Another removal process started; MOONIX will stay in the group.");
        if (result?.cancelled) return reply(ctx.sock, ctx.msg, "Cleanup stopped; MOONIX will stay in the group.");
      }
      let remaining = 0;
      try {
        const after = await ctx.sock.groupMetadata(ctx.jid);
        remaining = after.participants.filter((p) => !isBotParticipant(p, ctx.sock)).length;
      } catch {}
      await reply(ctx.sock, ctx.msg, remaining
        ? `MOONIX is leaving now. ${remaining} other participant(s), including admins/owner, remain, so WhatsApp may keep the group active.`
        : "The group is empty apart from MOONIX; it is leaving now. WhatsApp controls whether the group is fully removed.");
      await ctx.sock.groupLeave(ctx.jid);
    } catch (err) { return reply(ctx.sock, ctx.msg, `❌ Group cleanup failed: ${err.message}`); }
  }},
  { prefix: "delgc_cancel:", run: async (ctx, id) => {
    const token = id.slice("delgc_cancel:".length), pending = pendingDeletes.get(token);
    if (!pending || pending.jid !== ctx.jid) return reply(ctx.sock, ctx.msg, "⌛ This confirmation expired or is invalid.");
    if (getSender(ctx.msg) !== pending.requester && !ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ Only the requester or bot owner can cancel.");
    pendingDeletes.delete(token);
    return reply(ctx.sock, ctx.msg, "✖ Group cleanup cancelled; no members were removed.");
  }},
  { prefix: "kickall_confirm:", run: async (ctx, id) => {
    const token = id.slice("kickall_confirm:".length), pending = pendingKicks.get(token);
    if (!pending || pending.jid !== ctx.jid) return reply(ctx.sock, ctx.msg, "⌛ *This confirmation expired or is invalid.* Run .kickall again.");
    const check = await requireGroupAdmin(ctx.sock, ctx.msg, ctx.jid);
    if (!check.ok) return reply(ctx.sock, ctx.msg, check.error);
    if (getSender(ctx.msg) !== pending.requester && !ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ *Only the requester or bot owner can confirm this action.*");
    pendingKicks.delete(token);
    const current = new Set(check.meta.participants.filter(p => !p.admin).map(p => p.id));
    const targets = pending.targets.filter(p => current.has(p.id));
    if (!targets.length) return reply(ctx.sock, ctx.msg, "ℹ️ *No eligible members remain to remove.*");
    return runKickProcess(ctx.sock, ctx.jid, ctx.msg, targets);
  }},
  { prefix: "kickall_cancel:", run: async (ctx, id) => {
    const token = id.slice("kickall_cancel:".length), pending = pendingKicks.get(token);
    if (!pending || pending.jid !== ctx.jid) return reply(ctx.sock, ctx.msg, "⌛ *This confirmation expired or is invalid.*");
    if (getSender(ctx.msg) !== pending.requester && !ctx.isOwner) return reply(ctx.sock, ctx.msg, "❌ *Only the requester or bot owner can cancel this action.*");
    pendingKicks.delete(token);
    return reply(ctx.sock, ctx.msg, "✖ *Kickall cancelled. No members were removed.*");
  }},
];


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['tagadmins', 'tagbots', 'groupstats', 'topmembers', 'membercount', 'groupavatar', 'setrules', 'rules', 'chatmute', 'antiflood', 'clearwarn']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }
if (handlers.groupavatar) handlers.getgcpp = handlers.groupavatar;

const requestedCommands = require("../lib/requested-support").featureCommands;
const requestedButtons = require("../lib/requested-support").buttons;
for (const name of ["kickall2", "remove", "fakemsg", "fake", "editmsg"]) {
  if (!handlers[name] && requestedCommands[name]) handlers[name] = requestedCommands[name];
}

module.exports = Object.assign({
  category: "group",
  commands: handlers,
  buttons: [...kickButtons, ...requestedButtons],
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
