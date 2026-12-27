import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { scanQueueDir } from './queue-integrity.js';
import { canonical } from './sign.js';

export { canonical };

export function verifyMarkerAndEnvelope({ taskId, taskPath, markerPath, envelopePath, secret }) {
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(taskId)) return { ok:false, reason:'BAD_TASK_ID' };
  let marker, env, script;
  try { marker = JSON.parse(fs.readFileSync(markerPath,'utf8')); } catch { return { ok:false, reason:'BAD_MARKER_JSON' }; }
  try { env = JSON.parse(fs.readFileSync(envelopePath,'utf8')); } catch { return { ok:false, reason:'BAD_ENVELOPE_JSON' }; }
  try { script = fs.readFileSync(taskPath); } catch { return { ok:false, reason:'BAD_TASK_READ' }; }
  if (marker.taskId !== taskId || env.taskId !== taskId) return { ok:false, reason:'TASK_ID_MISMATCH' };
  if (marker.alg !== 'HMAC-SHA256' || marker.version !== 'r76-hmac-v1') return { ok:false, reason:'BAD_MARKER_META' };
  if (env.alg !== 'HMAC-SHA256' || env.version !== 'r76-hmac-v1') return { ok:false, reason:'BAD_ENVELOPE_META' };
  if (typeof marker.mac !== 'string' || !/^[a-f0-9]{64}$/.test(marker.mac)) return { ok:false, reason:'BAD_MAC' };
  if (env.mac !== marker.mac) return { ok:false, reason:'MAC_BINDING_MISMATCH' };
  const scriptSha = crypto.createHash('sha256').update(script).digest('hex');
  if (marker.scriptSha256 && marker.scriptSha256 !== scriptSha) return { ok:false, reason:'SCRIPT_HASH_MISMATCH' };
  const payload = canonical({version:'r76-hmac-v1',taskId,task:env.task,taskScriptB64:env.taskScriptB64});
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a=Buffer.from(expected,'hex'), b=Buffer.from(marker.mac,'hex');
  if (a.length!==b.length || !crypto.timingSafeEqual(a,b)) return { ok:false, reason:'MAC_MISMATCH' };
  if (marker.payloadHash && marker.payloadHash !== crypto.createHash('sha256').update(payload).digest('hex')) return { ok:false, reason:'PAYLOAD_HASH_MISMATCH' };
  try { const s2 = Buffer.from(env.taskScriptB64, 'base64'); if (crypto.createHash('sha256').update(s2).digest('hex') !== scriptSha) return { ok:false, reason:'SCRIPT_B64_MISMATCH' }; } catch { return { ok:false, reason:'BAD_SCRIPT_B64' }; }
  // TOCTOU mitigation: caller should re-stat after verification and before execution; return hashes for binding.
  return { ok:true, taskId, scriptSha256: scriptSha, mac: marker.mac, payloadHash: crypto.createHash('sha256').update(payload).digest('hex') };
}

export function preDispatchGuard({ taskId, pendingDir, secret }) {
  const taskPath = path.join(pendingDir, `${taskId}.task`);
  const markerPath = path.join(pendingDir, `${taskId}.verified.json`);
  const envelopePath = path.join(pendingDir, `${taskId}.envelope.json`);
  const scan = scanQueueDir(pendingDir);
  const suspicious = (scan.findings||[]).filter(f => f.path.startsWith(taskId) || f.severity==='HIGH');
  if (suspicious.some(f=>f.type==='SYMLINK' || f.type==='BAD_NAME')) return { ok:false, reason:'SUSPICIOUS_QUEUE_ENTRY', findings:suspicious };
  if (!fs.existsSync(taskPath)) return { ok:false, reason:'MISSING_TASK' };
  if (!fs.existsSync(markerPath)) return { ok:false, reason:'MISSING_MARKER' };
  if (!fs.existsSync(envelopePath)) return { ok:false, reason:'MISSING_ENVELOPE' };
  const lst = fs.lstatSync(taskPath);
  if (lst.isSymbolicLink()) return { ok:false, reason:'TASK_SYMLINK' };
  const v = verifyMarkerAndEnvelope({ taskId, taskPath, markerPath, envelopePath, secret });
  if (!v.ok) return v;
  // post-verify recheck (TOCTOU narrowing)
  const script2 = fs.readFileSync(taskPath);
  const sha2 = crypto.createHash('sha256').update(script2).digest('hex');
  if (sha2 !== v.scriptSha256) return { ok:false, reason:'TOCTOU_SCRIPT_CHANGED' };
  return { ok:true, ...v, scanOk: scan.ok, findings: suspicious };
}
