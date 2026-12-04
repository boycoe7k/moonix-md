// commands/menu.js — all MOONIX menus use one compact, plain-text list design.
const { AUTHOR, BOT_NAME, PREFIX, getRuntime } = require("../lib/helpers");
const os = require("os");

const handlers = {};
const CATEGORIES = [
  { cmd: "toolsmenu", title: "MAIN & TOOLS", sections: [["TOOLS", "tools"], ["TEMP NUMBERS", "temp"]], main: true },
  { cmd: "dlmenu", title: "DOWNLOAD", sections: [["DOWNLOADS", "download"]] },
  { cmd: "searchmenu", title: "SEARCH & SPORTS", sections: [["SEARCH", "search"], ["SPORTS (.f* .b* need APIMOVIE_KEY · .sn* free)", "sports"]] },
  { cmd: "aimenu", title: "AI & VOICE", sections: [["VOICE & AI", "ai"]] },
  { cmd: "mediamenu", title: "MEDIA", sections: [["IMAGE EDITOR", "imageeditor"], ["VIDEO EDITOR", "videoeditor"], ["MEDIA & STICKERS", "media"]] },
  { cmd: "groupmenu", title: "GROUP & SETTINGS", sections: [["GROUP MANAGER (admins only)", "group"], ["SETTINGS (per chat)", "settings"]] },
  { cmd: "channelmenu", title: "CHANNEL & STATUS", sections: [["CHANNEL", "channel"], ["GHOST STATUS", "ghost"]] },
  { cmd: "gamemenu", title: "FUN & GAMES", sections: [["GAMES", "game"], ["FUN", "fun"]] },
  { cmd: "ownermenu", title: "OWNER & BOOST", sections: [["OWNER", "owner"], ["BOOST (owner)", "boost"]] },
];
function sectionLines(file) {
  const { modules } = require("./index");
  const mod = modules[file];
  if (!mod) return [];
  return Object.keys(mod.commands || {}).map((name) => `${PREFIX}${name}`);
}

function cleanTitle(title) {
  return String(title).replace(/\s*\([^)]*\)\s*/g, " ").trim();
}
function listSection(title, lines) {
  if (!lines.length) return "";
  return `╭━━〔 ✧ ${cleanTitle(title)} ✧ 〕━━╮\n${lines.map((line) => `┃ ➤ ${line}`).join("\n")}\n╰━━━━━━━━━━━━━━━━━━━━╯`;
}
function fileSection(title, file) {
  return listSection(title, sectionLines(file));
}
function menuIndex() {
  const menuLines = [
    `${PREFIX}menu`, `${PREFIX}help`,
    `${PREFIX}menu2`, `${PREFIX}allmenu`,
    `${PREFIX}menu3`, `${PREFIX}menu4`, `${PREFIX}menu5`,
    ...CATEGORIES.map((category) => `${PREFIX}${category.cmd}`),
  ];
  return listSection("⌂ MENUS", menuLines);
}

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
function menuFooter() {
  return `© ${BOT_NAME} • ${AUTHOR.replace(/ x /g, " × ").toUpperCase()}`;
}

function allSections() {
  const sections = [menuIndex()];
  for (const category of CATEGORIES) {
    if (category.main) sections.push(...category.sections.map(([title, file]) => fileSection(title, file)));
    else sections.push(...category.sections.map(([title, file]) => fileSection(title, file)));
  }
  return sections.filter(Boolean).join("\n\n");
}
function buildMenu(pushName, runtime) {
  return `${header(pushName, runtime)}\n\n✧ SELECT A CATEGORY ✧\n\n╭───────────────────────╮\n│   ✦ MOONIX ECOSYSTEM  │\n╰───────────────────────╯\n\n${allSections()}\n\n${menuFooter()}`;
}
function buildCategoryMenu(pushName, runtime, category) {
  const body = [
    ...(category.main ? [menuIndex()] : []),
    ...category.sections.map(([title, file]) => fileSection(title, file)),
  ].filter(Boolean).join("\n\n");
  return `${header(pushName, runtime)}\n\n✧ ${category.title} ✧\n\n${body}\n\n${menuFooter()}`;
}
async function sendPlain(sock, msg, text) {
  return sock.sendMessage(msg.key.remoteJid, { text }, { quoted: msg });
}

// Every menu alias returns the same full text list. No image, forwarded context,
// button payload, dropdown, carousel, or separate menu presentation is sent.
const sendFullMenu = async ({ sock, msg, startTime }) =>
  sendPlain(sock, msg, buildMenu(msg.pushName || "User", getRuntime(startTime)));
handlers.menu = handlers.help = handlers.menu2 = handlers.allmenu = handlers.menu3 = handlers.menu4 = handlers.menu5 = sendFullMenu;
for (const category of CATEGORIES) {
  handlers[category.cmd] = async ({ sock, msg, startTime }) =>
    sendPlain(sock, msg, buildCategoryMenu(msg.pushName || "User", getRuntime(startTime), category));
}
handlers.mainmenu = handlers[CATEGORIES[0].cmd];

module.exports = { category: "menu", commands: handlers, buttons: [], buildMenu, CATEGORIES };
