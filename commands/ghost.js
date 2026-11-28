// commands/ghost.js — ghost commands (split out of the old commands.js).
const { isOwnerMsg, reply } = require("../lib/helpers");

const handlers = {};


const ghost = require("../lib/ghost");

// .sv is public (save any replied-to media); the status inbox itself belongs to the owner.
handlers["sv"] = async ({ sock, msg, parts, cmd }) => ghost.runSV(sock, msg, parts, cmd);
for (const name of ["status", "statuslist", "pending", "ghost"]) {
  handlers[name] = async ({ sock, msg, parts, cmd }) => {
    if (!isOwnerMsg(msg)) return reply(sock, msg, "❌ *Owner only!*");
    return ghost.runSV(sock, msg, parts, cmd);
  };
}

const buttons = [{
  prefix: "status_",
  ownerOnly: true,
  run: async ({ sock, msg }, buttonId) => ghost.handleStatusButton(sock, msg, buttonId),
}];

module.exports = Object.assign({
  category: "ghost",
  commands: handlers,
  buttons: (typeof buttons === "undefined" ? [] : buttons),
}, typeof exportsExtra === "undefined" ? {} : exportsExtra);
