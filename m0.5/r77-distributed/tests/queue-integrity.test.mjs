import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanQueueDir, quarantineFile } from '../src/queue-integrity.js';

function mk() { return fs.mkdtempSync(path.join(os.tmpdir(), 'qi-')); }

test('queue integrity clean dir ok', () => {
  const d=mk();
  fs.writeFileSync(path.join(d,'t1.task'),'#!/bin/bash\nexit 0\n');
  fs.writeFileSync(path.join(d,'t1.verified.json'),'{}');
  const r=scanQueueDir(d);
  assert.equal(r.ok,true);
});

test('queue integrity detects unexpected file', () => {
  const d=mk();
  fs.writeFileSync(path.join(d,'evil.sh'),'rm -rf /\n');
  const r=scanQueueDir(d);
  assert.equal(r.ok,false);
  assert.ok(r.findings.some(f=>f.type==='UNEXPECTED_FILE'));
});

test('queue integrity detects symlink', () => {
  const d=mk();
  fs.writeFileSync(path.join(d,'target.txt'),'x');
  fs.symlinkSync(path.join(d,'target.txt'), path.join(d,'link.task'));
  const r=scanQueueDir(d);
  assert.equal(r.ok,false);
  assert.ok(r.findings.some(f=>f.type==='SYMLINK'));
});

test('quarantine moves file and writes meta', () => {
  const d=mk(); const q=path.join(d,'quarantine');
  const src=path.join(d,'bad.task'); fs.writeFileSync(src,'bad');
  const r=quarantineFile(src, q, 'UNEXPECTED');
  assert.equal(fs.existsSync(src), false);
  assert.equal(fs.existsSync(r.dest), true);
  assert.equal(fs.existsSync(r.meta), true);
});
