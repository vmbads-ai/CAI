import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
function nowIso(){ return new Date().toISOString(); }
function atomicWrite(file,obj){ fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=file+'.tmp.'+process.pid+'.'+Date.now(); fs.writeFileSync(tmp,JSON.stringify(obj,null,2)+'\n'); fs.renameSync(tmp,file); }

export class CommandAuthorityStore {
  constructor(storePath){ this.storePath=storePath; }
  load(){ if(!fs.existsSync(this.storePath)) return {tokens:[]}; return JSON.parse(fs.readFileSync(this.storePath,'utf8')); }
  save(s){ atomicWrite(this.storePath,s); }
  issue({ ownerIdentity, command, deviceScope, requestId }) {
    const s=this.load();
    const tok={
      token_id:'OWNCMD-'+crypto.randomUUID(),
      owner_identity:ownerIdentity,
      command:String(command||'').slice(0,2000),
      device_scope:deviceScope||['MACBOX'],
      request_id: requestId || null,
      created_at: nowIso(),
      status: 'ISSUED',
      used_at: null,
    };
    s.tokens.push(tok); this.save(s); return tok;
  }
  consume(tokenId, { requestId=null } = {}) {
    const s=this.load(); const t=s.tokens.find(x=>x.token_id===tokenId);
    if(!t) return { ok:false, reason:'NOT_FOUND' };
    if(t.status!=='ISSUED') return { ok:false, reason:'NOT_ISSUED', status:t.status };
    if(requestId && t.request_id && requestId !== t.request_id) return { ok:false, reason:'REQUEST_MISMATCH' };
    t.status='CONSUMED'; t.used_at=nowIso(); t.bound_request_id=requestId||t.request_id;
    this.save(s); return { ok:true, token:t };
  }
  revoke(tokenId, reason='REVOKED') {
    const s=this.load(); const t=s.tokens.find(x=>x.token_id===tokenId);
    if(!t) return { ok:false, reason:'NOT_FOUND' };
    if(t.status!=='ISSUED') return { ok:false, reason:'NOT_ISSUED', status:t.status };
    t.status='REVOKED'; t.revoked_at=nowIso(); t.reason=reason; this.save(s); return { ok:true, token:t };
  }
}
