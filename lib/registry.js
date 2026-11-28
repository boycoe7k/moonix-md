// lib/registry.js — which WhatsApp sessions are currently connected.
// Used by boost (needs every connected bot), ghost status (notify once, not 3x)
// and for resolving where "the owner's DM" is.
const OWNER = (process.env.OWNER_NUMBER || "").replace(/\D/g, "");
const bots = new Map(); // slot -> sock

function numberOf(sock) {
  return String(sock?.user?.id || "").split(":")[0].split("@")[0];
}

function botJid(sock) {
  const n = numberOf(sock);
  return n ? `${n}@s.whatsapp.net` : null;
}

module.exports = {
  register(slot, sock) { bots.set(slot, sock); },
  unregister(slot, sock) { if (!sock || bots.get(slot) === sock) bots.delete(slot); },
  /** Connected sessions, lowest slot first: [{ slot, number, sock }] */
  list() {
    return [...bots.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([slot, sock]) => ({ slot, number: numberOf(sock) || `slot${slot}`, sock }));
  },
  main() { return module.exports.list()[0]?.sock || null; },
  /** The lowest connected slot is "primary" — it alone sends bot-wide notifications. */
  isPrimary(slot) { return module.exports.list()[0]?.slot === slot; },
  botJid,
  /** Owner DM if OWNER_NUMBER is set, otherwise the bot's own chat ("message yourself"). */
  ownerJid(sock) { return OWNER ? `${OWNER}@s.whatsapp.net` : botJid(sock); },
  OWNER,
};
