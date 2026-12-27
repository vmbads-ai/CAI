#!/usr/bin/env node
/**
 * Minimal OpenCode->Gateway adapter (CLI IPC).
 * OpenCode can invoke: node opencode-adapter.mjs --request req.json --audit audit.jsonl [--ledger path]
 * Returns structured JSON with status/result/audit reference. No bypass of gateway.
 */
import fs from 'node:fs';
import path from 'node:path';
import { handleRequest } from './gateway.mjs';

export function runAdapter({ request, auditPath, ledgerPath=null, requestStorePath=null }) {
  const req = typeof request === 'string' ? JSON.parse(fs.readFileSync(request,'utf8')) : request;
  const res = handleRequest(req, { auditPath, ledgerPath, requestStorePath });
  return {
    ok: res.ok,
    status: res.status,
    request_id: res.request_id,
    task_id: res.task_id,
    command_id: res.command_id,
    decision: res.decision || res.status,
    audit_ref: auditPath ? path.resolve(auditPath) : null,
    result: res,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const get = k => { const i=args.indexOf(k); return i>=0 ? args[i+1] : null; };
  const request = get('--request');
  const auditPath = get('--audit');
  const ledgerPath = get('--ledger');
  const requestStorePath = get('--request-store');
  if (!request) { console.error('missing --request'); process.exit(2); }
  const out = runAdapter({ request, auditPath, ledgerPath, requestStorePath });
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
  process.exit(out.ok ? 0 : 1);
}
