// Meta AI group membership commands: .addmeta, .removemeta, .rmeta
"use strict";

const META_AI_JID = "867051314767696@bot";

function numberOfJid(jid) {
  return String(jid || "").split(":")[0].split("@")[0];
}
function normalizeGroupJid(value) {
  if (typeof value !== "string") return null;
  const raw = value.trim().replace(/^<|>$/g, "");
  const id = raw.toLowerCase().endsWith("@g.us") ? raw.slice(0, -5) : raw;
  return /^\d+(?:-\d+)*$/.test(id) ? `${id}@g.us` : null;
}
function participant(meta, jid) {
  const n = numberOfJid(jid);
  return meta.participants.find(p =>
    numberOfJid(p.id) === n || numberOfJid(p.lid) === n
  );
}
function isAdmin(p) {
  return Boolean(p && (p.admin === "admin" || p.admin === "superadmin"));
}

async function run(ctx, action) {
  const { sock, msg, jid, isGroup, isOwner, parts = [] } = ctx;
  const args = parts.map(x => String(x).trim()).filter(Boolean);
  const target = isGroup ? jid : normalizeGroupJid(args[0]);
  const send = text => sock.sendMessage(jid, { text }, { quoted: msg });

  if (!isGroup && !isOwner) {
    return send("❌ Only the bot owner can manage Meta AI in another group from DM.");
  }
  if (!target) {
    return send(`Usage:\n.addmeta — add Meta AI to this group\n.removemeta / .rmeta — remove Meta AI\n\nFrom owner DM, append a group JID.`);
  }
  if (isGroup && args.length) {
    return send("Use this command without a group JID inside the group. Group JIDs are only accepted from the owner's DM.");
  }
  try {
    const meta = await sock.groupMetadata(target);
    const bot = participant(meta, sock.user?.id);
    const botIsAdmin = isAdmin(bot);
    const sender = participant(meta, msg.key.participant || msg.key.remoteJid);
    if (isGroup && !isOwner && !isAdmin(sender)) {
      return send("🚫 Only group admins or the bot owner can manage Meta AI.");
    }
    if (action === "remove" && !botIsAdmin) {
      return send("⚠️ The bot must be a group admin to remove Meta AI.");
    }
    if (action === "add" && meta.memberAddMode === false && !botIsAdmin) {
      return send("⚠️ Only admins can add members in this group. Please make the bot an admin first.");
    }

    const current = participant(meta, META_AI_JID);
    if (action === "add" && current) return send(`ℹ️ Meta AI is already in *${meta.subject || "this group"}*.`);
    if (action === "remove" && !current) return send(`ℹ️ Meta AI is not in *${meta.subject || "this group"}*.`);

    await send(`👾 ${action === "add" ? "Adding Meta AI to" : "Removing Meta AI from"} *${meta.subject || "the group"}*...`);
    const result = await sock.groupParticipantsUpdate(target, [META_AI_JID], action);
    const entry = Array.isArray(result) ? result[0] : result;
    const status = String(entry?.status ?? "");
    if (status === "200") {
      return send(action === "add"
        ? `✅ Meta AI was added to *${meta.subject || target}*. Mention Meta AI in the group to chat.`
        : `✅ Meta AI was removed from *${meta.subject || target}*.`);
    }
    if (status === "409" && action === "add") return send("ℹ️ Meta AI is already in this group.");
    if ((status === "404" || status === "406") && action === "remove") return send("ℹ️ Meta AI is not currently in this group.");
    return send(`❌ WhatsApp did not confirm the request. Status: ${status || "unknown"}.`);
  } catch (error) {
    console.error("[meta-ai]", error?.message || error);
    return send(`❌ Could not ${action} Meta AI: ${error?.message || error}`);
  }
}

module.exports = { add: ctx => run(ctx, "add"), remove: ctx => run(ctx, "remove"), META_AI_JID };
