const fs = require("node:fs");
const path = require("node:path");

const MAX_PAIR_LIMIT = 100;
const DEFAULT_PAIR_LIMIT = 3;
const configPath = path.join(path.resolve(process.env.DATA_DIR || "./data"), "pairing-limit.json");
let pairCodeProvider = null;

function getPairLimit() {
  try {
    const value = Number(JSON.parse(fs.readFileSync(configPath, "utf8")).limit);
    if (Number.isInteger(value) && value >= 1 && value <= MAX_PAIR_LIMIT) return value;
  } catch {}
  return DEFAULT_PAIR_LIMIT;
}

function setPairLimit(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_PAIR_LIMIT) {
    throw new Error(`Limit must be a whole number from 1 to ${MAX_PAIR_LIMIT}.`);
  }
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  const tempPath = `${configPath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify({ limit: value }, null, 2));
  fs.renameSync(tempPath, configPath);
  return value;
}

function setPairCodeProvider(provider) { pairCodeProvider = provider; }
async function requestPairCode(phone) {
  if (!pairCodeProvider) throw new Error("Pairing service is not ready yet.");
  return pairCodeProvider(phone);
}

module.exports = { MAX_PAIR_LIMIT, DEFAULT_PAIR_LIMIT, getPairLimit, setPairLimit, setPairCodeProvider, requestPairCode };
