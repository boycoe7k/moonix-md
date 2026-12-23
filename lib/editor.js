// Local media editors: Sharp for images and ffmpeg for video. No editor API calls.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const sharp = require('sharp');
const { PREFIX, reply, wrapCaption, getQuotedOrDirectMedia, sendButtons } = require('./helpers');
const { ffmpegBin } = require('./ffmpeg');
const pending = new Map();
const imageChoices = [
  ['✨ Auto Enhance','enhance'],['⚫ Grayscale','grayscale'],['🌅 Sepia','sepia'],['🌫️ Blur','blur'],
  ['🔪 Sharpen','sharpen'],['↻ Rotate 90°','rotate90'],['↔️ Flip','flip'],['📐 Square Crop','square'],
  ['📱 HD Resize','hd'],['🎨 Saturation','saturation'],['🌑 Vignette','vignette'],['🖼️ Restore','restore']
];
const videoChoices = [
  ['⚫ Grayscale','grayscale'],['🌅 Sepia','sepia'],['🌫️ Soft Blur','blur'],['🔪 Sharpen','sharpen'],
  ['↻ Rotate 90°','rotate'],['↔️ Mirror','flip'],['🐢 Slow Motion','slow'],['⚡ 2× Speed','fast'],
  ['🔇 Mute Audio','mute'],['🔊 Boost Audio','volume'],['📱 720p Resize','hd'],['🎞️ Stabilize','stabilize']
];
function extFor(mime, fallback) { const m=String(mime||'').toLowerCase(); if(m.includes('png'))return 'png'; if(m.includes('webp'))return 'webp'; if(m.includes('gif'))return 'gif'; if(m.includes('quicktime'))return 'mov'; if(m.includes('3gpp'))return '3gp'; return fallback; }
async function localImage(buf, op, p={}) {
  let img=sharp(buf,{animated:false}).rotate(); const meta=await img.metadata();
  const n=Number(p.value ?? p.angle ?? 0);
  switch(String(op).toLowerCase()) {
    case 'enhance': case 'restore': img=img.normalize().modulate({brightness:1.04,saturation:1.12}).sharpen(); break;
    case 'grayscale': case 'greyscale': img=img.grayscale(); break;
    case 'sepia': img=img.recomb([[.393,.769,.189],[.349,.686,.168],[.272,.534,.131]]); break;
    case 'invert': img=img.negate(); break;
    case 'blur': img=img.blur(Math.max(.3,Math.min(20,n||4))); break;
    case 'sharpen': img=img.sharpen(); break;
    case 'rotate': img=img.rotate(Number(p.angle)||90,{background:'#00000000'}); break;
    case 'rotate90': img=img.rotate(90); break;
    case 'flip': img=String(p.direction||'horizontal')==='vertical'?img.flip():img.flop(); break;
    case 'resize': case 'hd': img=img.resize({width:Number(p.width)||(op==='hd'?1280:meta.width),height:Number(p.height)||(op==='hd'?1280:meta.height),fit:'inside',withoutEnlargement:true}); break;
    case 'crop': { const left=Math.max(0,Number(p.left)||0), top=Math.max(0,Number(p.top)||0); const width=Math.max(1,Math.min(meta.width-left,Number(p.width)||Math.min(meta.width,meta.height))); const height=Math.max(1,Math.min(meta.height-top,Number(p.height)||Math.min(meta.width,meta.height))); img=img.extract({left,top,width,height}); break; }
    case 'square': { const s=Math.min(meta.width||1,meta.height||1); img=img.extract({left:Math.floor(((meta.width||s)-s)/2),top:Math.floor(((meta.height||s)-s)/2),width:s,height:s}); break; }
    case 'brightness': img=img.modulate({brightness:Math.max(.1,Math.min(3,1+n/100))}); break;
    case 'saturation': img=img.modulate({saturation:Math.max(0,Math.min(3,1+n/100))}); break;
    case 'contrast': img=img.linear(1+n/100,-(128*n/100)); break;
    case 'vignette': img=img.composite([{input:Buffer.from(`<svg width="${meta.width}" height="${meta.height}"><defs><radialGradient id="g"><stop offset="55%" stop-color="black" stop-opacity="0"/><stop offset="100%" stop-color="black" stop-opacity=".65"/></radialGradient></defs><rect width="100%" height="100%" fill="url(#g)"/></svg>`),blend:'multiply'}]); break;
    case 'pixelate': case 'mosaic': { const w=Math.max(8,Math.round((meta.width||256)/24)); img=img.resize(w,w,{fit:'inside'}).resize(meta.width,meta.height,{fit:'fill',kernel:'nearest'}); break; }
    case 'posterize': img=img.normalise().modulate({saturation:.65}); break;
    default: throw new Error(`Unsupported local image operation: ${op}`);
  }
  return img.jpeg({quality:90,mozjpeg:true}).toBuffer();
}
function runFfmpeg(input, ext, args, timeout=180000) {
  const id=crypto.randomBytes(7).toString('hex'), src=path.join(os.tmpdir(),`mx-edit-${id}.${ext}`), out=path.join(os.tmpdir(),`mx-edit-${id}.mp4`);
  fs.writeFileSync(src,input);
  return new Promise((resolve,reject)=>execFile(ffmpegBin(),['-y','-hide_banner','-loglevel','error','-i',src,...args,out],{timeout,maxBuffer:4*1024*1024},(err,_o,stderr)=>{
    try { if(err) throw new Error(err.code==='ENOENT'?'ffmpeg is not installed on this server':String(stderr||err.message).trim().split('\n').pop()); const b=fs.readFileSync(out); resolve(b); }
    catch(e){reject(e);} finally { for(const f of [src,out])try{fs.unlinkSync(f)}catch{} }
  }));
}
async function localVideo(buf,op,p={},mime) {
  const ext=extFor(mime,'mp4'), vf=[], args=[]; const val=Number(p.value)||0;
  switch(String(op).toLowerCase()) {
    case 'trim': args.push('-ss',String(Number(p.start)||0),'-t',String(Math.max(.1,(Number(p.end)||10)-(Number(p.start)||0)))); break;
    case 'grayscale': vf.push('hue=s=0'); break;
    case 'sepia': vf.push('colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131'); break;
    case 'invert': vf.push('negate'); break;
    case 'blur': vf.push('gblur=sigma=2'); break;
    case 'sharpen': vf.push('unsharp=5:5:1.0:5:5:0.0'); break;
    case 'rotate': vf.push('transpose=1'); break;
    case 'flip': vf.push('hflip'); break;
    case 'slow': args.push('-filter:v','setpts=2*PTS','-filter:a','atempo=0.5'); break;
    case 'fast': args.push('-filter:v','setpts=0.5*PTS','-filter:a','atempo=2'); break;
    case 'speed': { const factor=Math.max(.25,Math.min(4,Number(p.factor)||1.5)); args.push('-filter:v',`setpts=${1/factor}*PTS`,'-filter:a',factor>=.5&&factor<=2?`atempo=${factor}`:'atempo=2,atempo='+String(factor/2)); break; }
    case 'mute': args.push('-an'); break;
    case 'volume': args.push('-filter:a',`volume=${Math.max(.1,Math.min(4,Number(p.level)||1.5))}`); break;
    case 'hd': vf.push('scale=-2:720'); break;
    case 'stabilize': vf.push('deshake'); break;
    case 'brightness': vf.push(`eq=brightness=${Math.max(-1,Math.min(1,val/100))}`); break;
    case 'contrast': vf.push(`eq=contrast=${Math.max(.2,Math.min(3,1+val/100))}`); break;
    case 'saturation': vf.push(`eq=saturation=${Math.max(0,Math.min(3,1+val/100))}`); break;
    default: throw new Error(`Unsupported local video operation: ${op}`);
  }
  if(vf.length) args.push('-vf',vf.join(','));
  if(!args.includes('-an')) args.push('-c:a','aac');
  args.push('-c:v','libx264','-preset','veryfast','-pix_fmt','yuv420p','-movflags','+faststart');
  return runFfmpeg(buf,ext,args);
}
async function runImageOp(sock,msg,op,params={}, {caption}={}) {
  const buf=await getQuotedOrDirectMedia(msg,'image',sock); if(!buf)return reply(sock,msg,`❌ *Reply to (or send with caption) an image with* \`${PREFIX}${op}\``);
  try { const out=await localImage(buf,op,params); await sock.sendMessage(msg.key.remoteJid,{image:out,caption:wrapCaption(caption||`✅ *${op}* applied locally.`)},{quoted:msg}); }
  catch(err){await reply(sock,msg,`❌ *Image edit failed:* ${err.message}`);}
}
async function runVideoOp(sock,msg,op,params={}) {
  const buf=await getQuotedOrDirectMedia(msg,'video',sock); if(!buf)return reply(sock,msg,`❌ *Reply to (or send with caption) a video with* \`${PREFIX}${op}\``);
  try { await reply(sock,msg,`⏳ *Processing video locally (${op})…*`); const out=await localVideo(buf,op,params); await sock.sendMessage(msg.key.remoteJid,{video:out,mimetype:'video/mp4',caption:wrapCaption(`✅ *${op}* applied locally.`)},{quoted:msg}); }
  catch(err){await reply(sock,msg,`❌ *Video edit failed:* ${err.message}`);}
}
function sender(ctx){return ctx.msg.key.participant||ctx.jid;}
async function showEditorMenu(ctx,kind){const buf=await getQuotedOrDirectMedia(ctx.msg,kind,ctx.sock);if(!buf)return reply(ctx.sock,ctx.msg,`❌ Reply to an ${kind} with ${PREFIX}${kind==='image'?'imgedit':'videdit'}.`);const id=crypto.randomBytes(5).toString('hex');pending.set(id,{jid:ctx.jid,requester:sender(ctx),msg:ctx.msg,kind});setTimeout(()=>pending.delete(id),5*60*1000).unref?.();const choices=kind==='image'?imageChoices:videoChoices;return sendButtons(ctx.sock,ctx.jid,ctx.msg,{text:`✦ *MOONIX ${kind.toUpperCase()} STUDIO*\n\nChoose an effect. Processing runs locally on your server.`,footer:'MOONIX MD • LOCAL MEDIA STUDIO',buttons:choices.map(([text,op])=>({text,id:`${kind==='image'?'imgtool':'vidtool'}:${id}:${op}`}))});}
const buttons=[{prefix:'imgtool:',run:async(ctx,id)=>{const [,key,op]=id.split(':');const item=pending.get(key);if(!item||item.kind!=='image'||item.jid!==ctx.jid)return reply(ctx.sock,ctx.msg,'⌛ This editor session expired.');if(sender(ctx)!==item.requester)return reply(ctx.sock,ctx.msg,'❌ Only the person who opened this editor can choose an effect.');pending.delete(key);return runImageOp(ctx.sock,item.msg,op); }},{prefix:'vidtool:',run:async(ctx,id)=>{const [,key,op]=id.split(':');const item=pending.get(key);if(!item||item.kind!=='video'||item.jid!==ctx.jid)return reply(ctx.sock,ctx.msg,'⌛ This editor session expired.');if(sender(ctx)!==item.requester)return reply(ctx.sock,ctx.msg,'❌ Only the person who opened this editor can choose an effect.');pending.delete(key);return runVideoOp(ctx.sock,item.msg,op); }}];
module.exports={runImageOp,runVideoOp,showEditorMenu,buttons,localImage,localVideo};
