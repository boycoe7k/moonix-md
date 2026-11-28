// Channel-forward header for .menu ONLY.
//
// Previously this file wrapped sock.sendMessage so EVERY outgoing message looked forwarded.
// Now it only exposes sock.forwardContext(); the .menu command calls it explicitly, so every
// other message the bot sends is a normal, non-forwarded message.
//
// The channel JID is looked up once from its invite code (override with CHANNEL_JID).
const CHANNEL_CODE = process.env.CHANNEL_INVITE_CODE || "0029VbBxPYN2kNFj3I1H1e0f";
const CHANNEL_NAME = process.env.CHANNEL_NAME || "Moonix MD";
let cached = process.env.CHANNEL_JID ? { jid: process.env.CHANNEL_JID, name: CHANNEL_NAME } : null;
let failedAt = 0;

async function resolveChannel(sock) {
  if (cached) return cached;
  if (Date.now() - failedAt < 60_000) return null; // don't hammer WhatsApp after a failed lookup
  try {
    // Baileys 6.7.x exposes newsletterMetadata; some forks call it newsletterFetchMetadata.
    const fn = sock.newsletterMetadata || sock.newsletterFetchMetadata;
    const meta = await fn.call(sock, "invite", CHANNEL_CODE);
    if (meta?.id) cached = { jid: meta.id, name: meta.name || meta.thread_metadata?.name?.text || CHANNEL_NAME };
    else failedAt = Date.now();
  } catch (_) {
    failedAt = Date.now();
  }
  return cached;
}

async function forwardContext(sock) {
  const ch = await resolveChannel(sock);
  // Even if the channel can't be resolved, .menu still goes out marked as forwarded (score 999).
  if (!ch) return { isForwarded: true, forwardingScore: 999 };
  return {
    isForwarded: true,
    forwardingScore: 999,
    forwardedNewsletterMessageInfo: { newsletterJid: ch.jid, newsletterName: ch.name, serverMessageId: -1 },
  };
}

function wrapForward(sock) {
  sock.forwardContext = () => forwardContext(sock); // no sendMessage override any more
  return sock;
}

module.exports = { wrapForward };
