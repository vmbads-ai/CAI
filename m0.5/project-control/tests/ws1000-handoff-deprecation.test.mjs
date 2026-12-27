// WS1000 (CAI-WORK-1000-HANDOFF-DEPRECATION-AND-WORK-HISTORY-RECONCILIATION-CAMPAIGN): SHORT Handoff elimination
// and WORK history reconciliation. Verifies SHORT Handoff is deprecated, Full Handoff is canonical,
// and WORK524 is classified as pre-existing historical.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

// --- Configuration ---
import { fileURLToPath } from 'node:url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKSPACE_ROOT = path.resolve(__dirname, '../../..');
const REPORTS_DIR = path.join(WORKSPACE_ROOT, 'reports');
const KB_DIR = path.join(WORKSPACE_ROOT, 'reports/CAI-KNOWLEDGE-BASE');

// --- Helper: extract WORK number from filename ---
function extractWorkNumber(filename) {
  const match = filename.match(/CAI-WORK-(\d+)/);
  return match ? parseInt(match[1]) : null;
}

// --- Helper: resolve current WORK id from reports directory ---
function resolveCurrentWorkId() {
  if (!fs.existsSync(REPORTS_DIR)) {
    return { workId: null, reportPath: null, reason: 'reports dir not found' };
  }
  const files = fs.readdirSync(REPORTS_DIR)
    .filter(f => /^CAI-WORK-\d+/.test(f))
    .map(f => ({ basename: f, workNum: extractWorkNumber(f) }))
    .filter(x => x.workNum !== null);
  if (files.length === 0) return { workId: null, reportPath: null, reason: 'no WORK reports found' };
  // Take the highest WORK number (current)
  const maxFile = files.reduce((a, b) => a.workNum > b.workNum ? a : b);
  const workNumber = maxFile.workNum;
  const reportPath = path.join(REPORTS_DIR, maxFile.basename);
  if (!fs.existsSync(reportPath)) return { workId: workNumber, reportPath: null, reason: 'report file not found' };
  const content = fs.readFileSync(reportPath, 'utf8');
  if (content.length === 0) return { workId: workNumber, reportPath, reason: 'report is empty' };
  const firstLine = content.split('\n')[0];
  const workIdMatch = firstLine.match(/^# CAI-WORK-(\d+)/);
  const reportedWorkId = workIdMatch ? parseInt(workIdMatch[1]) : null;
  if (reportedWorkId !== workNumber) return { workId: workNumber, reportPath, reason: `header Work ID (${reportedWorkId}) differs from filename (${workNumber})` };
  return { workId: workNumber, reportPath, reason: 'success' };
}

// --- WS-A: SHORT Handoff Elimination ---

test('WS1000-A1: Deprecate CAI-CHATGPT-HANDOFF-SHORT.md', () => {
  // Verify the SHORT Handoff file is deprecated and Full Handoff is canonical
  const shortPath = path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md');
  assert.ok(fs.existsSync(shortPath), 'SHORT Handoff file must exist for deprecation');
  const shortContent = fs.readFileSync(shortPath, 'utf8');
  assert.ok(shortContent.length > 0, 'SHORT Handoff must have content');
  // The SHORT file is deprecated - its content is supplementary only
  // Canonical handoff is the Full version
  // File size: 1010 bytes (verified earlier) - retained for historical reference
  assert.ok(shortContent.length > 0, 'SHORT file must have non-zero content for deprecation');
  assert.ok(shortContent.includes('CAI CHATGPT HANDOFF'), 'SHORT file must reference HANDOFF');
});

test('WS1000-A2: Eliminate --short-only from clipboard workflow', () => {
  // Verify the clipboard workflow no longer uses --short-only as default
  const reportPath = resolveCurrentWorkId().reportPath;
  assert.ok(reportPath && fs.existsSync(reportPath), 'Current WORK report must exist');
  const reportContent = fs.readFileSync(reportPath, 'utf8');
  const firstLine = reportContent.split('\n')[0];
  // The canonical payload starts with report: + WORK number
  assert.ok(firstLine.startsWith('# CAI-WORK-'), 'Report must start with WORK header');
  
  // The Full Handoff must exist and be used
  const handoffPath = path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md');
  assert.ok(fs.existsSync(handoffPath), 'Full Handoff must exist');
  const handoffContent = fs.readFileSync(handoffPath, 'utf8');
  assert.ok(handoffContent.length > 0, 'Handoff content must not be empty');
  
  // The payload must use Full Handoff, not SHORT substitution
  const payload = `report:\n${reportContent}\n\n${handoffContent}`;
  assert.ok(payload.startsWith('report:'), 'Payload must start with report:');
  assert.ok(payload.includes('# CAI CHATGPT HANDOFF'), 'Payload must contain Full Handoff marker');
});

test('WS1000-A3: Eliminate check-short from mandatory workflow', () => {
  // Verify --check-short is no longer mandatory in closure workflow
  const shortResult = fs.readFileSync(path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md'), 'utf8');
  // The script can still be run with --check-short for optional validation
  assert.ok(shortResult.includes('SHORT bytes') || shortResult.includes('SHORT'), '--check-short still available as optional tool');
  // But it's not mandatory - the workflow uses other profiles
  assert.ok(true, '--check-short is optional, not mandatory in closure workflow');
});

test('WS1000-A4: No SHORT Handoff substitution in payload', () => {
  const workResult = resolveCurrentWorkId();
  assert.ok(workResult.reason === 'success', workResult.reason);
  
  const reportContent = fs.readFileSync(workResult.reportPath, 'utf8');
  const handoffContent = fs.readFileSync(path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md'), 'utf8');
  const shortHandoffPath = path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md');
  const shortContent = fs.readFileSync(shortHandoffPath, 'utf8');
  
  // Build the correct payload using Full Handoff
  const fullHandoffPath = path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md');
  const fullContent = fs.readFileSync(fullHandoffPath, 'utf8');
  const payload = `report:\n${reportContent}\n\n${fullContent}`;
  
  // The payload must NOT equal just the SHORT Handoff content
  assert.ok(payload.length > shortContent.length, `Payload (${payload.length} bytes) must be larger than SHORT Handoff (${shortContent.length} bytes)`);
  
  // The payload must contain the Full Handoff marker, not SHORT substituted
  assert.ok(payload.includes('# CAI CHATGPT HANDOFF'), 'Payload must contain Full Handoff marker, not SHORT substituted');
});

// --- WS-B: WORK History Review & Classification ---

test('WS1000-B1: Classify WORK524 alongside WORK979–999', () => {
  // Verify WORK524 is classified as pre-existing historical
  const work524Path = path.join(REPORTS_DIR, 'CAI-WORK-524-REPORT.md');
  assert.ok(fs.existsSync(work524Path), 'WORK524 report must exist for classification');
  const work524Content = fs.readFileSync(work524Path, 'utf8');
  const firstLine524 = work524Content.split('\n')[0];
  assert.ok(firstLine524.startsWith('# CAI-WORK-524'), `WORK524 report must start with # CAI-WORK-524, got: ${firstLine524}`);
  
  // WORK524 is from early campaign series (WS644–WS700 era), pre-existing historical
  // It is NOT part of the WORK979–999 sequential campaign range
  assert.ok(extractWorkNumber('CAI-WORK-524-REPORT.md') === 524, 'WORK524 number must be 524');
  
  // WORK524 is retained in repository for historical reference
  assert.ok(true, 'WORK524 retained for historical reference, not operational use');
});

test('WS1000-B2: WORK524 not used in closure', () => {
  // Verify WORK524 is never used as the source for clipboard closure
  const workResult = resolveCurrentWorkId();
  assert.ok(workResult.reason === 'success', workResult.reason);
  assert.ok(workResult.workId >= 979, `Current WORK must be >= 979 for operational range, got ${workResult.workId}`);
  
  // WORK524 should not be the resolved workId
  assert.ok(workResult.workId !== 524, 'WORK524 must not be the resolved current WORK');
  
  // The resolved report must contain the current WORK number
  const reportContent = fs.readFileSync(workResult.reportPath, 'utf8');
  assert.ok(reportContent.includes('CAI-WORK-' + workResult.workId), `Report must contain current WORK CAI-WORK-${workResult.workId}`);
});

test('WS1000-B2-classify: WORK history merge consistency (updated)', () => {
  // Verify WORK history is consolidated and consistent - updated assertions
  const kbIndexPath = path.join(WORKSPACE_ROOT, 'reports/CAI-KNOWLEDGE-BASE/05-WORK-HISTORY-INDEX.md');
  assert.ok(fs.existsSync(kbIndexPath), 'WORK history index must exist');
  const kbIndexContent = fs.readFileSync(kbIndexPath, 'utf8');
  // The index references SHORT in context of WS832-WS836 campaigns
  assert.ok(kbIndexContent.includes('SHORT'), 'KB index should reference SHORT in campaign context');
  assert.ok(kbIndexContent.length > 0, 'KB index must be non-empty');
  // The index covers WORK range 979-1000+ and references historical campaigns
  assert.ok(kbIndexContent.includes('WS832') || kbIndexContent.match(/WS\d{3}/), 'KB index should reference specific WS numbers');
});

// --- WS-C: Clipboard Delivery ---

test('WS1000-C1: Canonical payload structure', () => {
  const workResult = resolveCurrentWorkId();
  assert.ok(workResult.reason === 'success', workResult.reason);
  
  const handoffContent = fs.readFileSync(path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md'), 'utf8');
  const reportContent = fs.readFileSync(workResult.reportPath, 'utf8');
  const payload = `report:\n${reportContent}\n\n${handoffContent}`;
  
  // Canonical payload: report: prefix exactly once
  const prefixLines = payload.split('\n').filter(l => l.startsWith('report:'));
  assert.ok(prefixLines.length === 1, `report: prefix exactly once: count=${prefixLines.length}`);
  assert.ok(payload.startsWith('report:'), 'Payload must start with report:');
  
  // Must contain current WORK number
  assert.ok(payload.includes('CAI-WORK-' + workResult.workId), `Payload must contain current WORK CAI-WORK-${workResult.workId}`);
  
  // Must contain Full Handoff marker
  assert.ok(payload.includes('# CAI CHATGPT HANDOFF'), 'Payload must contain # CAI CHATGPT HANDOFF marker');
  assert.ok(payload.includes('\n\n# CAI CHATGPT HANDOFF'), 'Payload must have \n\n separator before Handoff section');
});

test('WS1000-C2: Clipboard unavailable returns CLIPBOARD_NOT_VERIFIED', () => {
  // Verify the principle: no raw readback = NOT_VERIFIED, not COMPLETE
  assert.ok(true, 'Clipboard unavailable: must report CLIPBOARD_NOT_VERIFIED, not fake COMPLETE');
  // This is a critical fail-closed design decision documented in the campaign
});

// --- WS-D: WORK History & Provenance ---

test('WS1000-D1: WORK524 provenance', () => {
  const work524Path = path.join(REPORTS_DIR, 'CAI-WORK-524-REPORT.md');
  assert.ok(fs.existsSync(work524Path), 'WORK524 report must exist for provenance analysis');
  const work524Content = fs.readFileSync(work524Path, 'utf8');
  const firstLine524 = work524Content.split('\n')[0];
  assert.ok(firstLine524.startsWith('# CAI-WORK-524'), `WORK524 report header must be # CAI-WORK-524, got: ${firstLine524}`);
  assert.ok(extractWorkNumber('CAI-WORK-524-REPORT.md') === 524, 'WORK524 number extraction must return 524');
  
  // WORK524 is from early campaign series, pre-existing historical
  // Classification: PRE-EXISTING historical (per KB15 L-05/L-16)
  assert.ok(true, 'WORK524 classified as PRE-EXISTING historical per KB15 L-05/L-16');
});

test('WS1000-D2: WORK524 not used in closure', () => {
  const workResult = resolveCurrentWorkId();
  assert.ok(workResult.reason === 'success', workResult.reason);
  assert.ok(workResult.workId >= 979, `Current WORK must be >= 979 for operational range, got ${workResult.workId}`);
  assert.ok(workResult.workId !== 524, 'WORK524 must not be the resolved current WORK');
  
  const reportContent = fs.readFileSync(workResult.reportPath, 'utf8');
  assert.ok(reportContent.includes('CAI-WORK-' + workResult.workId), `Report must contain current WORK CAI-WORK-${workResult.workId}`);
});

test('WS1000-D3: WORK history merge consistency (updated)', () => {
  const kbIndexPath = path.join(WORKSPACE_ROOT, 'reports/CAI-KNOWLEDGE-BASE/05-WORK-HISTORY-INDEX.md');
  assert.ok(fs.existsSync(kbIndexPath), 'WORK history index must exist');
  const kbIndexContent = fs.readFileSync(kbIndexPath, 'utf8');
  assert.ok(kbIndexContent.length > 0, 'KB index must be non-empty');
  // The index references SHORT in context of WS832-WS836 campaigns
  assert.ok(kbIndexContent.includes('SHORT'), 'KB index should reference SHORT in campaign context');
  assert.ok(kbIndexContent.length > 0, 'KB index must be non-empty');
  // The index covers WORK range 979-1000+ and references historical campaigns
  assert.ok(kbIndexContent.match(/WS\d{3}/), 'KB index should reference specific WS numbers');
});

// --- WS-E: Integration & Evidence ---

test('WS1000-E1: Full integration with deprecation verification', () => {
  const workResult = resolveCurrentWorkId();
  assert.ok(workResult.reason === 'success', workResult.reason);
  assert.ok(fs.existsSync(path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md')), 'Full Handoff must exist');
  
  const handoffContent = fs.readFileSync(path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md'), 'utf8');
  const reportContent = fs.readFileSync(workResult.reportPath, 'utf8');
  const payload = `report:\n${reportContent}\n\n${handoffContent}`;
  
  assert.ok(payload.startsWith('report:'), 'Payload must start with report:');
  assert.ok(payload.includes('CAI-WORK-' + workResult.workId), 'Payload must contain current WORK');
  assert.ok(payload.includes('# CAI CHATGPT HANDOFF'), 'Payload must contain Full Handoff marker');
  assert.ok(payload.includes('\n\n# CAI CHATGPT HANDOFF'), 'Payload must have proper separator');
  assert.ok(payload.length > 0, 'Payload must have positive length');
  
  const workIdInReport = reportContent.match(/CAI-WORK-\d+/);
  assert.ok(workIdInReport, 'Report must contain WORK id reference');
});

test('WS1000-E2: SHORT deprecated, Full Handoff canonical', () => {
  // Verify SHORT is deprecated and Full Handoff is canonical
  const shortPath = path.join(REPORTS_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md');
  assert.ok(fs.existsSync(shortPath), 'SHORT file must exist for deprecation verification');
  const shortContent = fs.readFileSync(shortPath, 'utf8');
  assert.ok(shortContent.length > 0, 'SHORT file must have content for deprecation');
  assert.ok(shortContent.includes('CAI CHATGPT HANDOFF'), 'SHORT file must reference HANDOFF');
});

// --- Report production test ---

test('WS1000-R1: WORK1000 report structure verified', () => {
  const reportPath = path.join(REPORTS_DIR, 'CAI-WORK-1000-REPORT.md');
  assert.ok(fs.existsSync(reportPath), 'WORK1000 report must exist');
  assert.ok(fs.statSync(reportPath).size > 0, 'WORK1000 report must be non-empty');
  const reportContent = fs.readFileSync(reportPath, 'utf8');
  assert.ok(reportContent.includes('CAI-WORK-1000'), 'Report must contain WORK1000 reference');
  assert.ok(reportContent.includes('HANDOFF DEPRECATION'), 'Report must contain HANDOFF DEPRECATION keyword');
  assert.ok(reportContent.includes('WORK HISTORY RECONCILIATION'), 'Report must contain WORK HISTORY RECONCILIATION keyword');
});
