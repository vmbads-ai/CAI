#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { buildRuntime, handleOwnerCommand } from './owner-runtime.mjs';

function arg(name){ const i=process.argv.indexOf(name); return i>=0 ? process.argv[i+1] : null; }
const cmd = arg('--command');
const sigPath = arg('--signature');
const rootDir = arg('--root') || '/home/user/linux-setup/m0.5/cpea-v3-runtime';
const keyPath = arg('--key');
const ledgerPath = arg('--ledger');
const requestPath = arg('--gateway-request');
const optsPath = arg('--gateway-opts');
const impactPath = arg('--impact');
const sessionId = arg('--session');

if (!cmd || !sigPath || !keyPath) {
  console.error('usage: owner-cli.mjs --command "/owner ..." --signature sig.json --key keypath [--root dir] [--ledger TASK-LEDGER.json] [--gateway-request req.json] [--gateway-opts opts.json] [--impact impact.json] [--session id]');
  process.exit(2);
}
const signature = JSON.parse(fs.readFileSync(sigPath,'utf8'));
const gatewayRequest = requestPath ? JSON.parse(fs.readFileSync(requestPath,'utf8')) : undefined;
const gatewayOpts = optsPath ? JSON.parse(fs.readFileSync(optsPath,'utf8')) : {};
const impact = impactPath ? JSON.parse(fs.readFileSync(impactPath,'utf8')) : undefined;
const rt = buildRuntime({ rootDir, keyPath, ledgerPath: ledgerPath || null });
const res = handleOwnerCommand(rt, { command: cmd, signature, gatewayRequest, gatewayOpts, impact, sessionId: sessionId || undefined });
process.stdout.write(JSON.stringify(res, null, 2) + '\n');
process.exit(res.ok ? 0 : 1);
