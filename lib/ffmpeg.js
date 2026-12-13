// lib/ffmpeg.js — local ffmpeg conversions (video→sticker, video→mp3). No external services.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

function ffmpegBin() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { const p = require("ffmpeg-static"); if (p) return p; } catch {}
  return "ffmpeg"; // system ffmpeg
}

function convert(input, inExt, outExt, buildArgs, timeout = 120000) {
  const id = crypto.randomBytes(6).toString("hex");
  const inPath = path.join(os.tmpdir(), `mx-${id}.${inExt}`);
  const outPath = path.join(os.tmpdir(), `mx-${id}.${outExt}`);
  fs.writeFileSync(inPath, input);
  return new Promise((resolve, reject) => {
    execFile(ffmpegBin(), ["-y", "-hide_banner", "-loglevel", "error", ...buildArgs(inPath, outPath)], { timeout }, (err, _out, stderr) => {
      const cleanup = () => { for (const f of [inPath, outPath]) { try { fs.unlinkSync(f); } catch {} } };
      if (err) { cleanup(); return reject(new Error(err.code === "ENOENT" ? "ffmpeg is not installed on this server" : (stderr || err.message).toString().trim().split("\n").pop())); }
      try { const out = fs.readFileSync(outPath); cleanup(); resolve(out); } catch (e) { cleanup(); reject(e); }
    });
  });
}

/** Any audio/video → mp3 */
function toMp3(buf, inExt = "mp4") {
  return convert(buf, inExt, "mp3", (i, o) => ["-i", i, "-vn", "-acodec", "libmp3lame", "-q:a", "2", o]);
}

/** Short video/gif → 512x512 animated WebP sticker (max 6s) */
function videoToStickerWebp(buf, inExt = "mp4") {
  return convert(buf, inExt, "webp", (i, o) => [
    "-i", i, "-t", "6", "-an",
    "-vf", "scale=512:512:force_original_aspect_ratio=decrease,fps=15,pad=512:512:-1:-1:color=0x00000000",
    "-vcodec", "libwebp", "-lossless", "0", "-q:v", "50", "-loop", "0", "-preset", "default", o,
  ]);
}

/** Keep the first N seconds of an audio file. */
function trimAudio(buf, seconds, inExt = "audio") {
  return convert(buf, inExt, "mp3", (i, o) => ["-i", i, "-t", String(seconds), "-vn", "-acodec", "libmp3lame", "-q:a", "2", o]);
}

/** Keep the first N seconds of a video using a broadly compatible encode. */
function trimVideo(buf, seconds, inExt = "mp4") {
  return convert(buf, inExt, "mp4", (i, o) => ["-i", i, "-t", String(seconds), "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", "-movflags", "+faststart", o]);
}

module.exports = { toMp3, videoToStickerWebp, trimAudio, trimVideo, ffmpegBin };

// ── extra helpers used by the plugin ports ────────────────────────────────────
const { execFile: _execFile } = require("child_process");

/** Any audio → mono 48k Opus in an OGG container (WhatsApp voice-note format). */
function toVoiceNote(buf, inExt = "audio", maxSeconds) {
  return convert(buf, inExt, "ogg", (i, o) => [
    "-i", i, "-vn", ...(maxSeconds ? ["-t", String(maxSeconds)] : []),
    "-c:a", "libopus", "-b:a", "64k", "-vbr", "on", "-ar", "48000", "-ac", "1",
    "-avoid_negative_ts", "make_zero", "-f", "ogg", o,
  ]);
}

/** Base64 waveform (64 bars, 0-100) for voice notes; undefined if it can't be computed. */
async function waveformOf(buf, bars = 64) {
  try {
    const pcm = await convert(buf, "audio", "s16le", (i, o) => ["-i", i, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", o], 60000);
    const n = Math.floor(pcm.length / 2);
    const size = Math.floor(n / bars);
    if (!size) return undefined;
    const avgs = Array.from({ length: bars }, (_, k) => {
      let sum = 0;
      for (let j = k * size; j < (k + 1) * size; j++) sum += Math.abs(pcm.readInt16LE(j * 2));
      return sum / size;
    });
    const max = Math.max(...avgs);
    if (!max) return undefined;
    return Buffer.from(avgs.map((v) => Math.floor((v / max) * 100))).toString("base64");
  } catch { return undefined; }
}

/** Run ffmpeg with arbitrary args (input/output temp files handled by the caller). */
function runFfmpegArgs(args, timeout = 120000) {
  return new Promise((resolve, reject) => {
    _execFile(ffmpegBin(), ["-hide_banner", "-loglevel", "error", ...args], { timeout }, (err, _o, stderr) =>
      err ? reject(new Error(err.code === "ENOENT" ? "ffmpeg is not installed on this server" : String(stderr || err.message).trim().split("\n").pop())) : resolve());
  });
}

module.exports.toVoiceNote = toVoiceNote;
module.exports.waveformOf = waveformOf;
module.exports.runFfmpegArgs = runFfmpegArgs;
module.exports.convert = convert;
