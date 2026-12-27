import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function nowIso(){ return new Date().toISOString(); }
function nowMs(){ return Date.now(); }
function b64(s){ return Buffer.from(s).toString('base64url'); }
function unb64(s){ return Buffer.from(s,'base64url').toString('utf8'); }
function canonical(obj){ if(obj===null||typeof obj!=='object') return JSON.stringify(obj); if(Array.isArray(obj)) return '['+obj.map(canonical).join(',')+']'; const k=Object.keys(obj).sort(); return '{'+k.map(x=>JSON.stringify(x)+':'+canonical(obj[x])).join(',')+'}'; }
function hmac(key, data){ return crypto.createHmac('sha256',key).update(data).digest('hex'); }
function safeEq(a,b){ const aa=Buffer.from(String(a)); const bb=Buffer.from(String(b)); if(aa.length!==bb.length) return false; return crypto.timingSafeEqual(aa,bb); }

export class OwnerAuth {
  constructor({ keyPath, auditPath=null, replayStorePath=null } = {}) {
    this.keyPath = keyPath;
    this.auditPath = auditPath;
    this.replayStorePath = replayStorePath;
    this.replay = new Set();
    this._loadReplay();
  }
  _loadKey() {
    if (!this.keyPath || !fs.existsSync(this.keyPath)) throw new Error('OWNER_KEY_UNAVAILABLE');
    const k = fs.readFileSync(this.keyPath);
    if (!k || k.length < 16) throw new Error('OWNER_KEY_INVALID');
    return k;
  }
  _loadReplay() {
    if (!this.replayStorePath || !fs.existsSync(this.replayStorePath)) return;
    try { const lines=fs.readFileSync(this.replayStorePath,'utf8').split(/\n/).filter(Boolean); for(const l of lines){ try{ const r=JSON.parse(l); if(r.jti) this.replay.add(r.jti); }catch{} } } catch {}
  }
  _recordReplay(jti, meta={}) {
    this.replay.add(jti);
    if (this.replayStorePath) { fs.mkdirSync(path.dirname(this.replayStorePath),{recursive:true}); fs.appendFileSync(this.replayStorePath, JSON.stringify({jti,at:nowIso(),...meta})+'\n'); }
  }
  audit(event) {
    if (!this.auditPath) return;
    fs.mkdirSync(path.dirname(this.auditPath),{recursive:true});
    // never log secrets/keys/signatures raw; include only safe fields
    const safe = { ...event };
    delete safe.key; delete safe.rawKey; delete safe.signature;
    if (safe.token) safe.token = '<REDACTED_TOKEN>';
    fs.appendFileSync(this.auditPath, JSON.stringify({ts:nowIso(),...safe})+'\n');
  }
  sign(payload) {
    const key = this._loadKey();
    const body = { ...payload };
    if (!body.jti) body.jti = crypto.randomUUID();
    if (!body.iat) body.iat = nowIso();
    const data = canonical(body);
    const sig = hmac(key, data);
    return { body, signature: sig };
  }
  verify({ body, signature }, { purpose=null, maxAgeMs=5*60*1000 } = {}) {
    if (!body || typeof body !== 'object') return { ok:false, reason:'BAD_BODY' };
    if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/.test(signature)) return { ok:false, reason:'BAD_SIGNATURE_FORMAT' };
    if (purpose && body.purpose !== purpose) return { ok:false, reason:'PURPOSE_MISMATCH' };
    if (!body.jti || typeof body.jti !== 'string') return { ok:false, reason:'MISSING_JTI' };
    if (this.replay.has(body.jti)) { this.audit({event:'OWNER_AUTH_REPLAY',jti:body.jti,purpose:body.purpose}); return { ok:false, reason:'REPLAY_DETECTED' }; }
    const iat = Date.parse(body.iat);
    if (!Number.isFinite(iat)) return { ok:false, reason:'BAD_IAT' };
    if (Math.abs(nowMs()-iat) > maxAgeMs) return { ok:false, reason:'EXPIRED_AUTH' };
    let key;
    try { key = this._loadKey(); } catch(e) { return { ok:false, reason:e.message }; }
    const expected = hmac(key, canonical(body));
    if (!safeEq(expected, signature)) { this.audit({event:'OWNER_AUTH_FAIL',jti:body.jti,purpose:body.purpose}); return { ok:false, reason:'SIGNATURE_INVALID' }; }
    this._recordReplay(body.jti, {purpose:body.purpose});
    this.audit({event:'OWNER_AUTH_OK',jti:body.jti,purpose:body.purpose,owner:body.owner});
    return { ok:true, body };
  }
}
