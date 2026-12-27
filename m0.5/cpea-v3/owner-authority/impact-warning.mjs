export function assessImpact(op={}) {
  const s = String(op.description||'').toLowerCase();
  const scope = op.scope || 'unknown';
  const reasons = [];
  let level = 'S0';
  const escalate = (l,r)=>{ const order=['S0','S1','S2','S3','S4']; if(order.indexOf(l)>order.indexOf(level)) level=l; reasons.push(r); };
  if (/restart|stop|disable|kill/.test(s)) escalate('S1','service/process disruption');
  if (/delete|drop|format|wipe|rm\s+-rf/.test(s)) escalate('S2','potential data loss');
  if (/boot|grub|kernel|fstab|partition|disk|mkfs/.test(s)) escalate('S3','boot/access risk');
  if (/irreversible|destroy|erase|unrecoverable/.test(s)) escalate('S4','irreversible destruction');
  if (op.irreversible === true) escalate('S4','marked irreversible');
  if (op.dataLossRisk === true && level==='S0') escalate('S2','data loss risk flagged');
  return {
    level,
    reasons,
    scope,
    device: op.device || 'UNKNOWN',
    backupPresent: !!op.backupPresent,
    rollbackPossible: op.rollbackPossible !== false && level !== 'S4',
    recoveryConditions: op.recoveryConditions || [],
    requiresOwnerConfirmation: ['S2','S3','S4'].includes(level),
  };
}
