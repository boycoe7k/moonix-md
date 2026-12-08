// commands/menu.js — MOONIX menu views with the shared compact header.
const { AUTHOR, BOT_NAME, DEFAULT_MENU_IMAGE_PATH, PREFIX, getRuntime, sendButtons, relayNative } = require("../lib/helpers");
const { generateWAMessageContent, proto } = require("../lib/baileys-bridge.js");
const fs = require("fs");
const path = require("path");
const os = require("os");

const handlers = {};
const CHANNEL_URL = `https://whatsapp.com/channel/${process.env.CHANNEL_INVITE_CODE || "0029VbBxPYN2kNFj3I1H1e0f"}`;
const WEBSITE_URL = "https://mxbot.netfy.co.zw";
const CATEGORIES = [
  { cmd: "toolsmenu", title: "MAIN & TOOLS", emoji: "🛠", sections: [["🛠 TOOLS", "tools"], ["🔐 TEMP NUMBERS", "temp"]], main: true },
  { cmd: "dlmenu", title: "DOWNLOAD", emoji: "📥", sections: [["📥 DOWNLOADS", "download"]] },
  { cmd: "searchmenu", title: "SEARCH & SPORTS", emoji: "🔎", sections: [["🔎 SEARCH", "search"], ["⚽ SPORTS (.f* .b* need APIMOVIE_KEY · .sn* free)", "sports"]] },
  { cmd: "aimenu", title: "AI & VOICE", emoji: "🤖", sections: [["🎙️ VOICE & AI", "ai"]] },
  { cmd: "mediamenu", title: "MEDIA", emoji: "🎨", sections: [["🖼️ IMAGE EDITOR", "imageeditor"], ["🎬 VIDEO EDITOR", "videoeditor"], ["🎨 MEDIA & STICKERS", "media"]] },
  { cmd: "groupmenu", title: "GROUP & SETTINGS", emoji: "👑", sections: [["👑 GROUP MANAGER (admins only)", "group"], ["⚙️ SETTINGS (per chat)", "settings"]] },
  { cmd: "channelmenu", title: "CHANNEL & STATUS", emoji: "📣", sections: [["📣 CHANNEL", "channel"], ["👻 GHOST STATUS", "ghost"]] },
  { cmd: "gamemenu", title: "FUN & GAMES", emoji: "🎮", sections: [["🎮 GAMES", "game"], ["😂 FUN", "fun"]] },
  { cmd: "ownermenu", title: "OWNER & BOOST", emoji: "🚀", sections: [["👑 OWNER", "owner"], ["🚀 BOOST (owner)", "boost"]] },
];

function sectionLines(file) {
  const mod = require("./index").modules[file];
  return mod ? Object.keys(mod.commands || {}).map((name) => `${PREFIX}${name}`) : [];
}
const menuBox = (lines) => `╭━━〔 ✧ MENUS ✧ 〕━━╮\n${lines.map((line) => `┃ ⟡ ${line}`).join("\n")}\n╰━━━━━━━━━━━━━━━━━━━━━━━╯`;
const box = (title, lines) => `╔══〔 ✧ ${title} ✧ 〕══◈\n${lines.map((line) => `║ ⟡ ${line}`).join("\n")}\n╚━━━━━━━━━━━━━━━━━━━━◈`;
function mainSection() {
  return menuBox([
    `${PREFIX}menu`, `${PREFIX}menu2`,
    `${PREFIX}menu3`, `${PREFIX}menu4`, `${PREFIX}menu5`,
    ...CATEGORIES.map((category) => `${PREFIX}${category.cmd}`),
    `${PREFIX}mainmenu`,
  ]);
}
function sectionText(title, file) {
  const heading = String(title).replace(/\s*\([^)]*\)\s*/g, " ").replace(/^[^A-Za-z0-9]+/, "").trim();
  const lines = sectionLines(file);
  return lines.length ? box(heading, lines) : "";
}
function categoryText(category) {
  const blocks = [];
  if (category.main) blocks.push(mainSection());
  for (const [title, file] of category.sections) blocks.push(sectionText(title, file));
  return blocks.filter(Boolean).join("\n\n");
}
const categoryCount = (category) => category.sections.reduce((n, [, file]) => n + sectionLines(file).length, 0);

function header(pushName, runtime) {
  const { registry } = require("./index");
  const used = Math.round(process.memoryUsage().rss / 1048576);
  const total = Math.round(os.totalmem() / 1048576);
  return `╭━━〔 ✧ ${BOT_NAME} ✧ 〕━━╮
┃ ⌬ STATUS   : ● ONLINE
┃ ⌬ RUNTIME  : ${runtime}
┃ ⌬ USER     : ${pushName}
┃ ⌬ DEV      : ${AUTHOR.replace(/ x /g, " × ")}
┃ ⌬ PREFIX   : ${PREFIX}
┣━━〔 SYSTEM INFO 〕━━
┃ ◈ RAM      : ${used}MB / ${total}MB
┃ ◈ COMMANDS : ${registry.size}
╰━━━━━━━━━━━━━━━━━━━━╯`;
}
function commandCenter() {
  return `✧ SELECT A CATEGORY ✧`;
}
function menuFooter() {
  return `© ${BOT_NAME} • ${AUTHOR.replace(/ x /g, " × ").toUpperCase()}`;
}
function buildMenu(pushName, runtime) {
  return `${header(pushName, runtime)}\n\n${commandCenter()}\n\n${CATEGORIES.map(categoryText).join("\n\n")}\n\n${menuFooter()}`;
}
const bannerImage = (session) => {
  const sessionImage = session?.db?.dir ? path.join(session.db.dir, "moonix-menu.jpg") : null;
  for (const imagePath of [sessionImage, DEFAULT_MENU_IMAGE_PATH].filter(Boolean)) {
    try { return fs.readFileSync(imagePath); } catch {}
  }
  return null;
};

// Main menu: retain the banner and interactive category picker.
handlers.menu = handlers.help = async (ctx) => {
  const { sock, msg, jid, startTime, db, session } = ctx;
  const selected = db?.global?.().defaultMenu || "menu";
  if (selected !== "menu" && typeof handlers[selected] === "function") {
    return handlers[selected](ctx);
  }
  const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n${commandCenter()}`;
  await sendButtons(sock, jid, msg, {
    raw: true, text, footer: menuFooter(), image: bannerImage(session) || undefined,
    messageParams: { bottom_sheet: { in_thread_buttons_limit: 2, divider_indices: [0, 1, 2], list_title: `${BOT_NAME} Menu`, button_title: "Developer" } },
    buttons: [
      { text: "Select Menu Category", sections: [{ title: "Choose A Category", highlight: BOT_NAME.toUpperCase(), rows: [
        ...CATEGORIES.map((category) => ({ title: `◈ ${category.title}`, description: `${categoryCount(category)} commands`, id: `${PREFIX}${category.cmd}` })),
        { title: "◈ ALL MENU", description: `${require("./index").registry.size} commands`, id: `${PREFIX}allmenu` },
      ] }] },
      { text: "Join Channel", url: CHANNEL_URL },
      { text: "Owner", id: `${PREFIX}owner` },
      { text: "View Website", url: WEBSITE_URL },
    ],
  });
};

async function sendPlain(sock, msg, jid, text, session) {
  const image = bannerImage(session);
  return sendButtons(sock, jid, msg, { raw: true, image: image || undefined, text, footer: menuFooter(), buttons: [
    { text: "Main Menu", id: `${PREFIX}menu` },
    { text: "Join Official Channel", url: CHANNEL_URL },
  ] });
}
for (const category of CATEGORIES) {
  handlers[category.cmd] = async ({ sock, msg, jid, startTime, session }) => {
    const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n${commandCenter()}\n\n╭━━〔 ${category.emoji} ${category.title} 〕━━╮\n┃ Use ${PREFIX}menu to return\n╰━━━━━━━━━━━━━━━━━━━━━━━╯\n\n${categoryText(category)}\n\n${menuFooter()}`;
    await sendPlain(sock, msg, jid, text, session);
  };
}
handlers.mainmenu = handlers[CATEGORIES[0].cmd];
handlers.menu2 = handlers.allmenu = async ({ sock, msg, jid, startTime, session }) =>
  sendPlain(sock, msg, jid, buildMenu(msg.pushName || "User", getRuntime(startTime)), session);

// Menu 03 uses the same editable banner as all other menu variants.
handlers.menu3 = async ({ sock, msg, jid, startTime, session }) => {
  const image = bannerImage(session);
  const runtime = getRuntime(startTime);
  const text = `${header(msg.pushName || "User", runtime)}\n\n${commandCenter()}\n\n『 BOT INFO 』\n◦ Name : ${BOT_NAME}\n◦ Owner : ${AUTHOR}\n◦ Version : ${require("../package.json").version}\n◦ Mode : Public\n◦ Prefix : ${PREFIX}\n◦ Runtime : NodeJS (${runtime})\n◦ Library : Baileys\n◦ Commands : ${require("./index").registry.size}\n\n${menuFooter()}`;
  await sendButtons(sock, jid, msg, { raw: true, image: image || undefined, text, footer: menuFooter(), buttons: [
    { text: "▢ MOONIX MD", copyCode: `${BOT_NAME} | ${PREFIX}menu`, id: "copy_moonix_tag" },
    { text: "↶ 📂 Categories", id: `${PREFIX}menu` },
    { text: "↶ 📌 Ping", id: `${PREFIX}ping` },
    { text: "📣 Join Channel", url: CHANNEL_URL },
  ] });
};

// Menu 04 retains its native category picker and image.
handlers.menu4 = async ({ sock, msg, jid, startTime, session }) => {
  const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n${commandCenter()}\n\n╭━━〔 MOONIX NATIVE INTERFACE 〕━━╮\n┃ MENU 04 • MNI v1.0\n╰━━━━━━━━━━━━━━━━━━━━━━━╯\n\nSelect a module to open its command space.`;
  await sendButtons(sock, jid, msg, { raw: true, image: bannerImage(session) || undefined, text, footer: menuFooter(),
    messageParams: { bottom_sheet: { in_thread_buttons_limit: 2, list_title: "MNI • Modules", button_title: "Explore Moonix" } },
    buttons: [
      { text: "Explore Categories", sections: [{ title: "MOONIX MODULES", highlight: "MNI", rows: CATEGORIES.map((category) => ({ title: `${category.emoji} ${category.title}`, id: `${PREFIX}${category.cmd}` })).concat([{ title: "📚 ALL COMMANDS", id: `${PREFIX}menu2` }]) }] },
      { text: "⚡ Quick Ping", id: `${PREFIX}ping` },
      { text: "◈ Menu 03", id: `${PREFIX}menu3` },
      { text: "📣 Join Channel", url: CHANNEL_URL },
    ],
  });
};

// Menu 05 retains the swipeable category carousel.
handlers.menu5 = async ({ sock, msg, jid, startTime, session }) => {
  const IM = proto.Message.InteractiveMessage;
  const image = bannerImage(session);
  const runtime = getRuntime(startTime);
  let imageMessage = null;
  if (image) {
    try { imageMessage = (await generateWAMessageContent({ image }, { upload: sock.waUploadToServer })).imageMessage; }
    catch (err) { console.warn("[menu5] Banner upload failed:", err.message); }
  }
  const cards = CATEGORIES.map((category) => ({
    header: imageMessage ? IM.Header.create({ hasMediaAttachment: true, imageMessage }) : IM.Header.create({ title: `MOONIX • ${category.title}`, hasMediaAttachment: false }),
    body: IM.Body.create({ text: `${category.emoji} ${category.title}\n\n${categoryCount(category)} commands available.\nTap below to explore this category.` }),
    footer: IM.Footer.create({ text: `${BOT_NAME} • MENU 05` }),
    nativeFlowMessage: IM.NativeFlowMessage.create({ buttons: [{ name: "quick_reply", buttonParamsJson: JSON.stringify({ display_text: "OPEN CATEGORY", id: `${PREFIX}${category.cmd}` }) }] }),
  }));
  const carousel = IM.CarouselMessage.create({ cards: cards.slice(0, 10), messageVersion: 1 });
  try {
    await relayNative(sock, jid, msg, IM.create({
      body: IM.Body.create({ text: `${header(msg.pushName || "User", runtime)}\n\n${commandCenter()}\n\nSwipe left or right to browse ${cards.length} categories.\n\nOfficial channel: ${CHANNEL_URL}` }),
      footer: IM.Footer.create({ text: menuFooter() }),
      header: IM.Header.create({ title: "MOONIX CATEGORY CAROUSEL", hasMediaAttachment: false }),
      carouselMessage: carousel,
    }));
  } catch (err) {
    console.warn("[menu5] Carousel unavailable; using category list:", err.message);
    await sendButtons(sock, jid, msg, { raw: true, image: image || undefined,
      text: `${header(msg.pushName || "User", runtime)}\n\n${commandCenter()}\n\nCarousel unavailable on this WhatsApp client. Choose a category below.`,
      footer: menuFooter(), buttons: [{ text: "Browse Categories", sections: [{ title: "MOONIX CATEGORIES", rows: CATEGORIES.map((category) => ({ title: `${category.emoji} ${category.title}`, id: `${PREFIX}${category.cmd}` })) }] }, { text: "📣 Join Channel", url: CHANNEL_URL }],
    });
  }
};

module.exports = { category: "menu", commands: handlers, buttons: [], buildMenu, CATEGORIES };
