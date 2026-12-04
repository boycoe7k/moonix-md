// commands/game.js — browser-based games served from the bot's /games route.
const { BOT_NAME, PREFIX, gamesBase, reply, sendButtons } = require("../lib/helpers");

const GAMES = {
  snake: { title: "🐍 Snake", file: "snake.html" },
  tictactoe: { title: "❌⭕ Tic Tac Toe vs Bot", file: "tictactoe.html" },
  memory: { title: "🧠 Memory Match", file: "memory.html" },
  reaction: { title: "⚡ Reaction Rush", file: "reaction.html" },
  taprace: { title: "👆 Tap Sprint", file: "taprace.html" },
  guess: { title: "🔢 Number Hunter", file: "guess.html" },
  math: { title: "🧮 Math Dash", file: "math.html" },
  color: { title: "🎨 Color Clash", file: "color.html" },
  simon: { title: "🔊 Simon Sequence", file: "simon.html" },
  lights: { title: "💡 Lights Out", file: "lights.html" },
  rps: { title: "✊ Rock Paper Scissors", file: "rps.html" },
  higherlower: { title: "📈 Higher or Lower", file: "higherlower.html" },
  whack: { title: "🐹 Whack-a-Mole", file: "whack.html" },
  sequence: { title: "🧠 Sequence Recall", file: "sequence.html" },
  mines: { title: "💣 Mini Mines", file: "mines.html" },
  connect4: { title: "🔴 Connect Four", file: "connect4.html" },
  fifteen: { title: "🔢 15 Puzzle", file: "fifteen.html" },
  pong: { title: "🏓 Pocket Pong", file: "pong.html" },
  dodge: { title: "🚀 Neon Dodge", file: "dodge.html" },
  stack: { title: "🏗️ Stack Tower", file: "stack.html" },
  breakout: { title: "🧱 Brick Breaker", file: "breakout.html" },
  orbit: { title: "🪐 Orbit Timing", file: "orbit.html" },
  typing: { title: "⌨️ Typing Blitz", file: "typing.html" },
};

const handlers = {};
handlers["game"] = handlers["games"] = async ({ sock, msg, jid, parts }) => {
  const base = gamesBase();
  if (!base) return reply(sock, msg, "❌ *Games aren't available:* set GAMES_BASE_URL (or deploy with a public domain).");
  const key = (parts[0] || "").toLowerCase();
  const pick = GAMES[key];
  if (pick) {
    return sendButtons(sock, jid, msg, {
      text: `${pick.title}\nTap below to play in your browser.`,
      footer: BOT_NAME,
      buttons: [{ text: "▶ Play game", url: `${base}/games/${pick.file}` }],
    });
  }
  return sendButtons(sock, jid, msg, {
    text: `🎮 *MOONIX ARCADE*\n\n${Object.keys(GAMES).length} games are ready. Browse the full catalogue, or open a game directly with ${PREFIX}game <name>.`,
    footer: BOT_NAME,
    buttons: [{ text: "Browse all games", url: `${base}/games/` }],
  });
};

module.exports = { category: "game", commands: handlers, games: GAMES, buttons: [] };
