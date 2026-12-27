import { spawnSync } from 'node:child_process';

export function sshRead(cmd, alias='tvbox-admin', timeoutMs=15000) {
  const r = spawnSync('ssh', ['-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no', alias, cmd], {encoding:'utf8', timeout:timeoutMs});
  return { status:r.status, stdout:r.stdout||'', stderr:r.stderr||'' };
}

export function getHeartbeats(alias='tvbox-admin') {
  const r = sshRead('for f in /home/admin/ai-collab/state/heartbeats/*.json; do [ -e "$f" ] || continue; cat "$f"; echo "---HB---"; done');
  const items = [];
  for (const chunk of r.stdout.split('---HB---').map(s=>s.trim()).filter(Boolean)) {
    try { items.push(JSON.parse(chunk)); } catch {}
  }
  return { ok: r.status===0, heartbeats: items, stderr: r.stderr };
}

export function classifyLiveness(hb, nowMs=Date.now()) {
  if (!hb) return { state:'UNKNOWN', reason:'no_heartbeat' };
  const ts = Date.parse(hb.timestamp);
  const age = Number.isFinite(ts) ? (nowMs-ts)/1000 : Infinity;
  const st = hb.state;
  if (st === 'COMPLETED') return { state:'COMPLETED', age };
  if (st === 'FAILED') return { state:'FAILED', age };
  if (age > 120) return { state:'UNKNOWN', reason:'heartbeat_stale', age };
  if (age > 30) return { state:'STALLED', reason:'heartbeat_old', age };
  if (st === 'RUNNING') return { state:'PROGRESSING', age };
  return { state: st || 'UNKNOWN', age };
}
