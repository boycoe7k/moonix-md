const fs = require("node:fs");
const path = require("node:path");

const MAX_PAIR_LIMIT = Number.MAX_SAFE_INTEGER;
const DEFAULT_PAIR_LIMIT = null; // null means no fixed session cap; hardware remains the practical limit.
const configPath = path.join(path.resolve(process.env.DATA_DIR || "./data"), "pairing-limit.json");
let pairCodeProvider = null;

function getPairLimit() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath, "utf8")).limit;
    if (raw == null || String(raw).trim().toLowerCase() === "unlimited") return null;
    const value = Number(raw);
    if (Number.isInteger(value) && value >= 1 && value <= MAX_PAIR_LIMIT) return value;
  } catch {}
  return DEFAULT_PAIR_LIMIT;
}

function setPairLimit(value) {
  const normalized = value == null || String(value).trim().toLowerCase() === "unlimited" ? null : Number(value);
  if (normalized != null && (!Number.isSafeInteger(normalized) || normalized < 1 || normalized > MAX_PAIR_LIMIT)) {
    throw new Error("Limit must be a positive whole number or 'unlimited'.");
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tempPath = `${configPath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify({ limit: normalized }, null, 2));
  fs.renameSync(tempPath, configPath);
  return normalized;
}

function setPairCodeProvider(provider) { pairCodeProvider = provider; }
async function requestPairCode(phone) {
  if (!pairCodeProvider) throw new Error("Pairing service is not ready yet.");
  return pairCodeProvider(phone);
}

module.exports = { MAX_PAIR_LIMIT, DEFAULT_PAIR_LIMIT, getPairLimit, setPairLimit, setPairCodeProvider, requestPairCode };
