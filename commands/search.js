// commands/search.js — search commands (split out of the old commands.js).
const { BOT_NAME, PREFIX, relayNative, reply, sendButtons, wait, wrapCaption } = require("../lib/helpers");
const api = require("../lib/api");

const handlers = {};

handlers["google"] = handlers["bing"] = handlers["duckduckgo"] = handlers["yahoo"] = handlers["brave"] = handlers["search"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <query>`);
    const engines = {
      google: `https://www.google.com/search?q=${encodeURIComponent(text)}`,
      search: `https://www.google.com/search?q=${encodeURIComponent(text)}`,
      bing: `https://www.bing.com/search?q=${encodeURIComponent(text)}`,
      duckduckgo: `https://duckduckgo.com/?q=${encodeURIComponent(text)}`,
      yahoo: `https://search.yahoo.com/search?p=${encodeURIComponent(text)}`,
      brave: `https://search.brave.com/search?q=${encodeURIComponent(text)}`,
    };
    reply(sock, msg, `🔎 *${cmd.toUpperCase()} search:* ${text}\n${engines[cmd]}`);
    return;
  }
};

handlers["maps"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}maps <place>`);
    reply(sock, msg, `🗺️ *Map for:* ${text}\nhttps://www.google.com/maps/search/${encodeURIComponent(text)}`);
    return;
  }
};

handlers["news"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}news <query>`);
    reply(sock, msg, `📰 *News for:* ${text}\nhttps://news.google.com/search?q=${encodeURIComponent(text)}`);
    return;
  }
};

const { generateWAMessageContent, proto } = require("../lib/baileys-bridge.js");

handlers["wiki"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}wiki <topic>`);
  try {
    const data = await api.wikiSummary(text);
    reply(sock, msg, `📖 *${data.title}*\n\n${data.extract || "No summary available."}`);
  } catch { reply(sock, msg, `❌ *No Wikipedia article found for:* ${text}`); }
};

handlers["define"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}define <word>`);
  try {
    const entry = await api.dictionaryLookup(text);
    const def = entry.meanings[0]?.definitions[0]?.definition || "No definition found.";
    reply(sock, msg, `📚 *${entry.word}* (${entry.meanings[0]?.partOfSpeech || ""})\n\n${def}`);
  } catch { reply(sock, msg, `❌ *No definition found for:* ${text}`); }
};

handlers["weather"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}weather <city>`);
  try {
    reply(sock, msg, `🌤️ ${await api.weatherLine(text)}`);
  } catch { reply(sock, msg, `❌ *Couldn't fetch weather for:* ${text}`); }
};

// ── .pin / .pinterest — swipeable carousel of Pinterest images (ported from bot-x) ──
const IM = proto.Message.InteractiveMessage;
const pinHandler = async ({ sock, msg, jid, parts }) => {
  if (!parts[0]) {
    return sock.sendMessage(jid, { text: `*Usage:*\n${PREFIX}pin <query> <count>\n\nExample:\n${PREFIX}pin dog 2\n${PREFIX}pin cat 5` }, { quoted: msg });
  }
  let count = 2;
  let queryArgs = [...parts];
  const last = parts[parts.length - 1];
  if (!isNaN(last) && parts.length > 1) { count = parseInt(last); queryArgs = parts.slice(0, -1); }
  count = Math.max(1, Math.min(10, count));
  const query = queryArgs.join(" ");

  let all = [];
  try { all = await api.pinterestSearch(query); } catch (_) {}
  if (!all.length) return sock.sendMessage(jid, { text: `❌ No images found for "${query}"` }, { quoted: msg });
  const picked = all.slice(0, count);

  await sendButtons(sock, jid, msg, {
    raw: true,
    text: `Found ${all.length} images for "${query}"`,
    footer: `PINTEREST • ${query}`,
    buttons: [{ text: "See details", url: `https://pinterest.com/search/pins/?q=${encodeURIComponent(query)}` }],
  });
  await wait(800);

  const cards = [];
  for (const img of picked) {
    try {
      const media = await generateWAMessageContent({ image: { url: img } }, { upload: sock.waUploadToServer });
      cards.push({
        header: IM.Header.create({ hasMediaAttachment: true, imageMessage: media.imageMessage }),
        body: IM.Body.create({ text: query }),
        footer: IM.Footer.create({ text: `PINTEREST • ${query}` }),
        nativeFlowMessage: IM.NativeFlowMessage.create({
          buttons: [{ name: "cta_url", buttonParamsJson: JSON.stringify({ display_text: "Open", url: img, merchant_url: img }) }],
        }),
      });
    } catch (_) {}
  }
  if (!cards.length) return sock.sendMessage(jid, { text: `❌ Failed to load images` }, { quoted: msg });

  try {
    await relayNative(sock, jid, msg, IM.create({
      body: IM.Body.create({ text: `PINTEREST • ${query}\n${cards.length} images • swipe →` }),
      footer: IM.Footer.create({ text: BOT_NAME }),
      header: IM.Header.create({ title: "PINTEREST", hasMediaAttachment: false }),
      carouselMessage: IM.CarouselMessage.create({ cards, messageVersion: 1 }),
    }));
  } catch (err) {
    // Carousel not supported on this client/Baileys build: fall back to plain images.
    for (const img of picked) {
      try { await sock.sendMessage(jid, { image: { url: img }, caption: wrapCaption(`📌 ${query}`) }, { quoted: msg }); } catch (_) {}
    }
  }
};
handlers["pin"] = handlers["pinterest"] = pinHandler;

// ── .ps — Play Store search card with STACKED buttons (ported from bot-x) ──
handlers["ps"] = async ({ sock, msg, jid, text }) => {
  const query = text;
  if (!query) return sock.sendMessage(jid, { text: `*📱 MOONIX PLAYSTORE*\n\n${PREFIX}ps whatsapp\n${PREFIX}ps tiktok\n${PREFIX}ps capcut` }, { quoted: msg });
  await sock.sendMessage(jid, { text: `🔍 Searching Play Store for *"${query}"*...` }, { quoted: msg });
  try {
    const results = await api.playStoreSearch(query, 5);
    if (!results.length) return sock.sendMessage(jid, { text: `❌ No app found` }, { quoted: msg });
    const details = await api.playStoreApp(results[0].appId);
    const caption =
      `📱 *${details.title}*\n\n` +
      `👨‍💻 Dev: ${details.developer}\n` +
      `⭐ Rating: ${details.score ? details.score.toFixed(1) : "N/A"} / 5 (${details.ratings ? details.ratings.toLocaleString() : "0"} reviews)\n` +
      `📥 Downloads: ${details.installs || "N/A"}\n` +
      `${details.free ? "💰 FREE ✅" : `💰 PAID - ${details.priceText} ❌`}\n` +
      `📦 Size: ${details.size || "Varies"}\n` +
      `📅 Updated: ${details.updated || "N/A"}\n` +
      `🔞 Age: ${details.contentRating || "Everyone"}\n\n` +
      `📝 About:\n${(details.summary || "").slice(0, 300)}${details.summary?.length > 300 ? "..." : ""}`;
    await sendButtons(sock, jid, msg, {
      raw: true,
      text: caption,
      footer: "Moonix • Play Store",
      image: details.icon ? { url: details.icon } : undefined,
      buttons: [
        { text: "⬇️ Open Play Store", url: `https://play.google.com/store/apps/details?id=${details.appId}` },
        { text: "🔍 More Results", id: `ps_more_${encodeURIComponent(query)}` },
        { text: "🔍 Search Again", id: "ps_search" },
      ],
    });
  } catch (e) {
    await sock.sendMessage(jid, { text: `❌ Failed.\nhttps://play.google.com/store/search?q=${encodeURIComponent(query)}&c=apps` }, { quoted: msg });
  }
};

const buttons = [{
  prefix: "ps_",
  run: async ({ sock, msg, jid }, buttonId) => {
    if (buttonId === "ps_search") {
      return sock.sendMessage(jid, { text: `*🔍 SEARCH*\n\n${PREFIX}ps <app name>\n\n${PREFIX}ps whatsapp\n${PREFIX}ps capcut` }, { quoted: msg });
    }
    if (buttonId.startsWith("ps_open_")) {
      const appId = buttonId.replace("ps_open_", "");
      return sock.sendMessage(jid, { text: `*📱 Open in Play Store:*\nhttps://play.google.com/store/apps/details?id=${appId}` }, { quoted: msg });
    }
    if (buttonId.startsWith("ps_more_")) {
      const query = decodeURIComponent(buttonId.replace("ps_more_", ""));
      const results = await api.playStoreSearch(query, 5);
      let txt = `*🔍 MORE RESULTS for "${query}"*\n\n`;
      results.forEach((r, i) => {
        txt += `${i + 1}. *${r.title}*\n   ⭐ ${r.score ? r.score.toFixed(1) : "N/A"} | ${r.free ? "FREE ✅" : "PAID ❌"} | ${r.developer}\n   Send: ${PREFIX}ps ${r.title}\n\n`;
      });
      return sock.sendMessage(jid, { text: txt }, { quoted: msg });
    }
  },
}];


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['movie', 'anime', 'manga', 'githubsearch', 'npmsearch', 'musicsearch', 'githubuser', 'website', 'ogdata', 'reddit', 'threads', 'tiktokuser', 'instauser']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }
const requestedCommands = require("../lib/requested-support").featureCommands;
for (const name of ["mv", "series", "cartoon", "drama"]) {
  if (!handlers[name] && requestedCommands[name]) handlers[name] = requestedCommands[name];
}

module.exports = Object.assign({
  category: "search",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
