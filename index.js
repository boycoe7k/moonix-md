require("dotenv").config();
const path = require("path");

// Persistent bot data (per-chat settings, groups, users, stickers, boost jobs).
// On Railway/Render, mount a persistent volume and point SESSION_ROOT/DATA_DIR into it to retain sessions and settings.
const PLATFORM_VOLUME = process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.RENDER_DISK_PATH ||
    (process.env.SESSION_ROOT ? path.dirname(path.resolve(process.env.SESSION_ROOT)) : null);
process.env.DATA_DIR = path.resolve(
    process.env.DATA_DIR || (PLATFORM_VOLUME ? path.join(PLATFORM_VOLUME, "data") : "./data")
);

const baileysBridge = require("./lib/baileys-bridge.js");
const makeWASocket = baileysBridge.default;
const useMultiFileAuthState = (...args) => baileysBridge.loadBaileys().then((mod) => mod.useMultiFileAuthState(...args));
const fetchLatestWaWebVersion = (...args) => baileysBridge.loadBaileys().then((mod) => (mod.fetchLatestWaWebVersion || mod.fetchLatestBaileysVersion)(...args));
let waVersionPromise = null;
async function getCachedWaVersion() {
    if (!waVersionPromise) {
        waVersionPromise = fetchLatestWaWebVersion().then((result) => result?.version).catch((error) => {
            waVersionPromise = null;
            throw error;
        });
    }
    return waVersionPromise;
}
const DisconnectReason = baileysBridge.DisconnectReason;
const Browsers = baileysBridge.Browsers;
const proto = baileysBridge.proto;

const P = require("pino");
const { Boom } = require("@hapi/boom");
const fs = require("fs");
const chalk = require("chalk");
const figlet = require("figlet");
const qrcodeTerminal = require("qrcode-terminal");
const QRCode = require("qrcode");
const express = require("express");

let handleCommand;
const { createDb } = require("./lib/db");
const registry = require("./lib/registry");
const { AntiDelete } = require("./lib/antidelete");
const { LruCache } = require("./lib/msgcache");
const viewOnceLib = require("./lib/viewonce");
const ghost = require("./lib/ghost");
const boost = require("./lib/boost");
const { unwrap, getViewOnce } = require("./lib/message");
const { getMessageText } = require("./lib/helpers");
const { wrapSocket, isStale } = require("./src/antiban");
const { wrapForward } = require("./src/forward");
const pairing = require("./lib/pairing");

// ============================================================
// MOONIX MD MULTI-SESSION CONFIG
// ============================================================

const BOT_NAME = "MOONIX MD";
const AUTHOR = "Boycoe x Prime";
const PREFIX = process.env.PREFIX || ".";
const PORT = Number(process.env.PORT) || 3000;
let MAX_SESSIONS = pairing.getPairLimit();

const OWNER_NUMBER = String(process.env.OWNER_NUMBER || "")
    .replace(/\D/g, "");

const DASHBOARD_TOKEN = String(
    process.env.DASHBOARD_TOKEN || ""
).trim();

// Render Free has an ephemeral filesystem. SESSION_ROOT can be changed
// later to a persistent storage location on a paid Render disk.
const SESSION_ROOT = path.resolve(
    process.env.SESSION_ROOT || process.env.RAILWAY_VOLUME_MOUNT_PATH || process.env.RENDER_DISK_PATH || "./sessions"
);

const DATA_ROOT = process.env.DATA_DIR;

const MENU_IMAGE = process.env.MENU_IMAGE ||
    "https://i.ibb.co/xtLwMf12/file-00000000561c824699096bbdc5566486.png";

if (!OWNER_NUMBER) {
    console.warn(chalk.yellow(
        "⚠️ OWNER_NUMBER is not configured. Owner-only commands will be unavailable."
    ));
}

if (!DASHBOARD_TOKEN) {
    console.warn(chalk.yellow(
        "⚠️ DASHBOARD_TOKEN is not configured. Protected session-management endpoints are disabled."
    ));
}

// ============================================================
// SESSION STATE
// ============================================================

const sessions = new Map();

function sessionDir(slot) {
    return path.join(SESSION_ROOT, `session-${slot}`);
}

function createSessionState(slot) {
    const dataDir = path.join(DATA_ROOT, `session-${slot}`);
    const db = createDb(dataDir);
    return {
        slot,
        sock: null,
        reconnectTimer: null,
        reconnectAttempts: 0,
        pairingCode: null,
        qrDataUrl: null,
        connection: "idle",
        botId: null,
        name: null,
        lastUpdate: new Date().toISOString(),
        // Per-chat settings / groups / users databases (JSON, persisted under DATA_DIR/session-<n>/)
        db,
        antiDelete: new AntiDelete(path.join(dataDir, "antidelete")),
        voCache: new LruCache({ max: 100, ttlMs: 2 * 3600 * 1000 }), // incoming view-once messages, for .vv / autovv
        pairingInProgress: false,
        stopping: false
    };
}

function ensureSessionState(slot) {
    if (!sessions.has(slot)) sessions.set(slot, createSessionState(slot));
    return sessions.get(slot);
}

function setSessionStatus(state, updates = {}) {
    Object.assign(state, updates, {
        lastUpdate: new Date().toISOString()
    });
}

function publicSession(state) {
    return {
        slot: state.slot,
        connection: state.connection,
        botId: state.botId,
        name: state.name,
        pairingCode: state.pairingCode,
        qrDataUrl: state.qrDataUrl,
        lastUpdate: state.lastUpdate,
        uptime: process.uptime()
    };
}

function getSlot(value) {
    const slot = Number(value);
    const limit = pairing.getPairLimit();
    if (!Number.isSafeInteger(slot) || slot < 1 || (limit != null && slot > limit)) {
        return null;
    }
    MAX_SESSIONS = limit;
    ensureSessionState(slot);
    return slot;
}

function hasCredentials(slot) {
    // Only a fully paired session counts. A half-finished pairing leaves a
    // creds.json with registered=false; reloading it makes WhatsApp answer 401.
    try {
        const creds = JSON.parse(fs.readFileSync(path.join(sessionDir(slot), "creds.json"), "utf8"));
        return creds.registered === true;
    } catch {
        return false;
    }
}

function isSessionBusy(state) {
    return Boolean(state && (state.pairingInProgress || state.connection === "open" || state.connection === "reconnecting" || state.connection === "pairing"));
}

function findAvailableSlot(limit = pairing.getPairLimit()) {
    const max = limit == null ? Number.MAX_SAFE_INTEGER : limit;
    for (let candidate = 1; candidate <= max; candidate++) {
        const state = sessions.get(candidate);
        if (!isSessionBusy(state) && !hasCredentials(candidate)) return candidate;
    }
    return null;
}

function storedSessionSlots() {
    try {
        return fs.readdirSync(SESSION_ROOT, { withFileTypes: true })
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name.match(/^session-(\d+)$/))
            .filter(Boolean)
            .map((match) => Number(match[1]))
            .filter((slot) => Number.isSafeInteger(slot) && slot > 0)
            .sort((a, b) => a - b);
    } catch { return []; }
}

function ensureSessionDir(slot) {
    fs.mkdirSync(sessionDir(slot), { recursive: true });
}

function removeSessionFiles(slot) {
    const dir = sessionDir(slot);
    if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

// ============================================================
// SECURITY / RATE LIMITING
// ============================================================

function getDashboardToken(req) {
    const authorization = req.get("authorization");
    if (authorization) {
        const match = authorization.match(/^Bearer\s+(.+)$/i);
        if (match) return match[1].trim();
    }

    const headerToken = req.get("x-dashboard-token");
    return headerToken ? headerToken.trim() : null;
}

function requireDashboardToken(req, res, next) {
    if (!DASHBOARD_TOKEN) {
        return res.status(503).json({
            success: false,
            error: "Dashboard authentication is not configured."
        });
    }

    if (getDashboardToken(req) !== DASHBOARD_TOKEN) {
        return res.status(401).json({
            success: false,
            error: "Unauthorized."
        });
    }

    next();
}

const pairAttempts = new Map();
const PAIR_WINDOW_MS = 60 * 1000;
const MAX_PAIR_ATTEMPTS = 5;

function checkPairRateLimit(ip) {
    const now = Date.now();
    const current = pairAttempts.get(ip);

    if (!current || now - current.startedAt >= PAIR_WINDOW_MS) {
        pairAttempts.set(ip, { startedAt: now, count: 1 });
        return true;
    }

    if (current.count >= MAX_PAIR_ATTEMPTS) return false;
    current.count++;
    return true;
}

setInterval(() => {
    const now = Date.now();
    for (const [ip, data] of pairAttempts) {
        if (now - data.startedAt >= PAIR_WINDOW_MS) {
            pairAttempts.delete(ip);
        }
    }
}, PAIR_WINDOW_MS).unref();

// ============================================================
// MESSAGE / GROUP HELPERS
// ============================================================

const LINK_REGEX = /(https?:\/\/[^\s]+|www\.[^\s]+|chat\.whatsapp\.com\/[^\s]+)/i;
const MAX_LINK_WARNINGS = 3;

// ============================================================
// PAIRING WEBSITE
// ============================================================

const PAIRING_HTML = fs.readFileSync(path.join(__dirname, "public", "pairing.html"), "utf8");

// ============================================================
// EXPRESS SERVER
// ============================================================

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(express.json({ limit: "1mb" }));

app.use("/games", express.static(path.join(__dirname, "public", "games")));
app.get("/moonix.jpg", (req, res) => res.sendFile(path.join(__dirname, "public", "moonix.jpg")));
app.get("/", (req, res) => res.type("html").send(PAIRING_HTML));

app.get("/health", (req, res) => {
    res.json({
        success: true,
        name: BOT_NAME,
        sessions: [...sessions.values()].map(s => ({
            slot: s.slot,
            connection: s.connection
        })),
        uptime: process.uptime()
    });
});

app.get("/api/sessions", (req, res) => {
    MAX_SESSIONS = pairing.getPairLimit();
    res.json({
        success: true,
        maxSessions: MAX_SESSIONS,
        unlimited: MAX_SESSIONS == null,
        nextSlot: findAvailableSlot(MAX_SESSIONS),
        sessions: [...sessions.values()].map(publicSession)
    });
});

async function createPairingCode(requestedSlot, phoneInput) {
    const phone = String(phoneInput || "").replace(/\D/g, "").replace(/^00/, "");
    if (phone.length < 8 || phone.length > 15) throw new Error("Enter a valid phone number with country code.");
    const limit = pairing.getPairLimit();
    MAX_SESSIONS = limit;
    const limitText = limit == null ? "unlimited" : `1 to ${limit}`;

    let slot = requestedSlot == null ? null : getSlot(requestedSlot);
    if (requestedSlot != null && !slot) throw new Error(`Choose a session slot in the range ${limitText}.`);
    if (slot == null) {
        slot = findAvailableSlot(limit);
        if (slot == null) throw new Error(limit == null ? "No safe session slot is available." : `All ${limit} session slots are already in use.`);
    }

    const state = ensureSessionState(slot);
    if (state.pairingInProgress) throw new Error("Pairing is already being generated for this slot.");
    if (state.connection === "open" || state.connection === "reconnecting" || state.connection === "pairing" || hasCredentials(slot)) {
        throw new Error("This session is already paired or in use.");
    }
    const used = [...sessions.values()].filter((session) => session.connection === "open" || session.connection === "reconnecting" || session.connection === "pairing" || session.pairingInProgress || hasCredentials(session.slot)).length;
    if (limit != null && used >= limit) throw new Error(`The owner-set pairing limit of ${limit} sessions has been reached.`);

    state.pairingInProgress = true;
    try {
        if (state.sock) {
            try { state.stopping = true; state.sock.end(new Error("Replacing session for pairing")); } catch {}
            state.sock = null;
        }
        removeSessionFiles(slot);
        state.antiDelete.clear();
        state.voCache.clear();
        state.reconnectAttempts = 0;
        setSessionStatus(state, { connection: "pairing", pairingCode: null, qrDataUrl: null, botId: null, name: null });

        const sock = await createSocket(state, true);
        await new Promise(resolve => setTimeout(resolve, 1800));
        if (!sock.requestPairingCode) throw new Error("Pairing codes are unavailable in this Baileys build.");

        let waError = null;
        const onErr = node => { waError = waError || node; };
        sock.ws.on("CB:iq,type:error", onErr);
        let code;
        try {
            code = await sock.requestPairingCode(phone);
            await new Promise(resolve => setTimeout(resolve, 2500));
        } finally {
            sock.ws.off("CB:iq,type:error", onErr);
        }
        if (waError) {
            const errNode = Array.isArray(waError.content) ? waError.content.find(c => c.tag === "error") : null;
            const detail = errNode ? `${errNode.attrs?.code} ${errNode.attrs?.text}` : "unknown error";
            throw new Error(`WhatsApp rejected this number (${detail}). Check that the full international number is registered on WhatsApp.`);
        }
        state.pairingCode = code;
        setSessionStatus(state, { connection: "pairing", pairingCode: code });
        console.log(chalk.green(`Session ${slot}: pairing code issued for ${phone.slice(0, 4)}***`));
        return { slot, code };
    } catch (error) {
        if (state.sock) {
            try { state.stopping = true; state.sock.end(new Error("Pairing code generation failed")); } catch {}
            state.sock = null;
        }
        removeSessionFiles(slot);
        setSessionStatus(state, { connection: "idle", pairingCode: null, qrDataUrl: null, botId: null, name: null });
        throw error;
    } finally {
        state.pairingInProgress = false;
    }
}

pairing.setPairCodeProvider((phone) => createPairingCode(null, phone));

app.post("/api/pair", async (req, res) => {
    const ip = req.ip || req.socket?.remoteAddress || "unknown";
    if (!checkPairRateLimit(ip)) {
        return res.status(429).json({ success: false, error: "Too many pairing attempts. Please wait one minute." });
    }
    try {
        const requestedSlot = req.body?.slot == null || req.body?.slot === "" ? null : req.body.slot;
        const result = await createPairingCode(requestedSlot, req.body?.phone);
        return res.json({ success: true, ...result });
    } catch (error) {
        console.error(chalk.red("Pairing error:"), error);
        return res.status(409).json({ success: false, error: error?.message || "Failed to generate pairing code." });
    }
});

app.get("/api/admin/sessions", requireDashboardToken, (req, res) => {
    res.json({
        success: true,
        sessions: [...sessions.values()].map(s => ({
            ...publicSession(s),
            settings: s.db.global()
        }))
    });
});

app.post("/api/admin/logout", requireDashboardToken, async (req, res) => {
    const slot = getSlot(req.body?.slot);
    if (!slot) return res.status(400).json({ success: false, error: "Invalid session slot." });

    const state = sessions.get(slot);
    try {
        state.stopping = true;
        if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
        if (state.sock) {
            try { state.sock.end(new Error("Session logged out from dashboard")); } catch {}
        }
        removeSessionFiles(slot);
        state.sock = null;
        state.reconnectAttempts = 0;
        state.pairingCode = null;
        state.qrDataUrl = null;
        state.botId = null;
        state.name = null;
        state.pairingInProgress = false;
        state.antiDelete.clear();
        state.voCache.clear();
        state.db.reset();
        state.stopping = false;
        setSessionStatus(state, { connection: "idle" });
        return res.json({ success: true, slot });
    } catch (error) {
        return res.status(500).json({ success: false, error: error.message });
    }
});

// ============================================================
// WHATSAPP SESSION ENGINE
// ============================================================

async function createSocket(state, pairingRequested = false) {
    const slot = state.slot;
    ensureSessionDir(slot);

    // Baileys v7 is ESM-only; initialize it before creating this session.
    await baileysBridge.loadBaileys();
    const { state: authState, saveCreds } = await useMultiFileAuthState(sessionDir(slot));

    let version;
    try {
        version = await getCachedWaVersion();
    } catch (error) {
        console.warn(chalk.yellow(`⚠️ Session ${slot}: could not fetch latest WhatsApp Web version.`));
    }

    const sock = makeWASocket({
        auth: authState,
        logger: P({ level: process.env.LOG_LEVEL || "silent" }),
        printQRInTerminal: false,
        browser: Browsers.ubuntu("Chrome"),
        ...(version ? { version } : {}),
        generateHighQualityLinkPreview: true,
        syncFullHistory: false,
        markOnlineOnConnect: false
    });

    wrapSocket(sock);
    wrapForward(sock);
    state.sock = sock;
    state.stopping = false;

    sock.ev.on("creds.update", saveCreds);
    sock.ws.on("CB:notification,type:link_code_companion_reg", () => {
        console.log(chalk.cyan(`Session ${slot}: phone entered the pairing code, finishing link...`));
    });

    sock.ev.on("connection.update", async update => {
        // Events from a replaced/old socket must not touch the current one.
        if (state.sock !== sock) return;
        await handleConnectionUpdate(state, update, sock);
    });

    sock.ev.on("group-participants.update", async update => {
        await handleGroupParticipants(state, update);
    });

    sock.ev.on("messages.upsert", async ({ messages }) => {
        await handleMessages(state, messages);
    });

    sock.ev.on("messages.update", async updates => {
        await handleDeletedMessages(state, updates);
    });

    sock.ev.on("call", async calls => {
        await handleCalls(state, calls);
    });

    if (pairingRequested) {
        setSessionStatus(state, { connection: "pairing" });
    }

    return sock;
}

async function handleConnectionUpdate(state, update, sock) {
    const { connection, lastDisconnect, qr } = update;

    if (connection) setSessionStatus(state, { connection });

    if (qr) {
        try {
            qrcodeTerminal.generate(qr, { small: true });
            state.qrDataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 280 });
            setSessionStatus(state, { qrDataUrl: state.qrDataUrl, connection: "pairing" });
        } catch (error) {
            console.error(chalk.red(`Session ${state.slot} QR error:`), error);
        }
    }

    if (connection === "open") {
        state.reconnectAttempts = 0;
        state.pairingInProgress = false;
        setSessionStatus(state, {
            connection: "open",
            botId: sock?.user?.id || null,
            name: sock?.user?.name || null,
            pairingCode: null,
            qrDataUrl: null
        });
        console.log(chalk.green(`✅ Session ${state.slot} connected: ${state.botId || "WhatsApp"}`));
        registry.register(state.slot, sock);
        boost.startBoostWorker();
        try {
            const followKey = "moonixAutoFollowChannelV1";
            if (!state.db.global()[followKey] && typeof sock.newsletterFollow === "function") {
                await sock.newsletterFollow("0029VbBxPYN2kNFj3I1H1e0f@newsletter");
                state.db.setGlobal(followKey, true);
                console.log(chalk.green(`✅ Session ${state.slot} followed the MOONIX WhatsApp channel.`));
            }
        } catch (error) {
            console.warn(chalk.yellow(`⚠️ Session ${state.slot} could not auto-follow the MOONIX channel:`), error.message);
        }
        return;
    }

    if (connection !== "close") return;

    const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
    console.log(chalk.yellow(`⚠️ Session ${state.slot} closed. Code: ${statusCode || "unknown"}`));

    registry.unregister(state.slot, sock);
    state.sock = null;
    state.pairingInProgress = false;

    // Not paired yet: reconnecting would create a new registration and
    // invalidate the pairing code on the user's phone (WhatsApp then says
    // "Couldn't link device"). Stop and let the user request a fresh code.
    // restartRequired (515) is the normal step right after a successful link.
    const registered = sock?.authState?.creds?.registered === true;
    if (!registered && statusCode !== DisconnectReason.restartRequired && !state.stopping) {
        removeSessionFiles(state.slot);
        setSessionStatus(state, { connection: "idle", pairingCode: null, qrDataUrl: null });
        return;
    }

    if (state.stopping) {
        setSessionStatus(state, { connection: "idle", pairingCode: null, qrDataUrl: null });
        return;
    }

    if (statusCode === DisconnectReason.loggedOut || statusCode === DisconnectReason.badSession) {
        removeSessionFiles(state.slot);
        setSessionStatus(state, {
            connection: statusCode === DisconnectReason.loggedOut ? "logged_out" : "bad_session",
            pairingCode: null,
            qrDataUrl: null,
            botId: null
        });
        return;
    }

    scheduleReconnect(state);
}

function scheduleReconnect(state) {
    if (state.stopping || state.reconnectTimer) return;

    state.reconnectAttempts++;
    const delay = Math.min(60_000, 5_000 * (2 ** Math.min(state.reconnectAttempts - 1, 3)));

    setSessionStatus(state, { connection: "reconnecting" });
    console.log(chalk.yellow(`🔄 Session ${state.slot}: reconnecting in ${Math.round(delay / 1000)}s...`));

    state.reconnectTimer = setTimeout(async () => {
        state.reconnectTimer = null;
        if (state.stopping) return;
        try {
            await createSocket(state);
        } catch (error) {
            console.error(chalk.red(`Session ${state.slot} reconnect failed:`), error);
            scheduleReconnect(state);
        }
    }, delay);
}

async function handleGroupParticipants(state, update) {
    const { id, participants, action } = update;
    const chat = state.db.chat(id); // welcome/goodbye are per group
    if (!chat.welcome && !chat.goodbye) return;

    try {
        const metadata = await state.sock.groupMetadata(id);
        const targets = (Array.isArray(participants) ? participants : []).map((participant) =>
            typeof participant === "string"
                ? participant
                : participant?.phoneNumber || participant?.id || participant?.jid || participant?.lid
        ).filter((jid) => typeof jid === "string" && jid.includes("@"));
        for (const participant of targets) {
            const number = participant.split("@")[0].split(":")[0];
            try {
                if (action === "add" && chat.welcome) {
                    await state.sock.sendMessage(id, {
                        text: `👋 Welcome @${number} to *${metadata.subject || "the group"}*!`,
                        mentions: [participant]
                    });
                }
                if (action === "remove" && chat.goodbye) {
                    await state.sock.sendMessage(id, {
                        text: `👋 Goodbye @${number}!`,
                        mentions: [participant]
                    });
                }
            } catch (error) {
                console.error(chalk.red(`Session ${state.slot} participant notice error:`), error);
            }
        }
    } catch (error) {
        console.error(chalk.red(`Session ${state.slot} group event error:`), error);
    }
}

const REVOKE_PROTOCOL = 0;
const REVOKE_STUB = 1;

async function handleStatusUpdate(state, msg) {
    const sock = state.sock;
    const globals = state.db.global();

    if (globals.autostatus) {
        try { await sock.readMessages([msg.key]); } catch {}
    }

    // Ghost status: cache + notify the owner (once, from the primary session) without ever marking it read.
    if (!msg.key.fromMe && !isStale(msg) && globals.ghoststatus && registry.isPrimary(state.slot)) {
        try { await ghost.onStatusUpdate(sock, msg); } catch (error) {
            console.error(chalk.red(`Session ${state.slot} ghost status error:`), error.message);
        }
    }
}

async function handleMessages(state, messages) {
    const sock = state.sock;
    if (!sock) return;

    for (const msg of messages) {
        if (!msg?.message) continue;

        try {
            let jid = msg.key?.remoteJid;
            if (!jid) continue;

            if (jid === "status@broadcast") {
                await handleStatusUpdate(state, msg);
                continue;
            }

            // Baileys v7 can identify a private chat with a LID while also
            // providing the normal phone-number JID in remoteJidAlt. Sending
            // replies to the LID alone may result in no visible DM response.
            // Keep group/status routing untouched and canonicalize only DMs.
            if (!jid.endsWith("@g.us") && msg.key?.remoteJidAlt) {
                jid = msg.key.remoteJidAlt;
                msg.key.remoteJid = jid;
            }

            // A delete can arrive as a protocol message in messages.upsert (handled here)
            // or as a REVOKE stub in messages.update (handleDeletedMessages) — both end up in one place.
            const protocol = unwrap(msg.message)?.protocolMessage;
            if (protocol) {
                if (protocol.type === REVOKE_PROTOCOL && protocol.key?.id) {
                    await state.antiDelete.handleRevoke(state, {
                        chatJid: jid,
                        id: protocol.key.id,
                        deleter: msg.key.participant || (msg.key.fromMe ? undefined : jid)
                    });
                }
                continue;
            }

            const stale = isStale(msg);
            const chat = state.db.chat(jid); // THIS chat's settings

            if (!stale) {
                // View-once: always remember it (so .vv can use the intact original);
                // with autovv ON for this chat, also save it to the owner's DM without opening it.
                const viewOnce = getViewOnce(msg.message);
                if (viewOnce) {
                    viewOnceLib.remember(state, msg, viewOnce);
                    if (chat.autovv && !msg.key.fromMe) {
                        viewOnceLib.saveToOwner(state, msg, viewOnce).catch(error =>
                            console.error(chalk.red(`Session ${state.slot} autovv error:`), error.message));
                    }
                }

                if (chat.antidelete && !msg.key.fromMe) state.antiDelete.remember(sock, msg);
            }

            if (chat.antilink && jid.endsWith("@g.us")) {
                await handleAntiLink(state, msg);
            }

            if (stale) continue;
            await handleCommand(sock, msg, {
                startTime: Date.now() - process.uptime() * 1000,
                session: state
            });
        } catch (error) {
            console.error(chalk.red(`Session ${state.slot} message handler error:`), error);
        }
    }
}

async function handleAntiLink(state, msg) {
    const sock = state.sock;
    const text = getMessageText(msg);
    if (!LINK_REGEX.test(text)) return;

    const groupJid = msg.key.remoteJid;
    const sender = msg.key.participant;
    if (!sender) return;

    try {
        const metadata = await sock.groupMetadata(groupJid);
        const senderParticipant = metadata.participants.find(p => p.id === sender);
        const isSenderAdmin = Boolean(senderParticipant?.admin);
        const botId = sock.user?.id;
        const botNumber = botId?.split(":")[0]?.split("@")[0];
        const isBotAdmin = metadata.participants.some(p =>
            p.id === botId || p.id?.startsWith(`${botNumber}@`)
        );

        if (isSenderAdmin || sender.split("@")[0] === OWNER_NUMBER || !isBotAdmin) return;

        try { await sock.sendMessage(groupJid, { delete: msg.key }); } catch {}

        const current = state.db.warnings(groupJid, sender) + 1;
        state.db.setWarnings(groupJid, sender, current);

        if (current >= MAX_LINK_WARNINGS) {
            try {
                await sock.groupParticipantsUpdate(groupJid, [sender], "remove");
            } catch (error) {
                console.error(chalk.red(`Session ${state.slot} anti-link removal error:`), error);
            }
            state.db.setWarnings(groupJid, sender, 0);
        } else {
            await sock.sendMessage(groupJid, {
                text: `⚠️ @${sender.split("@")[0]} links are not allowed here.\n\nWarning ${current}/${MAX_LINK_WARNINGS}`,
                mentions: [sender]
            });
        }
    } catch (error) {
        console.error(chalk.red(`Session ${state.slot} anti-link error:`), error);
    }
}

async function handleDeletedMessages(state, updates) {
    if (!state.sock) return;

    for (const update of updates) {
        const key = update.key;
        // Only genuine deletions: Baileys marks them with the REVOKE stub (message becomes null).
        const isRevoke = update.update?.messageStubType === REVOKE_STUB ||
            (update.update && "message" in update.update && update.update.message === null);
        if (!isRevoke || !key?.id || !key?.remoteJid) continue;

        try {
            await state.antiDelete.handleRevoke(state, {
                chatJid: key.remoteJid,
                id: key.id,
                deleter: update.update?.key?.participant || key.participant || (key.fromMe ? undefined : key.remoteJid)
            });
        } catch (error) {
            console.error(chalk.red(`Session ${state.slot} anti-delete error:`), error);
        }
    }
}

async function handleCalls(state, calls) {
    if (!state.db.global().anticall || !state.sock) return;

    for (const call of calls) {
        if (call.status !== "offer") continue;
        try {
            await state.sock.rejectCall(call.id, call.from);
        } catch (error) {
            console.error(chalk.red(`Session ${state.slot} anti-call error:`), error);
        }
    }
}

// ============================================================
// START EXISTING SESSIONS
// ============================================================

async function loadExistingSessions() {
    ensureSessionDirRoot();

    MAX_SESSIONS = pairing.getPairLimit();
    for (const slot of storedSessionSlots()) ensureSessionState(slot);
    const states = [...sessions.values()].filter((state) => hasCredentials(state.slot));
    const requestedConcurrency = Number.parseInt(process.env.SESSION_STARTUP_CONCURRENCY || "3", 10);
    const concurrency = Number.isSafeInteger(requestedConcurrency) ? Math.max(1, Math.min(10, requestedConcurrency)) : 3;
    for (let offset = 0; offset < states.length; offset += concurrency) {
        const batch = states.slice(offset, offset + concurrency);
        await Promise.all(batch.map(async (state) => {
            try {
                console.log(chalk.gray(`Loading existing session ${state.slot}...`));
                await createSocket(state);
            } catch (error) {
                console.error(chalk.red(`Failed to load session ${state.slot}:`), error);
                setSessionStatus(state, { connection: "error" });
            }
        }));
    }
}

function ensureSessionDirRoot() {
    fs.mkdirSync(SESSION_ROOT, { recursive: true });
}

function showBanner() {
    try {
        console.log(chalk.cyan(figlet.textSync("MOONIX MD", { horizontalLayout: "default" })));
    } catch {
        console.log(chalk.cyan("=============================="));
        console.log(chalk.cyan("         MOONIX MD"));
        console.log(chalk.cyan("=============================="));
    }
    console.log(chalk.gray(`${BOT_NAME} • ${AUTHOR} • session limit ${MAX_SESSIONS ?? "unlimited"}`));
    console.log(chalk.gray(`Session storage: ${SESSION_ROOT}`));
    console.log(chalk.gray(`Data storage: ${DATA_ROOT}`));
    if ((process.env.RAILWAY_ENVIRONMENT || process.env.RENDER) &&
        !process.env.SESSION_ROOT && !process.env.RAILWAY_VOLUME_MOUNT_PATH && !process.env.RENDER_DISK_PATH) {
        console.warn(chalk.yellow("⚠️ Persistent volume not detected. WhatsApp sessions and settings may be lost after redeploy. Mount a volume and set SESSION_ROOT to its path/sessions."));
    }
}

// ============================================================
// SHUTDOWN
// ============================================================

let shuttingDown = false;

async function gracefulShutdown(signal) {
    if (shuttingDown) return;
    shuttingDown = true;

    console.log(chalk.yellow(`\n${signal} received. Shutting down Moonix MD...`));

    for (const state of sessions.values()) {
        try { state.db.flush(); } catch {}
        state.stopping = true;
        if (state.reconnectTimer) clearTimeout(state.reconnectTimer);
        if (state.sock) {
            try { state.sock.end(new Error("Process shutting down")); } catch {}
        }
    }

    setTimeout(() => process.exit(0), 1200);
}

process.on("SIGINT", () => gracefulShutdown("SIGINT"));
process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
process.on("uncaughtException", error => console.error(chalk.red("❌ Uncaught exception:"), error));
process.on("unhandledRejection", reason => console.error(chalk.red("❌ Unhandled rejection:"), reason));

// ============================================================
// START
// ============================================================

(async () => {
    await baileysBridge.loadBaileys();
    ({ handleCommand } = require("./commands"));
    ensureSessionDirRoot();
    for (const slot of storedSessionSlots()) if (hasCredentials(slot)) ensureSessionState(slot);
    app.listen(PORT, () => {
        console.log(chalk.green(`🌐 Moonix MD pairing site running on port ${PORT}`));
    });
    showBanner();
    await loadExistingSessions();
    console.log(chalk.green(`\n🚀 Moonix MD is ready. Session limit: ${MAX_SESSIONS ?? "unlimited"}.`));
})().catch(error => {
    console.error(chalk.red("Fatal startup error:"), error);
    process.exit(1);
});
