// commands/temp.js — temp commands (split out of the old commands.js).
const { PREFIX, reply } = require("../lib/helpers");

const handlers = {};


const api = require("../lib/api");

handlers["countries"] = async ({ sock, msg }) => {
  try {
    const list = await api.getCountries();
    reply(sock, msg, `🌍 *Available Countries:*\n\n${list.join(", ")}\n\nUse ${PREFIX}numbers <country> to get numbers.`);
  } catch { reply(sock, msg, "❌ Error fetching countries."); }
};
handlers["numbers"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}numbers <country>`);
  try {
    const nums = await api.getNumbers(text);
    if (nums.length === 0) return reply(sock, msg, "❌ No numbers found for this country.");
    let nText = `📲 *Numbers for ${text.toUpperCase()}:*\n\n`;
    nums.slice(0, 10).forEach((n) => (nText += `• ${n.phoneNumber}\n`));
    nText += `\nUse ${PREFIX}otp <number> to check SMS.`;
    reply(sock, msg, nText);
  } catch { reply(sock, msg, "❌ Error fetching numbers."); }
};
handlers["otp"] = async ({ sock, msg, text }) => {
  if (!text) return reply(sock, msg, `❓ *Usage:* ${PREFIX}otp <number>`);
  try {
    const sms = await api.getSms(text);
    if (sms.length === 0) return reply(sock, msg, "❌ No messages found for this number yet.");
    let sText = `📩 *Recent SMS for ${text}:*\n\n`;
    sms.slice(0, 5).forEach((m) => (sText += `From: ${m.from}\nMsg: ${m.text}\nTime: ${m.time}\n\n`));
    reply(sock, msg, sText);
  } catch { reply(sock, msg, "❌ Error fetching OTP."); }
};

module.exports = Object.assign({
  category: "temp",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
