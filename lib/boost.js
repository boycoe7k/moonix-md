// lib/boost.js - MOONIX BOOST (ported from bot-x/boost.js)
// Uses every connected Moonix session as one "bot". Jobs are persisted under DATA_DIR/boost/.
const fs = require('fs')
const path = require('path')
const registry = require('./registry')
const { sendButtons, sendList } = require('./helpers')

const BOOST_DIR = path.join(path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data')), 'boost')
fs.mkdirSync(BOOST_DIR, { recursive: true })
const JOBS_FILE = path.join(BOOST_DIR, 'boost_jobs.json')
const AUTO_FILE = path.join(BOOST_DIR, 'boost_auto.json')
const SCHED_FILE = path.join(BOOST_DIR, 'boost_scheduled.json')
const boostState = { lastEmojiChoice: null, lastTimerChoice: null }
let workerRunning = false
const ownerJidMain = () => registry.ownerJid(registry.main())

// ---- Baileys compatibility (6.7.x names, with fork fallbacks) ----
const serverIds = new Map()
async function channelMeta(sock, code) {
  const fn = sock.newsletterMetadata || sock.newsletterFetchMetadata
  if (!fn) throw new Error('newsletter API not available in this Baileys version')
  return fn.call(sock, 'invite', code)
}
async function latestPost(sock, jid) {
  let list = null
  try { list = await sock.newsletterFetchMessages('jid', jid, 1) } catch {}
  if (!Array.isArray(list) || !list.length) { try { list = await sock.newsletterFetchMessages(jid, 1) } catch {} }
  const m = Array.isArray(list) ? list[0] : null
  if (!m) return null
  const serverId = m.server_id ?? m.key?.server_id ?? m.id ?? null
  const id = String(m.key?.id ?? serverId ?? '')
  if (!id) return null
  if (serverId != null) serverIds.set(id, String(serverId))
  return { id, serverId: serverId != null ? String(serverId) : null }
}
async function channelReact(sock, jid, key, emoji) {
  const serverId = serverIds.get(key.id) ?? (/^\d+$/.test(String(key.id)) ? String(key.id) : null)
  if (typeof sock.newsletterReactMessage === 'function' && serverId) return sock.newsletterReactMessage(jid, serverId, emoji)
  return sock.sendMessage(jid, { react: { text: emoji, key } })
}

// Everything that used to be `buttons:[]` / `sections:[]` is rendered as stacked native-flow buttons.
async function send(sock, jid, content, opts) {
  const quoted = opts && opts.quoted
  if (content.buttons) {
    return sendButtons(sock, jid, quoted, {
      raw: true, text: content.text, footer: content.footer,
      buttons: content.buttons.map(b => ({ id: b.buttonId, text: b.buttonText.displayText })),
    })
  }
  if (content.sections) {
    return sendList(sock, jid, quoted, {
      raw: true, text: content.text, footer: content.footer, buttonText: content.buttonText,
      sections: content.sections.map(sec => ({ title: sec.title, rows: sec.rows.map(r => ({ title: r.title, id: r.rowId, description: r.description })) })),
    })
  }
  return sock.sendMessage(jid, content, opts)
}

function loadJobs() { try { return JSON.parse(fs.readFileSync(JOBS_FILE, 'utf-8')) } catch { return [] } }
function saveJobs(j) { fs.writeFileSync(JOBS_FILE, JSON.stringify(j, null, 2)) }
function loadAuto() { try { return JSON.parse(fs.readFileSync(AUTO_FILE, 'utf-8')) } catch { return [] } }
function saveAuto(a) { fs.writeFileSync(AUTO_FILE, JSON.stringify(a, null, 2)) }
function loadSched() { try { return JSON.parse(fs.readFileSync(SCHED_FILE, 'utf-8')) } catch { return [] } }
function saveSched(s) { fs.writeFileSync(SCHED_FILE, JSON.stringify(s, null, 2)) }

function parseMode(m) {
  m = (m || '5-10').toLowerCase()
  if (m === 'instant' || m === 'now') return { min: 0, max: 0, unit: 's', name: 'Instant ⚠️' }
  if (m === '5-20m' || m === '5-20min' || m === 'fast' || m === 'quick') return { min: 5, max: 20, unit: 'm', name: '5-20m ⚡ Fast' }
  if (m === '10-30m' || m === '10-30min') return { min: 10, max: 30, unit: 'm', name: '10-30m ⚡ Fast' }
  if (m === '10-15' || m === '10') return { min: 10, max: 15, unit: 'h', name: '10-15h (Safest)' }
  if (m === '20-24' || m === '20') return { min: 20, max: 24, unit: 'h', name: '20-24h (Viral)' }
  return { min: 5, max: 10, unit: 'h', name: '5-10h ✅ Recommended' }
}

function formatEndsIn(endTime) {
  const diffMs = Math.max(0, endTime - Date.now())
  const diffMin = diffMs / 1000 / 60
  if (diffMin < 60) return diffMin.toFixed(0) + 'm'
  return (diffMin / 60).toFixed(1) + 'h'
}

function getTotalBots() { return Math.max(1, registry.list().length) }

const EMOJI_PACK = [
  '🔥','❤️','🫶','✨','💋','🦋',
  '🎀','🌸','🌺','🌷','🌹','🍒','🫐','🍓','🍇','🍉','🫑',
  '😭','😛','🫩','😅','😂','🥹','🩵','😏','😎','😆','😁',
  '🥰','😍','🤩','🥸','🤛','🫸','☝️','🫴','🫵','👍','🤝',
  '🍑','🍆','🤣','😜','😇','😈','🙈','🙉','🙊','💯','💅'
]

function parseMix(arg) {
  if (!arg) return null
  arg = arg.toLowerCase()
  if (arg === 'mix' || arg === 'random' || arg === 'mixemoji') return [...EMOJI_PACK]
  if (arg.startsWith('mix:')) {
    const emojis = [...arg.replace('mix:', '')].filter(c => /[\p{Emoji}]/u.test(c))
    if (emojis.length) return emojis
  }
  return null
}
function getRandomEmoji(list) { return list[Math.floor(Math.random() * list.length)] }

// ===== NEW: SCHEDULE PARSER =====
// in 30m, in 2h, in 1d, tomorrow 8pm, tomorrow 20:00, at 20:00
function parseSchedule(args) {
  const text = args.join(' ').toLowerCase()
  // in 2h / in 30m / in 1d
  let m = text.match(/in\s+(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)/)
  if (m) {
    const n = parseInt(m[1]), unit = m[2]
    const ms = unit.startsWith('d') ? n*24*60*60*1000 : unit.startsWith('h') ? n*60*60*1000 : n*60*1000
    return { at: Date.now() + ms, label: `in ${n}${unit.startsWith('d')?'d':unit.startsWith('h')?'h':'m'}` }
  }
  // tomorrow 8pm / tomorrow 20:00
  m = text.match(/tomorrow\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/)
  if (m) {
    let h = parseInt(m[1]), min = parseInt(m[2]||'0')
    if (m[3]==='pm' && h<12) h+=12
    if (m[3]==='am' && h===12) h=0
    const d = new Date(); d.setDate(d.getDate()+1); d.setHours(h, min, 0, 0)
    return { at: d.getTime(), label: `tomorrow ${h}:${String(min).padStart(2,'0')}` }
  }
  // at 20:00 / at 8pm
  m = text.match(/at\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/)
  if (m) {
    let h = parseInt(m[1]), min = parseInt(m[2]||'0')
    if (m[3]==='pm' && h<12) h+=12
    if (m[3]==='am' && h===12) h=0
    const d = new Date(); d.setHours(h, min, 0, 0)
    if (d.getTime() < Date.now()) d.setDate(d.getDate()+1) // past today = tomorrow
    return { at: d.getTime(), label: `at ${h}:${String(min).padStart(2,'0')}` }
  }
  return null
}

function getEmojiFromArgs(args) {
  for (let arg of args) {
    if (!arg) continue
    if (arg.includes('chat.whatsapp') || arg.includes('/channel/')) continue
    if (['instant','now','5-10','10-15','20-24','5','10','20','5-20m','10-30m','fast','quick','status','cancel','gpreact','gpvote','auto','in','at','tomorrow','am','pm'].includes(arg.toLowerCase())) continue
    if (/^\d+$/.test(arg)) continue
    if (parseMix(arg)) return arg
    if (/[\p{Emoji}]/u.test(arg)) return arg
  }
  return boostState.lastEmojiChoice || '🔥'
}
function getModeFromArgs(args) {
  for (let arg of args) {
    if (['instant','now','5-10','10-15','20-24','5-20m','10-30m','fast','quick'].includes(arg.toLowerCase())) return arg
  }
  return boostState.lastTimerChoice || '5-10'
}
function getAmountFromArgs(args) {
  for (let arg of args) {
    if (!arg) continue
    if (arg.includes('chat.whatsapp') || arg.includes('/channel/')) continue
    if (['instant','now','5-10','10-15','20-24','5-20m','10-30m','fast','quick','status','cancel'].includes(arg.toLowerCase())) continue
    if (/^\d+$/.test(arg)) {
      const n = parseInt(arg)
      if (n >= 1 && n <= 1000) return n
    }
  }
  return null
}

function createJob({ type, name, code, target, total, modeStr, extra }) {
  const mode = parseMode(modeStr)
  if (mode.min === 0) return null
  const totalVal = mode.min + Math.random() * (mode.max - mode.min)
  const totalMs = mode.unit === 'm' ? totalVal * 60 * 1000 : totalVal * 60 * 60 * 1000
  const delayPerBot = totalMs / total
  let schedule = [], current = Date.now()
  const mixList = parseMix(extra?.emoji)
  const isMix = !!mixList
  for (let i = 0; i < total; i++) {
    const hour = new Date(current).getHours()
    const isNight = hour >= 22 || hour <= 6
    const nightFactor = (mode.unit === 'm' || !isNight) ? 1 : 2.5
    const randomFactor = (0.3 + Math.random() * 1.4) * nightFactor
    current += delayPerBot * randomFactor
    schedule.push({ botIndex: i, scheduledAt: current, done: false, retries: 0, emoji: isMix ? getRandomEmoji(mixList) : (extra?.emoji || null) })
  }
  const job = { id: Date.now().toString().slice(-6), type, name, code, target, extra: { ...extra, isMix, mixDisplay: isMix ? (extra.emoji === 'mix' ? 'mix 🎲' : extra.emoji) : null }, mode: mode.name, total, done: 0, failed: 0, schedule, startTime: Date.now(), endTime: current, status: 'running' }
  let jobs = loadJobs(); jobs.push(job); saveJobs(jobs)
  return job
}

// Helper to start a channel boost from code (used by auto + scheduled)
async function doChannelBoost(sock, { code, amount, modeStr, emoji }) {
  let newsletterJid, channelName = code, latestPostId = null
  try {
    const meta = await channelMeta(sock, code)
    newsletterJid = meta.id; channelName = meta.name || code
    try { const p = await latestPost(sock, newsletterJid); if (p) latestPostId = p.id } catch {}
  } catch { return null }
  const job1 = createJob({ type: 'chfollow', name: channelName, code, target: newsletterJid, total: amount, modeStr, extra: {} })
  let job2 = null
  if (latestPostId) job2 = createJob({ type: 'chreact', name: channelName + ' (react)', code, target: newsletterJid, total: amount, modeStr, extra: { emoji, msgKey: { remoteJid: newsletterJid, id: latestPostId } } })
  return { channelName, newsletterJid, latestPostId, job1, job2 }
}

function startBoostWorker() {
  if (workerRunning) return
  workerRunning = true
  setInterval(async () => {
    // ===== 1. DRIP JOBS =====
    let jobs = loadJobs(); let changed = false
    for (let job of jobs) {
      if (job.status !== 'running') continue
      for (let item of job.schedule) {
        if (item.done) continue
        if (Date.now() < item.scheduledAt) continue
        const allBots = registry.list()
        const bot = allBots[item.botIndex]
        if (!bot?.sock) { item.done = true; job.done++; changed = true; continue }
        const emojiToUse = item.emoji || job.extra?.emoji
        try {
          if (job.type === 'chfollow') await bot.sock.newsletterFollow(job.target)
          if (job.type === 'chreact') await channelReact(bot.sock, job.target, job.extra.msgKey, emojiToUse)
          if (job.type === 'gpjoin') await bot.sock.groupAcceptInvite(job.extra.inviteCode)
          if (job.type === 'gpreact') await bot.sock.sendMessage(job.target, { react: { text: emojiToUse, key: job.extra.msgKey } })
          if (job.type === 'gpvote') await bot.sock.sendMessage(job.target, { pollUpdateMessage: { pollCreationMessageKey: job.extra.pollKey, vote: { optionName: job.extra.optionName, optionHash: job.extra.optionHash }, senderTimestampMs: Date.now() } })
          console.log(`⏳ BOOST ${job.type}: ${bot.number} ${job.done+1}/${job.total} ${emojiToUse || ''}`)
          item.done = true; job.done++; changed = true
        } catch (e) {
          item.retries = (item.retries || 0) + 1
          console.log(`❌ BOOST ${job.type} fail ${bot.number} retry ${item.retries}/3:`, e.message.slice(0, 50))
          if (item.retries < 3) {
            item.scheduledAt = Date.now() + 10 * 60 * 1000
            // ANTI-BAN: if 3 fails in a row in this job, pause job 30m
            const recentFails = job.schedule.filter(s => s.retries > 0 && !s.done).length
            if (recentFails >= 3) {
              console.log(`🛡️ ANTI-BAN: pausing job ${job.id} 30m`)
              for (let s of job.schedule) if (!s.done) s.scheduledAt = Math.max(s.scheduledAt, Date.now() + 30*60*1000)
            }
          } else { item.done = true; job.done++; job.failed = (job.failed || 0) + 1; changed = true }
          changed = true
        }
        await new Promise(r => setTimeout(r, 2000))
      }
      if (job.done >= job.total) {
        job.status = 'completed'; changed = true
        if (registry.main() && ownerJidMain()) {
          try { await registry.main().sendMessage(ownerJidMain(), { text: `*✅ ${job.type.toUpperCase()} COMPLETED!*\n\n${job.name}\nTotal: ${job.total}\nSuccess: ${job.total - (job.failed || 0)}\nFailed: ${job.failed || 0}\nMode: ${job.mode}${job.extra?.isMix ? `\nEmoji: ${job.extra.mixDisplay}` : ''}` }) } catch {}
        }
      }
    }
    if (changed) saveJobs(jobs)

    // ===== 2. SCHEDULED BOOSTS =====
    try {
      const sched = loadSched()
      let schedChanged = false
      for (let s of sched) {
        if (s.status !== 'waiting') continue
        if (Date.now() < s.at) continue
        s.status = 'started'; schedChanged = true
        if (registry.main()) {
          const res = await doChannelBoost(registry.main(), s)
          if (registry.main() && ownerJidMain()) {
            await registry.main().sendMessage(ownerJidMain(), { text: `*⏰ SCHEDULED BOOST STARTED!*\n\nChannel: *${res?.channelName || s.code}*\nAmount: ${s.amount}\nMode: ${s.modeStr}\nEmoji: ${s.emoji}\n\nIt was scheduled for ${new Date(s.at).toLocaleString()}` }).catch(()=>{})
          }
        }
      }
      if (schedChanged) saveSched(sched)
    } catch(e) { console.log('Sched error', e.message) }

    // ===== 3. AUTO-BOOST: check channels every 2 mins =====
    try {
      const autos = loadAuto()
      let autoChanged = false
      for (let a of autos) {
        if (!a.active) continue
        if (!registry.main()) continue
        try {
          const meta = await channelMeta(registry.main(), a.code)
          const post = await latestPost(registry.main(), meta.id)
          const latestId = post?.id
          if (!latestId) continue
          if (a.lastPostId === latestId) continue // no new post
          if (!a.lastPostId) { a.lastPostId = latestId; autoChanged = true; continue } // first run, don't boost old post
          // NEW POST FOUND!
          a.lastPostId = latestId; autoChanged = true
          const res = await doChannelBoost(registry.main(), { code: a.code, amount: a.amount, modeStr: a.modeStr, emoji: a.emoji })
          if (registry.main() && ownerJidMain()) {
            await registry.main().sendMessage(ownerJidMain(), { text: `*🤖 AUTO-BOOST TRIGGERED!*\n\nChannel: *${res?.channelName || a.code}*\nNew post detected!\nAmount: ${a.amount}\nMode: ${a.modeStr}\nEmoji: ${a.emoji}\n\nAuto-boosting now...` }).catch(()=>{})
          }
        } catch(e) { console.log('Auto check fail', a.code, e.message.slice(0,40)) }
        await new Promise(r => setTimeout(r, 2000))
      }
      if (autoChanged) saveAuto(autos)
    } catch(e) { console.log('Auto error', e.message) }

  }, 30 * 1000)
}

module.exports = {
  name: 'boost',
  boostState,
  startBoostWorker,
  createJob,
  EMOJI_PACK,

  async run(sock, msg, args) {
    const jid = msg.key.remoteJid
    const totalBots = getTotalBots()

    if (!args[0]) {
      await send(sock, jid, {
        text: `*🚀 MOONIX BOOST*\n\n📢 Channel = Followers + Reactions\n👥 Group = Join + React + Vote\n🤖 Auto-Boost = Auto boost every new post\n⏰ Schedule = Boost later\n\n🤖 *Bots: ${totalBots} / Limit: ${totalBots}*\n\n*Usage:*\n.boost <link> 10 5-20m 🔥\n.boost <link> 30 5-20m mix\n.boost <link> 30 5-20m mix in 2h\n.boost auto <link> 30 5-20m mix\n.boost auto list\n\nTap a button below 👇`,
        footer: 'Moonix • Pro Boost System',
        buttons: [
          { buttonId: 'boost_chreact', buttonText: { displayText: '↩ Channel React' }, type: 1 },
          { buttonId: 'boost_chfollow', buttonText: { displayText: '↩ Channel Follow' }, type: 1 },
          { buttonId: 'boost_more', buttonText: { displayText: ' ☰ More Options' }, type: 1 },
        ],
        headerType: 1
      }, { quoted: msg })
      return
    }

    // ===== AUTO COMMANDS =====
    if (args[0] === 'auto') {
      if (args[1] === 'list') {
        const autos = loadAuto().filter(a => a.active)
        if (!autos.length) return send(sock, jid, { text: `*🤖 No auto-boosts active*\n\nSet one:\n.boost auto <channel link> 30 5-20m mix` }, { quoted: msg })
        let txt = `*🤖 AUTO-BOOSTS*\n\n`
        autos.forEach((a,i)=>{ txt += `${i+1}. *${a.name}*\n   Amount: ${a.amount} | Mode: ${a.modeStr} | Emoji: ${a.emoji}\n   Last post: ${a.lastPostId ? '✅ Tracked' : '⏳ Waiting'}\n   ID: ${a.id}\n   Stop: .boost auto off ${a.id}\n\n` })
        return send(sock, jid, { text: txt }, { quoted: msg })
      }
      if (args[1] === 'off' || args[1] === 'stop' || args[1] === 'remove') {
        let autos = loadAuto(); autos = autos.map(a => a.id === args[2] ? { ...a, active: false } : a); saveAuto(autos)
        return send(sock, jid, { text: `✅ Auto-boost ${args[2]} turned OFF` }, { quoted: msg })
      }
      // .boost auto <link> 30 5-20m mix
      const link = args[1]
      if (!link || !link.includes('/channel/')) return send(sock, jid, { text: `*🤖 AUTO-BOOST*\n\nSend:\n.boost auto https://whatsapp.com/channel/0029... 30 5-20m mix\n\nOnly works for CHANNELS for now` }, { quoted: msg })
      const code = link.split('/channel/')[1].split('/')[0].split('?')[0]
      const mode = getModeFromArgs(args)
      const emoji = getEmojiFromArgs(args)
      let amount = getAmountFromArgs(args) || totalBots
      if (amount > totalBots) amount = totalBots
      let channelName = code
      try { const meta = await channelMeta(sock, code); channelName = meta.name || code } catch { return send(sock, jid, { text: `Channel not found` }, { quoted: msg }) }
      const autos = loadAuto()
      // Remove old auto for same channel
      const filtered = autos.filter(a => a.code !== code)
      const auto = { id: Date.now().toString().slice(-6), code, name: channelName, amount, modeStr: mode, emoji, lastPostId: null, active: true, created: Date.now() }
      filtered.push(auto); saveAuto(filtered)
      return send(sock, jid, { text: `*🤖 AUTO-BOOST ON!*\n\nChannel: *${channelName}*\nAmount: ${amount}/${totalBots}\nMode: ${mode}\nEmoji: ${emoji}\nID: ${auto.id}\n\nEvery new post will auto-boost!\n\nStop: .boost auto off ${auto.id}\nList: .boost auto list` }, { quoted: msg })
    }

    if (args[0] === 'status') {
      const jobs = loadJobs().filter(j => j.status === 'running')
      const sched = loadSched().filter(s => s.status === 'waiting')
      const autos = loadAuto().filter(a => a.active)
      if (!jobs.length && !sched.length) return send(sock, jid, { text: `*No active boosts*\n\n🤖 Bots: ${totalBots} / Limit: ${totalBots}\n🤖 Auto: ${autos.length} active` }, { quoted: msg })
      let txt = `*⏳ ACTIVE BOOSTS*\n\n🤖 Bots: ${totalBots} / Limit: ${totalBots}\n🤖 Auto: ${autos.length} active\n\n`
      jobs.forEach((j, i) => { txt += `${i+1}. *${j.type}* - ${j.name}\n   ${j.done}/${j.total} (${Math.round(j.done/j.total*100)}%) Failed: ${j.failed || 0}\n   Mode: ${j.mode} | Emoji: ${j.extra?.isMix ? j.extra.mixDisplay : (j.extra?.emoji || '-')}\n   Ends in: ${formatEndsIn(j.endTime)} | ID: ${j.id}\n\n` })
      if (sched.length) { txt += `*⏰ SCHEDULED:*\n`; sched.forEach(s => { txt += `• ${s.code} - ${s.amount} in ${formatEndsIn(s.at)} - ${new Date(s.at).toLocaleString()}\n` }) }
      return send(sock, jid, { text: txt }, { quoted: msg })
    }
    if (args[0] === 'cancel') {
      let jobs = loadJobs(); jobs = jobs.map(j => j.id === args[1] ? { ...j, status: 'cancelled' } : j); saveJobs(jobs)
      return send(sock, jid, { text: `✅ Cancelled job ${args[1]}` }, { quoted: msg })
    }

    const link = args[0]
    const mode = getModeFromArgs(args)
    const emoji = getEmojiFromArgs(args)
    const modeInfo = parseMode(mode)
    const isChannel = link.includes('/channel/')
    const isGroup = link.includes('chat.whatsapp.com/')
    const sched = parseSchedule(args) // NEW

    let requested = getAmountFromArgs(args)
    let amount = requested || totalBots
    let limitMsg = ''
    if (requested && requested > totalBots) { limitMsg = `\n⚠️ You asked for *${requested}* but you only have *${totalBots}* bots. Using max *${totalBots}*.\n`; amount = totalBots }
    const allBotsList = registry.list().slice(0, amount)
    const emojiDisplay = parseMix(emoji) ? (emoji === 'mix' ? 'mix 🎲 Random' : emoji) : emoji

    if (isChannel) {
      // ===== SCHEDULED =====
      if (sched) {
        const code = link.split('/channel/')[1].split('/')[0].split('?')[0]
        const list = loadSched(); list.push({ id: Date.now().toString().slice(-6), code, amount, modeStr: mode, emoji, at: sched.at, status: 'waiting' }); saveSched(list)
        return send(sock, jid, { text: `*⏰ BOOST SCHEDULED FOR LATER!*\n\nChannel: ${code}\nAmount: ${amount}/${totalBots}\nMode: ${mode}\nEmoji: ${emojiDisplay}\nStarts: ${new Date(sched.at).toLocaleString()} (${sched.label})\n\nI'll start it automatically. Check: .boost status` }, { quoted: msg })
      }

      const code = link.split('/channel/')[1].split('/')[0].split('?')[0]
      let newsletterJid, channelName = code, latestPostId = null
      try {
        const meta = await channelMeta(sock, code)
        newsletterJid = meta.id; channelName = meta.name || code
        try { const p = await latestPost(sock, newsletterJid); if (p) latestPostId = p.id } catch {}
      } catch { return send(sock, jid, { text: `Channel not found` }, { quoted: msg }) }

      if (modeInfo.min === 0) {
        await send(sock, jid, { text: `*🚀 BOOST INSTANT - ${channelName}*\nAmount: ${amount}/${totalBots} bots\nEmoji: ${emojiDisplay}${limitMsg}\nDoing follow + react NOW...` }, { quoted: msg })
        let done = 0
        const mixList = parseMix(emoji)
        for (let bot of allBotsList) {
          const e = mixList ? getRandomEmoji(mixList) : emoji
          try { await bot.sock.newsletterFollow(newsletterJid); if (latestPostId) await channelReact(bot.sock, newsletterJid, { remoteJid: newsletterJid, id: latestPostId }, e); done++ } catch {}
          await new Promise(r => setTimeout(r, 1000 + Math.random()*2000))
        }
        return send(sock, jid, { text: `*✅ BOOST DONE!*\n${channelName}\nFollow + React: ${done}/${amount}\nEmoji: ${emojiDisplay}` }, { quoted: msg })
      }

      const job1 = createJob({ type: 'chfollow', name: channelName, code, target: newsletterJid, total: amount, modeStr: mode, extra: {} })
      let job2 = null
      if (latestPostId) job2 = createJob({ type: 'chreact', name: channelName + ' (react)', code, target: newsletterJid, total: amount, modeStr: mode, extra: { emoji, msgKey: { remoteJid: newsletterJid, id: latestPostId } } })
      return send(sock, jid, { text: `*🚀 BOOST SCHEDULED! - Channel*\n\nChannel: *${channelName}*\nMode: *${job1.mode}*\nAmount: *${amount}/${totalBots}* bots${limitMsg}\nEmoji: ${emojiDisplay}\nAuto-Retry: ON 🔁 + Anti-Ban 🛡️\n\n1. ✅ chfollow - Ends ${new Date(job1.endTime).toLocaleString()}\n2. ${job2 ? `✅ chreact ${emojiDisplay} - Ends ${new Date(job2.endTime).toLocaleString()}` : `⚠️ No post to react`}\n\nCheck: .boost status` }, { quoted: msg })
    }

    if (isGroup) {
      const inviteCode = link.split('chat.whatsapp.com/')[1].split('?')[0].split('/')[0]
      const groupName = `Group ${inviteCode.slice(0, 6)}`
      if (sched) {
        return send(sock, jid, { text: `⚠️ Schedule only works for channels for now. Groups need instant/drip.` }, { quoted: msg })
      }
      if (modeInfo.min === 0) {
        await send(sock, jid, { text: `*🚀 BOOST INSTANT - Group*\nAmount: ${amount}/${totalBots} bots\nEmoji: ${emojiDisplay}${limitMsg}\nJoining NOW...` }, { quoted: msg })
        let done = 0
        for (let bot of allBotsList) { try { await bot.sock.groupAcceptInvite(inviteCode); done++ } catch {} await new Promise(r => setTimeout(r, 1500 + Math.random()*2000)) }
        return send(sock, jid, { text: `*✅ BOOST DONE!*\nJoined: ${done}/${amount}` }, { quoted: msg })
      }
      const job1 = createJob({ type: 'gpjoin', name: groupName, code: inviteCode, target: null, total: amount, modeStr: mode, extra: { inviteCode } })
      return send(sock, jid, { text: `*🚀 BOOST SCHEDULED! - Group*\n\nGroup: *${groupName}*\nMode: *${job1.mode}*\nAmount: *${amount}/${totalBots}* bots${limitMsg}\nEnds: ${new Date(job1.endTime).toLocaleString()}\n\n1. ✅ gpjoin - bots joining one by one\n\nCheck: .boost status` }, { quoted: msg })
    }

    if (args[0] === 'gpreact' || args[0] === 'gpvote') {
      return send(sock, jid, { text: `Use in group:\nReply to msg + .boost gpreact ${emoji} 5-20m\n\n🤖 Bots: ${totalBots} / Limit: ${totalBots}` }, { quoted: msg })
    }
  },

  async handleButton(sock, msg, buttonId) {
    const jid = msg.key.remoteJid
    const totalBots = getTotalBots()

    if (buttonId === 'boost_more') {
      return send(sock, jid, {
        text: `*☰ MORE OPTIONS*\n\n🤖 Bots: ${totalBots} / Limit: ${totalBots}\n\nTap to choose 👇`,
        footer: 'Moonix • All Boost Commands',
        buttonText: '☰ Open Menu',
        sections: [
          { title: '🤖 AUTO', rows: [
            { title: 'Auto-Boost ON', rowId: 'boost_auto_on', description: 'Auto boost every new channel post' },
            { title: 'Auto-Boost List', rowId: 'boost_auto_list', description: 'See active auto-boosts' },
          ]},
          { title: '⏰ SCHEDULE', rows: [
            { title: 'Schedule Boost', rowId: 'boost_schedule', description: 'Boost later - in 2h, tomorrow' },
          ]},
          { title: '👥 GROUP', rows: [
            { title: 'Group React', rowId: 'boost_gpreact', description: 'All bots react to group message' },
            { title: 'Group Join', rowId: 'boost_gpjoin', description: 'All bots join group with drip' },
            { title: 'Group Vote', rowId: 'boost_gpvote', description: 'All bots vote in group poll' },
          ]},
          { title: '📢 CHANNEL', rows: [
            { title: 'Channel Vote', rowId: 'boost_chvote', description: 'Vote in channel poll' },
            { title: 'Channel Follow', rowId: 'boost_chfollow', description: 'Followers with drip' },
            { title: 'Channel React', rowId: 'boost_chreact', description: 'Reactions with drip' },
          ]},
          { title: '⚡ BOOST ALL', rows: [
            { title: 'Boost All', rowId: 'boost_all', description: 'Follow + React all at once' },
            { title: 'Drip Status', rowId: 'boost_drip_status', description: 'See all running timers' },
            { title: 'Cancel Boost', rowId: 'boost_cancel', description: 'Cancel a running boost' },
          ]},
          { title: '🎀 EMOJIS', rows: [
            { title: 'Emoji Picker', rowId: 'emoji_more', description: 'Pick from your emoji pack' },
          ]}
        ]
      }, { quoted: msg })
    }

    if (buttonId === 'boost_auto_on' || buttonId === 'boost_auto_list' || buttonId === 'boost_schedule') {
      if (buttonId === 'boost_auto_list') {
        const autos = loadAuto().filter(a => a.active)
        if (!autos.length) return send(sock, jid, { text: `*🤖 No auto-boosts*` }, { quoted: msg })
        let txt = `*🤖 AUTO-BOOSTS*\n\n`; autos.forEach((a,i)=>{ txt += `${i+1}. ${a.name} - ${a.amount} ${a.modeStr} ${a.emoji} - ID: ${a.id}\n` })
        return send(sock, jid, { text: txt }, { quoted: msg })
      }
      const txt = buttonId === 'boost_auto_on'
        ? `*🤖 AUTO-BOOST*\n\nSend:\n.boost auto https://whatsapp.com/channel/0029... 30 5-20m mix\n\nEvery new post auto-boosts!`
        : `*⏰ SCHEDULE BOOST*\n\nSend:\n.boost <link> 30 5-20m mix in 2h\n.boost <link> 30 5-20m mix in 30m\n.boost <link> 30 5-20m mix tomorrow 8pm`
      return send(sock, jid, { text: txt }, { quoted: msg })
    }

    if (buttonId.startsWith('emoji_')) {
      const chosen = buttonId.replace('emoji_', '')
      if (chosen === 'more') {
        return send(sock, jid, {
          text: `*🎀 ALL EMOJIS + MIX*\n\n.boost <link> 30 5-20m mix\n.boost <link> 30 5-20m mix:🔥❤️🌸\n.boost <link> 30 5-20m mix in 2h`,
          footer: 'Moonix',
          buttonText: '☰ More Emojis',
          sections: [
            { title: '🎲 MIX', rows: [
              { title: '🎲 Random Mix', rowId: 'emoji_mix', description: 'Random emoji per bot' },
              { title: '🔥❤️ Mix', rowId: 'emoji_mix:🔥❤️', description: 'Mix only Fire + Love' },
              { title: '🌸🍒 Mix', rowId: 'emoji_mix:🌸🍒🎀', description: 'Mix cute emojis' },
            ]},
            { title: '💖 Cute', rows: [
              { title: '🎀 Bow', rowId: 'emoji_🎀', description: 'Use 🎀' },
              { title: '🌸 Flower', rowId: 'emoji_🌸', description: 'Use 🌸' },
              { title: '🍒 Cherry', rowId: 'emoji_🍒', description: 'Use 🍒' },
            ]},
          ]
        }, { quoted: msg })
      }
      boostState.lastEmojiChoice = chosen
      return send(sock, jid, { text: `*✅ Emoji set: ${chosen}*\n\nNow send:\n.boost <your link> 10 5-20m ${chosen}` }, { quoted: msg })
    }

    if (buttonId === 'boost_chreact' || buttonId === 'boost_gpreact') {
      return send(sock, jid, {
        text: `*❤️ PICK YOUR EMOJI*\n\n.boost <link> 10 5-20m 🍒\n.boost <link> 30 5-20m mix`,
        footer: 'Moonix • Emoji Picker',
        buttons: [
          { buttonId: 'emoji_🔥', buttonText: { displayText: '↩ 🔥 Fire' }, type: 1 },
          { buttonId: 'emoji_❤️', buttonText: { displayText: '↩ ❤️ Love' }, type: 1 },
          { buttonId: 'emoji_mix', buttonText: { displayText: '↩ 🎲 Mix' }, type: 1 },
          { buttonId: 'emoji_🌸', buttonText: { displayText: '↩ 🌸 Flower' }, type: 1 },
          { buttonId: 'emoji_🍒', buttonText: { displayText: '↩ 🍒 Cherry' }, type: 1 },
          { buttonId: 'emoji_more', buttonText: { displayText: '↩ ☰ More Emojis' }, type: 1 },
        ],
        headerType: 1
      }, { quoted: msg })
    }

    const prompts = {
      'boost_chfollow': `*📢 CHANNEL FOLLOW*\n\n🤖 Bots: ${totalBots} / Limit: ${totalBots}\n\nSend:\n.boost https://whatsapp.com/channel/0029... 10 5-20m`,
      'boost_chvote': `*🗳️ CHANNEL VOTE*\n\nReply to channel poll + .boost <link> 10 5-20m`,
      'boost_gpjoin': `*👥 GROUP JOIN*\n\n🤖 Bots: ${totalBots} / Limit: ${totalBots}\n\nSend:\n.boost https://chat.whatsapp.com/AbC123 10 5-20m ${boostState.lastEmojiChoice || '🔥'}`,
      'boost_gpvote': `*🗳️ GROUP VOTE*\n\nIn group, reply to poll + send:\n.gpvote 1 5-20m`,
      'boost_all': `*⚡ BOOST ALL*\n\nSend:\n.boost https://whatsapp.com/channel/0029... 10 5-20m ${boostState.lastEmojiChoice || '🔥'}`,
      'boost_cancel': `*❌ CANCEL BOOST*\n\nSend:\n.boost cancel <id>\n\nSee IDs with:\n.boost status`,
    }
    if (buttonId === 'boost_drip_status') {
      const jobs = loadJobs().filter(j => j.status === 'running')
      if (!jobs.length) return send(sock, jid, { text: `*No active boosts*` }, { quoted: msg })
      let txt = `*⏳ ACTIVE BOOSTS*\n\n`; jobs.forEach((j,i)=>{ txt+=`${i+1}. ${j.type} - ${j.name} ${j.done}/${j.total} - Ends in ${formatEndsIn(j.endTime)} - ID: ${j.id}\n` })
      return send(sock, jid, { text: txt }, { quoted: msg })
    }
    if (prompts[buttonId]) {
      return send(sock, jid, {
        text: prompts[buttonId],
        footer: 'Choose timer',
        buttons: [
          { buttonId: 'timer_5-20m', buttonText: { displayText: '↩ ⚡ 5-20m Fast' }, type: 1 },
          { buttonId: 'timer_10-30m', buttonText: { displayText: '↩ ⚡ 10-30m Fast' }, type: 1 },
          { buttonId: 'timer_5-10', buttonText: { displayText: '↩ ✅ 5-10h Recommended' }, type: 1 },
          { buttonId: 'timer_10-15', buttonText: { displayText: '↩ 🛡️ 10-15h Safest' }, type: 1 },
          { buttonId: 'timer_20-24', buttonText: { displayText: '↩ 🚀 20-24h Viral' }, type: 1 },
          { buttonId: 'timer_instant', buttonText: { displayText: '↩ ⚡ Instant (Risky)' }, type: 1 },
        ],
        headerType: 1
      }, { quoted: msg })
    }
    if (buttonId.startsWith('timer_')) {
      const mode = buttonId.replace('timer_', '')
      boostState.lastTimerChoice = mode
      const emoji = boostState.lastEmojiChoice || '🔥'
      return send(sock, jid, { text: `*✅ Timer set: ${mode}*\n*Emoji: ${emoji}*\n\nNow send:\n.boost <your link> 10 ${mode} ${emoji}` }, { quoted: msg })
    }
  }
}