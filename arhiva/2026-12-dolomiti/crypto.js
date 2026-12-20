/* Šifrovanje ličnih podataka (dnevnik, istorija, smeštaj) lozinkom koju organizator deli sa ekipom.
   Lozinka (PBKDF2-SHA256) otključava ključ podataka (AES-GCM 256), a njime su šifrovani fajlovi *.enc.json.
   Promena lozinke menja samo lock.json, fajlovi ostaju isti. */
const SkiCrypto = (() => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = (buf) => { let s = ''; const b = new Uint8Array(buf); for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
  const ITER = 310000;

  async function kek(pw, salt, iter) {
    const base = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iter}, base, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  }
  const dataKey = (raw) => crypto.subtle.importKey('raw', raw, {name: 'AES-GCM'}, false, ['encrypt', 'decrypt']);

  async function seal(obj, key) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv: iv}, key, enc.encode(JSON.stringify(obj)));
    return {v: 1, iv: b64(iv), ct: b64(ct)};
  }
  async function open(box, key) {
    const pt = await crypto.subtle.decrypt({name: 'AES-GCM', iv: unb64(box.iv)}, key, unb64(box.ct));
    return JSON.parse(dec.decode(pt));
  }
  async function wrap(raw, pw) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const k = await kek(pw, salt, ITER);
    const wk = await crypto.subtle.encrypt({name: 'AES-GCM', iv: iv}, k, raw);
    const key = await dataKey(raw);
    return {v: 1, kdf: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt), iv: b64(iv), wk: b64(wk), check: await seal({ok: true}, key)};
  }
  /* Nova lozinka i nov ključ podataka. */
  async function create(pw) {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    return {lock: await wrap(raw, pw), raw: b64(raw), key: await dataKey(raw)};
  }
  /* Ista lozinka za postojeći ključ: koristi se pri promeni lozinke. */
  const rewrap = (raw64, pw) => wrap(unb64(raw64), pw);
  /* Lozinka → ključ podataka. Pogrešna lozinka baca grešku. */
  async function unlock(lock, pw) {
    const k = await kek(pw, unb64(lock.salt), lock.iter);
    const raw = new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv: unb64(lock.iv)}, k, unb64(lock.wk)));
    return {raw: b64(raw), key: await dataKey(raw)};
  }
  /* Sačuvan ključ sa uređaja: proverava se na lock.check. */
  async function fromSaved(lock, raw64) {
    const key = await dataKey(unb64(raw64));
    await open(lock.check, key);
    return {raw: raw64, key: key};
  }
  return {create, rewrap, unlock, fromSaved, seal, open};
})();
