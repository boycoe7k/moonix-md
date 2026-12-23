// commands/ai.js — ai commands (split out of the old commands.js).
const { PREFIX, getQuotedOrDirectMedia, reply, wrapCaption } = require("../lib/helpers");
const api = require("../lib/api");

async function handleImageGeneration(sock, msg, prompt) {
  try {
    const buf = await api.generateImage(prompt);
    await sock.sendMessage(msg.key.remoteJid, { image: buf, caption: wrapCaption(`🖼️ *Generated image*\n\nPrompt: ${prompt}`) }, { quoted: msg });
  } catch (err) {
    if (/unavailable/i.test(err.message)) return reply(sock, msg, `❌ *${err.message}*`);
    await reply(sock, msg, `❌ *Image generation failed:* ${err.response?.data?.error || err.message}`);
  }
}

async function handleAI(sock, msg, prompt, mode = "ai", provider = api.AI_PROVIDER) {
  const systemPrompts = {
    summarize: "Summarize the following text clearly and concisely, in your own words.",
    rewrite: "Rewrite the following text to be clearer and better written, preserving its meaning.",
    explain: "Explain the following in simple, easy-to-understand terms.",
  };
  try {
    const text = await api.askTextAI(prompt, { system: systemPrompts[mode] }, provider);
    if (text) await reply(sock, msg, `🤖 *Moonix AI:*\n\n${text}`);
  } catch (err) {
    await reply(sock, msg, `❌ ${err.message}`);
  }
}

async function handleTranslate(sock, msg, targetLang, text) {
  try {
    const out = await api.askTextAI(text, { system: `Translate the user's message into ${targetLang}. Reply with only the translation, nothing else.` });
    if (out) await reply(sock, msg, `🌐 *Translated (${targetLang}):*\n\n${out}`);
  } catch (err) {
    await reply(sock, msg, `❌ ${err.message}`);
  }
}

async function handleDetectLang(sock, msg, text) {
  try {
    const out = await api.askTextAI(text, { system: "Identify the language of the user's message. Reply with only the language name, nothing else." });
    if (out) await reply(sock, msg, `🌐 *Detected language:* ${out}`);
  } catch (err) {
    await reply(sock, msg, `❌ ${err.message}`);
  }
}

async function handleTTS(sock, msg, text) {
  if (!api.openai) return reply(sock, msg, "❌ *Caimex AI unavailable:* set `CAIMEX_API_KEY` in your deployment environment.");
  try {
    const buf = await api.textToSpeech(text);
    await sock.sendMessage(msg.key.remoteJid, { audio: buf, mimetype: "audio/mpeg", ptt: true }, { quoted: msg });
  } catch (err) {
    await reply(sock, msg, `❌ *Caimex TTS failed:* ${err.message}`);
  }
}

async function handleTranscribe(sock, msg, { translateTo } = {}) {
  if (!api.openai) return reply(sock, msg, "❌ *Caimex AI unavailable:* set `CAIMEX_API_KEY` in your deployment environment.");
  const buf = await getQuotedOrDirectMedia(msg, "audio", sock);
  if (!buf) return reply(sock, msg, `❌ *Reply to a voice note with* \`${PREFIX}stt\``);
  try {
    const transcript = await api.transcribeAudio(buf);
    if (translateTo) {
      const translated = await api.askTextAI(transcript, { system: `Translate this into ${translateTo}. Reply with only the translation.` });
      return reply(sock, msg, `🎙️ *Transcript:*\n${transcript}\n\n🌐 *Translated (${translateTo}):*\n${translated}`);
    }
    await reply(sock, msg, `🎙️ *Transcript:*\n\n${transcript}`);
  } catch (err) {
    await reply(sock, msg, `❌ *Caimex transcription failed:* ${err.message}`);
  }
}

const handlers = {};

handlers["ai"] = handlers["gpt"] = handlers["ask"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if ((cmd === "ai" || cmd === "gpt" || cmd === "ask") && ["on", "off"].includes(String(text || "").trim().toLowerCase())) {
      if (!isOwner) return reply(sock, msg, "❌ *Owner only.*");
      const value = String(text).trim().toLowerCase() === "on";
      db.setGlobal("ai", value);
      return reply(sock, msg, `✅ *AI automation* is now ${value ? "ON" : "OFF"}. The provider can be connected later without changing this toggle.`);
    }
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <query>`);
    await handleAI(sock, msg, text, "ai");
    return;
  }
};

handlers["gemini"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}gemini <query>`);
    await handleAI(sock, msg, text, "ai");
    return;
  }
};

handlers["deepseek"] = handlers["deep"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <query>`);
    await handleAI(sock, msg, text, "ai");
    return;
  }
};

handlers["image"] = handlers["imagine"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <prompt>`);
    await handleImageGeneration(sock, msg, text);
    return;
  }
};

handlers["summarize"] = handlers["rewrite"] = handlers["explain"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <text>`);
    await handleAI(sock, msg, text, cmd);
    return;
  }
};

handlers["suno"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    return reply(sock, msg, "❌ *Suno integration is not enabled:* Suno does not currently provide a public self-serve API. Use Suno's official website, or provide an approved provider's official API documentation before connecting it.");
  }
};

handlers["tr"] = handlers["translate"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const [lang, ...rest] = parts;
    if (!lang || rest.length === 0) return reply(sock, msg, `❓ *Usage:* ${PREFIX}${cmd} <lang> <text>`);
    await handleTranslate(sock, msg, lang, rest.join(" "));
    return;
  }
};

handlers["detect"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}detect <text>`);
    await handleDetectLang(sock, msg, text);
    return;
  }
};

handlers["tts"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}tts <text>`);
    await handleTTS(sock, msg, text);
    return;
  }
};

handlers["stt"] = handlers["transcribe"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    await handleTranscribe(sock, msg);
    return;
  }
};

handlers["vtr"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}vtr <lang> (reply to a voice note)`);
    await handleTranscribe(sock, msg, { translateTo: text });
    return;
  }
};



// MOONIX MD v2.2.0 additions — merged into this existing category.
const v22Commands = require("../lib/v22-commands").commands;
for (const name of ['vision', 'pdfai', 'codefix', 'rephrase', 'story', 'quizai', 'askweb']) { if (!handlers[name] && v22Commands[name]) handlers[name] = v22Commands[name]; }

module.exports = Object.assign({
  category: "ai",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
