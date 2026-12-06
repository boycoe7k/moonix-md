// commands/fun.js — fun commands (split out of the old commands.js).
const { PREFIX, reply } = require("../lib/helpers");

const handlers = {};

handlers["roll"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    reply(sock, msg, `🎲 *You rolled:* ${1 + Math.floor(Math.random() * 6)}`);
    return;
  }
};

handlers["8ball"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}8ball <question>`);
    const answers = ["Yes.", "No.", "Definitely.", "Ask again later.", "Unlikely.", "Absolutely!", "I doubt it.", "It is certain."];
    reply(sock, msg, `🎱 ${answers[Math.floor(Math.random() * answers.length)]}`);
    return;
  }
};

const api = require("../lib/api");

handlers["joke"] = async ({ sock, msg }) => {
  try {
    const j = await api.randomJoke();
    reply(sock, msg, `😂 *Joke:*\n\n${j.setup}\n\n${j.punchline}`);
  } catch { reply(sock, msg, "❌ *Couldn't fetch a joke right now.*"); }
};
handlers["quote"] = async ({ sock, msg }) => {
  try {
    const q = await api.randomQuote();
    reply(sock, msg, `💬 *"${q.content}"*\n— ${q.author}`);
  } catch { reply(sock, msg, "❌ *Couldn't fetch a quote right now.*"); }
};
handlers["fact"] = async ({ sock, msg }) => {
  try {
    const f = await api.randomFact();
    reply(sock, msg, `💡 *Fact:* ${f.text}`);
  } catch { reply(sock, msg, "❌ *Couldn't fetch a fact right now.*"); }
};


// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['ship', 'roast', 'compliment', 'truth', 'dare', 'meme']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }

module.exports = Object.assign({
  category: "fun",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
