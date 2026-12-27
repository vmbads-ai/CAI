import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { signEnvelope, loadSecret } from '../src/sign.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const secret = loadSecret(path.resolve(__dirname, '../secrets/hmac.key'));
const SSH = ['ssh','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no','tvbox-admin'];
const SCP = ['scp','-o','BatchMode=yes','-o','ConnectTimeout=10','-o','StrictHostKeyChecking=yes','-o','ForwardAgent=no'];

function sh(cmd,args,timeout=60000){ const r=spawnSync(cmd,args,{encoding:'utf8',timeout}); return {status:r.status,stdout:r.stdout||'',stderr:r.stderr||''}; }
function ssh(cmd){ return sh(SSH[0],[...SSH.slice(1),cmd]); }
function scpTo(l,r){ return sh(SCP[0],[...SCP.slice(1),l,`tvbox-admin:${r}`]); }

const taskId = `r77-wpa-${Date.now()}`;
const taskScript = `#!/usr/bin/env bash\nset -euo pipefail\necho R77_WPA_OK\nexit 0\n`;
const task = { taskId, taskType:'fixture', baseRevision:'HEAD', acceptanceCriteria:'smoke' };
const env = signEnvelope({ taskId, task, taskScriptB64: Buffer.from(taskScript).toString('base64'), secret });
const tmp = `/tmp/${taskId}.json`;
fs.writeFileSync(tmp, JSON.stringify(env));
let r;
r = scpTo(tmp, `/tmp/${taskId}.json`);
console.log('SCP', r.status);
r = ssh(`python3 /home/admin/ai-collab/scripts/r77-verify-enqueue.py /tmp/${taskId}.json`);
console.log('VERIFY', r.status, r.stdout.trim(), r.stderr.trim());

// tamper
const tampered = { ...env, task: { ...env.task, acceptanceCriteria:'tampered' } };
const tmp2 = `/tmp/${taskId}-tamper.json`;
fs.writeFileSync(tmp2, JSON.stringify(tampered));
scpTo(tmp2, `/tmp/${taskId}-tamper.json`);
r = ssh(`python3 /home/admin/ai-collab/scripts/r77-verify-enqueue.py /tmp/${taskId}-tamper.json; echo EXIT:$?`);
console.log('TAMPER', r.stdout.trim(), r.stderr.trim());

// missing mac
const nomac = { ...env, taskId: taskId+'-nomac', task:{...task, taskId:taskId+'-nomac'} };
delete nomac.mac;
const tmp3 = `/tmp/${taskId}-nomac.json`;
fs.writeFileSync(tmp3, JSON.stringify(nomac));
scpTo(tmp3, `/tmp/${taskId}-nomac.json`);
r = ssh(`python3 /home/admin/ai-collab/scripts/r77-verify-enqueue.py /tmp/${taskId}-nomac.json; echo EXIT:$?`);
console.log('NOMAC', r.stdout.trim(), r.stderr.trim());

// cleanup pending test task
ssh(`rm -f /home/admin/ai-collab/tasks/pending/${taskId}.task /tmp/${taskId}.json /tmp/${taskId}-tamper.json /tmp/${taskId}-nomac.json`);
