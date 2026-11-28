// commands/imageeditor.js — imageeditor commands (split out of the old commands.js).
const { PREFIX, getContextInfo, parseKV, reply } = require("../lib/helpers");
const { runImageOp } = require("../lib/editor");

const handlers = {};

handlers["crop"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    await runImageOp(sock, msg, "crop", parseKV(text));
    return;
  }
};

handlers["resize"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    await runImageOp(sock, msg, "resize", parseKV(text));
    return;
  }
};

handlers["rotate"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}rotate <angle> (reply to an image)`);
    await runImageOp(sock, msg, "rotate", { angle: Number(text) || 0 });
    return;
  }
};

handlers["filter"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const filterOps = ["grayscale", "sepia", "invert", "vignette", "pixelate", "mosaic", "posterize", "edgeDetect", "emboss", "noiseReduction"];
    const [fname, ...fargs] = parts;
    if (!filterOps.includes(fname)) return reply(sock, msg, `❓ *Usage:* ${PREFIX}filter <${filterOps.join("|")}>`);
    await runImageOp(sock, msg, fname, parseKV(fargs.join(" ")));
    return;
  }
};

handlers["adjust"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const adjustOps = ["brightness", "contrast", "saturation", "hue", "exposure", "sharpen", "blur", "temperature", "tint", "opacity"];
    const [aname, aval] = parts;
    if (!adjustOps.includes(aname)) return reply(sock, msg, `❓ *Usage:* ${PREFIX}adjust <${adjustOps.join("|")}> <value>`);
    await runImageOp(sock, msg, aname, { value: Number(aval) || 0 });
    return;
  }
};

handlers["blur"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    await runImageOp(sock, msg, "blur", { value: Number(text) || 5 });
    return;
  }
};

handlers["text"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}text <words> (reply to an image)`);
    await runImageOp(sock, msg, "text", { text, x: 20, y: 40, fontSize: 32, color: "#ffffff" });
    return;
  }
};

handlers["watermark"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    if (!text || !text.startsWith("http")) return reply(sock, msg, `❓ *Usage:* ${PREFIX}watermark <image url> (reply to base image)`);
    await runImageOp(sock, msg, "watermark", { imageUrl: text });
    return;
  }
};

handlers["imgedit"] = async function (ctx) {
  const { sock, msg, jid, rawText, isGroup, parts, cmd, text, db, session, settings, startTime, isOwner } = ctx;
  {
    const [opName, ...opArgs] = parts;
    if (!opName) return reply(sock, msg, `❓ *Usage:* ${PREFIX}imgedit <op> key=value... (reply to an image)\nOps: crop, rotate, straighten, flip, resize, brightness, saturation, hue, contrast, exposure, sharpen, blur, grayscale, sepia, invert, temperature, tint, opacity, pixelate, mosaic, posterize, edgeDetect, emboss, noiseReduction, vignette, text, rectangle, circle, line, arrow, watermark`);
    await runImageOp(sock, msg, opName, parseKV(opArgs.join(" ")));
    return;
  }
};

const { unwrap: unwrapMsg } = require("../lib/message");

// .flip — flips an image if one is attached/replied-to, otherwise flips a coin
// (the old build had both commands under the same name; the coin flip could never run).
handlers["flip"] = async ({ sock, msg, text }) => {
  const ctx = getContextInfo(msg);
  const quoted = ctx?.quotedMessage ? unwrapMsg(ctx.quotedMessage) : null;
  const direct = unwrapMsg(msg.message);
  if (quoted?.imageMessage || direct?.imageMessage) {
    return runImageOp(sock, msg, "flip", { direction: text === "v" ? "vertical" : "horizontal" });
  }
  reply(sock, msg, `🪙 *${Math.random() < 0.5 ? "Heads" : "Tails"}*\n\n_Reply to an image with ${PREFIX}flip [v] to mirror it instead._`);
};

module.exports = Object.assign({
  category: "imageeditor",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
