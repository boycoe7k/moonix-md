// lib/msgcache.js — small bounded cache with TTL and an eviction hook.
class LruCache {
  constructor({ max = 200, ttlMs = 6 * 3600 * 1000, onEvict } = {}) {
    this.max = max;
    this.ttlMs = ttlMs;
    this.onEvict = onEvict;
    this.map = new Map();
  }
  set(key, value) {
    if (this.map.has(key)) this._drop(key);
    this.map.set(key, { value, at: Date.now() });
    this._prune();
    return value;
  }
  get(key) {
    const hit = this.map.get(key);
    if (!hit) return undefined;
    if (Date.now() - hit.at > this.ttlMs) { this._drop(key); return undefined; }
    return hit.value;
  }
  has(key) { return this.get(key) !== undefined; }
  delete(key) { this._drop(key); }
  clear() { for (const k of [...this.map.keys()]) this._drop(k); }
  get size() { return this.map.size; }
  _drop(key) {
    const hit = this.map.get(key);
    this.map.delete(key);
    if (hit && this.onEvict) { try { this.onEvict(key, hit.value); } catch {} }
  }
  _prune() {
    const now = Date.now();
    for (const [k, v] of this.map) {
      if (now - v.at > this.ttlMs) this._drop(k); else break; // insertion order == age order
    }
    while (this.map.size > this.max) this._drop(this.map.keys().next().value);
  }
}

module.exports = { LruCache };
