// commands/videoeditor.js — videoeditor commands (split out of the old commands.js).
const { PREFIX, parseKV, reply } = require("../lib/helpers");
const { runVideoOp } = require("../lib/editor");

const handlers = {};

handlers["trim"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const [start, end] = parts;
    if (start === undefined || end === undefined) return reply(sock, msg, `❓ *Usage:* ${PREFIX}trim <start_sec> <end_sec> (reply to a video)`);
    await runVideoOp(sock, msg, "trim", { start: Number(start), end: Number(end) });
    return;
  }
};

handlers["speed"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}speed <factor e.g. 1.5> (reply to a video)`);
    await runVideoOp(sock, msg, "speed", { factor: Number(text) });
    return;
  }
};

handlers["vidfilter"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const vFilterOps = ["grayscale", "sepia", "invert", "blur", "sharpen", "vignette"];
    if (!vFilterOps.includes(text)) return reply(sock, msg, `❓ *Usage:* ${PREFIX}vidfilter <${vFilterOps.join("|")}> (reply to a video)`);
    await runVideoOp(sock, msg, text);
    return;
  }
};

handlers["volume"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}volume <level e.g. 2.0> (reply to a video)`);
    await runVideoOp(sock, msg, "volume", { level: Number(text) });
    return;
  }
};

handlers["videdit"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const [vOpName, ...vOpArgs] = parts;
    if (!vOpName) return reply(sock, msg, `❓ *Usage:* ${PREFIX}videdit <op> key=value... (reply to a video)\nOps: trim, crop, resize, rotate, flip, speed, brightness, contrast, saturation, hue, grayscale, sepia, invert, blur, sharpen, vignette, volume, mute, fadeIn, fadeOut, text, watermark, audioReplace, audioMix`);
    await runVideoOp(sock, msg, vOpName, parseKV(vOpArgs.join(" ")));
    return;
  }
};

const requestedCommands = require("../lib/requested-support").featureCommands;
for (const name of ["videotrim", "videocut"]) {
  if (!handlers[name] && requestedCommands[name]) handlers[name] = requestedCommands[name];
}


module.exports = Object.assign({
  category: "videoeditor",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
