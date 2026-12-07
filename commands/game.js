// WhatsApp-native chat games. Boards and moves are sent as normal chat messages,
// following the text-based game flow used by Knightbot-MD.
const { PREFIX, getSender, numberOfJid, reply } = require("../lib/helpers");
const { sendHtmlCard } = require("../lib/html-card");
const { gamesBase } = require("../lib/helpers");

const games = new Map(); // chat JID -> active game
const handlers = {};
const words = ["javascript", "whatsapp", "moonix", "computer", "rainbow", "diamond", "football", "pineapple"];

function tttBoard(board) {
  const icons = board.map((v, i) => v === "X" ? "❎" : v === "O" ? "⭕" : `${i + 1}️⃣`);
  return `${icons.slice(0, 3).join("") }\n${icons.slice(3, 6).join("") }\n${icons.slice(6).join("")}`;
}
function tttWinner(board, mark) {
  return [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]].some(line => line.every(i => board[i] === mark));
}
function playerTag(id) { return `@${numberOfJid(id)}`; }
function activeGame(jid, kind) { const game = games.get(jid); return game?.kind === kind ? game : null; }

handlers["arcade"] = async ({ sock, jid, msg }) => {
  const baseUrl = gamesBase() || (process.env.RENDER_EXTERNAL_URL ? process.env.RENDER_EXTERNAL_URL.replace(/\/$/, "") : "");
  if (!baseUrl) return reply(sock, msg, "MOONIX ARCADE\n\nSet GAMES_BASE_URL to your public bot URL, then use .arcade again. The game hub is served from /games/.");
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  *{box-sizing:border-box}body{margin:0;padding:18px;background:#10131b;color:#f5f7fb;font:15px Arial,sans-serif}
  .wrap{max-width:520px;margin:auto}.brand{font-size:12px;letter-spacing:3px;color:#77e2bb}.hero{padding:20px;border:1px solid #2b3945;border-radius:18px;background:linear-gradient(145deg,#1b2930,#171a26)}
  h1{margin:8px 0;font-size:27px}.muted{color:#aab7c2;line-height:1.5}.grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px}
  a{display:block;text-decoration:none;color:#f7fffb;background:#202d34;border:1px solid #344b50;padding:14px;border-radius:12px;font-weight:700}
  a span{display:block;color:#9eb6b4;font-size:11px;font-weight:400;margin-top:5px}.foot{margin-top:15px;color:#82929d;font-size:11px}
  </style></head><body><main class="wrap"><section class="hero"><div class="brand">MOONIX MD · ARCADE</div><h1>Choose your game</h1><div class="muted">A collection of lightweight browser games. Open a game below to start playing.</div><div class="grid">
  <a href="${baseUrl}/games/snake.html">Snake<span>Classic arcade</span></a>
  <a href="${baseUrl}/games/pong.html">Pong<span>Retro challenge</span></a>
  <a href="${baseUrl}/games/breakout.html">Breakout<span>Break the wall</span></a>
  <a href="${baseUrl}/games/memory.html">Memory<span>Test your recall</span></a>
  <a href="${baseUrl}/games/tictactoe.html">Tic-Tac-Toe<span>Classic strategy</span></a>
  <a href="${baseUrl}/games/index.html">All games<span>Explore the arcade</span></a>
  </div><div class="foot">MOONIX MD · Game links open in your browser.</div></section></main></body></html>`;
  try {
    await sendHtmlCard(sock, jid, { title: "MOONIX ARCADE", html, trustedSources: ["nixel.dev"] });
  } catch (error) {
    console.error("[arcade] HTML rich response failed:", error.message);
    return reply(sock, msg, `MOONIX ARCADE\n\nOpen the game hub: ${baseUrl}/games/`);
  }
};

handlers["game"] = handlers["games"] = async (ctx) => {
  const { sock, msg, jid, parts } = ctx;
  const choice = (parts[0] || "").toLowerCase();
  if (!choice || ["list", "help"].includes(choice)) {
    return reply(sock, msg, `🎮 *WHATSAPP CHAT GAMES*\n\n${PREFIX}game ttt — start or join Tic-Tac-Toe (two players)\n${PREFIX}game hangman — start Hangman\n${PREFIX}game number — start Number Hunt\n\nMoves: ${PREFIX}move <1-9>, ${PREFIX}guess <letter/number>, ${PREFIX}surrender\n\nGames run right here in chat; no browser link is needed.`);
  }
  if (["ttt", "tictactoe"].includes(choice)) {
    const sender = getSender(msg);
    let game = activeGame(jid, "ttt");
    if (!game) {
      game = { kind: "ttt", board: Array(9).fill(null), players: [sender], turn: 0 };
      games.set(jid, game);
      return reply(sock, msg, `⏳ *TIC-TAC-TOE ROOM OPEN*\n\n${playerTag(sender)} is ❎. Another player: send ${PREFIX}game ttt to join.\n\n${tttBoard(game.board)}\n\nUse ${PREFIX}move <1-9> to play.`, [sender]);
    }
    if (game.kind !== "ttt" || game.players.length > 1) return reply(sock, msg, "❌ A game is already in progress in this chat.");
    if (game.players[0] === sender) return reply(sock, msg, "You already opened this Tic-Tac-Toe room. Ask another player to join.");
    game.players.push(sender);
    return sock.sendMessage(jid, { text: `🎮 *TIC-TAC-TOE STARTED*\n\n❎ ${playerTag(game.players[0])}\n⭕ ${playerTag(game.players[1])}\n\n${tttBoard(game.board)}\n\n${playerTag(game.players[0])} plays first. Use ${PREFIX}move <1-9>.`, mentions: game.players }, { quoted: msg });
  }
  if (choice === "hangman") {
    const word = words[Math.floor(Math.random() * words.length)];
    games.set(jid, { kind: "hangman", word, guessed: new Set(), misses: 0, maxMisses: 6 });
    return reply(sock, msg, `🪢 *HANGMAN STARTED*\n\nWord: ${"_ ".repeat(word.length).trim()}\nGuesses left: 6\n\nUse ${PREFIX}guess <letter>. ${PREFIX}surrender to quit.`);
  }
  if (["number", "guess"].includes(choice)) {
    const answer = Math.floor(Math.random() * 100) + 1;
    games.set(jid, { kind: "number", answer, tries: 0 });
    return reply(sock, msg, `🔢 *NUMBER HUNT STARTED*\n\nI'm thinking of a number from 1 to 100. Use ${PREFIX}guess <number>.`);
  }
  return reply(sock, msg, `Unknown game. Use ${PREFIX}game to see the WhatsApp games.`);
};

handlers["move"] = async ({ sock, msg, jid, text }) => {
  const game = activeGame(jid, "ttt");
  const sender = getSender(msg);
  const pos = Number(text) - 1;
  if (!game || game.players.length < 2) return reply(sock, msg, `No active Tic-Tac-Toe game. Start one with ${PREFIX}game ttt.`);
  if (!game.players.includes(sender)) return reply(sock, msg, "You are not one of the players in this game.");
  if (game.players[game.turn] !== sender) return reply(sock, msg, "❌ It is not your turn.");
  if (!Number.isInteger(pos) || pos < 0 || pos > 8 || game.board[pos]) return reply(sock, msg, `Choose an empty square from 1 to 9.\n\n${tttBoard(game.board)}`);
  const mark = game.turn === 0 ? "X" : "O";
  game.board[pos] = mark;
  const won = tttWinner(game.board, mark);
  const tie = !won && game.board.every(Boolean);
  if (won || tie) {
    games.delete(jid);
    const outcome = won ? `🏆 ${playerTag(sender)} (${mark}) wins!` : "🤝 The game is a draw!";
    return sock.sendMessage(jid, { text: `🎮 *TIC-TAC-TOE*\n\n${outcome}\n\n${tttBoard(game.board)}\n\nStart another with ${PREFIX}game ttt.`, mentions: game.players }, { quoted: msg });
  }
  game.turn = 1 - game.turn;
  return sock.sendMessage(jid, { text: `🎮 *TIC-TAC-TOE*\n\n${tttBoard(game.board)}\n\nNext: ${playerTag(game.players[game.turn])} (${game.turn ? "⭕" : "❎"}) — ${PREFIX}move <1-9>`, mentions: game.players }, { quoted: msg });
};

handlers["guess"] = async ({ sock, msg, jid, text }) => {
  const game = games.get(jid);
  if (!game || !["hangman", "number"].includes(game.kind)) return reply(sock, msg, `No active guessing game. Use ${PREFIX}game hangman or ${PREFIX}game number.`);
  const guess = String(text || "").trim().toLowerCase();
  if (game.kind === "number") {
    if (!/^\d+$/.test(guess) || Number(guess) < 1 || Number(guess) > 100) return reply(sock, msg, `Guess a whole number from 1 to 100: ${PREFIX}guess <number>`);
    game.tries++;
    if (Number(guess) === game.answer) {
      games.delete(jid);
      return reply(sock, msg, `🎉 Correct! The number was ${game.answer}. It took ${game.tries} guess(es).`);
    }
    return reply(sock, msg, `${Number(guess) < game.answer ? "⬆️ Higher" : "⬇️ Lower"}. Try again with ${PREFIX}guess <number>.`);
  }
  if (!/^[a-z]$/.test(guess)) return reply(sock, msg, `Guess one letter: ${PREFIX}guess <letter>`);
  if (game.guessed.has(guess)) return reply(sock, msg, `You already guessed ${guess}.`);
  game.guessed.add(guess);
  if (!game.word.includes(guess)) game.misses++;
  const shown = [...game.word].map(c => game.guessed.has(c) ? c : "_").join(" ");
  if (!shown.includes("_")) {
    games.delete(jid);
    return reply(sock, msg, `🎉 You got it! The word was *${game.word}*.\n\n${shown}`);
  }
  if (game.misses >= game.maxMisses) {
    games.delete(jid);
    return reply(sock, msg, `💀 Game over! The word was *${game.word}*.\n\n${shown}`);
  }
  return reply(sock, msg, `${game.word.includes(guess) ? "✅ Good guess" : "❌ Not in the word"}\n\n${shown}\nGuesses left: ${game.maxMisses - game.misses}\nUsed: ${[...game.guessed].join(", ")}`);
};

handlers["surrender"] = async ({ sock, msg, jid }) => {
  const game = games.get(jid);
  if (!game) return reply(sock, msg, "There is no active game in this chat.");
  games.delete(jid);
  return reply(sock, msg, game.kind === "hangman" ? `Game ended. The word was *${game.word}*.` : game.kind === "number" ? `Game ended. The number was *${game.answer}*.` : "Tic-Tac-Toe room closed.");
};

async function handleText(ctx) {
  const game = games.get(ctx.jid);
  const text = String(ctx.rawText || "").trim();
  if (!game) return false;
  if (game.kind === "ttt" && /^[1-9]$/.test(text)) {
    await handlers.move({ ...ctx, text });
    return true;
  }
  if (game.kind === "hangman" && /^[a-z]$/i.test(text)) {
    await handlers.guess({ ...ctx, text });
    return true;
  }
  if (game.kind === "number" && /^\d+$/.test(text)) {
    await handlers.guess({ ...ctx, text });
    return true;
  }
  if (/^(surrender|give up)$/i.test(text)) {
    await handlers.surrender(ctx);
    return true;
  }
  return false;
}


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['rps', 'wordle', 'trivia', 'mathbattle', 'hangman', 'guessanime', 'guesssong', 'leaderboard']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }

module.exports = { category: "game", commands: handlers, buttons: [], games, handleText };
