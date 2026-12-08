'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { proto, encryptedStream, downloadMediaMessage } = require('./baileys-bridge');
const { PREFIX, isOwnerMsg } = require('./helpers');

const COLOR_MAP = {
    red: 'FF0000', green: '00FF00', blue: '0000FF', yellow: 'FFFF00',
    orange: 'FF8000', pink: 'FF69B4', purple: '800080', black: '000000',
    white: 'FFFFFF', brown: 'A52A2A', grey: '808080', gray: '808080',
    cyan: '00FFFF', lime: '00FF00', gold: 'FFD700', silver: 'C0C0C0',
    maroon: '800000', navy: '000080', teal: '008080', magenta: 'FF00FF',
    violet: '8A2BE2', indigo: '4B0082', peach: 'FFDAB9', sky: '87CEEB',
    mint: '98FF98', coral: 'FF7F50', lavender: 'E6E6FA', crimson: 'DC143C',
    turquoise: '40E0D0',
};
const COLOR_NAMES = Object.keys(COLOR_MAP).join(', ');

const BUBBLE_MAP = {
    blue: 'Default-Blue@Minimal',
    tonal: 'Default-Blue@Tonal@Minimal',
    emerald: 'Emerald@Minimal',
    emeraldtonal: 'Emerald@Tonal@Minimal',
    pink: 'Pink@Minimal',
    red: 'Red@Minimal',
    royal: 'Royal-Blue@Minimal',
    purple: 'Tyrian-Purple@Minimal',
    green: 'WhatsApp-Green@Minimal',
};

function normalizeHex(value) {
    const name = String(value || '').trim().toLowerCase();
    if (COLOR_MAP[name]) return `#${COLOR_MAP[name]}FF`;
    const hex = name.replace(/^#/, '').toUpperCase();
    if (/^[0-9A-F]{6}$/.test(hex)) return `#${hex}FF`;
    if (/^[0-9A-F]{8}$/.test(hex)) return `#${hex}`;
    return null;
}

function argbFromColor(value) {
    const hex = normalizeHex(value);
    if (!hex) return null;
    return (0xFF000000 | parseInt(hex.slice(1, 7), 16)) >>> 0;
}

// Baileys rc14 does not declare ProtocolMessage.chatThemeSetting. Preserve
// the field through protobuf encoding using the wire layout used by WhatsApp.
function patchThemeProto() {
    const message = proto?.Message;
    const protocol = message?.ProtocolMessage;
    if (!protocol || protocol.__moonixThemePatched) return;

    if (protocol.Type && protocol.Type.CHAT_THEME_SETTING == null) {
        protocol.Type.CHAT_THEME_SETTING = 34;
        protocol.Type[34] = 'CHAT_THEME_SETTING';
    }
    if (typeof protocol.encode === 'function') {
        const previousEncode = protocol.encode;
        protocol.encode = function patchedProtocolEncode(value, writer) {
            const setting = value?.chatThemeSetting;
            if (setting && Object.prototype.hasOwnProperty.call(value, 'chatThemeSetting')) {
                delete value.chatThemeSetting;
            }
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
    if (typeof protocol.fromObject === 'function') {
        const previousFromObject = protocol.fromObject;
        protocol.fromObject = function patchedProtocolFromObject(value) {
            const result = previousFromObject.call(this, value);
            if (value?.chatThemeSetting) result.chatThemeSetting = value.chatThemeSetting;
            return result;
        };
    }
    protocol.__moonixThemePatched = true;
}

function patchBaileysThemeMediaType() {
    try {
        const entry = require.resolve('@whiskeysockets/baileys');
        const sendFile = path.join(path.dirname(entry), 'Socket', 'messages-send.js');
        let source = fs.readFileSync(sendFile, 'utf8');
        if (source.includes("return 'chat_theme';")) return 'present';

        const branch14 = "        if (message.protocolMessage && message.protocolMessage.type === 34) {\n            return 'chat_theme';\n        }\n";
        const anchor14 = "    const getMediaType = (message) => {\n        if (message.imageMessage) {";
        const branchVan = "    if (message.protocolMessage && message.protocolMessage.type === 34) {\n      return 'chat_theme';\n    }\n";
        const anchorVan = "  const getMediaType = message => {\n    if (message.imageMessage) {";
        if (source.includes(anchor14)) {
            source = source.replace(anchor14, `    const getMediaType = (message) => {\n${branch14}        if (message.imageMessage) {`);
        } else if (source.includes(anchorVan)) {
            source = source.replace(anchorVan, `  const getMediaType = message => {\n${branchVan}    if (message.imageMessage) {`);
        } else return 'failed: Baileys getMediaType layout changed';
        fs.writeFileSync(sendFile, source);
        return fs.readFileSync(sendFile, 'utf8').includes("return 'chat_theme';") ? 'patched' : 'failed: patch did not persist';
    } catch (error) {
        return `failed: ${error.message}`;
    }
}

function patchWallpaperMediaMappings() {
    try {
        const baileys = require('./baileys-bridge');
        if (baileys.MEDIA_HKDF_KEY_MAPPING && baileys.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] == null) {
            baileys.MEDIA_HKDF_KEY_MAPPING['chat-wallpaper-image'] = 'Chat Wallpaper';
        }
        if (baileys.MEDIA_PATH_MAP && baileys.MEDIA_PATH_MAP['chat-wallpaper-image'] == null) {
            baileys.MEDIA_PATH_MAP['chat-wallpaper-image'] = '/mms/image';
        }
    } catch {}
}

const SERVER_PATCH_STATE = patchBaileysThemeMediaType();

async function selfRestart(sock, chatId, message, text) {
    await sock.sendMessage(chatId, { text }, { quoted: message });
    setTimeout(() => process.exit(0), 1500).unref?.();
}

async function canUseCommand(_sock, message, _chatId) {
    return isOwnerMsg(message);
}

function messageText(message) {
    const content = unwrapMessageContent(message?.message);
    return message?.message?.conversation ||
        message?.message?.extendedTextMessage?.text ||
        content?.imageMessage?.caption ||
        content?.videoMessage?.caption ||
        content?.documentMessage?.caption || '';
}

const MESSAGE_WRAPPERS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension', 'documentWithCaptionMessage'];

function unwrapMessageContent(content) {
    let current = content;
    const seen = new Set();
    while (current && typeof current === 'object') {
        const wrapper = MESSAGE_WRAPPERS.find((key) => current[key]?.message);
        if (!wrapper || seen.has(wrapper)) break;
        seen.add(wrapper);
        current = current[wrapper].message;
    }
    return current;
}

function quotedMedia(message) {
    const content = unwrapMessageContent(message?.message);
    const context = content?.extendedTextMessage?.contextInfo ||
        content?.imageMessage?.contextInfo ||
        content?.videoMessage?.contextInfo;
    const quoted = context?.quotedMessage;
    if (!quoted) return null;
    const quotedContent = unwrapMessageContent(quoted);
    if (!quotedContent?.imageMessage && !quotedContent?.videoMessage) return null;
    return {
        key: {
            remoteJid: message.key.remoteJid,
            id: context.stanzaId,
            ...(context.participant ? { participant: context.participant } : {}),
            ...(message.key.remoteJidAlt ? { remoteJidAlt: message.key.remoteJidAlt } : {}),
        },
        message: quoted,
    };
}

function directMedia(message) {
    const content = unwrapMessageContent(message?.message);
    if (!content?.imageMessage && !content?.videoMessage) return null;
    return { key: message.key, message: content };
}

async function sendTheme(sock, chatId, message, setting) {
    patchThemeProto();
    if (SERVER_PATCH_STATE === 'patched') {
        await selfRestart(sock, chatId, message, 'Theme compatibility patch installed. The bot is restarting once; run the theme command again in about 20 seconds.');
        return false;
    }
    if (SERVER_PATCH_STATE.startsWith('failed')) {
        await sock.sendMessage(chatId, { text: `❌ Theme compatibility patch failed: ${SERVER_PATCH_STATE}` }, { quoted: message });
        return false;
    }
    try {
        await sock.relayMessage(chatId, {
            protocolMessage: {
                type: 34,
                chatThemeSetting: { settingTimestampMs: Date.now(), ...setting },
            },
        }, { additionalAttributes: { type: 'media' } });
        return true;
    } catch (error) {
        await sock.sendMessage(chatId, { text: `❌ Theme update failed: ${error.message}` }, { quoted: message });
        return false;
    }
}

async function sendHelp(sock, chatId, message) {
    return sock.sendMessage(chatId, {
        text: [
            '*🎨 SHARED CHAT THEMES*',
            '',
            `*${PREFIX}wallpaper* (alias: ${PREFIX}wtheme) — reply to an image or use \`${PREFIX}wallpaper <image-url>\` to set the wallpaper for everyone.`,
            `*${PREFIX}theme <colour>* — set a solid background colour for everyone.`,
            `*${PREFIX}bubblecolor <name>* — set a bubble colour palette for everyone.`,
            `*${PREFIX}theme off* or *${PREFIX}wallpaper off* — restore the default theme.`,
            `*${PREFIX}themecheck* — inspect theme compatibility and the bot's group-admin status.`,
            '',
            `Colours: ${COLOR_NAMES}`,
            `Bubble palettes: ${Object.keys(BUBBLE_MAP).join(', ')}`,
            '',
            '_In groups, WhatsApp may require the bot to be an admin or Edit group info to allow all participants._',
        ].join('\n'),
    }, { quoted: message });
}

async function chatThemeCommand(sock, chatId, message, kind) {
    try {
        if (!(await canUseCommand(sock, message, chatId))) {
            return sock.sendMessage(chatId, { text: '❌ Only the owner can use this command.' }, { quoted: message });
        }
        const text = messageText(message);
        const args = text.trim().split(/\s+/).slice(1).filter(Boolean);
        const sub = (args[0] || '').toLowerCase();
        const quoted = quotedMedia(message);
        const direct = directMedia(message);
        const isWallpaper = kind === 'wtheme' || kind === 'wallpaper';
        const isBackground = kind === 'btheme' || kind === 'theme';
        const isBubble = kind === 'bubblecolor' || (kind === 'btheme' && sub === 'bubble');
        const hasWallpaperMedia = isWallpaper && Boolean(quoted || direct);
        if ((!sub && !hasWallpaperMedia) || sub === 'help' || sub === 'list') return sendHelp(sock, chatId, message);

        if (sub === 'off' || sub === 'clear' || sub === 'default') {
            const sent = await sendTheme(sock, chatId, message, { clearTheme: true });
            if (sent) await sock.sendMessage(chatId, { text: '✅ Shared chat theme cleared for everyone.' }, { quoted: message });
            return;
        }

        if (isBubble) {
            const paletteName = (kind === 'bubblecolor' ? args[0] : args[1]) || '';
            const palette = BUBBLE_MAP[paletteName.toLowerCase()];
            if (!palette) return sock.sendMessage(chatId, { text: `❌ Unknown bubble palette.\n\nAvailable: ${Object.keys(BUBBLE_MAP).join(', ')}` }, { quoted: message });
            const sent = await sendTheme(sock, chatId, message, { colorSchemeId: palette });
            if (sent) await sock.sendMessage(chatId, { text: `✅ Bubble colour set to *${paletteName}* for everyone in this chat.` }, { quoted: message });
            return;
        }

        if (isBackground) {
            const color = argbFromColor(sub);
            if (color == null) return sock.sendMessage(chatId, { text: `❌ Unknown colour.\n\nAvailable: ${COLOR_NAMES}\nOr use a 6-digit hex value.` }, { quoted: message });
            const sent = await sendTheme(sock, chatId, message, {
                solidColor: { backgroundLightArgb: color, backgroundDarkArgb: color, isDoodleEnabled: false },
            });
            if (sent) await sock.sendMessage(chatId, { text: `✅ Background colour set to *${sub}* for everyone in this chat.` }, { quoted: message });
            return;
        }

        let media = null;
        if (quoted) {
            media = await downloadMediaMessage(quoted, 'buffer', {}, { logger: sock.logger });
            if (!Buffer.isBuffer(media) || media.length === 0) throw new Error('Could not download the quoted image.');
        } else if (direct) {
            media = await downloadMediaMessage(direct, 'buffer', {}, { logger: sock.logger });
            if (!Buffer.isBuffer(media) || media.length === 0) throw new Error('Could not download the captioned image.');
        } else if (/^https?:\/\//i.test(args[0] || '')) {
            media = { url: args[0] };
        } else {
            return sendHelp(sock, chatId, message);
        }

        patchWallpaperMediaMappings();
        const enc = await encryptedStream(media, 'chat-wallpaper-image', { logger: sock.logger });
        try {
            const upload = await sock.waUploadToServer(enc.encFilePath, {
                mediaType: 'chat-wallpaper-image',
                fileEncSha256B64: enc.fileEncSha256.toString('base64'),
            });
            if (!upload?.directPath) throw new Error('WhatsApp returned no wallpaper direct path.');
            const sent = await sendTheme(sock, chatId, message, {
                customImage: {
                    directPath: upload.directPath,
                    mediaKey: enc.mediaKey,
                    fileEncSha256: enc.fileEncSha256,
                    fileSha256: enc.fileSha256,
                    dimLevel: 0,
                },
            });
            if (sent) await sock.sendMessage(chatId, { text: '✅ Wallpaper set for everyone in this chat.' }, { quoted: message });
        } finally {
            if (enc.encFilePath) await fs.promises.unlink(enc.encFilePath).catch(() => {});
        }
    } catch (error) {
        console.error('[chat-theme]', error);
        await sock.sendMessage(chatId, { text: `❌ Theme command failed: ${error.message}` }, { quoted: message }).catch(() => {});
    }
}

async function themeCheck(sock, chatId, message) {
    if (!isOwnerMsg(message)) return sock.sendMessage(chatId, { text: '❌ Only the owner can use this command.' }, { quoted: message });
    try {
        const patchState = SERVER_PATCH_STATE === 'patched' ? 'patched (restart required)' : patchBaileysThemeMediaType();
        const entry = require.resolve('@whiskeysockets/baileys');
        const sendFile = path.join(path.dirname(entry), 'Socket', 'messages-send.js');
        const source = fs.readFileSync(sendFile, 'utf8');
        let version = '?';
        try { version = JSON.parse(fs.readFileSync(path.join(path.dirname(entry), 'package.json'), 'utf8')).version || '?'; } catch {}
        let botAdmin = 'n/a (not a group)';
        if (chatId.endsWith('@g.us')) {
            try {
                const metadata = await sock.groupMetadata(chatId);
                const botId = String(sock.user?.id || '').split(':')[0].split('@')[0];
                const participant = (metadata.participants || []).find((item) => String(item.id || '').split(':')[0].split('@')[0] === botId);
                botAdmin = participant ? String(Boolean(participant.admin)) : 'bot not found in group';
            } catch { botAdmin = 'unavailable'; }
        }
        let text = `🔍 *THEME CHECK*\n\nPatch state: ${patchState}\nBaileys: ${version}\nTheme media branch present: ${source.includes("return 'chat_theme';")}\nchat_theme mentions: ${(source.match(/chat_theme/g) || []).length}\nBot is group admin: ${botAdmin}\nFile: ${sendFile}`;
        if (String(patchState).startsWith('patched')) text += '\n\nPatch was just applied. Restart once, then retry the theme command.';
        return sock.sendMessage(chatId, { text }, { quoted: message });
    } catch (error) {
        return sock.sendMessage(chatId, { text: `❌ Theme check failed: ${error.message}` }, { quoted: message });
    }
}

module.exports = { chatThemeCommand, themeCheck, normalizeHex, argbFromColor, quotedMedia, patchThemeProto, patchBaileysThemeMediaType, patchWallpaperMediaMappings };
