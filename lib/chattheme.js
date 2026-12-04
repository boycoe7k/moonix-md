// lib/chattheme.js — .wtheme / .btheme (ported from the DaraTech chat-theme plugin)
// Set a shared wallpaper, background colour or bubble colour for everyone in a chat.
//
// IMPORTANT: this feature needs two small compatibility patches that Baileys doesn't ship:
//   1) an in-memory protobuf patch (chatThemeSetting field)            — applied on first use
//   2) a one-line edit of node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js so the
//      stanza carries mediatype="chat_theme". Baileys only reads that file at startup, so the bot
//      restarts ONCE after the edit; run the theme command again ~20s later.
// On hosts that reinstall node_modules on every deploy the edit is lost and happens again on first use.
const fs = require("fs");
const path = require("path");
const baileys = require("./baileys-bridge.js");
const { unwrap, downloadNode } = require("./message");
const { PREFIX, reply, getContextInfo } = require("./helpers");

const P = PREFIX;
const { proto, encryptedStream } = baileys;

const COLOR_MAP = {
  red: "FF0000", green: "00FF00", blue: "0000FF", yellow: "FFFF00", orange: "FF8000", pink: "FF69B4", purple: "800080",
  black: "000000", white: "FFFFFF", brown: "A52A2A", grey: "808080", gray: "808080", cyan: "00FFFF", lime: "00FF00",
  gold: "FFD700", silver: "C0C0C0", maroon: "800000", navy: "000080", teal: "008080", magenta: "FF00FF", violet: "8A2BE2",
  indigo: "4B0082", peach: "FFDAB9", sky: "87CEEB", mint: "98FF98", coral: "FF7F50", lavender: "E6E6FA",
  crimson: "DC143C", turquoise: "40E0D0",
};
const COLOR_NAMES = Object.keys(COLOR_MAP).join(", ");
const BUBBLE_MAP = {
  blue: "Default-Blue@Minimal", tonal: "Default-Blue@Tonal@Minimal", emerald: "Emerald@Minimal",
  emeraldtonal: "Emerald@Tonal@Minimal", pink: "Pink@Minimal", red: "Red@Minimal", royal: "Royal-Blue@Minimal",
  purple: "Tyrian-Purple@Minimal", green: "WhatsApp-Green@Minimal",
};

function normalizeHex(value) {
  const name = String(value || "").trim().toLowerCase();
  if (COLOR_MAP[name]) return `#${COLOR_MAP[name]}FF`;
  const hex = name.replace(/^#/, "").toUpperCase();
  if (/^[0-9A-F]{6}$/.test(hex)) return `#${hex}FF`;
  if (/^[0-9A-F]{8}$/.test(hex)) return `#${hex}`;
  return null;
}
function argbFromColor(value) {
  const hex = normalizeHex(value);
  return hex ? (0xff000000 | parseInt(hex.slice(1, 7), 16)) >>> 0 : null;
}

// Baileys doesn't declare ProtocolMessage.chatThemeSetting: keep the field through protobuf encoding.
function patchThemeProto() {
  const protocol = proto?.Message?.ProtocolMessage;
  if (!protocol || protocol.__moonixThemePatched) return;
  if (protocol.Type && protocol.Type.CHAT_THEME_SETTING == null) {
    protocol.Type.CHAT_THEME_SETTING = 34;
    protocol.Type[34] = "CHAT_THEME_SETTING";
  }
  if (typeof protocol.encode === "function") {
    const previousEncode = protocol.encode;
    protocol.encode = function patchedProtocolEncode(value, writer) {
      const setting = value?.chatThemeSetting;
      if (setting && Object.prototype.hasOwnProperty.call(value, "chatThemeSetting")) delete value.chatThemeSetting;
      const result = previousEncode.call(this, value, writer);
      if (setting) {
        const nested = result.uint32(242).fork();
        if (setting.settingTimestampMs != null) nested.uint32(8).int64(setting.settingTimestampMs);
        if (setting.clearTheme) nested.uint32(16).bool(true);
        if (setting.colorSchemeId) nested.uint32(26).string(setting.colorSchemeId);
        if (setting.solidColor) {
          const solid = nested.uint32(90).fork();
          if (setting.solidColor.backgroundLightArgb != null) solid.uint32(13).fixed32(setting.solidColor.backgroundLightArgb >>> 0);
          if (setting.solidColor.backgroundDarkArgb != null) solid.uint32(21).fixed32(setting.solidColor.backgroundDarkArgb >>> 0);
          if (setting.solidColor.isDoodleEnabled != null) solid.uint32(24).bool(Boolean(setting.solidColor.isDoodleEnabled));
          solid.ldelim();
        }
        if (setting.customImage) {
          const image = nested.uint32(106).fork();
          if (setting.customImage.directPath) image.uint32(10).string(setting.customImage.directPath);
          if (setting.customImage.mediaKey) image.uint32(18).bytes(setting.customImage.mediaKey);
          if (setting.customImage.fileEncSha256) image.uint32(26).bytes(setting.customImage.fileEncSha256);
          if (setting.customImage.fileSha256) image.uint32(34).bytes(setting.customImage.fileSha256);
          if (setting.customImage.dimLevel != null) image.uint32(45).float(setting.customImage.dimLevel);
          image.ldelim();
        }
        nested.ldelim();
        value.chatThemeSetting = setting;
      }
      return result;
    };
  }
  if (typeof protocol.fromObject === "function") {
    const previousFromObject = protocol.fromObject;
    protocol.fromObject = function patchedProtocolFromObject(value) {
      const result = previousFromObject.call(this, value);
      if (value?.chatThemeSetting) result.chatThemeSetting = value.chatThemeSetting;
      return result;
    };
  }
  protocol.__moonixThemePatched = true;
}

/** Returns "present" | "patched" | "failed: <why>". Edits node_modules; never runs at startup. */
function patchBaileysThemeMediaType() {
  try {
    const entry = require.resolve("@whiskeysockets/baileys");
    const sendFile = path.join(path.dirname(entry), "Socket", "messages-send.js");
    let source = fs.readFileSync(sendFile, "utf8");
    if (source.includes("return 'chat_theme';")) return "present";
    const branch = "        if (message.protocolMessage && message.protocolMessage.type === 34) {\n            return 'chat_theme';\n        }\n";
    const anchor = "    const getMediaType = (message) => {\n        if (message.imageMessage) {";
    if (!source.includes(anchor)) return "failed: Baileys getMediaType layout changed (this Baileys version isn't supported)";
    source = source.replace(anchor, `    const getMediaType = (message) => {\n${branch}        if (message.imageMessage) {`);
    fs.writeFileSync(sendFile, source);
    return fs.readFileSync(sendFile, "utf8").includes("return 'chat_theme';") ? "patched" : "failed: patch did not persist";
  } catch (error) {
    return `failed: ${error.message}`;
  }
}

function patchWallpaperMediaMappings() {
  try {
    if (baileys.MEDIA_HKDF_KEY_MAPPING && baileys.MEDIA_HKDF_KEY_MAPPING["chat-wallpaper-image"] == null) baileys.MEDIA_HKDF_KEY_MAPPING["chat-wallpaper-image"] = "Chat Wallpaper";
    if (baileys.MEDIA_PATH_MAP && baileys.MEDIA_PATH_MAP["chat-wallpaper-image"] == null) baileys.MEDIA_PATH_MAP["chat-wallpaper-image"] = "/mms/image";
  } catch {}
}

let serverPatchState = null; // computed once, on first use

function quotedMedia(msg, jid) {
  const ctx = getContextInfo(msg);
  const quoted = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null;
  if (!quoted?.imageMessage && !quoted?.videoMessage) return null;
  return { key: { remoteJid: jid, id: ctx.stanzaId, ...(ctx.participant ? { participant: ctx.participant } : {}) }, node: quoted.imageMessage || quoted.videoMessage, kind: quoted.imageMessage ? "image" : "video" };
}
function directMedia(msg) {
  const c = unwrap(msg.message);
  if (!c?.imageMessage && !c?.videoMessage) return null;
  return { key: msg.key, node: c.imageMessage || c.videoMessage, kind: c.imageMessage ? "image" : "video" };
}

async function sendTheme(sock, jid, msg, setting) {
  patchThemeProto();
  if (serverPatchState === null) serverPatchState = patchBaileysThemeMediaType();
  if (serverPatchState === "patched") {
    await reply(sock, msg, "🔧 Theme compatibility patch installed. The bot is restarting once — run the theme command again in about 20 seconds.");
    setTimeout(() => process.exit(0), 1500); // the host (Render / pm2 / docker) brings the bot back up
    return false;
  }
  if (serverPatchState.startsWith("failed")) {
    await reply(sock, msg, `❌ Theme compatibility patch failed: ${serverPatchState}`);
    return false;
  }
  try {
    await sock.relayMessage(jid, { protocolMessage: { type: 34, chatThemeSetting: { settingTimestampMs: Date.now(), ...setting } } }, { additionalAttributes: { type: "media" } });
    return true;
  } catch (error) {
    await reply(sock, msg, `❌ Theme update failed: ${error.message}`);
    return false;
  }
}

const helpText = () => [
  "*🎨 SHARED CHAT THEMES*",
  "",
  `*${P}wallpaper* — reply to an image, or use \`${P}wallpaper <image-url>\`, to set the wallpaper for everyone.`,
  `*${P}theme <colour>* — set a solid background colour for everyone.`,
  `*${P}bubblecolor <name>* — set a bubble colour palette for everyone.`,
  `*${P}theme off* — restore the default theme.`,
  `*${P}themecheck* — inspect compatibility and group-admin status.`,
  "",
  `Colours: ${COLOR_NAMES}`,
  `Bubble palettes: ${Object.keys(BUBBLE_MAP).join(", ")}`,
  "",
  "_In groups, WhatsApp may require the bot to be an admin or have Edit group info._",
].join("\n");

/** kind: "wtheme" | "btheme" | "bubble" */
async function run(ctx, kind) {
  const { sock, msg, jid, parts, isOwner } = ctx;
  try {
    if (!isOwner) return reply(sock, msg, "❌ Only the owner can use this command.");
    const args = parts.filter(Boolean);
    const sub = (args[0] || "").toLowerCase();
    const quoted = quotedMedia(msg, jid);
    const direct = directMedia(msg);
    const hasWallpaperMedia = kind === "wtheme" && Boolean(quoted || direct);
    if ((!sub && !hasWallpaperMedia) || sub === "help" || sub === "list") return reply(sock, msg, helpText());

    if (["off", "clear", "default"].includes(sub)) {
      if (await sendTheme(sock, jid, msg, { clearTheme: true })) await reply(sock, msg, "✅ Shared chat theme cleared for everyone.");
      return;
    }
    if (kind === "bubble") {
      const palette = BUBBLE_MAP[sub];
      if (!palette) return reply(sock, msg, `❌ Unknown bubble palette.\n\nAvailable: ${Object.keys(BUBBLE_MAP).join(", ")}`);
      if (await sendTheme(sock, jid, msg, { colorSchemeId: palette })) await reply(sock, msg, `✅ Bubble colour set to *${sub}* for everyone in this chat.`);
      return;
    }
    if (kind === "btheme") {
      const color = argbFromColor(sub);
      if (color == null) return reply(sock, msg, `❌ Unknown colour.\n\nAvailable: ${COLOR_NAMES}\nOr use a 6-digit hex value.`);
      if (await sendTheme(sock, jid, msg, { solidColor: { backgroundLightArgb: color, backgroundDarkArgb: color, isDoodleEnabled: false } })) {
        await reply(sock, msg, `✅ Background colour set to *${sub}* for everyone in this chat.`);
      }
      return;
    }

    // wallpaper
    let media = null;
    const src = quoted || direct;
    if (src) {
      media = await downloadNode(sock, src.key, src.kind, src.node);
      if (!Buffer.isBuffer(media) || !media.length) throw new Error("Could not download the image.");
    } else if (/^https?:\/\//i.test(args[0] || "")) media = { url: args[0] };
    else return reply(sock, msg, helpText());

    patchWallpaperMediaMappings();
    const enc = await encryptedStream(media, "chat-wallpaper-image", { logger: sock.logger });
    try {
      const upload = await sock.waUploadToServer(enc.encFilePath, { mediaType: "chat-wallpaper-image", fileEncSha256B64: enc.fileEncSha256.toString("base64") });
      if (!upload?.directPath) throw new Error("WhatsApp returned no wallpaper direct path.");
      const sent = await sendTheme(sock, jid, msg, {
        customImage: { directPath: upload.directPath, mediaKey: enc.mediaKey, fileEncSha256: enc.fileEncSha256, fileSha256: enc.fileSha256, dimLevel: 0 },
      });
      if (sent) await reply(sock, msg, "✅ Wallpaper set for everyone in this chat.");
    } finally {
      if (enc.encFilePath) await fs.promises.unlink(enc.encFilePath).catch(() => {});
    }
  } catch (error) {
    console.error("[chat-theme]", error.message);
    await reply(sock, msg, `❌ Theme command failed: ${error.message}`).catch(() => {});
  }
}

async function check(ctx) {
  const { sock, msg, jid, isGroup, isOwner } = ctx;
  if (!isOwner) return reply(sock, msg, "❌ Only the owner can use this command.");
  try {
    const entry = require.resolve("@whiskeysockets/baileys");
    const sendFile = path.join(path.dirname(entry), "Socket", "messages-send.js");
    let version = "unknown";
    try { version = JSON.parse(fs.readFileSync(path.join(path.dirname(path.dirname(entry)), "package.json"), "utf8")).version || version; } catch {}
    const source = fs.readFileSync(sendFile, "utf8");
    const hasThemeBranch = source.includes("return 'chat_theme';");
    let botAdmin = "not checked (not a group)";
    if (isGroup) {
      try {
        const metadata = await sock.groupMetadata(jid);
        const botNumber = String(sock.user?.id || "").split(":")[0].split("@")[0];
        const participant = (metadata.participants || []).find((p) => String(p.id || "").split(":")[0].split("@")[0] === botNumber);
        botAdmin = participant ? String(Boolean(participant.admin)) : "bot not found";
      } catch (error) { botAdmin = `unavailable (${error.message})`; }
    }
    return reply(sock, msg, `🎨 *THEME CHECK*\n\nBaileys: ${version}\nCompatibility patch: ${hasThemeBranch ? "installed" : "not installed yet"}\nBot is group admin: ${botAdmin}\n\nIf the bot is not an admin, WhatsApp may require the group’s Edit group info permission to be set to All participants.`);
  } catch (error) {
    return reply(sock, msg, `❌ Theme check failed: ${error.message}`);
  }
}

module.exports = { run, check, normalizeHex, argbFromColor, patchThemeProto, patchBaileysThemeMediaType };
