// commands/menu.js — menu commands (split out of the old commands.js).
const { AUTHOR, BOT_NAME, MENU_IMAGE_PATH, OWNER, PREFIX, getRuntime, reply, sendButtons } = require("../lib/helpers");

const handlers = {};


const fs = require("fs");
const os = require("os");

// ═══ MENU SYSTEM ═══
// .menu / .help  → main menu (image + stats) with a "Select Menu Category" list, Join Channel link and Owner button
// .dlmenu .searchmenu ...  → each category's own menu (plain image + text, built from the registered commands)
// .menu2 / .allmenu → every command in one go (the classic full menu)
const CHANNEL_URL = `https://whatsapp.com/channel/${process.env.CHANNEL_INVITE_CODE || "0029VbBxPYN2kNFj3I1H1e0f"}`;
const WEBSITE_URL = "https://mxbot.netfy.co.zw";

// Usage hints shown next to a command name in the menus.
const HINTS = {
  play: "<query>", song: "<query|url>", video: "<query|url>", yt: "<url|query>", dl: "<url> [audio]", ssstik: "<url> [hd|sd|nowm|mp3]",
  pin: "<query> <count>", ps: "<app>", wiki: "<topic>", define: "<word>", weather: "<city>", stickreact: "<id> <n>", delsticker: "<id>",
  tostickervid: "[audio url]", boost: "<link> <n> <time> <emoji>", gcstatus: "[nums|all] <text>", channelstatus: "<target> <text>",
  newsletter: "<channel link>", wtheme: "<image|url|off>", btheme: "<colour|bubble n|off>", meta: "-add|-remove", accept: "all|1,2", reject: "all|1,2",
  fstand: "<league>", bstand: "<league>", fmatchdetails: "<n>", bmatchdetails: "<n>", snnews: "[page|id]", snlive: "[football|basketball]",
  snfetch: "[live|news]", tts: "<text>", image: "<prompt>", tr: "<lang> <text>", numbers: "<country>", otp: "<number>", setbotpp: "(reply to image)",
  del: "(reply to my msg)",
};
const ON_OFF = new Set(["welcome", "goodbye", "autoreact", "antibadword", "antilink", "autovv", "autostatus", "anticall", "ghoststatus"]);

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
  return [...byFn.values()].map((names) => {
    const first = names[0];
    const hint = ON_OFF.has(first) ? "on/off" : first === "antidelete" ? "on/dm/off" : HINTS[first] || "";
    return `${names.map((n) => PREFIX + n).join(" / ")}${hint ? " " + hint : ""}`;
  });
}

const box = (title, lines) => `╭━━〔 ${title} 〕━━⬣\n${lines.map((l) => `┃➤ ${l}`).join("\n")}\n╰━━━━━━━━━━━━━━━━━━━━⬣`;

function mainSection() {
  const { modules } = require("./index");
  const cats = [...CATEGORIES.map((c) => PREFIX + c.cmd), PREFIX + "mainmenu"].join(" / ");
  return box("🏠 MENUS", [`${PREFIX}menu / ${PREFIX}help`, `${PREFIX}menu2 / ${PREFIX}allmenu`, cats]);
}

function categoryText(cat) {
  const blocks = [];
  if (cat.main) blocks.push(mainSection());
  for (const [title, file] of cat.sections) blocks.push(box(title, sectionLines(file)));
  return blocks.join("\n\n");
}
const categoryCount = (cat) => cat.sections.reduce((n, [, file]) => n + sectionLines(file).length, 0);

function header(pushName, runtime) {
  const { registry } = require("./index");
  const used = Math.round(process.memoryUsage().rss / 1048576);
  const total = Math.round(os.totalmem() / 1048576);
  return `╭━〔${BOT_NAME}〕━⬣
┃ [] STATUS   : ONLINE
┃ [] RUNTIME  : ${runtime}
┃ [] USER     : ${pushName}
┃ [] DEV      : ${AUTHOR}
┃ [] PREFIX   : ${PREFIX}
┃ [] RAM      : ${used}MB / ${total}MB
┃ [] COMMANDS : ${registry.size}
╰━━━━━━━━━━━━━━━━━━━━⬣`;
}

function buildMenu(pushName, runtime) {
  return `${header(pushName, runtime)}\n\n${CATEGORIES.map(categoryText).join("\n\n")}\n\n_"${BOT_NAME} By ${AUTHOR}"_`;
}

const bannerImage = () => { try { return fs.readFileSync(MENU_IMAGE_PATH); } catch { return null; } };

// ── .menu / .help — the ONLY message dressed up as forwarded from the channel ──
handlers["menu"] = handlers["help"] = async ({ sock, msg, jid, startTime }) => {
  const forward = sock.forwardContext ? await sock.forwardContext() : undefined;
  const text = `${header(msg.pushName || "User", getRuntime(startTime))}\n\n◈ Pick a category below`;
  await sendButtons(sock, jid, msg, {
    raw: true,
    text,
    footer: `© ${BOT_NAME} By ${AUTHOR}`,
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
  if (img && text.length <= 2800) return sock.sendMessage(jid, { image: img, caption: text }, { quoted: msg });
  if (img) await sock.sendMessage(jid, { image: img, caption: `${BOT_NAME} — full menu` }, { quoted: msg });
  return sock.sendMessage(jid, { text }, { quoted: img ? undefined : msg });
}
for (const cat of CATEGORIES) {
  handlers[cat.cmd] = async ({ sock, msg, jid }) => {
    const text = `╭━〔 ${cat.emoji} ${cat.title} 〕━⬣\n┃ Use ${PREFIX}menu to go back\n╰━━━━━━━━━━━━━━━━━━━━⬣\n\n${categoryText(cat)}\n\n_"${BOT_NAME} By ${AUTHOR}"_`;
    await sendPlain(sock, msg, jid, text);
  };
}
handlers["mainmenu"] = handlers[CATEGORIES[0].cmd];
// .menu2 / .allmenu — every command in one go (the classic full menu). Plain image + text, not forwarded.
handlers["menu2"] = handlers["allmenu"] = async ({ sock, msg, jid, startTime }) => {
  await sendPlain(sock, msg, jid, buildMenu(msg.pushName || "User", getRuntime(startTime)));
};

const exportsExtra = { buildMenu, CATEGORIES };

module.exports = Object.assign({
  category: "menu",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
