// lib/groupstatus.js — .gcstatus (ported from the DaraTech gcstatus plugin)
// Post text / image / video / sticker / audio as a WhatsApp GROUP STATUS, to this group or many groups.
//
//   .gcstatus -list                         numbered list of your groups
//   .gcstatus <nums|all|jid> <text>         post to groups: 1  1,3,5  8-10  all  <jid1,jid2>
//   .gcstatus <text>                        post text to the current group
//   .gcstatus [nums] (reply to media)       post that media (original caption kept unless you add one)
//   .gcstatus -color <name|random|reset> [group]      per-group background colour
//   .gcstatus -audience <close|all> [group]           per-group audience
//   inline flags anywhere:  -color <n>   -audience <close|all>
//
// Delivery uses Moonix's group-status sender (groupStatusMessage), which is the one that already worked here.
const fs = require("fs");
const path = require("path");
const { generateMessageIDV2 } = require("./baileys-bridge.js");
const { unwrap, downloadNode } = require("./message");
const { PREFIX, reply, react, getContextInfo, getSender, postGroupStatus } = require("./helpers");
const { toVoiceNote, waveformOf } = require("./ffmpeg");

const P = PREFIX;
const MEMORY_GROUP_CACHE = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

// ── Per-session JSON config (colour / audience per group) ───────────────────
function files(session) {
  const dir = session?.db?.dir || path.resolve(process.env.DATA_DIR || "./data");
  return { config: path.join(dir, "gcstatus.json"), groups: path.join(dir, "gcstatus_list.json") };
}
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")) || {}; } catch { return {}; } };
const writeJson = (f, v) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); } catch {} };

function settingsOf(session, groupId) {
  const raw = readJson(files(session).config)[groupId];
  if (raw === undefined || raw === null) return { color: null, audience: "all" };
  if (typeof raw === "string") return { color: raw, audience: "all" };
  return { color: raw.color ?? null, audience: raw.audience ?? "all" };
}
function patchSettings(session, groupId, patch) {
  const f = files(session).config;
  const cfg = readJson(f);
  cfg[groupId] = { ...settingsOf(session, groupId), ...patch };
  writeJson(f, cfg);
}

// ── Colours ─────────────────────────────────────────────────────────────────
const COLOR_MAP = {
  purple: "#9C27B0", violet: "#7B1FA2", pink: "#E91E63", hotpink: "#FF4081", red: "#F44336", orange: "#FF5722",
  amber: "#FF8F00", yellow: "#FFC107", lime: "#8BC34A", green: "#4CAF50", teal: "#009688", cyan: "#00BCD4",
  blue: "#2196F3", navy: "#1565C0", indigo: "#3F51B5", black: "#212121", dark: "#263238", grey: "#607D8B",
  white: "#FAFAFA", brown: "#795548", gold: "#F9A825", maroon: "#880E4F",
};
const COLOR_NAMES = Object.keys(COLOR_MAP).join(", ");
function resolveColor(name) {
  const lower = (name || "").toLowerCase().trim();
  if (COLOR_MAP[lower]) return COLOR_MAP[lower];
  const hex = lower.replace("#", "");
  return /^[0-9a-f]{6}$/.test(hex) ? `#${hex}` : null;
}
function pickColor(session, groupId, inline) {
  if (inline) return inline;
  const saved = settingsOf(session, groupId).color;
  if (saved === "random" || !saved) return `#${Math.floor(Math.random() * 0xffffff).toString(16).padStart(6, "0")}`;
  return resolveColor(saved) || COLOR_MAP.purple;
}

// ── JIDs / groups ───────────────────────────────────────────────────────────
const digits = (jid) => String(jid || "").split(":")[0].split("@")[0].replace(/\D/g, "");
function normalizeGroupJid(raw) {
  if (!raw || typeof raw !== "string") return null;
  const s = raw.trim();
  if (s.endsWith("@g.us")) return s;
  if (s.includes("@")) return null;
  return /^\d+(?:-\d+)?$/.test(s) && s.length >= 10 ? `${s}@g.us` : null;
}

async function fetchGroups(sock, session, forceRefresh = false) {
  const key = digits(sock.user?.id) || "default";
  if (!forceRefresh) {
    const cached = MEMORY_GROUP_CACHE.get(key);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.list;
    const disk = readJson(files(session).groups)[key];
    if (disk?.length) { MEMORY_GROUP_CACHE.set(key, { list: disk, ts: Date.now() }); return disk; }
  }
  let map = {};
  try { map = (await sock.groupFetchAllParticipating()) || {}; } catch (err) { console.warn("[gcstatus] groupFetchAllParticipating:", err.message); }
  const list = Object.values(map)
    .sort((a, b) => (a.subject || a.id || "").toLowerCase().localeCompare((b.subject || b.id || "").toLowerCase()))
    .map((g, i) => ({ index: i + 1, jid: g.id, name: g.subject || g.id.replace(/@g\.us$/, "") }));
  if (list.length) {
    MEMORY_GROUP_CACHE.set(key, { list, ts: Date.now() });
    const f = files(session).groups;
    const all = readJson(f); all[key] = list; writeJson(f, all);
  }
  return list;
}

async function groupName(sock, jid) {
  try { const meta = await sock.groupMetadata(jid); if (meta?.subject) return meta.subject; } catch {}
  return jid.replace(/@g\.us$/, "");
}

// ── Argument parsing: flags + targets ───────────────────────────────────────
function extractFlags(input) {
  let text = (input || "").trim();
  let color = null, audience = null;
  const c = text.match(/(?:^|\s)(?:--?color)(?:=|\s+)([^\s]+)/i);
  if (c) { const r = resolveColor(c[1]); if (r) { color = r; text = text.replace(c[0], " ").trim(); } }
  const a = text.match(/(?:^|\s)(?:--?audience)(?:=|\s+)([^\s]+)/i);
  if (a) {
    const v = a[1].toLowerCase();
    if (["close", "closefriends", "cf"].includes(v)) { audience = "close"; text = text.replace(a[0], " ").trim(); }
    else if (["all", "everyone", "reset"].includes(v)) { audience = "all"; text = text.replace(a[0], " ").trim(); }
  }
  return { cleanText: text.trim(), color, audience };
}

function parseTargetItem(item) {
  item = (item || "").trim().replace(/^#/, "");
  if (!item) return null;
  const range = item.match(/^(\d+)\s*-\s*(\d+)$/);
  if (range) {
    const s = parseInt(range[1], 10), e = parseInt(range[2], 10);
    if (s > 0 && e > 0 && s < 10000 && e < 10000) {
      const [min, max] = s <= e ? [s, e] : [e, s];
      const out = [];
      for (let i = min; i <= max && i - min <= 100; i++) out.push({ type: "index", value: i });
      return out;
    }
  }
  if (/^\d+$/.test(item)) {
    const n = parseInt(item, 10);
    if (n > 0 && n < 10000) return [{ type: "index", value: n }];
    if (item.length >= 10) return [{ type: "jid", value: `${item}@g.us` }];
  }
  if (item.endsWith("@g.us")) return [{ type: "jid", value: item }];
  return null;
}
function parseTargetsToken(token) {
  if (!token || typeof token !== "string") return null;
  const lower = token.trim().toLowerCase();
  if (lower === "all" || lower === "*") return [{ type: "all" }];
  const out = [];
  for (const part of token.split(",").map((p) => p.trim()).filter(Boolean)) {
    const r = parseTargetItem(part);
    if (!r) return null;
    out.push(...r);
  }
  return out.length ? out : null;
}
function extractTargets(rawText, defaultChatId) {
  const text = (rawText || "").trim();
  if (/^(--)?jid=/i.test(text)) {
    const eq = text.indexOf("=");
    const token = text.slice(eq + 1).split(/\s+/)[0];
    const parsed = parseTargetsToken(token);
    if (parsed) return { targetSpecs: parsed, remainingContent: text.slice(eq + 1 + token.length).trim() };
  }
  const match = text.match(/^((?:(?:[\w@#.-]+|\d+\s*-\s*\d+)\s*,\s*)*(?:[\w@#.-]+|\d+\s*-\s*\d+))(?:\s+([\s\S]*))?$/);
  if (match) {
    const parsed = parseTargetsToken(match[1]);
    if (parsed) return { targetSpecs: parsed, remainingContent: (match[2] || "").trim() };
  }
  return {
    targetSpecs: defaultChatId.endsWith("@g.us") ? [{ type: "jid", value: defaultChatId }] : [],
    remainingContent: text,
  };
}

async function resolveTargets(sock, session, specs) {
  if (!specs?.length) return { jids: [], missing: [], total: 0 };
  const needsList = specs.some((s) => s.type === "index" || s.type === "all");
  const list = needsList ? await fetchGroups(sock, session) : null;
  const jids = [], missing = [];
  const add = (j) => { if (!jids.includes(j)) jids.push(j); };
  for (const s of specs) {
    if (s.type === "jid") add(s.value);
    else if (s.type === "all") (list || []).forEach((g) => add(g.jid));
    else { const f = list?.find((g) => g.index === s.value); if (f) add(f.jid); else missing.push(s.value); }
  }
  return { jids, missing, total: list?.length || 0 };
}

// ── Channel-post reshare detection (so a forwarded channel post stays attributed) ──
function extractChannelReshare(quotedMsg, mediaPayload, msg) {
  const c = [
    [mediaPayload?.imageMessage?.contextInfo, mediaPayload], [mediaPayload?.videoMessage?.contextInfo, mediaPayload],
    [mediaPayload?.extendedTextMessage?.contextInfo, mediaPayload], [mediaPayload?.audioMessage?.contextInfo, mediaPayload],
    [mediaPayload?.contextInfo, mediaPayload],
    [quotedMsg?.imageMessage?.contextInfo, quotedMsg], [quotedMsg?.videoMessage?.contextInfo, quotedMsg],
    [quotedMsg?.extendedTextMessage?.contextInfo, quotedMsg], [quotedMsg?.audioMessage?.contextInfo, quotedMsg],
    [quotedMsg?.contextInfo, quotedMsg],
  ].filter(([ctx]) => !!ctx);
  for (const [ctx, raw] of c) {
    if (Array.isArray(ctx.statusAttributions)) {
      for (const attr of ctx.statusAttributions) {
        const isReshare = attr.type === "RESHARE" || attr.type === 2;
        const source = attr.statusReshare?.source;
        const meta = attr.statusReshare?.metadata;
        if (source === "CHANNEL_RESHARE" || meta?.channelJid || (isReshare && meta)) {
          return {
            isChannelPost: true, rawQuotedPayload: raw, statusAttributions: ctx.statusAttributions,
            statusSourceType: ctx.statusSourceType || "TEXT", pairedMediaType: ctx.pairedMediaType || "NOT_PAIRED_MEDIA",
            featureEligibilities: ctx.featureEligibilities || { canReceiveMultiReact: true },
            channelJid: meta?.channelJid || null,
          };
        }
      }
    }
    if (ctx.forwardedNewsletterMessageInfo) {
      const fwd = ctx.forwardedNewsletterMessageInfo;
      return {
        isChannelPost: true, rawQuotedPayload: raw,
        statusAttributions: [{ type: "RESHARE", statusReshare: { source: "CHANNEL_RESHARE", metadata: { duration: 0, channelJid: fwd.newsletterJid || "", channelMessageId: fwd.serverMessageId || 0, hasMultipleReshares: false } } }],
        statusSourceType: ctx.statusSourceType || "TEXT", pairedMediaType: ctx.pairedMediaType || "NOT_PAIRED_MEDIA",
        featureEligibilities: ctx.featureEligibilities || { canReceiveMultiReact: true },
        channelJid: fwd.newsletterJid, channelName: fwd.newsletterName || null,
      };
    }
  }
  return null;
}

// ── Core post ───────────────────────────────────────────────────────────────
async function postStatus(sock, jid, content, audience) {
  const reshare = content.channelReshareInfo;
  if (reshare?.isChannelPost && reshare.rawQuotedPayload) {
    const raw = reshare.rawQuotedPayload;
    const typeKey = ["imageMessage", "videoMessage", "audioMessage", "extendedTextMessage", "conversation"].find((k) => raw[k]);
    if (typeKey) {
      const inner = JSON.parse(JSON.stringify(raw[typeKey]));
      const ctx = { ...(inner.contextInfo || {}), isGroupStatus: true, statusSourceType: reshare.statusSourceType || "TEXT", statusAttributions: reshare.statusAttributions };
      if (reshare.pairedMediaType) ctx.pairedMediaType = reshare.pairedMediaType;
      if (reshare.featureEligibilities) ctx.featureEligibilities = reshare.featureEligibilities;
      if (audience === "close") ctx.statusAudienceMetadata = { audienceType: "CLOSE_FRIENDS" };
      inner.contextInfo = ctx;
      try {
        return await sock.relayMessage(jid, { [typeKey]: inner }, { messageId: generateMessageIDV2(sock.user?.id), statusJidList: [] });
      } catch (err) {
        console.warn("[gcstatus] channel relay failed, posting normally:", err.message);
      }
    }
  }
  const { backgroundColor, font, channelReshareInfo, ...rest } = content;
  const inner = { ...rest };
  if (audience === "close") inner.contextInfo = { ...(inner.contextInfo || {}), statusAudienceMetadata: { audienceType: "CLOSE_FRIENDS" } };
  return postGroupStatus(sock, jid, inner, { ...(backgroundColor ? { backgroundColor } : {}), ...(font ? { font } : {}) });
}

// ── Media helpers ───────────────────────────────────────────────────────────
function detectMediaType(m) {
  if (!m || typeof m !== "object") return null;
  if (m.imageMessage) return "image";
  if (m.videoMessage) return "video";
  if (m.audioMessage) return "audio";
  if (m.stickerMessage) return "sticker";
  return null;
}
const captionOf = (m, type) => (m?.[`${type}Message`]?.caption || "").trim() || null;
const quotedTextOf = (m) => {
  const t = m?.conversation || m?.extendedTextMessage?.text || null;
  return t && t.trim() ? t.trim() : null;
};

// ── Broadcast with ⏳/✅ reactions and a result summary ─────────────────────
async function broadcast(ctx, targetJids, getPayload, label, audienceOverride) {
  const { sock, msg, session } = ctx;
  await react(sock, msg, "⏳");
  const results = [];
  for (const jid of targetJids) {
    const audience = audienceOverride || settingsOf(session, jid).audience;
    const name = await groupName(sock, jid);
    try {
      await postStatus(sock, jid, await getPayload(jid, audience), audience);
      results.push({ name, ok: true });
    } catch (err) {
      results.push({ name, ok: false, error: err.message });
    }
  }
  const okCount = results.filter((r) => r.ok).length;
  await react(sock, msg, okCount > 0 ? "✅" : "❌");
  if (targetJids.length === 1) {
    const r = results[0];
    return reply(sock, msg, r.ok ? `✅ *${label} group status posted to ${r.name}!*` : `❌ *Failed to post ${label.toLowerCase()} status to ${r.name}.*\n\n_${r.error || "Unknown error"}_`);
  }
  const lines = results.map((r) => (r.ok ? `✅ *${r.name}* — Posted` : `❌ *${r.name}* — ${r.error || "Failed"}`)).join("\n");
  return reply(sock, msg, `📢 *GROUP STATUS RESULTS*\n⚡ *${label} Status Broadcast*\n📊 Sent to *${okCount}/${targetJids.length}* groups:\n\n${lines}`);
}

function usageText() {
  return [
    `📢 *GROUP STATUS*`,
    `Post text or media to one or more WhatsApp groups.`,
    ``,
    `📋 *GROUP SELECTION*`,
    `▸ *${P}gcstatus -list* — list groups with numbers`,
    `▸ Use numbers, ranges, *all*, or raw Group JIDs`,
    ``,
    `✍️ *TEXT STATUS*`,
    `▸ *${P}gcstatus <message>* (in a group → posts there)`,
    `▸ *${P}gcstatus 1 <message>*`,
    `▸ *${P}gcstatus 1,3,5,8-10 <message>*`,
    `▸ *${P}gcstatus all <message>*`,
    ``,
    `🖼️ *MEDIA STATUS*`,
    `▸ Reply to media + *${P}gcstatus* → posts to this group`,
    `▸ Reply to media + *${P}gcstatus 1,3,5 [caption]*`,
    `▸ Original captions are kept unless you add a new one`,
    ``,
    `🎨 *OPTIONS*`,
    `▸ *${P}gcstatus -color <name|random|reset> [group]*`,
    `▸ *${P}gcstatus -audience <close|all> [group]*`,
    `▸ Add *-color* or *-audience* to any post`,
    ``,
    `*Colors:* ${COLOR_NAMES}`,
  ].join("\n");
}

// ── Command entry ───────────────────────────────────────────────────────────
async function run(ctx) {
  const { sock, msg, jid, rawText, session, isOwner } = ctx;
  if (!isOwner) return reply(sock, msg, "❌ *Owner only.*");

  const body = String(rawText || "").replace(/^\S+\s*/, "").trim();
  const args = body.split(/\s+/).filter(Boolean);
  const first = (args[0] || "").toLowerCase();
  const quotedMsg = getContextInfo(msg)?.quotedMessage || null;
  const currentPayload = unwrap(msg.message);
  const currentMedia = !quotedMsg && detectMediaType(currentPayload) ? currentPayload : null;
  const sourceMsg = quotedMsg || currentMedia;

  if (first === "help" || first === "-help" || first === "--help") return reply(sock, msg, usageText());

  if (first === "-list" || first === "--list" || (first === "list" && args.length === 1 && !quotedMsg)) {
    await react(sock, msg, "⏳");
    const list = await fetchGroups(sock, session, true);
    if (!list.length) { await react(sock, msg, "❌"); return reply(sock, msg, "❌ No participating groups found.\n\nMake sure the bot has joined groups!"); }
    await react(sock, msg, "📋");
    return reply(sock, msg, [`📋 *GROUPS LIST*`, `Total: *${list.length}*`, ``, list.map((g) => `*${g.index}.* ${g.name}`).join("\n"), ``, `💡 \`${P}gcstatus 1 <text>\`  \`${P}gcstatus 1,3,5 <text>\`  \`${P}gcstatus all <text>\``].join("\n"));
  }

  // -color / -audience configuration
  for (const kind of ["color", "audience"]) {
    if (first !== `-${kind}` && first !== `--${kind}`) continue;
    const val = args[1]?.toLowerCase();
    const isConfig = kind === "color"
      ? !val || val === "reset" || val === "random" || (resolveColor(val) && args.length <= 3)
      : (!val || ["close", "closefriends", "all", "everyone", "reset"].includes(val)) && args.length <= 3;
    if (!isConfig || quotedMsg) break;

    let target = null;
    if (args[2]) {
      target = normalizeGroupJid(args[2]);
      if (!target && /^\d+$/.test(args[2])) target = (await fetchGroups(sock, session)).find((g) => g.index === parseInt(args[2], 10))?.jid || null;
    } else if (jid.endsWith("@g.us")) target = jid;
    if (!target && val) return reply(sock, msg, `❌ Specify a group number or JID when configuring from DM:\n\`${P}gcstatus -${kind} ${val} <groupNumber|jid>\``);
    const name = target ? await groupName(sock, target) : "Current Group";

    if (kind === "color") {
      if (!val) {
        const saved = target ? settingsOf(session, target).color : null;
        return reply(sock, msg, `🎨 *GC STATUS COLOR*\nGroup: *${name}*\nCurrent: *${saved === "random" ? "random 🎲" : saved || "purple (default)"}*\n\n\`${P}gcstatus -color <name|random|reset> [groupNumber|jid]\`\n\n*Colors:* ${COLOR_NAMES}`);
      }
      if (val === "reset") { patchSettings(session, target, { color: null }); return reply(sock, msg, `🎨 *Color reset* to default purple for *${name}*.`); }
      if (val === "random") { patchSettings(session, target, { color: "random" }); return reply(sock, msg, `🎲 *Color set to random* for *${name}*.`); }
      if (!resolveColor(val)) return reply(sock, msg, `❌ Unknown color *"${val}"*.\n\nAvailable:\n${COLOR_NAMES}`);
      patchSettings(session, target, { color: val });
      return reply(sock, msg, `✅ *Color set to ${val}* for *${name}*.`);
    }
    if (!val) {
      const cur = target ? settingsOf(session, target).audience : "all";
      return reply(sock, msg, `👥 *GC STATUS AUDIENCE*\nGroup: *${name}*\nCurrent: *${cur === "close" ? "Close Friends 🤝" : "Everyone (default)"}*\n\n\`${P}gcstatus -audience <close|all> [groupNumber|jid]\``);
    }
    if (val === "close" || val === "closefriends") { patchSettings(session, target, { audience: "close" }); return reply(sock, msg, `🤝 *Audience set to Close Friends* for *${name}*.`); }
    patchSettings(session, target, { audience: "all" });
    return reply(sock, msg, `👥 *Audience set to Everyone* for *${name}*.`);
  }

  const { cleanText, color: flagColor, audience: flagAudience } = extractFlags(body);
  const { targetSpecs, remainingContent } = extractTargets(cleanText, jid);
  const { jids: targetJids, missing, total } = await resolveTargets(sock, session, targetSpecs);

  if (missing.length && !targetJids.length) {
    return reply(sock, msg, `❌ Group #${missing.join(", #")} not found.\n\nYou have *${total}* groups (1 to ${total}).\n💡 \`${P}gcstatus -list\` shows the numbers.`);
  }
  if (!targetJids.length) return reply(sock, msg, `❌ Choose a group or use this command in a group. Reply to media, or send a photo/video with \`${P}gcstatus\` in its caption.`);

  // ── text status ──
  if (!sourceMsg) {
    if (!remainingContent) return reply(sock, msg, `Reply to a photo/video with \`${P}gcstatus\`, send a photo/video with that command in its caption, or add text after the command.`);
    let statusText = remainingContent;
    let inlineColor = flagColor;
    if (!inlineColor && statusText.includes(",")) {
      const comma = statusText.lastIndexOf(",");
      const resolved = resolveColor(statusText.slice(comma + 1).trim());
      if (resolved) { statusText = statusText.slice(0, comma).trim(); inlineColor = resolved; }
    }
    return broadcast(ctx, targetJids, (g) => ({ text: statusText, backgroundColor: pickColor(session, g, inlineColor) }), "Text", flagAudience);
  }

  // ── replied-to message ──
  const media = unwrap(sourceMsg);
  const mediaType = detectMediaType(media);
  const reshare = extractChannelReshare(quotedMsg, media, msg);
  const isChannel = !!reshare?.isChannelPost;

  if (!mediaType) {
    const quotedText = quotedTextOf(media) || quotedTextOf(quotedMsg);
    if (quotedText) {
      const inlineColor = flagColor || resolveColor(remainingContent);
      return broadcast(ctx, targetJids, (g) => ({ text: quotedText, backgroundColor: pickColor(session, g, inlineColor), channelReshareInfo: reshare }), isChannel ? "Channel Post" : "Text", flagAudience);
    }
    return reply(sock, msg, "❌ Unsupported message type. Reply to a *text*, *image*, *video*, *sticker*, or *audio* message.");
  }

  const ci = getContextInfo(msg);
  await react(sock, msg, "⏳");
  try {
    const node = media[`${mediaType}Message`];
    const buffer = await downloadNode(sock, { remoteJid: jid, id: ci?.stanzaId || msg.key.id }, mediaType, node);
    if (!buffer?.length) throw new Error("The quoted media could not be downloaded.");
    const label = isChannel ? "Channel Post" : mediaType[0].toUpperCase() + mediaType.slice(1);

    if (mediaType === "audio") {
      const voice = await toVoiceNote(buffer);
      const waveform = await waveformOf(buffer);
      return broadcast(ctx, targetJids, () => ({ audio: voice, mimetype: "audio/ogg; codecs=opus", ptt: true, waveform: waveform ? Buffer.from(waveform, "base64") : undefined, channelReshareInfo: reshare }), label, flagAudience);
    }
    if (mediaType === "sticker") return broadcast(ctx, targetJids, () => ({ sticker: buffer, channelReshareInfo: reshare }), label, flagAudience);
    const caption = remainingContent || (currentMedia ? "" : captionOf(media, mediaType) || "");
    return broadcast(ctx, targetJids, () => ({ [mediaType]: buffer, caption, channelReshareInfo: reshare }), label, flagAudience);
  } catch (err) {
    console.error(`[gcstatus/${mediaType}]`, err.message);
    await react(sock, msg, "❌");
    return reply(sock, msg, `❌ Failed to process ${mediaType} status: ${err.message}`);
  }
}

module.exports = { run, extractFlags, extractTargets, parseTargetsToken, resolveColor };
