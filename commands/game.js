// commands/game.js — game commands (split out of the old commands.js).
const { BOT_NAME, PREFIX, gamesBase, reply, sendButtons } = require("../lib/helpers");
const GAMES = {
  snake: { title: "🐍 Snake", file: "snake.html" },
  tictactoe: { title: "❌⭕ Tic Tac Toe (vs bot)", file: "tictactoe.html" },
  memory: { title: "🧠 Memory Match", file: "memory.html" },
};

const handlers = {};

handlers["game"] = handlers["games"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const base = gamesBase();
    const pick = GAMES[(parts[0] || "").toLowerCase()];
    if (!base) return reply(sock, msg, "❌ *Games aren't available:* set GAMES_BASE_URL (or deploy with a public domain).");
    if (pick) {
      return sendButtons(sock, jid, msg, { text: `${pick.title}\nTap to play in your browser.`, footer: BOT_NAME, buttons: [{ text: "▶ Play", url: `${base}/games/${pick.file}` }] });
    }
    await sendButtons(sock, jid, msg, {
      text: "🎮 *GAME MENU*\nPick a game. It opens in WhatsApp's in-app browser.",
      footer: BOT_NAME,
      buttons: Object.entries(GAMES).map(([k, g]) => ({ text: g.title, id: `${PREFIX}game ${k}` })),
    });
    return;
  }
};


module.exports = Object.assign({
  category: "game",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
