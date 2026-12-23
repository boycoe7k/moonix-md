// commands/requested.js — additive features requested for MOONIX MD.
// Existing command modules remain the source of truth for their original commands.
const {
  PREFIX, OWNER, getContextInfo, getQuotedOrDirectMedia, getSender, numberOfJid,
  isOwnerMsg, reply, sendButtons,
} = require("../lib/helpers");
const pairing = require("../lib/pairing");
const { trimAudio, trimVideo } = require("../lib/ffmpeg");
const { generateMessageIDV2 } = require("../lib/baileys-bridge");

const handlers = {};
const pending = new Map();
const EXPIRE_MS = 2 * 60 * 1000;
const token = (kind) => `${kind}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
function savePending(kind, value) {
  const id = token(kind);
  pending.set(id, { ...value, createdAt: Date.now() });
  setTimeout(() => pending.delete(id), EXPIRE_MS).unref?.();
  return id;
}
function expired(ctx, command, id) {
  const item = pending.get(id);
  if (!item || (item.jid && item.jid !== ctx.jid)) {
    return reply(ctx.sock, ctx.msg, `⌛ Confirmation for ${command} expired. Run ${PREFIX}${command} again.`);
  }
  return item;
}
function owner(ctx) { return Boolean(ctx.isOwner || isOwnerMsg(ctx.msg)); }
function ownJids(sock) {
  return new Set([sock.user?.id, sock.user?.lid, sock.user?.id?.split(":")[0] + "@s.whatsapp.net"].filter(Boolean));
}

async function fetchContacts(ctx) {
  const out = new Map();
  const normalizeName = (value) => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
  const add = (jid, name) => {
    const raw = String(jid || "").trim();
    const number = numberOfJid(raw).replace(/\D/g, "");
    const n = raw.includes("@") ? raw : (number.length >= 7 ? `${number}@s.whatsapp.net` : "");
    if (!n || (!n.includes("@s.whatsapp.net") && !n.includes("@lid")) || ownJids(ctx.sock).has(n)) return;
    const displayName = normalizeName(name) || numberOfJid(n);
    const existing = out.get(n);
    if (!existing || (existing.name === numberOfJid(n) && displayName !== numberOfJid(n))) out.set(n, { jid: n, name: displayName });
  };
  try {
    const meta = ctx.isGroup ? await ctx.sock.groupMetadata(ctx.jid) : null;
    for (const p of meta?.participants || []) add(p.phoneNumber || p.id || p.lid, p.notify || p.name || p.pushName || p.verifiedName || p.displayName);
  } catch {}
  const stores = [ctx.sock.store?.contacts, ctx.sock.contacts, ctx.session?.contacts];
  for (const store of stores) {
    if (!store || typeof store !== "object") continue;
    for (const [key, contact] of Object.entries(store)) {
      const item = contact && typeof contact === "object" ? contact : {};
      add(item.jid || item.id || item.phoneNumber || key, item.name || item.notify || item.pushName || item.verifiedName || item.displayName || item.subject);
    }
  }
  for (const jid of ctx.db.users.keys()) add(jid, ctx.db.users.get(jid)?.name);
  return [...out.values()];
}
async function resolveContacts(ctx, query) {
  const raw = String(query || "").trim();
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 7 && digits.length <= 15) return [{ jid: `${digits}@s.whatsapp.net`, name: digits }];
  const q = raw.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
  return (await fetchContacts(ctx)).filter((c) => c.name.toLowerCase().includes(q) || numberOfJid(c.jid).includes(q));
}
async function chooseContact(ctx, command, query, action, extra = {}) {
  const matches = await resolveContacts(ctx, query);
  if (!matches.length) return reply(ctx.sock, ctx.msg, `❌ No contact matched *${query}*.`);
  if (matches.length === 1) return action(matches[0]);
  const id = savePending("contact", { jid: ctx.jid, requester: getSender(ctx.msg), command, matches, actionName: action.name, ...extra });
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, {
    text: `👤 Multiple contacts matched *${query}*. Choose one:`,
    footer: "MOONIX MD • Contact selection",
    buttons: matches.slice(0, 10).map((c, i) => ({ text: `${i + 1}. ${c.name}`, id: `req_contact:${id}:${i}` })),
  });
}
function requesterAllowed(ctx, item) { return getSender(ctx.msg) === item.requester || owner(ctx); }

// add <number> remains unchanged; this branch only handles a non-numeric contact name.
handlers.addbyname = async (ctx) => {
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "❌ *Groups only!*");
  const check = await requireGroupAdmin(ctx);
  if (!check.ok) return reply(ctx.sock, ctx.msg, check.error);
  if (!ctx.text || /^\d[\d\s+()-]*$/.test(ctx.text)) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}add <contact name>`);
  return chooseContact(ctx, "add", ctx.text, async (contact) => {
    await ctx.sock.groupParticipantsUpdate(ctx.jid, [contact.jid], "add");
    return reply(ctx.sock, ctx.msg, `✅ Added *${contact.name}* (${numberOfJid(contact.jid)}).`);
  });
};

async function requireGroupAdmin(ctx) {
  try {
    const meta = await ctx.sock.groupMetadata(ctx.jid);
    if (owner(ctx)) return { ok: true, meta };
    const sender = meta.participants.find((p) => numberOfJid(p.id) === numberOfJid(getSender(ctx.msg)));
    const bot = meta.participants.find((p) => numberOfJid(p.id) === numberOfJid(ctx.sock.user?.id));
    if (!sender?.admin) return { ok: false, error: "❌ *Admins only!*" };
    if (!bot?.admin) return { ok: false, error: "❌ *I need to be a group admin to do that.*" };
    return { ok: true, meta };
  } catch (error) { return { ok: false, error: `❌ ${error.message}` }; }
}

handlers.kickall2 = async (ctx) => {
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "❌ *Groups only!*");
  const check = await requireGroupAdmin(ctx);
  if (!check.ok) return reply(ctx.sock, ctx.msg, check.error);
  const targets = check.meta.participants.filter((p) => !ownJids(ctx.sock).has(p.id) && numberOfJid(p.id) !== numberOfJid(OWNER));
  const id = savePending("kickall2", { jid: ctx.jid, requester: getSender(ctx.msg), targets });
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `⚠️ *KICKALL2 CONFIRMATION*\n\nRemove all ${targets.length} other members, including admins? This action is destructive.`, buttons: [{ text: "✅ Confirm", id: `req_kickall2_confirm:${id}` }, { text: "✖ Cancel", id: `req_kickall2_cancel:${id}` }] });
};

handlers.remove = async (ctx) => {
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "❌ *Groups only!*");
  const check = await requireGroupAdmin(ctx);
  if (!check.ok) return reply(ctx.sock, ctx.msg, check.error);
  const mentioned = getContextInfo(ctx.msg)?.mentionedJid?.[0];
  const query = mentioned || ctx.text;
  if (!query) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}remove <contact name> or tag a member.`);
  return chooseContact(ctx, "remove", query, async (contact) => {
    if (ownJids(ctx.sock).has(contact.jid)) return reply(ctx.sock, ctx.msg, "❌ I cannot remove myself.");
    const id = savePending("remove", { jid: ctx.jid, requester: getSender(ctx.msg), contact });
    return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `⚠️ Remove *${contact.name}* from this group?`, buttons: [{ text: "✅ Confirm", id: `req_remove_confirm:${id}` }, { text: "✖ Cancel", id: `req_remove_cancel:${id}` }] });
  });
};

handlers.chtransfer = async (ctx) => {
  if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.* Channel ownership transfer is irreversible.");
  if (!ctx.text) return reply(ctx.sock, ctx.msg, `Usage: ${PREFIX}chtransfer <contact name or number>`);
  return chooseContact(ctx, "chtransfer", ctx.text, async (contact) => {
    const channel = ctx.jid.endsWith("@newsletter") ? ctx.jid : (await ctx.sock.newsletterFetchAllParticipating?.())?.find?.((c) => /ADMIN|OWNER/i.test(c.role || ""))?.id;
    if (!channel) return reply(ctx.sock, ctx.msg, "❌ No current channel was found. Run this from a channel chat or use a Baileys build that lists owned channels.");
    if (typeof ctx.sock.newsletterChangeOwner !== "function") return reply(ctx.sock, ctx.msg, "❌ Channel ownership transfer is not supported by this Baileys build.");
    const id = savePending("chtransfer", { jid: ctx.jid, requester: getSender(ctx.msg), contact, channel });
    return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `⚠️ Transfer channel ownership to *${contact.name}*? This cannot be undone from MOONIX.`, buttons: [{ text: "✅ Confirm", id: `req_chtransfer_confirm:${id}` }, { text: "✖ Cancel", id: `req_chtransfer_cancel:${id}` }] });
  });
};

handlers.wafrp = async (ctx) => {
  if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const id = savePending("wafrp", { jid: ctx.jid, requester: getSender(ctx.msg) });
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: "⚠️ *WAFRP CONFIRMATION*\n\nLeave every group, delete chats/channels where WhatsApp exposes the operation, and reset this session's settings and data?", buttons: [{ text: "✅ Confirm WAFRP", id: `req_wafrp_confirm:${id}` }, { text: "✖ Cancel", id: `req_wafrp_cancel:${id}` }] });
};
handlers.leaveallgc = async (ctx) => {
  if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const id = savePending("leaveallgc", { jid: ctx.jid, requester: getSender(ctx.msg) });
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: "⚠️ Leave every group this account has joined?", buttons: [{ text: "✅ Confirm", id: `req_leaveallgc_confirm:${id}` }, { text: "✖ Cancel", id: `req_leaveallgc_cancel:${id}` }] });
};

handlers.setmode = async (ctx) => {
  if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  const current = ctx.session.portalSettings?.mode || "public";
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `⚙️ Current command mode: *${current}*. Choose a mode:`, buttons: [{ text: "Self", id: "req_mode:self" }, { text: "Public", id: "req_mode:public" }] });
};
handlers.prefix = async (ctx) => {
  if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ *Owner only.*");
  return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: "Choose the new command prefix:", buttons: [".", "!", "/", "#", "🌙", "🤖"].map((p) => ({ text: p, id: `req_prefix:${encodeURIComponent(p)}` })) });
};
handlers.pairme = async (ctx) => {
  const phone = numberOfJid(getSender(ctx.msg));
  if (!phone || phone.length < 7) return reply(ctx.sock, ctx.msg, "❌ I could not determine your phone number.");
  try { const { slot, code } = await pairing.requestPairCode(phone); return reply(ctx.sock, ctx.msg, `🔗 Pairing started automatically for your number. Session: ${slot}\nPairing code: *${code}*\nEnter it in WhatsApp → Linked devices.`); }
  catch (error) { return reply(ctx.sock, ctx.msg, `❌ Pairing failed: ${error.message}`); }
};

for (const name of ["mv", "series", "cartoon", "drama"]) handlers[name] = async (ctx) => reply(ctx.sock, ctx.msg, ctx.text ? `🔎 ${ctx.cmd} search is ready for an API provider. Query: *${ctx.text}*\n_No provider is configured yet; no external request was made._` : `Usage: ${PREFIX}${ctx.cmd} <title>`);
for (const name of ["mvdl", "moviedl", "animedl", "seriesdl", "cartoondl", "dramadl"]) handlers[name] = async (ctx) => reply(ctx.sock, ctx.msg, `⬇️ ${ctx.cmd} is reserved for the download API you will provide. No download was attempted.`);
handlers["tourl2"] = handlers.tolink = async (ctx) => reply(ctx.sock, ctx.msg, `☁️ ${ctx.cmd} is ready for a generic file-host API. Reply to any file once that provider is configured; no upload was attempted.`);

// Experimental group-message replacement. WhatsApp may ignore protocol edits on
// some clients/builds; failures are reported instead of claiming success.
handlers.fakemsg = handlers.fake = handlers.editmsg = async (ctx) => {
  if (!ctx.isGroup) return reply(ctx.sock, ctx.msg, "❌ *This command works only in groups.*");
  const newText = String(ctx.text || "").trim();
  const stanzaId = getContextInfo(ctx.msg)?.stanzaId;
  if (!stanzaId) return reply(ctx.sock, ctx.msg, "↩️ Reply to the message you want to replace.");
  if (!newText) return reply(ctx.sock, ctx.msg, `✍️ Provide new text.\n\nExample: ${PREFIX}${ctx.cmd} This is the replacement message`);

  const tempId = generateMessageIDV2(ctx.sock.user?.id);
  const editId = generateMessageIDV2(ctx.sock.user?.id);
  try {
    await ctx.sock.relayMessage(ctx.jid, {
      extendedTextMessage: {
        text: "",
        contextInfo: { isGroupStatus: true },
      },
    }, { messageId: tempId });

    await ctx.sock.relayMessage(ctx.jid, {
      protocolMessage: {
        key: { remoteJid: ctx.jid, fromMe: true, id: tempId },
        type: 14,
        editedMessage: {
          extendedTextMessage: {
            text: newText,
            contextInfo: { isGroupStatus: false },
          },
        },
      },
    }, { messageId: editId });

    await new Promise((resolve) => setTimeout(resolve, 100));
    await Promise.allSettled([
      ctx.sock.sendMessage(ctx.jid, { delete: { remoteJid: ctx.jid, id: tempId, fromMe: true } }),
      ctx.sock.sendMessage(ctx.jid, { delete: { remoteJid: ctx.jid, id: editId, fromMe: true } }),
    ]);
    return reply(ctx.sock, ctx.msg, "✅ Message replacement sent. WhatsApp clients that support this protocol should display the new text.");
  } catch (error) {
    console.error("[FAKEMSG ERROR]", error);
    return reply(ctx.sock, ctx.msg, `❌ Failed: ${error.message}`);
  }
};

async function trimCommand(ctx, kind, chosenSeconds, sourceMsg = ctx.msg) {
  const seconds = Number(chosenSeconds ?? ctx.parts[0]);
  if (!Number.isInteger(seconds)) {
    const quoted = getContextInfo(ctx.msg)?.quotedMessage;
    const direct = ctx.msg.message || {};
    const hasMedia = kind === "audio"
      ? Boolean(quoted?.audioMessage || direct.audioMessage || quoted?.videoMessage || direct.videoMessage)
      : Boolean(quoted?.videoMessage || direct.videoMessage);
    if (!hasMedia) return reply(ctx.sock, ctx.msg, `❌ Reply to an ${kind} with ${PREFIX}${ctx.cmd}.`);
    const pendingId = savePending("trim", { jid: ctx.jid, requester: getSender(ctx.msg), sourceMsg: ctx.msg, kind });
    return sendButtons(ctx.sock, ctx.jid, ctx.msg, {
      text: `✂️ *${kind.toUpperCase()} TRIMMER*\n\nChoose how much to keep from the beginning:`,
      footer: "MOONIX MD • MEDIA TOOLS",
      buttons: [10, 20, 30, 40, 50].map((n) => ({ text: `First ${n} seconds`, id: `trimselect:${pendingId}:${n}` })),
    });
  }
  if (seconds < 10 || seconds > 50) return reply(ctx.sock, ctx.msg, `Choose a trim length from 10 to 50 seconds, e.g. ${PREFIX}${ctx.cmd} 20.`);
  const buf = await getQuotedOrDirectMedia(sourceMsg, kind, ctx.sock);
  if (!buf) return reply(ctx.sock, ctx.msg, `❌ Reply to an ${kind} with ${PREFIX}${ctx.cmd}.`);
  try {
    const out = kind === "audio" ? await trimAudio(buf, seconds) : await trimVideo(buf, seconds);
    return ctx.sock.sendMessage(ctx.jid, kind === "audio" ? { audio: out, mimetype: "audio/mpeg" } : { video: out, mimetype: "video/mp4" }, { quoted: sourceMsg });
  } catch (error) { return reply(ctx.sock, sourceMsg, `❌ Trim failed: ${error.message}`); }
}
handlers.audiotrim = handlers.audiocut = (ctx) => trimCommand(ctx, "audio");
handlers.videotrim = handlers.videocut = (ctx) => trimCommand(ctx, "video");

const buttons = [{ prefix: "trimselect:", run: async (ctx, id) => {
  const [, pendingId, rawSeconds] = id.split(":");
  const item = expired(ctx, "trim", pendingId);
  if (!item || !item.kind || !["audio", "video"].includes(item.kind)) return;
  if (getSender(ctx.msg) !== item.requester && !owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ Only the person who requested this trim can select its duration.");
  const seconds = Number(rawSeconds);
  if (![10, 20, 30, 40, 50].includes(seconds)) return;
  pending.delete(pendingId);
  return trimCommand({ ...ctx, cmd: item.kind === "audio" ? "audiocut" : "videocut", parts: [String(seconds)] }, item.kind, seconds, item.sourceMsg);
}}, { prefix: "req_", run: async (ctx, id) => {
  if (id.startsWith("req_mode:")) {
    if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ Owner only.");
    const mode = id.slice("req_mode:".length);
    if (!["self", "public"].includes(mode)) return;
    ctx.session.savePortalSettings?.({ mode });
    if (!ctx.session.savePortalSettings) ctx.session.portalSettings = { ...ctx.session.portalSettings, mode };
    return reply(ctx.sock, ctx.msg, `✅ Bot mode set to *${mode}*.`);
  }
  if (id.startsWith("req_prefix:")) {
    if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ Owner only.");
    const prefix = decodeURIComponent(id.slice("req_prefix:".length));
    const pendingId = savePending("prefix", { jid: ctx.jid, requester: getSender(ctx.msg), prefix });
    return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `Apply prefix *${prefix}*?`, buttons: [{ text: "✅ Confirm", id: `req_prefix_confirm:${pendingId}` }, { text: "✖ Cancel", id: `req_prefix_cancel:${pendingId}` }] });
  }
  const [action, itemId, index] = id.slice("req_".length).split(":");
  const item = pending.get(itemId);
  if (action === "prefix_confirm" || action === "prefix_cancel") {
    if (!item || !requesterAllowed(ctx, item)) return expired(ctx, "prefix", itemId);
    pending.delete(itemId);
    if (action === "prefix_cancel") return reply(ctx.sock, ctx.msg, "✖ Prefix change cancelled.");
    ctx.session.savePortalSettings?.({ prefix: item.prefix });
    if (!ctx.session.savePortalSettings) ctx.session.portalSettings = { ...ctx.session.portalSettings, prefix: item.prefix };
    return reply(ctx.sock, ctx.msg, `✅ Prefix changed to *${item.prefix}*.`);
  }
  if (action === "contact") {
    if (!item || !requesterAllowed(ctx, item)) return expired(ctx, item?.command || "contact", itemId);
    const contact = item.matches[Number(index)];
    if (!contact) return reply(ctx.sock, ctx.msg, "❌ That contact selection is invalid.");
    pending.delete(itemId);
    if (item.command === "add") { const check = await requireGroupAdmin(ctx); if (!check.ok) return reply(ctx.sock, ctx.msg, check.error); await ctx.sock.groupParticipantsUpdate(ctx.jid, [contact.jid], "add"); return reply(ctx.sock, ctx.msg, `✅ Added *${contact.name}* (${numberOfJid(contact.jid)}).`); }
    if (item.command === "remove") { const rid = savePending("remove", { jid: ctx.jid, requester: getSender(ctx.msg), contact }); return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `⚠️ Remove *${contact.name}* from this group?`, buttons: [{ text: "✅ Confirm", id: `req_remove_confirm:${rid}` }, { text: "✖ Cancel", id: `req_remove_cancel:${rid}` }] }); }
    return handlers.chtransfer({ ...ctx, text: contact.name });
  }
  const [kind, verb] = action.split("_");
  if (!item || !requesterAllowed(ctx, item)) return expired(ctx, kind, itemId);
  pending.delete(itemId);
  if (verb === "cancel") return reply(ctx.sock, ctx.msg, `✖ ${kind} cancelled; no changes were made.`);
  if (kind === "kickall2") { const check = await requireGroupAdmin(ctx); if (!check.ok) return reply(ctx.sock, ctx.msg, check.error); for (const p of item.targets) { try { await ctx.sock.groupParticipantsUpdate(ctx.jid, [p.id], "remove"); } catch {} } return reply(ctx.sock, ctx.msg, `✅ kickall2 completed for ${item.targets.length} member(s).`); }
  if (kind === "remove") { const check = await requireGroupAdmin(ctx); if (!check.ok) return reply(ctx.sock, ctx.msg, check.error); await ctx.sock.groupParticipantsUpdate(ctx.jid, [item.contact.jid], "remove"); return reply(ctx.sock, ctx.msg, `✅ Removed *${item.contact.name}* from the group.`); }
  if (kind === "chtransfer") { await ctx.sock.newsletterChangeOwner(item.channel, item.contact.jid); return reply(ctx.sock, ctx.msg, `✅ Channel ownership transferred to *${item.contact.name}*.`); }
  if (kind === "leaveallgc" || kind === "wafrp") {
    const groups = await ctx.sock.groupFetchAllParticipating();
    for (const jid of Object.keys(groups || {})) { try { await ctx.sock.groupLeave(jid); } catch {} }
    if (kind === "wafrp") {
      const chatJids = new Set(ctx.db.settings.keys().filter((k) => k !== "_global"));
      for (const chat of (ctx.sock.store?.chats?.all?.() || [])) if (chat?.id) chatJids.add(chat.id);
      for (const jid of chatJids) { try { await ctx.sock.chatModify?.({ delete: true }, jid); } catch {} }
      try {
        const channels = await ctx.sock.newsletterFetchAllParticipating?.() || [];
        for (const channel of channels) {
          const channelJid = channel.id || channel.jid;
          try { if (typeof ctx.sock.newsletterDelete === "function") await ctx.sock.newsletterDelete(channelJid); else if (typeof ctx.sock.newsletterUnfollow === "function") await ctx.sock.newsletterUnfollow(channelJid); } catch {}
        }
      } catch {}
      ctx.db.reset();
      return reply(ctx.sock, ctx.msg, "✅ WAFRP completed. Groups were left, supported chat deletions were attempted, and settings/data were reset to defaults. WhatsApp does not expose universal channel deletion on every Baileys build.");
    }
    return reply(ctx.sock, ctx.msg, "✅ Left all groups.");
  }
},
}, {
  prefix: "req_mode:", run: async (ctx, id) => { if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ Owner only."); const mode = id.slice("req_mode:".length); if (!["self", "public"].includes(mode)) return; ctx.session.savePortalSettings?.({ mode }); if (!ctx.session.savePortalSettings) ctx.session.portalSettings = { ...ctx.session.portalSettings, mode }; return reply(ctx.sock, ctx.msg, `✅ Bot mode set to *${mode}*.`); },
}, {
  prefix: "req_prefix:", run: async (ctx, id) => { if (!owner(ctx)) return reply(ctx.sock, ctx.msg, "❌ Owner only."); const prefix = decodeURIComponent(id.slice("req_prefix:".length)); const pendingId = savePending("prefix", { jid: ctx.jid, requester: getSender(ctx.msg), prefix }); return sendButtons(ctx.sock, ctx.jid, ctx.msg, { text: `Apply prefix *${prefix}*?`, buttons: [{ text: "✅ Confirm", id: `req_prefix_confirm:${pendingId}` }, { text: "✖ Cancel", id: `req_prefix_cancel:${pendingId}` }] }); },
}, {
  prefix: "req_prefix_", run: async (ctx, id) => { const [verb, itemId] = id.slice("req_prefix_".length).split(":"); const item = pending.get(itemId); if (!item || !requesterAllowed(ctx, item)) return expired(ctx, "prefix", itemId); pending.delete(itemId); if (verb === "cancel") return reply(ctx.sock, ctx.msg, "✖ Prefix change cancelled."); ctx.session.savePortalSettings?.({ prefix: item.prefix }); if (!ctx.session.savePortalSettings) ctx.session.portalSettings = { ...ctx.session.portalSettings, prefix: item.prefix }; return reply(ctx.sock, ctx.msg, `✅ Prefix changed to *${item.prefix}*.`); },
}];

// Existing command categories import these implementations below; keeping the
// support module command-free prevents a synthetic "requested" category.
module.exports = { category: "requested-support", commands: {}, featureCommands: handlers, buttons };
