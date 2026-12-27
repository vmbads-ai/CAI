import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

function nowIso(){ return new Date().toISOString(); }

export class FileKeyProvider {
  constructor({ keyPath }) { this.keyPath = keyPath; }
  kind(){ return 'file'; }
  get() {
    if (!this.keyPath || !fs.existsSync(this.keyPath)) throw new Error('OWNER_KEY_UNAVAILABLE');
    const k = fs.readFileSync(this.keyPath);
    if (!k || k.length < 16) throw new Error('OWNER_KEY_INVALID');
    return k;
  }
  meta() { return { kind:'file', keyPath: this.keyPath, exists: fs.existsSync(this.keyPath) }; }
}

export class EnvKeyProvider {
  constructor({ envVar='CPEA_OWNER_KEY_B64' } = {}) { this.envVar = envVar; }
  kind(){ return 'env'; }
  get() {
    const v = process.env[this.envVar];
    if (!v) throw new Error('OWNER_KEY_UNAVAILABLE');
    const k = Buffer.from(v, 'base64');
    if (k.length < 16) throw new Error('OWNER_KEY_INVALID');
    return k;
  }
  meta() { return { kind:'env', envVar:this.envVar, present: !!process.env[this.envVar] }; }
}

export class SecretToolKeyProvider {
  constructor({ service='cpea-owner', account='default' } = {}) { this.service=service; this.account=account; }
  kind(){ return 'secret-tool'; }
  get() {
    const r = spawnSync('secret-tool', ['lookup','service',this.service,'account',this.account], {encoding:'utf8'});
    if (r.status !== 0) throw new Error('OWNER_KEY_UNAVAILABLE');
    const v = (r.stdout||'').trim();
    const k = Buffer.from(v,'base64');
    if (k.length < 16) throw new Error('OWNER_KEY_INVALID');
    return k;
  }
  meta() { return { kind:'secret-tool', service:this.service, account:this.account }; }
}

export class KeyManager {
  constructor({ provider, metadataPath=null } = {}) { this.provider=provider; this.metadataPath=metadataPath; }
  getKey() { return this.provider.get(); }
  auditMeta() {
    const m = this.provider.meta();
    // never include key material
    return { ...m, checked_at: nowIso() };
  }
  writeMetadata(extra={}) {
    if (!this.metadataPath) return null;
    const m = { ...this.auditMeta(), ...extra };
    fs.mkdirSync(path.dirname(this.metadataPath), {recursive:true});
    fs.writeFileSync(this.metadataPath, JSON.stringify(m,null,2)+'\n');
    return m;
  }
}
