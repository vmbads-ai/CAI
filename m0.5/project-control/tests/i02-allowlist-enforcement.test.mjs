import test from 'node:test';
import assert from 'node:assert/strict';
import { executeItem } from '../backlog-executor.mjs';

test('I02: unknown handler rejected', async () => {
  const r = await executeItem({id:'X',handler:'shell.exec',command:'echo hi'},{root:process.cwd()});
  assert.equal(r.ok,false);
  assert.match(String(r.reason||''),/UNKNOWN_HANDLER|NOT_ALLOWED|REJECT/i);
});

test('I02: arbitrary shell field rejected fail-closed', async () => {
  const r = await executeItem({id:'X',handler:'report.only',shell:'rm -rf /'},{root:process.cwd()});
  assert.equal(r.ok,false);
  assert.match(String(r.reason||''),/ARBITRARY_SHELL_REJECTED|REJECT|NOT_ALLOWED/i);
});

test('I02: path traversal in node.test.file rejected', async () => {
  const r = await executeItem({id:'X',handler:'node.test.file',test_file:'../../etc/passwd'},{root:process.cwd()});
  assert.equal(r.ok,false);
});

test('I02: absolute path in node.test.file rejected', async () => {
  const r = await executeItem({id:'X',handler:'node.test.file',test_file:'/etc/passwd'},{root:process.cwd()});
  assert.equal(r.ok,false);
});
