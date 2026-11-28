// lib/ghost.js - MOONIX GHOST STATUS (ported from bot-x/status.js)
// Statuses are never marked as read by this module: they are cached, the owner gets a
// notification with STACKED buttons, and media is downloaded on demand without any receipt.
const { downloadMediaMessage } = require('@whiskeysockets/baileys')
const { unwrap, silentLogger } = require('./message')
const registry = require('./registry')
const { sendButtons, getContextInfo } = require('./helpers')

// Store pending statuses - msgId -> data
const pendingStatus = new Map()

function getType(msg) {
  if (msg.message?.imageMessage) return '🖼️ Image'
  if (msg.message?.videoMessage) return '🎥 Video'
  if (msg.message?.audioMessage) return '🎤 Voice'
  if (msg.message?.stickerMessage) return '🏷️ Sticker'
  return '📝 Text'
}

function getCaption(msg) {
  return msg.message?.imageMessage?.caption
    || msg.message?.videoMessage?.caption
    || msg.message?.extendedTextMessage?.text
    || msg.message?.conversation
    || ''
}

// ===== 1. NOTIFICATION - Called when someone posts status =====
async function onStatusUpdate(sock, rawMsg) {
  try {
    const inner = unwrap(rawMsg.message)
    if (!inner) return
    const hasContent = inner.imageMessage || inner.videoMessage || inner.audioMessage || inner.stickerMessage
      || inner.conversation || inner.extendedTextMessage
    if (!hasContent) return // deletes / protocol noise
    const msg = { ...rawMsg, message: inner }
    const sender = msg.key.participant || msg.key.remoteJid
    const senderNumber = sender.split('@')[0]
    const senderName = msg.pushName || senderNumber
    const msgId = msg.key.id
    const type = getType(msg)
    const caption = getCaption(msg)

    // Save for later - expires in 24h
    pendingStatus.set(msgId, {
      msg, sender, senderName, senderNumber, type, caption, sock,
      time: Date.now()
    })
    setTimeout(() => pendingStatus.delete(msgId), 24 * 60 * 60 * 1000)

    await notifyOwner(sock, msgId)

    console.log(`👻 Status: ${senderName} - ${type}`)
  } catch (e) {
    console.log('Status notify fail:', e.message)
  }
}

async function notifyOwner(sock, msgId) {
  const p = pendingStatus.get(msgId)
  if (!p) return
  await sendButtons(sock, registry.ownerJid(sock), null, {
    raw: true,
    text: `*👻 NEW STATUS UPDATE*\n\n*From:* ${p.senderName}\n*Number:* +${p.senderNumber}\n*Type:* ${p.type}\n*Time:* ${new Date(p.time).toLocaleTimeString()}\n${p.caption ? `\n*Caption:* ${p.caption.slice(0, 100)}` : ''}\n\nChoose an option below 👇`,
    footer: "Moonix • Ghost Status - They won't know",
    buttons: [
      { id: `status_download_${msgId}`, text: '⬇️ Download' },
      { id: `status_cancel_${msgId}`, text: '✖️ Cancel' },
      { id: `status_all_${p.senderNumber}`, text: '📦 Download All' },
    ],
  })
}

// ===== 2. DOWNLOAD ONE STATUS =====
async function downloadOne(sock, jid, msg, msgId) {
  const pending = pendingStatus.get(msgId)
  if (!pending) {
    return sock.sendMessage(jid, { text: `❌ Status expired (24h) or already deleted` }, { quoted: msg })
  }

  await sock.sendMessage(jid, { text: `⏳ Downloading ${pending.senderName}'s status... 👻` }, { quoted: msg })

  try {
    const msgData = pending.msg

    // TEXT
    if (!msgData.message?.imageMessage && !msgData.message?.videoMessage && !msgData.message?.audioMessage && !msgData.message?.stickerMessage) {
      return sock.sendMessage(jid, {
        text: `*👻 TEXT STATUS SAVED*\n\n*From:* ${pending.senderName}\n*Number:* +${pending.senderNumber}\n*Time:* ${new Date(pending.time).toLocaleString()}\n\n${pending.caption || '(no text)'}`
      }, { quoted: msg })
    }

    // MEDIA - download without sending read receipt
    const dlSock = pending.sock || sock
    const buffer = await downloadMediaMessage(msgData, 'buffer', {}, {
      logger: silentLogger,
      reuploadRequest: dlSock.updateMediaMessage
    })

    const isVideo = !!msgData.message?.videoMessage
    const isAudio = !!msgData.message?.audioMessage
    const isSticker = !!msgData.message?.stickerMessage

    if (isAudio) {
      return sock.sendMessage(jid, {
        audio: buffer, mimetype: 'audio/mp4', ptt: true,
        caption: `*👻 VOICE STATUS*\nFrom: ${pending.senderName} (+${pending.senderNumber})`
      }, { quoted: msg })
    }

    if (isSticker) {
      return sock.sendMessage(jid, {
        sticker: buffer,
        caption: `👻 Sticker from ${pending.senderName}`
      }, { quoted: msg })
    }

    return sock.sendMessage(jid, {
      [isVideo ? 'video' : 'image']: buffer,
      caption: `*👻 STATUS SAVED*\n\n*From:* ${pending.senderName}\n*Number:* +${pending.senderNumber}\n*Type:* ${pending.type}\n${pending.caption ? `*Caption:* ${pending.caption}` : ''}\n\nThey don't know you saw it 😂`
    }, { quoted: msg })

  } catch (e) {
    return sock.sendMessage(jid, { text: `❌ Download failed - status might be deleted\n${e.message.slice(0, 100)}` }, { quoted: msg })
  }
}

// ===== 3. DOWNLOAD ALL FROM ONE PERSON =====
async function downloadAll(sock, jid, msg, senderNumber) {
  const all = [...pendingStatus.entries()].filter(([id, p]) => p.senderNumber === senderNumber)
  if (!all.length) return sock.sendMessage(jid, { text: `No pending statuses from +${senderNumber}` }, { quoted: msg })

  await sock.sendMessage(jid, { text: `⏳ Downloading ${all.length} statuses from +${senderNumber}...` }, { quoted: msg })

  for (let [id, pending] of all) {
    try {
      const msgData = pending.msg
      if (msgData.message?.imageMessage || msgData.message?.videoMessage) {
        const buffer = await downloadMediaMessage(msgData, 'buffer', {}, {
          logger: silentLogger,
          reuploadRequest: sock.updateMediaMessage
        })
        const isVideo = !!msgData.message?.videoMessage
        await sock.sendMessage(jid, {
          [isVideo ? 'video' : 'image']: buffer,
          caption: `👻 From: ${pending.senderName}\n${pending.caption || ''}`
        })
        await new Promise(r => setTimeout(r, 1000))
      } else if (msgData.message?.audioMessage) {
        const buffer = await downloadMediaMessage(msgData, 'buffer', {}, {
          logger: silentLogger,
          reuploadRequest: sock.updateMediaMessage
        })
        await sock.sendMessage(jid, { audio: buffer, mimetype: 'audio/mp4', ptt: true })
      } else {
        await sock.sendMessage(jid, { text: `👻 Text from ${pending.senderName}: ${pending.caption}` })
      }
    } catch {}
  }
  return sock.sendMessage(jid, { text: `✅ Done! Downloaded ${all.length} statuses 👻` }, { quoted: msg })
}

// ===== 4. BUTTON HANDLER =====
async function handleStatusButton(sock, msg, buttonId) {
  const jid = msg.key.remoteJid
  // buttonId = status_download_<msgId> / status_cancel_<msgId> / status_all_<number>
  const parts = buttonId.split('_')
  const action = parts[1] // download / cancel / all
  const target = parts.slice(2).join('_')

  if (action === 'download') return downloadOne(sock, jid, msg, target)
  if (action === 'all') return downloadAll(sock, jid, msg, target)
  if (action === 'cancel') {
    pendingStatus.delete(target)
    return sock.sendMessage(jid, { text: `❌ Cancelled. Status not downloaded.\n\nThey still don't know anything 👻` }, { quoted: msg })
  }
}

// ===== 5. SV COMMAND - .sv / .status / .statuslist =====
async function runSV(sock, msg, args, command) {
  const jid = msg.key.remoteJid

  // .sv - reply to a status/message to save it
  if (command === 'sv') {
    const ctx = getContextInfo(msg)
    const quotedMsg = ctx?.quotedMessage ? unwrap(ctx.quotedMessage) : null
    const quotedId = ctx?.stanzaId
    const quotedParticipant = ctx?.participant

    if (!quotedMsg) {
      return sock.sendMessage(jid, { text: `*👻 HOW TO USE .sv*\n\n1. Reply to any status / image / video\n2. Send *.sv*\n\nMoonix will save it to your DM without them knowing.` }, { quoted: msg })
    }

    // If it's a status we already have pending, download it
    if (quotedId && pendingStatus.has(quotedId)) {
      return downloadOne(sock, jid, msg, quotedId)
    }

    // Otherwise download the quoted message directly
    try {
      const fakeMsg = { key: { remoteJid: jid, id: quotedId, participant: quotedParticipant }, message: quotedMsg, pushName: quotedParticipant?.split('@')[0] }
      const isMedia = quotedMsg?.imageMessage || quotedMsg?.videoMessage || quotedMsg?.audioMessage
      if (!isMedia) {
        const txt = quotedMsg?.conversation || quotedMsg?.extendedTextMessage?.text || '(no text)'
        return sock.sendMessage(jid, { text: `*👻 SAVED TEXT*\n\n${txt}` }, { quoted: msg })
      }
      const buffer = await downloadMediaMessage(fakeMsg, 'buffer', {}, {
        logger: silentLogger,
        reuploadRequest: sock.updateMediaMessage
      })
      const isVideo = !!quotedMsg?.videoMessage
      const isAudio = !!quotedMsg?.audioMessage
      if (isAudio) return sock.sendMessage(jid, { audio: buffer, mimetype: 'audio/mp4', ptt: true }, { quoted: msg })
      return sock.sendMessage(jid, {
        [isVideo ? 'video' : 'image']: buffer,
        caption: `👻 Saved via .sv\n${quotedMsg?.imageMessage?.caption || quotedMsg?.videoMessage?.caption || ''}`
      }, { quoted: msg })
    } catch (e) {
      return sock.sendMessage(jid, { text: `❌ Could not save: ${e.message.slice(0, 100)}` }, { quoted: msg })
    }
  }

  // .statuslist / .pending - show all pending
  if (command === 'ghost') {
    const newest = [...pendingStatus.keys()].pop()
    if (!newest) {
      return sock.sendMessage(jid, { text: `*👻 GHOST MODE*\n\nNo pending statuses right now.\nWhen someone posts a status you'll get a card with buttons.\n\nUse *.sv* (reply to a status/media) to save anything silently.` }, { quoted: msg })
    }
    return notifyOwner(sock, newest) // re-send the newest card (stacked buttons)
  }

  if (command === 'statuslist' || command === 'pending' || command === 'status') {
    if (!pendingStatus.size) {
      return sock.sendMessage(jid, { text: `No pending statuses 👻\n\nWhen someone posts a status, you'll get a notification here.` }, { quoted: msg })
    }
    let txt = `*👻 PENDING STATUSES - ${pendingStatus.size}*\n\n`
    let i = 1
    for (let [id, p] of pendingStatus) {
      txt += `${i}. *${p.senderName}* (+${p.senderNumber})\n   ${p.type} - ${new Date(p.time).toLocaleTimeString()}\n   ${p.caption ? p.caption.slice(0, 40) : ''}\n\n`
      i++
    }
    txt += `Tap Download in the notification to save`
    return sock.sendMessage(jid, { text: txt }, { quoted: msg })
  }
}

module.exports = { onStatusUpdate, handleStatusButton, runSV, downloadOne, downloadAll, pendingStatus }