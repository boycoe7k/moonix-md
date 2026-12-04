// commands/group.js — group commands (split out of the old commands.js).
const { OWNER, PREFIX, getContextInfo, getSender, numberOfJid, reply, requireGroupAdmin, wrapCaption, sendButtons } = require("../lib/helpers");
const { runVideoOp } = require("../lib/editor");
const KICKALL_DELAY_MS = parseInt(process.env.KICKALL_DELAY_MS || "4000", 10);

// Tracks an in-progress .kickall per group so .kill can interrupt it between
// removals. Spacing removals out (KICKALL_DELAY_MS) avoids a burst of
// group-removal actions that can get the bot's WhatsApp account flagged.
const activeKicks = new Map(); // jid -> { cancelled, removed, total }
const pendingKicks = new Map(); // token -> { jid, targets, requester, createdAt }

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

handlers["add"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);
    const num = text.replace(/[^0-9]/g, "");
    if (!num) return reply(sock, msg, `❓ *Usage:* ${PREFIX}add <phone number with country code>`);
    await sock.groupParticipantsUpdate(jid, [`${num}@s.whatsapp.net`], "add");
    reply(sock, msg, `✅ *Added* ${num}.`);
    return;
  }
};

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
}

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

// .gcstatus — post text/media as a group status (upgraded: lists, multi-group, colours, audience)
handlers["gcstatus"] = (ctx) => groupStatusLib.run(ctx);

// .wtheme / .btheme — shared chat wallpaper / background / bubble colour
handlers["wtheme"] = (ctx) => chatThemeLib.run(ctx, "wtheme");
handlers["btheme"] = (ctx) => chatThemeLib.run(ctx, "btheme");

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


// Shared chat theme / wallpaper aliases.
handlers["theme"] = (ctx) => chatThemeLib.run(ctx, "btheme");
handlers["wallpaper"] = (ctx) => chatThemeLib.run(ctx, "wtheme");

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

// Random, non-romantic group pairing game. Each member may be selected up to the configured limit.
handlers["pair"] = async (ctx) => {
  const { sock, msg, jid, isGroup, db, isOwner, text } = ctx;
  if (!isGroup) return reply(sock, msg, "❌ *Pair is available in groups only.*");
  const group = db.group(jid);
  const limit = Math.max(1, Math.min(100, Number(group.pairLimit || 10)));
  const meta = await sock.groupMetadata(jid);
  const counts = group.pairCounts || {};
  const eligible = meta.participants.map(p => p.id).filter(id => id && !id.endsWith("@lid") && Number(counts[id] || 0) < limit);
  if (eligible.length < 2) return reply(sock, msg, `❌ *Not enough eligible members.* Pair limit: ${limit}.`);
  const first = eligible[Math.floor(Math.random() * eligible.length)];
  const others = eligible.filter(id => id !== first);
  const second = others[Math.floor(Math.random() * others.length)];
  counts[first] = Number(counts[first] || 0) + 1;
  counts[second] = Number(counts[second] || 0) + 1;
  db.touchGroup(jid, { pairCounts: counts });
  return sock.sendMessage(jid, { text: `🎲 *MOONIX RANDOM PAIR*\n\n@${numberOfJid(first)}  ×  @${numberOfJid(second)}\n\nPair count: ${counts[first]}/${limit} · ${counts[second]}/${limit}`, mentions: [first, second] }, { quoted: msg });
};

// Owner-only pair limit control for this group.
handlers["pairlimit"] = async ({ sock, msg, jid, isGroup, isOwner, text, db }) => {
  if (!isOwner) return reply(sock, msg, "❌ *Owner only.*");
  if (!isGroup) return reply(sock, msg, `Usage in a group: ${PREFIX}pairlimit 10`);
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > 100) return reply(sock, msg, `Current limit: ${db.group(jid).pairLimit || 10}\nUsage: ${PREFIX}pairlimit <1-100>`);
  db.touchGroup(jid, { pairLimit: n, pairCounts: {} });
  return reply(sock, msg, `✅ *Pair limit set to ${n} per member.* Pair counters have been reset.`);
};

const kickButtons = [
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

module.exports = Object.assign({
  category: "group",
  commands: handlers,
  buttons: kickButtons,
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
