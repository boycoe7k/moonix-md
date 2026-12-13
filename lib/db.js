// lib/db.js — tiny persistent JSON databases (no extra dependencies).
//
// Three stores per WhatsApp session slot, saved under  <DATA_DIR>/session-<n>/ :
//   settings.json  { "_global": {...bot-wide}, "<chatJid>": {...overrides for THAT chat only} }
//   groups.json    { "<groupJid>": { subject, updatedAt, warnings: { "<userJid>": n } } }
//   users.json     { "<userJid>":  { name, firstSeen, lastSeen, commands } }
//
// Per-chat settings are sparse: only values a chat changed are stored, everything
// else falls back to CHAT_DEFAULTS. Turning a setting on in Group A therefore never
// touches Group B or any DM.
const fs = require("fs");
const path = require("path");

// Settings that belong to a single chat (group or DM).
const CHAT_DEFAULTS = Object.freeze({
  autoreact: false,
  autoread: false,
  bluetik: false,
  antibadword: false,
  antilink: false,
  antidelete: false, // false | "chat" (resend in the same chat) | "dm" (send to owner DM)
  welcome: false,
  goodbye: false,
  autovv: false, // auto-save view-once media to the owner's DM
});

// Settings that are not tied to a chat (status feed, incoming calls) — bot-wide per session.
const GLOBAL_DEFAULTS = Object.freeze({
  autostatus: true,
  anticall: false,
  ghoststatus: true,
  ai: false,
  moonixai: false,
});

class JsonStore {
  constructor(file) {
    this.file = file;
    this.timer = null;
    this.data = this._load();
  }

  _load() {
    try {
      const raw = fs.readFileSync(this.file, "utf8");
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (err) {
      if (err.code !== "ENOENT") {
        // Corrupt file: keep a copy for inspection and start clean instead of crashing the bot.
        try { fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`); } catch {}
        console.error(`[db] ${path.basename(this.file)} was unreadable and has been set aside:`, err.message);
      }
      return {};
    }
  }

  get(key) { return this.data[key]; }
  keys() { return Object.keys(this.data); }

  set(key, value) {
    this.data[key] = value;
    this._queue();
    return value;
  }

  update(key, fn) {
    const current = this.data[key] && typeof this.data[key] === "object" ? this.data[key] : {};
    const next = fn(current) || current;
    this.data[key] = next;
    this._queue();
    return next;
  }

  delete(key) {
    delete this.data[key];
    this._queue();
  }

  clear() {
    this.data = {};
    this._queue();
  }

  _queue() {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.flush(); }, 400);
    this.timer.unref?.();
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, this.file); // atomic: never leaves a half-written file
    } catch (err) {
      console.error(`[db] failed to save ${path.basename(this.file)}:`, err.message);
    }
  }
}

function createDb(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const settings = new JsonStore(path.join(dir, "settings.json"));
  const groups = new JsonStore(path.join(dir, "groups.json"));
  const users = new JsonStore(path.join(dir, "users.json"));

  const db = {
    dir,
    settings,
    groups,
    users,

    /** Effective settings for one chat: defaults + whatever THIS chat overrode. */
    chat(jid) {
      return { ...CHAT_DEFAULTS, ...(settings.get(jid) || {}) };
    },
    setChat(jid, key, value) {
      settings.update(jid, (cur) => ({ ...cur, [key]: value }));
      return db.chat(jid);
    },

    /** Bot-wide settings (autostatus, anticall, ghoststatus). */
    global() {
      return { ...GLOBAL_DEFAULTS, ...(settings.get("_global") || {}) };
    },
    setGlobal(key, value) {
      settings.update("_global", (cur) => ({ ...cur, [key]: value }));
      return db.global();
    },

    // ── groups ──
    group(jid) { return groups.get(jid) || {}; },
    touchGroup(jid, patch) {
      return groups.update(jid, (cur) => ({ ...cur, ...patch, updatedAt: Date.now() }));
    },
    warnings(jid, user) { return Number(groups.get(jid)?.warnings?.[user] || 0); },
    setWarnings(jid, user, count) {
      groups.update(jid, (cur) => {
        const warnings = { ...(cur.warnings || {}) };
        if (count > 0) warnings[user] = count; else delete warnings[user];
        return { ...cur, warnings };
      });
    },

    // ── users ──
    touchUser(jid, { name, command } = {}) {
      const now = Date.now();
      users.update(jid, (cur) => ({
        name: name || cur.name || "",
        firstSeen: cur.firstSeen || now,
        lastSeen: now,
        commands: (cur.commands || 0) + (command ? 1 : 0),
      }));
    },

    flush() { settings.flush(); groups.flush(); users.flush(); },
    reset() { settings.clear(); groups.clear(); users.clear(); db.flush(); },
  };
  return db;
}

module.exports = { createDb, CHAT_DEFAULTS, GLOBAL_DEFAULTS };
