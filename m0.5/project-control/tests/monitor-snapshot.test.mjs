import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseBacklog, buildSnapshot, renderHtml } from '../monitor-snapshot.mjs';

function tmp(){ return fs.mkdtempSync(path.join(os.tmpdir(),'mon-')); }

test('MON-006: missing files produce warnings and fail-safe snapshot', () => {
  const d=tmp();
  const snap=buildSnapshot({backlogPath:path.join(d,'missing.md'),statusPath:path.join(d,'s.md'),depMapPath:path.join(d,'d.md'),protectedFiles:{lock:path.join(d,'l')},expectedHashes:{lock:'x'}});
  assert.equal(snap.backlog.total,0);
  assert.ok(snap.warnings.includes('BACKLOG_MISSING_OR_INVALID'));
  assert.ok(snap.warnings.includes('PROJECT_STATUS_MISSING_OR_INVALID'));
  assert.ok(snap.warnings.some(w=>w.startsWith('PROTECTED_HASH_MISMATCH')));
});

test('MON-006: invalid/corrupted backlog markdown does not crash; invalid status becomes UNKNOWN', () => {
  const d=tmp();
  const p=path.join(d,'b.md');
  fs.writeFileSync(p,'| CAI-X | WP | t | P1 | - | A | D | f | a | t | e | BOGUS_STATUS |\n\x00\x01garbage');
  const b=parseBacklog(fs.readFileSync(p,'utf8'));
  assert.equal(b.total,1);
  assert.equal(b.rows[0].status,'UNKNOWN');
  assert.equal(b.counts.UNKNOWN,1);
});

test('MON-006: inconsistent/mixed counts are computed from rows, not assumed', () => {
  const md = [
    '| CAI-1 | WP | t | P1 | - | A | D | f | a | t | e | READY |',
    '| CAI-2 | WP | t | P1 | - | A | D | f | a | t | e | DONE_VERIFIED |',
    '| CAI-3 | WP | t | P1 | - | A | D | f | a | t | e | BLOCKED |',
  ].join('\n');
  const b=parseBacklog(md);
  assert.equal(b.total,3);
  assert.equal(b.counts.READY,1);
  assert.equal(b.counts.DONE_VERIFIED,1);
  assert.equal(b.counts.BLOCKED,1);
  assert.equal(b.counts.DONE,0);
});

test('MON-006: sensitive-looking data is not injected by renderer beyond provided snapshot; HTML escapes markup', () => {
  const snap={generatedAt:'now',freshness:'ON_DEMAND_SNAPSHOT',backlog:{counts:{READY:1},ready:[{id:'X',priority:'P1',wp:'W',status:'READY',task:'<script>alert(1)</script>'}],blocked:[]},protectedHashes:{lock:{ok:true,actual:'abc'}},projectStatus:{note:'token=SECRET_SHOULD_NOT_BE_HERE'},warnings:[]};
  const html=renderHtml(snap);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('\\u003cscript>alert(1)\\u003c/script>') || html.includes('&lt;script&gt;') || !html.includes('<script>alert(1)'));
});

test('MON-006: missing evidence/unknown state remains visible, not PASS', () => {
  const md='| CAI-9 | WP | t | P1 | - | A | D | f | a | t | - | UNKNOWN |';
  const b=parseBacklog(md);
  assert.equal(b.rows[0].status,'UNKNOWN');
  assert.equal(b.counts.UNKNOWN,1);
  assert.equal(b.counts.DONE_VERIFIED,0);
});

test('MON-004: agents/workers panel shows devices with UNKNOWN when no live probe', () => {
  const d=tmp();
  const backlog=path.join(d,'b.md');
  fs.writeFileSync(backlog,'| CAI-1 | WP | t | P1 | - | Coordinator | MacBox | f | a | t | e | READY |\n');
  const snap=buildSnapshot({backlogPath:backlog,statusPath:path.join(d,'s.md'),depMapPath:path.join(d,'d.md'),protectedFiles:{},expectedHashes:{},watchdogPath:path.join(d,'missing-wd.json')});
  assert.ok(Array.isArray(snap.agentsWorkers.items));
  const names=snap.agentsWorkers.items.map(i=>i.name);
  assert.ok(names.includes('MacBox'));
  assert.ok(names.includes('Redbox'));
  assert.ok(names.includes('TVBox'));
  for (const i of snap.agentsWorkers.items) {
    assert.ok(['LIVE','HISTORICAL','STALE','UNKNOWN'].includes(i.freshness));
    assert.notEqual(i.status, 'HEALTHY');
  }
});

test('MON-004: dashboard renders agents/workers table', () => {
  const snap={generatedAt:'now',freshness:'ON_DEMAND_SNAPSHOT',backlog:{counts:{},ready:[],blocked:[]},protectedHashes:{},projectStatus:{},warnings:[],agentsWorkers:{items:[{name:'Redbox',type:'worker',freshness:'UNKNOWN',lastTask:null,lastStatus:null,evidence:null,notes:['No live probe']}]}};
  const html=renderHtml(snap);
  assert.ok(html.includes('Agents / Workers'));
  assert.ok(html.includes('Redbox'));
  assert.ok(html.includes('UNKNOWN'));
});

test('MON-C9: PARTIAL status parsed and counted', () => {
  const b=parseBacklog('| CAI-X | WP | t | P1 | - | A | D | f | a | t | e | PARTIAL |');
  assert.equal(b.rows[0].status,'PARTIAL');
  assert.equal(b.counts.PARTIAL,1);
});

test('MON-C9: UNKNOWN status remains UNKNOWN, not DONE_VERIFIED', () => {
  const b=parseBacklog('| CAI-X | WP | t | P1 | - | A | D | f | a | t | - | UNKNOWN |');
  assert.equal(b.rows[0].status,'UNKNOWN');
  assert.equal(b.counts.DONE_VERIFIED,0);
});

test('MON-C9: missing worker source produces UNKNOWN freshness, no RUNNING/HEALTHY inference', () => {
  const d=tmp();
  fs.writeFileSync(path.join(d,'b.md'),'| CAI-1 | WP | t | P1 | - | Coordinator | MacBox | f | a | t | e | READY |\n');
  const snap=buildSnapshot({backlogPath:path.join(d,'b.md'),statusPath:path.join(d,'s.md'),depMapPath:path.join(d,'d.md'),protectedFiles:{},expectedHashes:{}});
  const redbox=snap.agentsWorkers.items.find(i=>i.name==='Redbox');
  assert.ok(redbox);
  assert.equal(redbox.freshness,'UNKNOWN');
  assert.notEqual(redbox.status,'RUNNING');
  assert.notEqual(redbox.status,'HEALTHY');
});

test('MON-C9: inconsistent counts computed from rows only', () => {
  const md=['| CAI-1 | WP | t | P1 | - | A | D | f | a | t | e | READY |','| CAI-2 | WP | t | P1 | - | A | D | f | a | t | e | READY |','| CAI-3 | WP | t | P1 | - | A | D | f | a | t | e | PARTIAL |'].join('\n');
  const b=parseBacklog(md);
  assert.equal(b.total,3);
  assert.equal(b.counts.READY,2);
  assert.equal(b.counts.PARTIAL,1);
  assert.equal(b.counts.DONE_VERIFIED,0);
});

test('MON-C11: operationalView maps statuses without inference', () => {
  const md = [
    '| CAI-1 | WP | t | P1 | - | A | D | f | a | t | e | TODO |',
    '| CAI-2 | WP | t | P1 | - | A | D | f | a | t | e | RUNNING |',
    '| CAI-3 | WP | t | P1 | - | A | D | f | a | t | e | PARTIAL |',
    '| CAI-4 | WP | t | P1 | - | A | D | f | a | t | e | DONE_VERIFIED |',
    '| CAI-5 | WP | t | P1 | - | A | D | f | a | t | e | DONE |',
    '| CAI-6 | WP | t | P1 | - | A | D | f | a | t | e | BLOCKED |',
  ].join('\n');
  const d=tmp();
  fs.writeFileSync(path.join(d,'b.md'),md);
  const snap=buildSnapshot({backlogPath:path.join(d,'b.md'),statusPath:path.join(d,'s.md'),depMapPath:path.join(d,'d.md'),protectedFiles:{},expectedHashes:{}});
  const m = Object.fromEntries(snap.operationalView.map(r=>[r.task_id,r.operational_status]));
  assert.equal(m['CAI-1'],'QUEUED');
  assert.equal(m['CAI-2'],'RUNNING');
  assert.equal(m['CAI-3'],'RESULT_PULLED');
  assert.equal(m['CAI-4'],'VERIFIED');
  assert.equal(m['CAI-5'],'ACCEPTED');
  assert.equal(m['CAI-6'],'UNKNOWN');
});

test('MON-C11: missing/malformed evidence does not become VERIFIED/ACCEPTED', () => {
  const md='| CAI-1 | WP | t | P1 | - | A | D | f | a | t | - | UNKNOWN |';
  const d=tmp(); fs.writeFileSync(path.join(d,'b.md'),md);
  const snap=buildSnapshot({backlogPath:path.join(d,'b.md'),statusPath:path.join(d,'s.md'),depMapPath:path.join(d,'d.md'),protectedFiles:{},expectedHashes:{}});
  assert.equal(snap.operationalView[0].operational_status,'UNKNOWN');
  assert.notEqual(snap.operationalView[0].operational_status,'VERIFIED');
  assert.notEqual(snap.operationalView[0].operational_status,'ACCEPTED');
});

test('MON-C12: summary includes completionPct, remaining, executableNow', () => {
  const d=tmp();
  const md=['| CAI-1 | WP | t | P1 | - | A | D | f | a | t | e | DONE_VERIFIED |','| CAI-2 | WP | t | P1 | - | A | D | f | a | t | e | DONE |','| CAI-3 | WP | t | P1 | - | A | D | f | a | t | e | READY |','| CAI-4 | WP | t | P1 | - | A | D | f | a | t | e | BLOCKED |'].join('\n');
  fs.writeFileSync(path.join(d,'b.md'),md);
  const snap=buildSnapshot({backlogPath:path.join(d,'b.md'),statusPath:path.join(d,'s.md'),depMapPath:path.join(d,'d.md'),protectedFiles:{},expectedHashes:{}});
  assert.equal(snap.summary.total,4);
  assert.equal(snap.summary.done,2);
  assert.equal(snap.summary.remaining,2);
  assert.equal(snap.summary.executableNow,1);
  assert.equal(snap.summary.completionPct,50);
});
