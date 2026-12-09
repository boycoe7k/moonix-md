const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const LANGUAGES = new Set(["en", "zh", "ja", "sn", "fr", "es", "pt", "de", "it", "hi", "ar", "sw", "nd", "zu", "ko", "tr"]);
const DEFAULT_SETTINGS = { timezone: "UTC", language: "en", prefix: ".", avatarId: "sprout", theme: "light", disabledCommands: [] };
const AVATARS = new Set(["sprout", "orb", "mecha", "ghost", "pixel"]);
const THEMES = new Set(["dark", "light", "system"]);
const ACCOUNT_COOKIE = "moonix_portal";
const ADMIN_COOKIE = "moonix_admin";
const TOKEN_TTL = 30 * 24 * 60 * 60 * 1000;
const ADMIN_TTL = 8 * 60 * 60 * 1000;
const scrypt = (password, salt) => crypto.scryptSync(password, salt, 64);

function createPortalRouter(express, { dataRoot, sessions, createPairingCode, registry, defaultPrefix, checkPairRateLimit, hasCredentials, adminOps = {} }) {
  const dir = path.join(dataRoot, "portal");
  const accountsFile = path.join(dir, "accounts.json");
  const secretFile = path.join(dir, "session-secret");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let secret;
  if (process.env.PORTAL_SESSION_SECRET) secret = Buffer.from(process.env.PORTAL_SESSION_SECRET);
  else {
    try { secret = fs.readFileSync(secretFile); }
    catch {
      secret = crypto.randomBytes(48);
      const fd = fs.openSync(secretFile, "wx", 0o600);
      try { fs.writeFileSync(fd, secret); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    }
    try { fs.chmodSync(secretFile, 0o600); } catch {}
  }
  let data;
  try { data = JSON.parse(fs.readFileSync(accountsFile, "utf8")); }
  catch { data = { accounts: {}, logins: {} }; }
  if (!data.accounts || !data.logins) data = { accounts: {}, logins: {} };
  const adminLogins = new Map();
  const attempts = new Map();
  const pairingTasks = new Set();
  const persist = () => {
    const tmp = `${accountsFile}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
    const fd = fs.openSync(tmp, "wx", 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, accountsFile);
    try { fs.chmodSync(accountsFile, 0o600); } catch {}
  };
  const router = express.Router();
  const sendError = (res, status, error) => res.status(status).json({ success: false, error });
  const normalizePhone = value => typeof value === "string" ? value.replace(/\D/g, "").replace(/^00/, "") : "";
  const validPhone = value => /^\d{8,15}$/.test(value);
  const validatePassword = p => typeof p === "string" && p.length >= 8 && p.length <= 1024;
  function hitLimit(key, max, windowMs) {
    const now = Date.now(), state = attempts.get(key);
    if (!state || state.until <= now) { attempts.set(key, { count: 1, until: now + windowMs }); return true; }
    if (state.count >= max) return false;
    state.count++;
    return true;
  }
  function cookieValue(req, name) {
    const found = String(req.headers.cookie || "").split(";").map(v => v.trim()).find(v => v.startsWith(`${name}=`));
    if (!found) return null;
    try { return decodeURIComponent(found.slice(name.length + 1)); } catch { return null; }
  }
  function setCookie(res, name, token, maxAge, sameSite = "Lax") {
    const attrs = [`${name}=${encodeURIComponent(token)}`, "Path=/", "HttpOnly", `SameSite=${sameSite}`, `Max-Age=${maxAge}`];
    if (process.env.NODE_ENV === "production") attrs.push("Secure");
    res.append("Set-Cookie", attrs.join("; "));
  }
  function clearCookie(res, name, sameSite = "Lax") {
    const attrs = [`${name}=`, "Path=/", "HttpOnly", `SameSite=${sameSite}`, "Max-Age=0"];
    if (process.env.NODE_ENV === "production") attrs.push("Secure");
    res.append("Set-Cookie", attrs.join("; "));
  }
  function sign(id, purpose) { return crypto.createHmac("sha256", secret).update(`${purpose}:${id}`).digest("base64url"); }
  function tokenFor(id, purpose) { return `${id}.${sign(id, purpose)}`; }
  function verifyToken(token, purpose) {
    const dot = token?.lastIndexOf(".");
    if (!token || dot < 1) return null;
    const id = token.slice(0, dot), supplied = Buffer.from(token.slice(dot + 1)), expected = Buffer.from(sign(id, purpose));
    return supplied.length === expected.length && crypto.timingSafeEqual(supplied, expected) ? id : null;
  }
  function authenticated(req, res, next) {
    const id = verifyToken(cookieValue(req, ACCOUNT_COOKIE), "account");
    const login = id && data.logins[id];
    const account = login && data.accounts[login.phone];
    if (!login || !account || login.expires <= Date.now()) {
      if (login) { delete data.logins[id]; persist(); }
      clearCookie(res, ACCOUNT_COOKIE);
      return sendError(res, 401, "Authentication required.");
    }
    req.portal = { id, account };
    next();
  }
  function adminAuthenticated(req, res, next) {
    const id = verifyToken(cookieValue(req, ADMIN_COOKIE), "admin");
    const login = id && adminLogins.get(id);
    if (!login || login.expires <= Date.now()) {
      if (id) adminLogins.delete(id);
      clearCookie(res, ADMIN_COOKIE, "Strict");
      return sendError(res, 401, "Admin authentication required.");
    }
    req.portalAdmin = { id };
    next();
  }
  function updateState(account) {
    if (account.slot == null) return null;
    const state = sessions.get(Number(account.slot));
    if (state) state.portalSettings = settingsView(account);
    return state || null;
  }
  function settingsView(account) {
    const settings = { ...DEFAULT_SETTINGS, ...(account.settings || {}) };
    settings.disabledCommands = [...(settings.disabledCommands || [])];
    return settings;
  }
  function accountView(account) { return { phone: account.phone, slot: account.slot ?? null, settings: settingsView(account) }; }
  function issueLogin(res, account) {
    const id = crypto.randomBytes(32).toString("base64url");
    data.logins[id] = { phone: account.phone, expires: Date.now() + TOKEN_TTL };
    persist(); setCookie(res, ACCOUNT_COOKIE, tokenFor(id, "account"), Math.floor(TOKEN_TTL / 1000));
  }
  function adminConfigured() {
    return Boolean(process.env.MOONIX_ADMIN_EMAIL?.trim() && normalizePhone(process.env.MOONIX_ADMIN_NUMBER) && process.env.MOONIX_ADMIN_PASSWORD);
  }
  function constantTimeEqual(a, b) {
    const left = crypto.createHash("sha256").update(String(a)).digest();
    const right = crypto.createHash("sha256").update(String(b)).digest();
    return crypto.timingSafeEqual(left, right);
  }

  router.post("/register", (req, res) => {
    if (!hitLimit(`auth:${req.ip}`, 12, 10 * 60 * 1000)) return sendError(res, 429, "Too many attempts. Try again later.");
    const phone = normalizePhone(req.body?.phone);
    if (!validPhone(phone)) return sendError(res, 400, "Enter a valid phone number with country code.");
    if (data.accounts[phone]) return sendError(res, 409, "An account for this phone number already exists.");
    const generated = req.body?.password == null || req.body.password === "";
    const password = generated ? crypto.randomBytes(18).toString("base64url") : req.body.password;
    if (!validatePassword(password)) return sendError(res, 400, "Password must be at least 8 characters.");
    const settings = { ...DEFAULT_SETTINGS, prefix: defaultPrefix || "." };
    const incoming = req.body || {};
    for (const key of ["timezone", "language", "prefix", "avatarId", "theme"]) if (incoming[key] !== undefined) settings[key] = incoming[key];
    const error = validateSettings(settings, ["timezone", "language", "prefix", "avatarId", "theme"]);
    if (error) return sendError(res, 400, error);
    const salt = crypto.randomBytes(16).toString("hex");
    const account = { phone, slot: null, settings, salt, passwordHash: scrypt(password, salt).toString("hex") };
    data.accounts[phone] = account; persist(); issueLogin(res, account);
    const response = { success: true, account: accountView(account) };
    if (generated) response.password = password;
    res.status(201).json(response);
  });
  router.post("/login", (req, res) => {
    if (!hitLimit(`auth:${req.ip}`, 12, 10 * 60 * 1000)) return sendError(res, 429, "Too many attempts. Try again later.");
    const phone = normalizePhone(req.body?.phone), account = data.accounts[phone];
    if (!account || typeof req.body?.password !== "string") return sendError(res, 401, "Invalid phone number or password.");
    const supplied = scrypt(req.body.password, account.salt), expected = Buffer.from(account.passwordHash, "hex");
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return sendError(res, 401, "Invalid phone number or password.");
    issueLogin(res, account); res.json({ success: true, account: accountView(account) });
  });
  router.get("/me", authenticated, (req, res) => {
    const state = updateState(req.portal.account);
    res.json({ success: true, account: accountView(req.portal.account), session: state ? publicSession(state) : null });
  });
  router.post("/pair", authenticated, async (req, res) => {
    const account = req.portal.account;
    if (checkPairRateLimit && !checkPairRateLimit(req.ip)) return sendError(res, 429, "Too many pairing requests. Try again in a minute.");
    const existing = account.slot == null ? null : sessions.get(Number(account.slot));
    if ((existing && ["open", "reconnecting", "pairing"].includes(existing.connection)) || (account.slot != null && hasCredentials?.(Number(account.slot)))) {
      return res.json({ success: true, slot: Number(account.slot), code: existing?.pairingCode || null, connection: existing?.connection || "offline", existing: true });
    }
    if (pairingTasks.has(account.phone)) return sendError(res, 409, "Pairing is already being generated for this account.");
    pairingTasks.add(account.phone);
    try {
      const result = await createPairingCode(account.slot ?? null, account.phone);
      account.slot = result.slot; persist();
      const state = sessions.get(result.slot);
      if (state) state.portalSettings = settingsView(account);
      res.json({ success: true, slot: result.slot, code: result.code, connection: "pairing" });
    } catch (error) { sendError(res, 409, error?.message || "Failed to generate pairing code."); }
    finally { pairingTasks.delete(account.phone); }
  });
  router.patch("/settings", authenticated, (req, res) => {
    const allowed = ["timezone", "language", "prefix", "avatarId", "theme"];
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) || !Object.keys(body).length || Object.keys(body).some(k => !allowed.includes(k))) return sendError(res, 400, "Only timezone, language, prefix, avatarId and theme can be updated.");
    const updated = { ...settingsView(req.portal.account), ...body };
    const error = validateSettings(updated, Object.keys(body));
    if (error) return sendError(res, 400, error);
    req.portal.account.settings = updated; persist(); updateState(req.portal.account);
    res.json({ success: true, settings: settingsView(req.portal.account) });
  });
  router.get("/commands", authenticated, (req, res) => {
    const disabled = new Set(req.portal.account.settings.disabledCommands || []);
    res.json({ success: true, commands: [...registry.entries()].map(([name, entry]) => ({ name, category: entry.category, enabled: !disabled.has(name) })) });
  });
  router.patch("/commands", authenticated, (req, res) => {
    const list = req.body?.disabledCommands;
    const known = new Set([...registry.keys()]);
    if (!Array.isArray(list) || list.length > 500 || list.some(name => typeof name !== "string" || !known.has(name)) || new Set(list).size !== list.length) return sendError(res, 400, "disabledCommands must be an array of known command names.");
    req.portal.account.settings.disabledCommands = list; persist(); updateState(req.portal.account);
    res.json({ success: true, disabledCommands: [...list] });
  });
  router.get("/databases", authenticated, (req, res) => {
    const account = req.portal.account, state = updateState(account);
    if (!state) return res.json({ success: true, database: null, message: "Pair your WhatsApp account to initialize its databases." });
    const count = store => store?.keys?.().length || 0;
    res.json({ success: true, database: {
      slot: state.slot,
      files: [
        { name: "Settings", records: count(state.db?.settings), location: "Per-chat and bot preferences" },
        { name: "Groups", records: count(state.db?.groups), location: "Groups seen by this session" },
        { name: "Users", records: count(state.db?.users), location: "Contacts and command activity for this session" }
      ],
      totalRecords: count(state.db?.settings) + count(state.db?.groups) + count(state.db?.users),
      connection: state.connection,
      lastUpdate: state.lastUpdate
    } });
  });
  router.post("/password", authenticated, (req, res) => {
    if (!hitLimit(`password:${req.ip}`, 6, 10 * 60 * 1000)) return sendError(res, 429, "Too many password attempts. Try again later.");
    const { currentPassword, newPassword } = req.body || {};
    const account = req.portal.account;
    if (typeof currentPassword !== "string") return sendError(res, 400, "Current password is required.");
    const supplied = scrypt(currentPassword, account.salt), expected = Buffer.from(account.passwordHash, "hex");
    if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) return sendError(res, 401, "Current password is incorrect.");
    if (!validatePassword(newPassword)) return sendError(res, 400, "New password must be at least 8 characters.");
    account.salt = crypto.randomBytes(16).toString("hex"); account.passwordHash = scrypt(newPassword, account.salt).toString("hex");
    persist(); res.json({ success: true });
  });
  router.post("/logout", authenticated, (req, res) => {
    delete data.logins[req.portal.id]; persist(); clearCookie(res, ACCOUNT_COOKIE); res.json({ success: true });
  });

  // Administrator secrets are read only from server environment variables; none are embedded in the frontend.
  router.post("/admin/login", (req, res) => {
    if (!hitLimit(`admin:${req.ip}`, 5, 10 * 60 * 1000)) return sendError(res, 429, "Too many admin sign-in attempts. Try again later.");
    if (!process.env.MOONIX_ADMIN_EMAIL?.trim() || !normalizePhone(process.env.MOONIX_ADMIN_NUMBER) || !process.env.MOONIX_ADMIN_PASSWORD) return sendError(res, 503, "Admin sign-in is not configured on the server.");
    const email = String(req.body?.email || "").trim().toLowerCase();
    const number = normalizePhone(req.body?.number);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const ok = constantTimeEqual(email, process.env.MOONIX_ADMIN_EMAIL.trim().toLowerCase()) &&
      constantTimeEqual(number, normalizePhone(process.env.MOONIX_ADMIN_NUMBER)) &&
      constantTimeEqual(password, process.env.MOONIX_ADMIN_PASSWORD);
    if (!ok) return sendError(res, 401, "Invalid administrator credentials.");
    const id = crypto.randomBytes(32).toString("base64url"), expires = Date.now() + ADMIN_TTL;
    adminLogins.set(id, { expires });
    setCookie(res, ADMIN_COOKIE, tokenFor(id, "admin"), Math.floor(ADMIN_TTL / 1000), "Strict");
    res.json({ success: true, expiresAt: expires });
  });
  router.get("/admin/me", adminAuthenticated, (req, res) => res.json({ success: true, expiresAt: adminLogins.get(req.portalAdmin.id).expires }));
  router.post("/admin/logout", adminAuthenticated, (req, res) => {
    adminLogins.delete(req.portalAdmin.id); clearCookie(res, ADMIN_COOKIE, "Strict"); res.json({ success: true });
  });
  router.get("/admin/sessions", adminAuthenticated, async (req, res) => {
    try { res.json({ success: true, sessions: await adminOps.listSessions?.() || [], archives: await adminOps.listArchives?.() || [] }); }
    catch (error) { sendError(res, 500, error.message || "Could not load sessions."); }
  });
  for (const [action, method] of [["restart", "restartSession"], ["reset", "resetSession"], ["delete", "deleteSession"], ["restore", "restoreSession"]]) {
    router.post(`/admin/sessions/:slot/${action}`, adminAuthenticated, async (req, res) => {
      const slot = Number(req.params.slot);
      if (!Number.isSafeInteger(slot) || slot < 1) return sendError(res, 400, "Invalid session slot.");
      try {
        if (typeof adminOps[method] !== "function") return sendError(res, 503, "This admin operation is unavailable.");
        res.json({ success: true, ...(await adminOps[method](slot, req.body || {})) });
      } catch (error) { sendError(res, 409, error?.message || `Could not ${action} session.`); }
    });
  }
  router.post("/admin/archives/:id/restore", adminAuthenticated, async (req, res) => {
    try {
      if (typeof adminOps.restoreArchive !== "function") return sendError(res, 503, "Restore is unavailable.");
      res.json({ success: true, ...(await adminOps.restoreArchive(String(req.params.id))) });
    } catch (error) { sendError(res, 409, error?.message || "Could not restore archived session."); }
  });

  for (const account of Object.values(data.accounts)) {
    account.settings = { ...DEFAULT_SETTINGS, ...(account.settings || {}) };
    updateState(account);
  }
  router.settingsForSlot = slot => {
    const account = Object.values(data.accounts).find(item => Number(item.slot) === Number(slot));
    return account ? settingsView(account) : null;
  };
  router.updateSettingsForSlot = (slot, patch) => {
    const account = Object.values(data.accounts).find(item => Number(item.slot) === Number(slot));
    if (!account) return null;
    const allowed = ["timezone", "language", "prefix", "avatarId", "theme"];
    const clean = Object.fromEntries(Object.entries(patch || {}).filter(([key]) => allowed.includes(key)));
    const updated = { ...settingsView(account), ...clean };
    const error = validateSettings(updated, Object.keys(clean));
    if (error) throw new Error(error);
    account.settings = updated; persist(); updateState(account);
    return settingsView(account);
  };
  router.unlinkSlot = slot => {
    let phone = null;
    for (const account of Object.values(data.accounts)) if (Number(account.slot) === Number(slot)) { phone = account.phone; account.slot = null; persist(); }
    return phone;
  };
  router.linkSlot = (slot, phone) => {
    const account = data.accounts[normalizePhone(phone)];
    if (!account) return false;
    account.slot = Number(slot); persist();
    const state = sessions.get(Number(slot));
    if (state) state.portalSettings = settingsView(account);
    return true;
  };
  router.requireAdmin = adminAuthenticated;
  return router;
}

function constantTimeEqual(a, b) {
  const left = crypto.createHash("sha256").update(String(a)).digest();
  const right = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(left, right);
}
function validateSettings(settings, keys) {
  if (keys.includes("timezone")) {
    if (typeof settings.timezone !== "string" || settings.timezone.length > 100 || !settings.timezone.trim()) return "timezone must be a non-empty IANA time-zone name.";
    try { new Intl.DateTimeFormat("en", { timeZone: settings.timezone }).format(); } catch { return "Choose a valid IANA time zone (for example Africa/Harare)."; }
  }
  if (keys.includes("language") && (typeof settings.language !== "string" || !LANGUAGES.has(settings.language))) return "Choose one of the supported language codes.";
  if (keys.includes("prefix") && (typeof settings.prefix !== "string" || !/^[^\p{L}\p{N}\s]{1,3}$/u.test(settings.prefix))) return "prefix must be 1 to 3 punctuation characters.";
  if (keys.includes("avatarId") && !AVATARS.has(settings.avatarId)) return "avatarId is not supported.";
  if (keys.includes("theme") && !THEMES.has(settings.theme)) return "theme must be dark, light or system.";
  return null;
}
function publicSession(state) {
  return { slot: state.slot, connection: state.connection, botId: state.botId, name: state.name, pairingCode: state.pairingCode, qrDataUrl: state.qrDataUrl, lastUpdate: state.lastUpdate, uptime: process.uptime() };
}
module.exports = { createPortalRouter };
