import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
function nowIso(){ return new Date().toISOString(); }
function sha256(buf){ return crypto.createHash('sha256').update(buf).digest('hex'); }
function atomicWrite(file,obj){ fs.mkdirSync(path.dirname(file),{recursive:true}); const tmp=file+'.tmp.'+process.pid+'.'+Date.now(); const fd=fs.openSync(tmp,'w'); try{fs.writeFileSync(fd,JSON.stringify(obj,null,2)+'\n'); fs.fsyncSync(fd);}finally{fs.closeSync(fd);} fs.renameSync(tmp,file); }

export class RecoveryManager {
  constructor({ journalPath, backupDir }) { this.journalPath=journalPath; this.backupDir=backupDir; }
  loadJournal(){ if(!fs.existsSync(this.journalPath)) return {version:'cpea-v3-rm-v2',steps:[],operations:[]}; const j=JSON.parse(fs.readFileSync(this.journalPath,'utf8')); j.steps=j.steps||[]; j.operations=j.operations||[]; j.version=j.version||'cpea-v3-rm-v2'; return j; }
  saveJournal(j){ atomicWrite(this.journalPath,j); }
  logStep(step){ const j=this.loadJournal(); const rec={id:'step-'+crypto.randomUUID(),at:nowIso(),...step}; j.steps.push(rec); this.saveJournal(j); return rec; }
  captureFile(filePath, label='pre-state') {
    const abs=path.resolve(filePath);
    if(!fs.existsSync(abs)) return { ok:false, reason:'NOT_FOUND', filePath:abs };
    const data=fs.readFileSync(abs);
    const hash=sha256(data);
    fs.mkdirSync(this.backupDir,{recursive:true});
    const bname=abs.replace(/[\/\\:]/g,'_')+'.'+hash.slice(0,12)+'.bak';
    const bpath=path.join(this.backupDir,bname);
    fs.writeFileSync(bpath,data);
    const rec=this.logStep({type:'CAPTURE',label,filePath:abs,backupPath:bpath,sha256:hash,bytes:data.length});
    return { ok:true, filePath:abs, backupPath:bpath, sha256:hash, bytes:data.length, journal:rec };
  }
  verifyFile(filePath, expectedSha256) {
    const abs=path.resolve(filePath);
    if(!fs.existsSync(abs)) return { ok:false, reason:'NOT_FOUND' };
    const hash=sha256(fs.readFileSync(abs));
    return { ok: hash===expectedSha256, actualSha256:hash, expectedSha256 };
  }
  rollbackFile({ filePath, backupPath, expectedSha256 }) {
    const abs=path.resolve(filePath); const babs=path.resolve(backupPath);
    if(!fs.existsSync(babs)) { this.logStep({type:'ROLLBACK_FAIL',filePath:abs,reason:'BACKUP_NOT_FOUND'}); return { ok:false, reason:'BACKUP_NOT_FOUND' }; }
    const data=fs.readFileSync(babs); const hash=sha256(data);
    if(expectedSha256 && hash!==expectedSha256){ this.logStep({type:'ROLLBACK_FAIL',filePath:abs,reason:'BACKUP_HASH_MISMATCH'}); return { ok:false, reason:'BACKUP_HASH_MISMATCH' }; }
    const tmp=abs+'.cpea3-rollback-tmp'; fs.mkdirSync(path.dirname(abs),{recursive:true}); fs.writeFileSync(tmp,data); fs.renameSync(tmp,abs);
    const after=sha256(fs.readFileSync(abs));
    const ok=after===hash;
    this.logStep({type: ok?'ROLLBACK_OK':'ROLLBACK_VERIFY_FAIL',filePath:abs,backupPath:babs,sha256:after});
    return { ok, restoredSha256:after };
  }
  markUnknown(stepId, detail={}) { return this.logStep({type:'UNKNOWN',stepId,...detail,failClosed:true}); }

  // WP04 operation-level recovery
  beginOperation({ operationId=`op-${crypto.randomUUID()}`, actor='owner', device='MACBOX', description='', metadata={} } = {}) {
    const j=this.loadJournal();
    const op={operationId,actor,device,description,metadata,status:'PENDING',created_at:nowIso(),updated_at:nowIso(),steps:[],preState:[],unknown:false};
    j.operations.push(op); this.saveJournal(j);
    return { ok:true, operation:op };
  }
  _getOp(j, operationId){ return j.operations.find(o=>o.operationId===operationId)||null; }
  captureOperationPreState(operationId, filePath, label='pre-state') {
    const cap=this.captureFile(filePath,label);
    const j=this.loadJournal(); const op=this._getOp(j,operationId);
    if(!op) return { ok:false, reason:'OP_NOT_FOUND' };
    op.preState.push({filePath:path.resolve(filePath),...cap,at:nowIso()});
    op.updated_at=nowIso(); this.saveJournal(j);
    return cap;
  }
  recordOperationStep(operationId, step) {
    const j=this.loadJournal(); const op=this._getOp(j,operationId);
    if(!op) return { ok:false, reason:'OP_NOT_FOUND' };
    const rec={id:'ops-'+crypto.randomUUID(),at:nowIso(),...step};
    op.steps.push(rec); op.updated_at=nowIso();
    if (rec.status==='UNKNOWN' || rec.type==='UNKNOWN') op.unknown=true;
    this.saveJournal(j);
    return { ok:true, step:rec };
  }
  completeOperation(operationId, status='COMPLETED', detail={}) {
    const j=this.loadJournal(); const op=this._getOp(j,operationId);
    if(!op) return { ok:false, reason:'OP_NOT_FOUND' };
    if (op.unknown && status==='COMPLETED') return { ok:false, reason:'UNKNOWN_FAIL_CLOSED' };
    op.status=status; op.updated_at=nowIso(); op.detail=detail; this.saveJournal(j);
    return { ok:true, operation:op };
  }
  rollbackOperation(operationId) {
    const j=this.loadJournal(); const op=this._getOp(j,operationId);
    if(!op) return { ok:false, reason:'OP_NOT_FOUND' };
    if (op.unknown) return { ok:false, reason:'UNKNOWN_FAIL_CLOSED', detail:'Operation has UNKNOWN steps; do not rerun non-idempotent rollback blindly' };
    const results=[];
    for (const pre of [...op.preState].reverse()) {
      if (!pre.ok || !pre.backupPath) { results.push({ok:false,reason:'INVALID_PRESTATE',filePath:pre.filePath}); continue; }
      results.push(this.rollbackFile({filePath:pre.filePath, backupPath:pre.backupPath, expectedSha256:pre.sha256}));
    }
    const ok=results.every(r=>r.ok);
    const j2=this.loadJournal(); const op2=this._getOp(j2,operationId);
    op2.status = ok ? 'ROLLED_BACK' : 'ROLLBACK_FAILED';
    op2.updated_at=nowIso(); op2.rollback_results=results; this.saveJournal(j2);
    return { ok, results, status:op2.status };
  }
  detectCrashRecovery() {
    const j=this.loadJournal();
    const pending = j.operations.filter(o=>o.status==='PENDING' || o.status==='RUNNING');
    // fail-closed: mark as UNKNOWN_RECOVERY_REQUIRED
    for (const op of pending) { op.status='UNKNOWN_RECOVERY_REQUIRED'; op.unknown=true; op.updated_at=nowIso(); }
    if (pending.length) this.saveJournal(j);
    return { ok:true, pending: pending.map(o=>o.operationId) };
  }
}
