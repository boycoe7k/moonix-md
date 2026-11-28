// commands/menu.js — menu commands (split out of the old commands.js).
const { AUTHOR, BOT_NAME, MENU_IMAGE_PATH, OWNER, PREFIX, getRuntime, reply, wrapCaption } = require("../lib/helpers");

const handlers = {};


const fs = require("fs");

function buildMenu(pushName, runtime) {
  return `╭━〔${BOT_NAME}〕━⬣
┃ [] STATUS  : ONLINE
┃ [] RUNTIME : ${runtime}
┃ [] USER    : ${pushName}
┃ [] DEV     : ${AUTHOR}
┃ [] SITE    : nexora.zone.id
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 📥 DOWNLOADS 〕━━⬣
┃➤ ${PREFIX}yt
┃➤ ${PREFIX}play <query>
┃➤ ${PREFIX}song 
┃➤ ${PREFIX}video 
┃➤ ${PREFIX}tt
┃➤ ${PREFIX}ig / ${PREFIX}reel
┃➤ ${PREFIX}fb 
┃➤ ${PREFIX}dl <url>
┃➤ ${PREFIX}wallpaper
┃➤ ${PREFIX}fullpp / ${PREFIX}getpp
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🎮 GAMES 〕━━⬣
┃➤ ${PREFIX}game
┃➤ ${PREFIX}game snake
┃➤ ${PREFIX}game tictactoe
┃➤ ${PREFIX}game memory
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🔎 SEARCH 〕━━⬣
┃➤ ${PREFIX}google
┃➤ ${PREFIX}bing 
┃➤ ${PREFIX}duckduckgo 
┃➤ ${PREFIX}yahoo 
┃➤ ${PREFIX}brave
┃➤ ${PREFIX}wiki
┃➤ ${PREFIX}define
┃➤ ${PREFIX}weather
┃➤ ${PREFIX}maps
┃➤ ${PREFIX}news
┃➤ ${PREFIX}pin <query> <count>
┃➤ ${PREFIX}ps <app>
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🖼️ IMAGE EDITOR 〕━━⬣
┃➤ ${PREFIX}crop
┃➤ ${PREFIX}resize
┃➤ ${PREFIX}rotate
┃➤ ${PREFIX}flip
┃➤ ${PREFIX}filter
┃➤ ${PREFIX}adjust
┃➤ ${PREFIX}text
┃➤ ${PREFIX}watermark
┃➤ ${PREFIX}imgedit
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🎬 VIDEO EDITOR 〕━━⬣
┃➤ ${PREFIX}trim
┃➤ ${PREFIX}speed
┃➤ ${PREFIX}vidfilter
┃➤ ${PREFIX}mute 
┃➤ ${PREFIX}volume
┃➤ ${PREFIX}videdit
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🎨 MEDIA TOOLS 〕━━⬣
┃➤ ${PREFIX}sticker
┃➤ ${PREFIX}tosticker
┃➤ ${PREFIX}toimg
┃➤ ${PREFIX}toaudio
┃➤ ${PREFIX}compress
┃➤ ${PREFIX}enhance
┃➤ ${PREFIX}blur
┃➤ ${PREFIX}removebg
┃➤ ${PREFIX}tourl
┃➤ ${PREFIX}savesticker
┃➤ ${PREFIX}stickreact <id> <n>
┃➤ ${PREFIX}stickerlist
┃➤ ${PREFIX}delsticker <id>
╰━━━━━━━━━━━━━━━━━━━━⬣

  ╭━━〔 🎙️ VOICE & AI 〕━━⬣
  ┃➤ ${PREFIX}tts
  ┃➤ ${PREFIX}stt
  ┃➤ ${PREFIX}vtr
  ┃➤ ${PREFIX}tr
  ┃➤ ${PREFIX}detect
  ┃➤ ${PREFIX}ai 
  ┃➤ ${PREFIX}gpt /
  ┃➤ ${PREFIX}ask
  ┃➤ ${PREFIX}gemini /
  ┃➤ ${PREFIX}deepseek
  ┃➤ ${PREFIX}summarize 
  ┃➤ ${PREFIX}rewrite /
  ┃➤  ${PREFIX}explain
  ┃➤ ${PREFIX}image <prompt>
  ┃➤ ${PREFIX}suno (official API pending)
  ╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 👑 GROUP MANAGER 〕━━⬣ (admins only)
┃➤ ${PREFIX}gcstatus 
┃➤ ${PREFIX}groupinfo
┃➤ ${PREFIX}kick 
┃➤ ${PREFIX}promote 
┃➤ ${PREFIX}demote
┃➤ ${PREFIX}add
┃➤ ${PREFIX}mute 
┃➤ ${PREFIX}unmute
┃➤ ${PREFIX}link 
┃➤ ${PREFIX}revoke
┃➤ ${PREFIX}tag
┃➤ ${PREFIX}tagall
┃➤ ${PREFIX}kickall
┃➤ ${PREFIX}kill
┃➤ ${PREFIX}vv
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 ⚙️ SETTINGS 〕━━⬣ (per chat)
┃➤ ${PREFIX}welcome on/off
┃➤ ${PREFIX}goodbye on/off
┃➤ ${PREFIX}autoreact on/off
┃➤ ${PREFIX}antibadword on/off
┃➤ ${PREFIX}antilink on/off
┃➤ ${PREFIX}antidelete on/dm/off
┃➤ ${PREFIX}autovv on/off
┃➤ ${PREFIX}autostatus (bot-wide)
┃➤ ${PREFIX}anticall (bot-wide)
┃➤ ${PREFIX}ghoststatus (bot-wide)
┃➤ ${PREFIX}settings
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 👻 GHOST STATUS 〕━━⬣
┃➤ ${PREFIX}sv (reply to a status/media)
┃➤ ${PREFIX}statuslist
┃➤ ${PREFIX}ghost
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🚀 BOOST 〕━━⬣ (owner)
┃➤ ${PREFIX}boost <link> <n> <time> <emoji>
┃➤ ${PREFIX}gpreact
┃➤ ${PREFIX}gpvote
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🔐 TEMP NUMBERS 〕━━⬣
┃➤ ${PREFIX}countries
┃➤ ${PREFIX}numbers
┃➤ ${PREFIX}otp
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 🛠 TOOLS 〕━━⬣
┃➤ ${PREFIX}calc
┃➤ ${PREFIX}flip 
┃➤ ${PREFIX}roll 
┃➤ ${PREFIX}8ball
┃➤ ${PREFIX}joke
┃➤ ${PREFIX}quote 
┃➤ ${PREFIX}fact
┃➤ ${PREFIX}reverse 
┃➤ ${PREFIX}upper 
┃➤ ${PREFIX}lower
┃➤ ${PREFIX}id 
┃➤ ${PREFIX}whoami
┃➤ ${PREFIX}ping 
┃➤ ${PREFIX}alive 
┃➤ ${PREFIX}uptime
┃➤ ${PREFIX}delete / ${PREFIX}del (reply to my msg)
╰━━━━━━━━━━━━━━━━━━━━⬣

╭━━〔 👑 OWNER 〕━━⬣
┃➤ ${PREFIX}owner
┃➤ ${PREFIX}broadcast
┃➤ ${PREFIX}restart
┃➤ ${PREFIX}block 
┃➤ ${PREFIX}unblock
┃➤ ${PREFIX}setbotpp
╰━━━━━━━━━━━━━━━━━━━━⬣

_"${BOT_NAME} By ${AUTHOR}"_`;
}

// .menu is the ONLY message that is dressed up as "forwarded from the channel".
// It stays plain text (image + caption) with no buttons.
handlers["menu"] = handlers["help"] = async ({ sock, msg, jid, startTime }) => {
  const menu = buildMenu(msg.pushName || "User", getRuntime(startTime));
  const forward = sock.forwardContext ? await sock.forwardContext() : undefined;
  try {
    const buf = fs.readFileSync(MENU_IMAGE_PATH);
    await sock.sendMessage(jid, { image: buf, caption: menu, ...(forward ? { contextInfo: forward } : {}) }, { quoted: msg });
  } catch {
    await sock.sendMessage(jid, { text: wrapCaption(menu), ...(forward ? { contextInfo: forward } : {}) }, { quoted: msg });
  }
};

const exportsExtra = { buildMenu };

module.exports = Object.assign({
  category: "menu",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
