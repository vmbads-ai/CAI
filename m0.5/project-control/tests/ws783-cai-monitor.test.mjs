import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveState, redact, collectStatus, renderHtml, STATE_LIGHT } from '../../../tools/cai-monitor/cai-monitor.mjs';

test('WS783 state lights: idle green, running yellow, blocked red, off gray', () => {
  assert.equal(deriveState({ taskStatus: undefined, heartbeatAgeSec: null, servicesOk: true }), 'idle');
  assert.equal(deriveState({ taskStatus: 'running', heartbeatAgeSec: 10, servicesOk: true }), 'running');
  assert.equal(deriveState({ taskStatus: 'running', heartbeatAgeSec: 9999, servicesOk: true }), 'idle');
  assert.equal(deriveState({ taskStatus: 'blocked', heartbeatAgeSec: 10, servicesOk: true }), 'blocked');
  assert.equal(deriveState({ taskStatus: undefined, heartbeatAgeSec: null, servicesOk: false }), 'off');
  assert.equal(STATE_LIGHT.running, 'yellow');
  assert.equal(STATE_LIGHT.blocked, 'red');
  assert.equal(STATE_LIGHT.off, 'gray');
});

test('WS783 redact strips secret-looking values', () => {
  const out = redact('api_key=abc123 token: xyz ghp_1234567890abcd');
  assert.ok(!out.includes('abc123') && !out.includes('xyz') && !out.includes('ghp_'));
});

test('WS783 collectStatus shape with injected deps, no worker/key fields', async () => {
  const s = await collectStatus('/nonexistent', {
    now: new Date('2026-12-24T04:20:00Z'),
    readJson: () => ({ state: 'running', task: 'WS783 monitor', model: 'agy', percent: 80,
      heartbeat_at: '2026-12-24T04:19:50Z', ci: 'Node18/26 xanh' }),
    head: 'cdb2731a', branch: 'master', dirty: 0,
    docker: 'active', tailscale: 'active', sshd: 'active', freellmapi: true, opencode: true,
  });
  assert.equal(s.state, 'running'); assert.equal(s.light, 'yellow');
  assert.equal(s.percent, 80); assert.equal(s.heartbeat_age_sec, 10);
  assert.equal(s.services.freellmapi, 'up');
  const json = JSON.stringify(s).toLowerCase();
  assert.ok(!json.includes('worker') && !json.includes('api_key'));
});

test('WS783 html polls 30s and has no input/key form', () => {
  const html = renderHtml();
  assert.ok(html.includes('30000'));
  assert.ok(!/<input|<form/i.test(html));
});
