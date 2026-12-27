import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

function nowIso(){ return new Date().toISOString(); }
function atomicWrite(file,obj){ fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=file+'.tmp.'+process.pid+'.'+Date.now(); const fd=fs.openSync(tmp,'w'); try{fs.writeFileSync(fd,JSON.stringify(obj,null,2)+'\n'); fs.fsyncSync(fd);}finally{fs.closeSync(fd);} fs.renameSync(tmp,file); }

export class OwnerSessionStore {
  constructor(storePath, { bootId=process.env.CPEA_BOOT_ID||`boot-${process.pid}-${Date.now()}`, autoRestoreAfterRestart=false } = {}) {
    this.storePath = storePath;
    this.bootId = String(bootId);
    this.autoRestoreAfterRestart = !!autoRestoreAfterRestart;
  }
  load() {
    if(!fs.existsSync(this.storePath)) return {version:'cpea-v3-session-v1',boot_id:this.bootId,sessions:[]};
    const state = JSON.parse(fs.readFileSync(this.storePath,'utf8'));
    // fail-closed: no auto restore after restart
    if (!this.autoRestoreAfterRestart && state.boot_id && state.boot_id !== this.bootId) {
      let changed = false;
      for (const s of (state.sessions||[])) {
        if (s.session_status === 'ACTIVE') {
          s.session_status = 'SUSPENDED_RESTART';
          s.suspended_at = nowIso();
          s.suspend_reason = 'NO_AUTO_RESTORE_AFTER_RESTART';
          changed = true;
        }
      }
      if (changed) { state.boot_id = this.bootId; this.save(state); }
    }
    state.boot_id = state.boot_id || this.bootId;
    return state;
  }
  save(state) { state.boot_id = this.bootId; atomicWrite(this.storePath, state); }
  get(sessionId) { return this.load().sessions.find(s=>s.session_id===sessionId)||null; }
  create({ ownerIdentity, deviceScope=['MACBOX','TVBOX','REDBOX'], authorizedScope=['L4_PROJECT','L3_GATEWAY'] }) {
    const state=this.load();
    const s={
      session_id: 'OWNSES-'+crypto.randomUUID(),
      owner_identity: ownerIdentity,
      created_at: nowIso(),
      device_scope: deviceScope,
      authorized_scope: authorizedScope,
      session_status: 'ACTIVE',
      audit_reference: null,
      revoked_at: null,
      ended_at: null,
      last_seen_at: nowIso(),
    };
    state.sessions.push(s);
    this.save(state);
    return s;
  }
  status(sessionId) {
    const s=this.get(sessionId);
    if(!s) return { ok:false, reason:'NOT_FOUND' };
    return { ok:true, session:s };
  }
  end(sessionId, reason='OWNER_END') {
    const state=this.load(); const s=state.sessions.find(x=>x.session_id===sessionId);
    if(!s) return { ok:false, reason:'NOT_FOUND' };
    if(s.session_status!=='ACTIVE') return { ok:false, reason:'NOT_ACTIVE', status:s.session_status };
    s.session_status='ENDED'; s.ended_at=nowIso(); s.end_reason=reason; s.last_seen_at=nowIso();
    this.save(state); return { ok:true, session:s };
  }
  revoke(sessionId, reason='OWNER_REVOKE') {
    const state=this.load();
    if (sessionId==='ALL_ACTIVE') {
      let n=0; for(const s of state.sessions){ if(s.session_status==='ACTIVE'){ s.session_status='REVOKED'; s.revoked_at=nowIso(); s.revoke_reason=reason; n++; } }
      this.save(state); return { ok:true, revoked:n };
    }
    const s=state.sessions.find(x=>x.session_id===sessionId);
    if(!s) return { ok:false, reason:'NOT_FOUND' };
    if(s.session_status!=='ACTIVE') return { ok:false, reason:'NOT_ACTIVE', status:s.session_status };
    s.session_status='REVOKED'; s.revoked_at=nowIso(); s.revoke_reason=reason; s.last_seen_at=nowIso();
    this.save(state); return { ok:true, session:s };
  }
  assertActive(sessionId) {
    const s=this.get(sessionId);
    if(!s) return { ok:false, reason:'NOT_FOUND' };
    if(s.session_status!=='ACTIVE') return { ok:false, reason:'NOT_ACTIVE', status:s.session_status };
    return { ok:true, session:s };
  }
}
