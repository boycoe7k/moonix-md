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

module.exports = { toMp3, videoToStickerWebp, ffmpegBin };
