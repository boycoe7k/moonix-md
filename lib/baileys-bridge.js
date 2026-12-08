// Baileys v7 is ESM-only. This bridge keeps Moonix's existing CommonJS modules
// working while loading the official package once during session startup.
let baileysModule = null;
let loading = null;
async function loadBaileys() {
  if (baileysModule) return baileysModule;
  if (!loading) {
    // Install the chat-theme send-path patch before importing Baileys so the
    // first process can send themes without exiting and restarting itself.
    try { require('./chattheme'); } catch (error) {
      console.warn('[baileys-bridge] Chat-theme compatibility preload failed:', error.message);
    }
    loading = import("@whiskeysockets/baileys").then((mod) => {
      baileysModule = mod;
      return mod;
    }).catch((error) => { loading = null; throw error; });
  }
  return loading;
}
function get(name) {
  if (!baileysModule) throw new Error("Baileys has not loaded yet. Call loadBaileys() before using its API.");
  return baileysModule[name];
}
const objectProxy = (name) => new Proxy({}, {
  get(_target, key) { const value = get(name); return value == null ? undefined : value[key]; },
  ownKeys() { return Reflect.ownKeys(get(name) || {}); },
  getOwnPropertyDescriptor(_target, key) {
    const value = get(name);
    if (!value || !(key in value)) return undefined;
    return { configurable: true, enumerable: true, value: value[key] };
  }
});
const api = { loadBaileys };
for (const name of ["downloadMediaMessage","downloadContentFromMessage","generateWAMessageFromContent","generateWAMessageContent","generateMessageIDV2","getBinaryNodeChild","prepareWAMessageMedia","extractImageThumb"]) {
  api[name] = (...args) => get(name)(...args);
}
for (const name of ["proto","Browsers","DisconnectReason","encryptedStream","MEDIA_HKDF_KEY_MAPPING","MEDIA_PATH_MAP"]) api[name] = objectProxy(name);
api.default = (...args) => get("default")(...args);
module.exports = api;
