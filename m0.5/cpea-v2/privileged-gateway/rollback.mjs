import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function backupFile(filePath, backupDir) {
  const abs = path.resolve(filePath);
  const data = fs.readFileSync(abs);
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  fs.mkdirSync(backupDir, { recursive: true });
  const name = abs.replace(/[\/\\:]/g,'_') + '.' + hash.slice(0,12) + '.bak';
  const backupPath = path.join(backupDir, name);
  fs.writeFileSync(backupPath, data);
  return { ok:true, filePath: abs, backupPath, sha256: hash, bytes: data.length };
}

export function restoreFile({ filePath, backupPath, expectedSha256 }) {
  const abs = path.resolve(filePath);
  const babs = path.resolve(backupPath);
  const data = fs.readFileSync(babs);
  const hash = crypto.createHash('sha256').update(data).digest('hex');
  if (expectedSha256 && hash !== expectedSha256) return { ok:false, reason:'BACKUP_HASH_MISMATCH' };
  const dir = path.dirname(abs);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = abs + '.cpea-rollback-tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, abs);
  const after = crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex');
  return { ok: after === hash, restoredSha256: after };
}
