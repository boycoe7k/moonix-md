// commands/group.js — group commands (split out of the old commands.js).
const { OWNER, PREFIX, getContextInfo, getQuotedOrDirectMedia, postGroupStatus, reply, requireGroupAdmin } = require("../lib/helpers");
const { runVideoOp } = require("../lib/editor");
const KICKALL_DELAY_MS = parseInt(process.env.KICKALL_DELAY_MS || "4000", 10);

// Tracks an in-progress .kickall per group so .kill can interrupt it between
// removals. Spacing removals out (KICKALL_DELAY_MS) avoids a burst of
// group-removal actions that can get the bot's WhatsApp account flagged.
const activeKicks = new Map(); // jid -> { cancelled: boolean, removed: number, total: number }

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

handlers["kickall"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const check = await requireGroupAdmin(sock, msg, jid);
    if (!check.ok) return reply(sock, msg, check.error);

    const botNum = sock.user?.id?.split(":")[0];
    const targets = check.meta.participants.filter(
      (p) => !p.admin && p.id.split("@")[0] !== botNum && p.id.split("@")[0] !== OWNER
    );

    if (targets.length === 0) return reply(sock, msg, "✅ *Nothing to do* — no removable (non-admin) members.");

    if (text.trim().toLowerCase() !== "confirm") {
      return reply(
        sock, msg,
        `⚠️ *This will remove ${targets.length} member(s) from the group*, one every ${KICKALL_DELAY_MS / 1000}s (admins, the bot, and the owner are skipped).\n\n` +
        `Run \`${PREFIX}kickall confirm\` to proceed.\n` +
        `Run \`${PREFIX}kill\` at any time to stop it mid-way.`
      );
    }

    if (activeKicks.has(jid)) return reply(sock, msg, `⚠️ *A kick process is already running in this group.* Use \`${PREFIX}kill\` to stop it first.`);

    const state = { cancelled: false, removed: 0, total: targets.length };
    activeKicks.set(jid, state);
    await reply(sock, msg, `🚀 *Starting removal of ${targets.length} member(s)...* Use \`${PREFIX}kill\` to stop.`);

    for (const p of targets) {
      if (state.cancelled) break;
      try {
        await sock.groupParticipantsUpdate(jid, [p.id], "remove");
        state.removed++;
      } catch (err) {
        console.error(`kickall: failed to remove ${p.id}:`, err.message);
      }
      if (state.cancelled) break;
      await new Promise((r) => setTimeout(r, KICKALL_DELAY_MS));
    }

    activeKicks.delete(jid);
    reply(sock, msg, state.cancelled
      ? `🛑 *Stopped.* Removed ${state.removed}/${state.total} before being killed.`
      : `✅ *Done.* Removed ${state.removed}/${state.total} member(s).`);
    return;
  }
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

handlers["gcstatus"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!isGroup) return reply(sock, msg, "❌ *Groups only!*");
    const senderNum = (msg.key.participant || "").split("@")[0];
    if (!msg.key.fromMe && senderNum !== OWNER) return reply(sock, msg, "❌ *Owner only.*");
    const q = getContextInfo(msg)?.quotedMessage;
    const src = q || msg.message;
    const kind = src?.imageMessage ? "image" : src?.videoMessage ? "video" : null;
    try {
      if (kind) {
        const buf = await getQuotedOrDirectMedia(msg, kind);
        const caption = text;
        await postGroupStatus(sock, jid, kind === "image" ? { image: buf, caption } : { video: buf, caption });
      } else if (text) {
        await postGroupStatus(sock, jid, { text });
      } else {
        return reply(sock, msg, `❓ *Usage:* reply to a photo/video with \`${PREFIX}gcstatus [caption]\`, send media with that caption, or \`${PREFIX}gcstatus <text>\``);
      }
      await reply(sock, msg, "✅ *Group status posted.*");
    } catch (err) {
      await reply(sock, msg, `❌ *Group status failed:* ${err.message}`);
    }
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

// .vv — reveal a view-once photo / video / voice note (reply to it)
handlers["vv"] = async (ctx) => revealViewOnce(ctx);

module.exports = Object.assign({
  category: "group",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
