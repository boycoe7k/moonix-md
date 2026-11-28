// lib/antidelete.js — recover deleted messages (per-chat: antidelete = "chat" | "dm").
//
// Why it used to fail: the old code re-relayed the deleted message under its ORIGINAL message id,
// which WhatsApp silently drops as a duplicate, and only watched `messages.update`. Now:
//   • messages are cached when they arrive (text kept in memory, small media saved to disk),
//   • a deletion is detected from BOTH `messages.update` (stub REVOKE) and the protocol message
//     in `messages.upsert`, de-duplicated,
//   • the content is re-sent as a brand-new message (chat mode) or to the owner's DM (dm mode).
const fs = require("fs");
const path = require("path");
const { unwrap, downloadNode } = require("./message");
const { LruCache } = require("./msgcache");
const { wrapCaption, numberOfJid } = require("./helpers");
const registry = require("./registry");

const MAX_MEDIA_BYTES = Number(process.env.ANTIDELETE_MAX_MB || 8) * 1024 * 1024;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const sizeOf = (node) => {
  const fl = node?.fileLength;
  return Number(typeof fl === "object" && fl !== null ? (fl.low ?? fl.toNumber?.() ?? 0) : fl || 0);
};

class AntiDelete {
  constructor(dir) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.cache = new LruCache({
      max: Number(process.env.ANTIDELETE_MAX_ITEMS || 300),
      ttlMs: 6 * 3600 * 1000,
      onEvict: (_id, e) => { if (e.file) fs.promises.unlink(e.file).catch(() => {}); },
    });
    this.seen = new LruCache({ max: 500, ttlMs: 10 * 60 * 1000 }); // dedupe revoke events
    this.cache.clear();
    try { for (const f of fs.readdirSync(dir)) fs.unlinkSync(path.join(dir, f)); } catch {} // stale files from a previous run
  }

  clear() { this.cache.clear(); }

  /** Cache an incoming message (sync part is instant; media downloads in the background). */
  remember(sock, msg) {
    const content = unwrap(msg.message);
    if (!content || !msg.key?.id || msg.key.fromMe) return;
    const text = content.conversation || content.extendedTextMessage?.text || "";
    const entry = {
      key: msg.key,
      sender: msg.key.participant || msg.key.remoteJid,
      pushName: msg.pushName,
      type: "other",
      text,
      caption: "",
      file: null,
      ready: null,
    };
    const mediaKinds = [["imageMessage", "image"], ["videoMessage", "video"], ["audioMessage", "audio"], ["stickerMessage", "sticker"], ["documentMessage", "document"]];
    const hit = mediaKinds.find(([k]) => content[k]);
    if (hit) {
      const [k, kind] = hit;
      const node = content[k];
      Object.assign(entry, { type: kind, caption: node.caption || "", mimetype: node.mimetype, ptt: node.ptt, fileName: node.fileName });
      if (sizeOf(node) && sizeOf(node) > MAX_MEDIA_BYTES) entry.tooBig = true;
      else {
        entry.ready = (async () => {
          const buffer = await downloadNode(sock, msg.key, kind, node);
          const file = path.join(this.dir, `${msg.key.id}.bin`);
          await fs.promises.writeFile(file, buffer);
          entry.file = file;
        })().catch((e) => { entry.failed = e.message; });
      }
    } else if (text) {
      entry.type = "text";
    } else {
      const k = Object.keys(content).find((x) => x.endsWith("Message")) || "message";
      entry.label = k.replace(/Message$/, "");
    }
    this.cache.set(msg.key.id, entry);
  }

  /** A deletion was detected. `session` supplies sock + per-chat settings. */
  async handleRevoke(session, { chatJid, id, deleter }) {
    if (!id || this.seen.has(id)) return;
    this.seen.set(id, true);
    const entry = this.cache.get(id);
    if (!entry) return;
    const mode = session.db.chat(chatJid).antidelete;
    if (!mode) return;
    if (entry.ready) await Promise.race([entry.ready, sleep(8000)]);

    const sock = session.sock;
    const target = mode === "dm" ? registry.ownerJid(sock) : chatJid;
    if (!target) return;

    const author = entry.sender;
    const mentions = [author];
    let header = `🛡️ *Anti-Delete*\n\n@${numberOfJid(author)}${entry.pushName ? ` (${entry.pushName})` : ""} deleted a message`;
    if (deleter && numberOfJid(deleter) !== numberOfJid(author)) { header += ` (removed by @${numberOfJid(deleter)})`; mentions.push(deleter); }
    header += ".";
    if (mode === "dm") {
      const { groupLabel } = require("./viewonce");
      header += `\n*Chat:* ${chatJid.endsWith("@g.us") ? await groupLabel(session, chatJid) : "Private chat"}`;
    }

    try {
      const caption = wrapCaption(entry.caption ? `${header}\n\n${entry.caption}` : header);
      const media = entry.file ? { url: entry.file } : null;
      switch (entry.type) {
        case "text":
          await sock.sendMessage(target, { text: wrapCaption(`${header}\n\n${entry.text}`), mentions });
          break;
        case "image":
        case "video":
          if (!media) throw new Error("media unavailable");
          await sock.sendMessage(target, { [entry.type]: media, caption, mentions, ...(entry.type === "video" ? { mimetype: "video/mp4" } : {}) });
          break;
        case "document":
          if (!media) throw new Error("media unavailable");
          await sock.sendMessage(target, { document: media, mimetype: entry.mimetype || "application/octet-stream", fileName: entry.fileName || "file", caption, mentions });
          break;
        case "audio":
        case "sticker":
          await sock.sendMessage(target, { text: wrapCaption(`${header}\n\n_(${entry.type} below)_`), mentions });
          if (!media) throw new Error("media unavailable");
          if (entry.type === "audio") await sock.sendMessage(target, { audio: media, mimetype: entry.mimetype || "audio/ogg; codecs=opus", ptt: Boolean(entry.ptt) });
          else await sock.sendMessage(target, { sticker: media });
          break;
        default:
          await sock.sendMessage(target, { text: wrapCaption(`${header}\n\n_Type: ${entry.label || entry.type}_`), mentions });
      }
    } catch (err) {
      const why = entry.tooBig ? "it was too large to keep" : "the media could not be recovered";
      await sock.sendMessage(target, { text: wrapCaption(`${header}\n\n_The ${entry.type} was deleted, but ${why}._`), mentions }).catch(() => {});
    } finally {
      this.cache.delete(id);
    }
  }
}

module.exports = { AntiDelete };
