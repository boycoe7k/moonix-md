// commands/menu.js — menu commands (split out of the old commands.js).
const { AUTHOR, BOT_NAME, MENU_IMAGE_PATH, PREFIX, getRuntime, sendButtons, urlToBuffer, relayNative } = require("../lib/helpers");
const { generateWAMessageContent, proto } = require("../lib/baileys-bridge.js");

const handlers = {};


const fs = require("fs");
const os = require("os");
const sharp = require("sharp");

// ═══ MENU SYSTEM ═══
// .menu / .help  → main menu (image + stats) with a "Select Menu Category" list, Join Channel link and Owner button
// .dlmenu .searchmenu ...  → each category's own menu (plain image + text, built from the registered commands)
// .menu2 / .allmenu → every command in one go (the classic full menu)
const CHANNEL_URL = `https://whatsapp.com/channel/${process.env.CHANNEL_INVITE_CODE || "0029VbBxPYN2kNFj3I1H1e0f"}`;
const WEBSITE_URL = "https://mxbot.netfy.co.zw";

// Categories shown in the picker (10 rows, like SubZero). Each is built from one or more command files.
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
const NO_GROUPING = new Set(["settings", "boost"]); // these files share one handler across many names

function sectionLines(file) {
  const { modules } = require("./index");
  const mod = modules[file];
  if (!mod) return [];
  const byFn = new Map();
  for (const [name, fn] of Object.entries(mod.commands)) {
    const key = NO_GROUPING.has(file) ? name : fn;
    if (!byFn.has(key)) byFn.set(key, []);
    byFn.get(key).push(name);
  }
  return [...byFn.values()].map((names) => names.map((n) => `${PREFIX}${n}`).join(" / "));
}

const box = (title, lines) => `╭━━〔 ${title} 〕━━⬣\n${lines.map((l) => `┃➤ ${l}`).join("\n")}\n╰━━━━━━━━━━━━━━━━━━━━⬣`;

function mainSection() {
  const { modules } = require("./index");
  const cats = [...CATEGORIES.map((c) => PREFIX + c.cmd), PREFIX + "mainmenu"].join(" / ");
  return box("🏠 MENUS", [`${PREFIX}menu / ${PREFIX}help`, `${PREFIX}menu2 / ${PREFIX}allmenu`, `${PREFIX}menu3`, `${PREFIX}menu4`, `${PREFIX}menu5`, cats]);
}

function astralSectionText(title, file) {
  const names = sectionCommandNames(file);
  const heading = String(title).replace(/^[^A-Z0-9]+/i, "").replace(/\s*\([^)]*\)\s*/g, "").trim();
  const lines = names.map((name) => `║ ⟡ ${PREFIX}${name}`);
  return `╔══〔 ✧ ${heading} ✧ 〕══◈\n${lines.join("\n")}\n╚━━━━━━━━━━━━━━━━━━━━◈`;
}

function sectionCommandNames(file) {
  const { modules } = require("./index");
  const mod = modules[file];
  if (!mod) return [];
  return Object.keys(mod.commands);
}

function categoryText(cat) {
  const blocks = [];
  if (cat.main) blocks.push(mainSection());
  for (const [title, file] of cat.sections) blocks.push(astralSectionText(title, file));
  return blocks.join("\n\n");
}
const categoryCount = (cat) => cat.sections.reduce((n, [, file]) => n + sectionLines(file).length, 0);

function header(pushName, runtime) {
  const { registry } = require("./index");
  const used = Math.round(process.memoryUsage().rss / 1048576);
  const total = Math.round(os.totalmem() / 1048576);
  return `╭━━〔 ✧ ${BOT_NAME} ✧ 〕━━╮
┃
┃  ⌬ SYSTEM     : ONLINE
┃  ⌬ SESSION    : ${runtime}
┃  ⌬ OPERATOR   : ${pushName}
┃  ⌬ DEVELOPER  : ${AUTHOR.replace(/ x /g, " × ")}
┃  ⌬ PREFIX     : ${PREFIX}
┃
┣━━━〔 SYSTEM METRICS 〕━━━
┃
┃  ◈ RAM        : ${used}MB / ${total}MB
┃  ◈ COMMANDS   : ${registry.size}
┃
╰━━━━━━━━━━━━━━━━━━━━━━━╯`;
}

function commandCenter() {
  return `    ⟡ YOUR COMMAND CENTER ⟡\n\n       SELECT A CATEGORY\n\n╭───────────────────────╮\n│   ✦ MOONIX ECOSYSTEM  │\n╰───────────────────────╯`;
}

function menuFooter() {
  return `© ${BOT_NAME} • ${AUTHOR.replace(/ x /g, " × ").toUpperCase()}`;
}

function buildMenu(pushName, runtime) {
  return `${header(pushName, runtime)}\n\n${commandCenter()}\n\n${CATEGORIES.map(categoryText).join("\n\n")}\n\n${menuFooter()}`;
}

const bannerImage = () => { try { return fs.readFileSync(MENU_IMAGE_PATH); } catch { return null; } };

// ── .menu / .help — the ONLY message dressed up as forwarded from the channel ──
handlers["menu"] = handlers["help"] = async ({ sock, msg, jid, startTime }) => {
  const forward = sock.forwardContext ? await sock.forwardContext() : undefined;
  const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n${commandCenter()}`;
  await sendButtons(sock, jid, msg, {
    raw: true,
    text,
    footer: menuFooter(),
    image: bannerImage() || undefined,
    contextInfo: forward,
    // Keep two primary buttons in-thread; owner and website actions are grouped under Developer.
    messageParams: { bottom_sheet: { in_thread_buttons_limit: 2, divider_indices: [0, 1, 2], list_title: `${BOT_NAME} Menu`, button_title: "Developer" } },
    buttons: [
      {
        text: "Select Menu Category",
        sections: [{
          title: "Choose A Category",
          highlight: BOT_NAME.toUpperCase(),
          rows: [
            ...CATEGORIES.map((c) => ({ title: `◈ ${c.title}`, description: `${categoryCount(c)} commands`, id: `${PREFIX}${c.cmd}` })),
            { title: "◈ ALL MENU", description: `${require("./index").registry.size} commands`, id: `${PREFIX}allmenu` },
          ],
        }],
      },
      { text: "Join Channel", url: CHANNEL_URL },
      { text: "Owner", id: `${PREFIX}owner` },
      { text: "View Website", url: WEBSITE_URL },
    ],
  });
};

// ── per-category menus: plain image + text, no forwarding, no buttons ──
async function sendPlain(sock, msg, jid, text) {
  const img = bannerImage();
  // Interactive messages carry the banner and the complete menu text together.
  if (img) {
    return sendButtons(sock, jid, msg, {
      raw: true, image: img, text, footer: menuFooter(),
      buttons: [{ text: "Main Menu", id: `${PREFIX}menu` }],
    });
  }
  return sock.sendMessage(jid, { text }, { quoted: msg });
}
for (const cat of CATEGORIES) {
  handlers[cat.cmd] = async ({ sock, msg, jid, startTime }) => {
    const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n${commandCenter()}\n\n╭━━〔 ${cat.emoji} ${cat.title} 〕━━╮\n┃ Use ${PREFIX}menu to return\n╰━━━━━━━━━━━━━━━━━━━━━━━╯\n\n${categoryText(cat)}\n\n${menuFooter()}`;
    await sendPlain(sock, msg, jid, text);
  };
}
handlers["mainmenu"] = handlers[CATEGORIES[0].cmd];
// .menu2 / .allmenu — every command in one go (the classic full menu). Plain image + text, not forwarded.
handlers["menu2"] = handlers["allmenu"] = async ({ sock, msg, jid, startTime }) => {
  await sendPlain(sock, msg, jid, buildMenu(msg.pushName || "User", getRuntime(startTime)));
};

// ── .menu3 — classic profile card layout inspired by SILENT MD ──
const MENU3_IMAGE_URL = "https://i.ibb.co/QF03Xdzf/file-00000000a59481f5b6f81aca807fcb20.png";
handlers["menu3"] = async ({ sock, msg, jid, startTime }) => {
  let image = bannerImage();
  try {
    const remote = await urlToBuffer(MENU3_IMAGE_URL, { timeout: 25000 });
    image = await sharp(remote).resize(1280, 720, { fit: "cover", position: "centre" }).jpeg({ quality: 88 }).toBuffer();
  } catch (err) {
    console.warn("[menu3] Remote banner unavailable; using local menu image:", err.message);
  }

  const runtime = getRuntime(startTime);
  const greeting = `Hello ${msg.pushName || "User"}!`;
  const text = `${header(msg.pushName || "User", runtime)}

${commandCenter()}

MOONIX MD

${greeting}

『 ボット情報 • INFO BOT 』
◦ Name : ${BOT_NAME}
◦ Owner : ${AUTHOR}
◦ Version : ${require("../package.json").version}
◦ Mode : Public
◦ Prefix : [ ${PREFIX} ]
◦ Runtime : NodeJS (${runtime})
◦ Library : Baileys
◦ Commands : ${require("./index").registry.size}

${menuFooter()}`;

  await sendButtons(sock, jid, msg, {
    raw: true,
    image: image || undefined,
    text,
    footer: menuFooter(),
    buttons: [
      { text: "▢ MOONIX MD", copyCode: `${BOT_NAME} | ${PREFIX}menu`, id: "copy_moonix_tag" },
      { text: "↶ 📂 Categories", id: `${PREFIX}menu` },
      { text: "↶ 📌 Ping", id: `${PREFIX}ping` },
    ],
  });
};

// ── .menu4 — MNI (Moonix Native Interface), a separate category command center ──
handlers["menu4"] = async ({ sock, msg, jid, startTime }) => {
  const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n${commandCenter()}\n\n╭━━〔 MOONIX NATIVE INTERFACE 〕━━╮\n┃ MENU 04 • MNI v1.0\n╰━━━━━━━━━━━━━━━━━━━━━━━╯\n\nSelect a module to open its command space.`;
  await sendButtons(sock, jid, msg, {
    raw: true, image: bannerImage() || undefined, text,
    footer: menuFooter(),
    messageParams: { bottom_sheet: { in_thread_buttons_limit: 2, list_title: "MNI • Modules", button_title: "Explore Moonix" } },
    buttons: [
      { text: "Explore Categories", sections: [{ title: "MOONIX MODULES", highlight: "MNI", rows: CATEGORIES.map((c) => ({ title: `${c.emoji} ${c.title}`, id: `${PREFIX}${c.cmd}` })).concat([{ title: "📚 ALL COMMANDS", id: `${PREFIX}menu2` }]) }] },
      { text: "⚡ Quick Ping", id: `${PREFIX}ping` },
      { text: "◈ Menu 03", id: `${PREFIX}menu3` },
    ],
  });
};


// ── .menu5 — MOONIX swipeable category carousel (Menu 05) ──
handlers["menu5"] = async ({ sock, msg, jid, startTime }) => {
  const IM = proto.Message.InteractiveMessage;
  const image = bannerImage();
  const runtime = getRuntime(startTime);
  const cards = [];

  // Upload the shared banner once, then reuse its image message across cards.
  let imageMessage = null;
  if (image) {
    try {
      const media = await generateWAMessageContent({ image }, { upload: sock.waUploadToServer });
      imageMessage = media.imageMessage;
    } catch (err) {
      console.warn("[menu5] Banner upload failed:", err.message);
    }
  }

  for (const cat of CATEGORIES) {
    const count = categoryCount(cat);
    const cardHeader = imageMessage
      ? IM.Header.create({ hasMediaAttachment: true, imageMessage })
      : IM.Header.create({ title: `MOONIX • ${cat.title}`, hasMediaAttachment: false });
    cards.push({
      header: cardHeader,
      body: IM.Body.create({ text: `${cat.emoji} ${cat.title}\n\n${count} command groups available.\nTap below to explore this category.` }),
      footer: IM.Footer.create({ text: `${BOT_NAME} • MENU 05` }),
      nativeFlowMessage: IM.NativeFlowMessage.create({
        buttons: [{
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({ display_text: "OPEN CATEGORY", id: `${PREFIX}${cat.cmd}` }),
        }],
      }),
    });
  }

  // Keep the carousel within WhatsApp's commonly supported card limit.
  const carousel = IM.CarouselMessage.create({ cards: cards.slice(0, 10), messageVersion: 1 });
  try {
    await relayNative(sock, jid, msg, IM.create({
      body: IM.Body.create({ text: `${header(msg.pushName || "User", runtime)}\n\n${commandCenter()}\n\nSwipe left or right to browse ${cards.length} categories.` }),
      footer: IM.Footer.create({ text: menuFooter() }),
      header: IM.Header.create({ title: "MOONIX CATEGORY CAROUSEL", hasMediaAttachment: false }),
      carouselMessage: carousel,
    }));
  } catch (err) {
    console.warn("[menu5] Carousel unavailable; using category list:", err.message);
    await sendButtons(sock, jid, msg, {
      raw: true,
      text: `${header(msg.pushName || "User", runtime)}\n\n${commandCenter()}\n\nSwipeable carousel is unavailable on this WhatsApp/Baileys client. Use this category picker instead.`,
      footer: menuFooter(),
      buttons: [{
        text: "Browse Categories",
        sections: [{
          title: "MOONIX CATEGORIES",
          rows: CATEGORIES.map((cat) => ({ title: `${cat.emoji} ${cat.title}`, id: `${PREFIX}${cat.cmd}` })),
        }],
      }],
    });
  }
};

const exportsExtra = { buildMenu, CATEGORIES };

module.exports = Object.assign({
  category: "menu",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
