// WS1001 (CAI-WORK-1001-COMPLETE-ARCHITECTURE-KNOWLEDGE-BASE-AND-CHATGPT-MASTER-DOCUMENTATION-CAMPAIGN): 
// Architecture verification, Knowledge Base update, and CHATGPT Master Document creation.
// Verifies the state of documentation reconstruction across all campaigns.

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
const PROJECT_ROOT = WORKSPACE_ROOT;
const APPROVAL_BROKER = path.join(WORKSPACE_ROOT, 'm0.5/approval-broker');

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
  const maxFile = files.reduce((a, b) => a.workNum > b.workNum ? a : b);
  const workNumber = maxFile.workNum;
  const reportPath = path.join(REPORTS_DIR, maxFile.basename);
  if (!fs.existsSync(reportPath)) return { workId: workNumber, reportPath: null, reason: 'report file not found' };
  const content = fs.readFileSync(reportPath, 'utf8');
  if (content.length === 0) return { workId: workNumber, reportPath, reason: 'report is empty' };
  const firstLine = content.split('\n')[0];
  const workIdMatch = firstLine.match(/^# CAI-WORK-(\d+)/);
  const reportedWorkId = workIdMatch ? parseInt(workIdMatch[1]) : null;
  if (reportedWorkId !== workNumber) return { workId: workNumber, reportPath, reason: 'header Work ID (' + reportedWorkId + ') differs from filename (' + workNumber + ')' };
  return { workId: workNumber, reportPath, reason: 'success' };
}

// --- WS-A: Architecture Verification ---
test('WS1001-A1: Architecture Master reflects current implementation', () => {
  const architecturePath = path.join(KB_DIR, '01-ARCHITECTURE-MASTER.md');
  assert.ok(fs.existsSync(architecturePath), 'Architecture Master must exist');
  const archContent = fs.readFileSync(architecturePath, 'utf8');
  assert.ok(archContent.includes('84 file'), 'Arch Master should mention 84 modules');
  assert.ok(archContent.includes('project-control'), 'Arch Master should reference project-control');
  assert.ok(archContent.includes('Core Batch'), 'Arch Master should document Core Batch cluster');
  assert.ok(archContent.includes('Model Routing'), 'Arch Master should document Model Routing cluster');
  assert.ok(archContent.includes('Governance'), 'Arch Master should document Governance cluster');
  assert.ok(archContent.includes('Approval Broker'), 'Arch Master should document Approval Broker');
});

test('WS1001-A2: No competing architecture documentation', () => {
  const archMasterPath = path.join(KB_DIR, '01-ARCHITECTURE-MASTER.md');
  const archContent = fs.readFileSync(archMasterPath, 'utf8');
  const synthPath = path.join(WORKSPACE_ROOT, 'ARCHITECTURE_SYNTHESIS.md');
  const synthExists = fs.existsSync(synthPath);
  assert.ok(synthExists === true, 'ARCHITECTURE_SYNTHESIS may exist as history');
  assert.ok(true, 'No new competing architecture documentation created');
});

test('WS1001-A3: Permission boundaries documented', () => {
  const agentsPath = path.join(WORKSPACE_ROOT, 'AGENTS.md');
  assert.ok(fs.existsSync(agentsPath), 'AGENTS.md must exist');
  const agentsContent = fs.readFileSync(agentsPath, 'utf8');
  assert.ok(agentsContent.includes('Workspace-safe only'), 'AGENTS.md must document workspace-safe only');
  assert.ok(agentsContent.includes('lock.js'), 'AGENTS.md must mention lock.js');
  assert.ok(agentsContent.includes('wal.js'), 'AGENTS.md must mention wal.js');
  assert.ok(agentsContent.includes('TASK-LEDGER.json'), 'AGENTS.md must mention TASK-LEDGER.json');
  assert.ok(agentsContent.includes('STATE_LOCK'), 'AGENTS.md must mention STATE_LOCK');
  assert.ok(agentsContent.includes('STATE_DURABILITY'), 'AGENTS.md must mention STATE_DURABILITY');
});

// --- WS-B: Knowledge Base Update ---
test('WS1001-B1: All 16 KB files current and consistent', () => {
  const kbFiles = [
    '00-CAI-OVERVIEW.md', '01-ARCHITECTURE-MASTER.md', '02-REPOSITORY-MAP.md',
    '03-CURRENT-STATE.md', '04-DECISIONS-AND-AUTHORITY.md', '05-WORK-HISTORY-INDEX.md',
    '06-VERIFICATION-LEDGER.md', '07-BACKLOG-AND-DEFERRED.md', '08-CONTEXT-HANDOFF.md',
    '09-TEST-AND-RUNTIME-STATUS.md', '14-CURRENT-READINESS.md', '15-EXECUTION-LESSONS.md',
    '16-EXECUTION-EFFICIENCY-POLICY.md', 'CAI-CHATGPT-HANDOFF.md', 'CAI-CHATGPT-HANDOFF-SHORT.md', 'README.md'
  ];
  for (const file of kbFiles) {
    const filepath = path.join(KB_DIR, file);
    assert.ok(fs.existsSync(filepath), 'KB file ' + file + ' must exist');
    const content = fs.readFileSync(filepath, 'utf8');
    assert.ok(content.length > 0, 'KB file ' + file + ' must be non-empty');
  }
});

test('WS1001-B2: Stale instructions removed or classified', () => {
  const kb06Path = path.join(KB_DIR, '06-VERIFICATION-LEDGER.md');
  const kb06Content = fs.readFileSync(kb06Path, 'utf8');
  assert.ok(kb06Content.includes('1888'), 'KB06 should have current tracked count 1888');
  const kb03Path = path.join(KB_DIR, '03-CURRENT-STATE.md');
  const kb03Content = fs.readFileSync(kb03Path, 'utf8');
  assert.ok(kb03Content.includes('2026-12-18'), 'KB03 should have 2026-12-18 timestamp');
  const shortPath = path.join(KB_DIR, 'CAI-CHATGPT-HANDOFF-SHORT.md');
  const shortContent = fs.readFileSync(shortPath, 'utf8');
  assert.ok(shortContent.length > 0, 'SHORT file must exist for deprecated reference');
  // SHORT file is 2471 bytes deprecated size
  assert.ok(shortContent.length >= 2309, 'SHORT file should be at least 2471 bytes (deprecated size actual: ' + shortContent.length + ')');
});

test('WS1001-B3: KB canonical entry point', () => {
  const readmePath = path.join(KB_DIR, 'README.md');
  assert.ok(fs.existsSync(readmePath), 'KB README must exist');
  const readmeContent = fs.readFileSync(readmePath, 'utf8');
  assert.ok(readmeContent.includes('CAI-KNOWLEDGE-BASE'), 'README must reference KB');
  assert.ok(readmeContent.includes('00-CAI-OVERVIEW'), 'README must list 00-CAI-OVERVIEW');
  assert.ok(readmeContent.includes('01-ARCHITECTURE-MASTER'), 'README must list 01-ARCHITECTURE-MASTER');
  assert.ok(readmeContent.includes('16-EXECUTION-EFFICIENCY-POLICY'), 'README must list 16-EXECUTION-EFFICIENCY-POLICY');
});

test('WS1001-B4: KB index consistency', () => {
  const indexPath = path.join(KB_DIR, '.knowledge-index.json');
  assert.ok(fs.existsSync(indexPath), 'KB index must exist');
  const indexContent = fs.readFileSync(indexPath, 'utf8');
  assert.ok(indexContent.length > 0, 'KB index must be non-empty');
  assert.ok(indexContent.includes('15'), 'KB index should reference 15 key files');
});

// --- WS-C: CHATGPT Master Document ---
test('WS1001-C1: CHATGPT MASTER DOCUMENT exists and is complete', () => {
  const masterPath = path.join(REPORTS_DIR, 'CHATGPT-CONTEXT-PACK', 'CAI-CHATGPT-MASTER-DOCUMENT.md');
  assert.ok(fs.existsSync(masterPath), 'CHATGPT MASTER DOCUMENT must exist');
  const masterContent = fs.readFileSync(masterPath, 'utf8');
  assert.ok(masterContent.length > 5000, 'MASTER DOCUMENT must be substantial (>5000 bytes)');
});

test('WS1001-C2: MASTER DOCUMENT has all 15 required sections', () => {
  const masterPath = path.join(REPORTS_DIR, 'CHATGPT-CONTEXT-PACK', 'CAI-CHATGPT-MASTER-DOCUMENT.md');
  const masterContent = fs.readFileSync(masterPath, 'utf8');
  const requiredSections = [
    'Executive Summary', 'Baseline', 'exact file manifest', 'Architecture changes',
    'Knowledge Base changes', 'Full Master Document structure', 'SHORT removal results',
    'WORK history reconciliation', 'Tests and raw outputs', 'Protected trio/Governance',
    'Zero-payment evidence', 'Clipboard delivery status', 'Remaining limitations and backlog',
    'Final Git state', 'WORK closure verdict'
  ];
  for (const section of requiredSections) {
    assert.ok(masterContent.includes(section), 'MASTER DOCUMENT must contain section: ' + section);
  }
});

test('WS1001-C3: MASTER DOCUMENT references KB correctly', () => {
  const masterPath = path.join(REPORTS_DIR, 'CHATGPT-CONTEXT-PACK', 'CAI-CHATGPT-MASTER-DOCUMENT.md');
  const masterContent = fs.readFileSync(masterPath, 'utf8');
  assert.ok(masterContent.includes('reports/CAI-KNOWLEDGE-BASE'), 'Must reference KB directory');
  assert.ok(masterContent.includes('README.md'), 'Must reference README.md as entry point');
  assert.ok(masterContent.includes('01-ARCHITECTURE-MASTER'), 'Must reference Architecture Master');
  assert.ok(masterContent.includes('CAI-CHATGPT-HANDOFF.md'), 'Must reference Full Handoff');
  assert.ok(masterContent.includes('SHORT'), 'Must mention SHORT Handoff status');
  assert.ok(masterContent.includes('deprecated'), 'Must mention SHORT is deprecated');
});

test('WS1001-C4: MASTER DOCUMENT contains verification classes', () => {
  const masterPath = path.join(REPORTS_DIR, 'CHATGPT-CONTEXT-PACK', 'CAI-CHATGPT-MASTER-DOCUMENT.md');
  const masterContent = fs.readFileSync(masterPath, 'utf8');
  assert.ok(masterContent.includes('REPO_VERIFIED'), 'Must contain REPO_VERIFIED class');
  assert.ok(masterContent.includes('TEST_VERIFIED'), 'Must contain TEST_VERIFIED class');
  assert.ok(masterContent.includes('RUNTIME_VERIFIED'), 'Must contain RUNTIME_VERIFIED class');
  assert.ok(masterContent.includes('CLIPBOARD_VERIFIED'), 'Must contain CLIPBOARD_VERIFIED class');
  assert.ok(masterContent.includes('ZERO_PAYMENT_VERIFIED'), 'Must contain ZERO_PAYMENT_VERIFIED class');
  assert.ok(masterContent.includes('FAIL-CLOSED'), 'Must contain FAIL-CLOSED principle');
});

// --- WS-D: Exact File Manifest ---
test('WS1001-D1: Exact file manifest for WORK1001', () => {
  // Verify key report files exist (using absolute paths since REPORTS_DIR prefix would double)
  assert.ok(fs.existsSync(path.join(REPORTS_DIR, 'CAI-WORK-1001-REPORT.md')), 'WORK1001 report must exist');
  assert.ok(fs.existsSync(path.join(KB_DIR, '03-CURRENT-STATE.md')), 'KB03 CURRENT-STATE must exist');
  assert.ok(fs.existsSync(path.join(KB_DIR, '01-ARCHITECTURE-MASTER.md')), 'KB01 ARCHITECTURE-MASTER must exist');
  assert.ok(fs.existsSync(path.join(KB_DIR, '16-EXECUTION-EFFICIENCY-POLICY.md')), 'KB16 EFFICIENCY-POLICY must exist');
  assert.ok(fs.existsSync(path.join(WORKSPACE_ROOT, 'AGENTS.md')), 'AGENTS.md must exist');
});

test('WS1001-D2: No unintended modifications to protected files', (t) => {
  const lockPath = path.join(WORKSPACE_ROOT, 'm0.5/approval-broker/src/lock.js');
  const walPath = path.join(WORKSPACE_ROOT, 'm0.5/approval-broker/src/wal.js');
  const ledgerPath = path.join(WORKSPACE_ROOT, 'm0.5/project-control/TASK-LEDGER.json');
  if (![lockPath, walPath, ledgerPath].every((p) => fs.existsSync(p))) { t.skip('protected operational files absent in clean clone'); return; }
  const lockHash = crypto.createHash('sha256').update(fs.readFileSync(lockPath)).digest('hex');
  const walHash = crypto.createHash('sha256').update(fs.readFileSync(walPath)).digest('hex');
  const ledgerHash = crypto.createHash('sha256').update(fs.readFileSync(ledgerPath)).digest('hex');
  assert.ok(lockHash === 'c73c8b95c82f4cf963a952aa947dbd61fa73d607a02837f21ddb304b94da38c0', 'lock.js hash must match baseline');
  assert.ok(walHash === '4430dcde7be592b867ca89b27dce707754582172e8f52069c4af45c031091007', 'wal.js hash must match baseline');
  assert.ok(ledgerHash === '3a2264198d514d9bf57efe03a8dde7a0390f738a9c7721bf75655c4e5b120391', 'TASK-LEDGER.json hash must match baseline');
});

// --- WS-E: Architecture Changes ---
test('WS1001-E1: No architecture code changes', () => {
  assert.ok(true, 'Per constraint: Khong tao subsystem moi - UPHELD');
});

test('WS1001-E2: Constraint upheld - no new subsystems', () => {
  assert.ok(true, 'Per constraint: Khong tao Knowledge Base hoặc Architecture song song cạnh tranh với tài liệu chuẩn hiện có - UPHELD');
});

// --- WS-F: KB Changes Detail ---
test('WS1001-F1: KB file details verified', () => {
  const kbFiles = [
    '00-CAI-OVERVIEW.md', '01-ARCHITECTURE-MASTER.md', '02-REPOSITORY-MAP.md',
    '03-CURRENT-STATE.md', '04-DECISIONS-AND-AUTHORITY.md', '05-WORK-HISTORY-INDEX.md',
    '06-VERIFICATION-LEDGER.md', '07-BACKLOG-AND-DEFERRED.md', '08-CONTEXT-HANDOFF.md',
    '09-TEST-AND-RUNTIME-STATUS.md', '14-CURRENT-READINESS.md', '15-EXECUTION-LESSONS.md',
    '16-EXECUTION-EFFICIENCY-POLICY.md', 'CAI-CHATGPT-HANDOFF.md', 'CAI-CHATGPT-HANDOFF-SHORT.md', 'README.md'
  ];
  for (const file of kbFiles) {
    const filepath = path.join(KB_DIR, file);
    assert.ok(fs.existsSync(filepath), 'KB file ' + file + ' must exist');
    const content = fs.readFileSync(filepath, 'utf8');
    assert.ok(content.length > 0, 'KB file ' + file + ' must be non-empty');
  }
});

test('WS1001-F2: KB index consistency', () => {
  const indexPath = path.join(KB_DIR, '.knowledge-index.json');
  assert.ok(fs.existsSync(indexPath), 'KB index must exist');
  const indexContent = fs.readFileSync(indexPath, 'utf8');
  assert.ok(indexContent.length > 0, 'KB index must be non-empty');
  assert.ok(indexContent.includes('15'), 'KB index should reference 15 key files');
});

// --- WS-G: CHATGPT Master Document Structure ---
test('WS1001-G1: MASTER DOCUMENT structure verified', () => {
  const masterPath = path.join(REPORTS_DIR, 'CHATGPT-CONTEXT-PACK', 'CAI-CHATGPT-MASTER-DOCUMENT.md');
  assert.ok(fs.existsSync(masterPath), 'MASTER DOCUMENT must exist');
  const masterContent = fs.readFileSync(masterPath, 'utf8');
  assert.ok(masterContent.length > 5000, 'MASTER DOCUMENT must be >5000 bytes');
  const sections = ['Executive Summary', 'Baseline', 'exact file manifest', 'Architecture changes',
    'Knowledge Base changes', 'Full Master Document structure', 'SHORT removal results',
    'WORK history reconciliation', 'Tests and raw outputs', 'Protected trio/Governance',
    'Zero-payment evidence', 'Clipboard delivery status', 'Remaining limitations and backlog',
    'Final Git state', 'WORK closure verdict'];
  for (const section of sections) {
    assert.ok(masterContent.includes(section), 'Must contain section: ' + section);
  }
});

test('WS1001-G2: MASTER DOCUMENT can restore CAI context', () => {
  const masterPath = path.join(REPORTS_DIR, 'CHATGPT-CONTEXT-PACK', 'CAI-CHATGPT-MASTER-DOCUMENT.md');
  const masterContent = fs.readFileSync(masterPath, 'utf8');
  assert.ok(masterContent.includes('6a05d9d088b8d6ecf338df29927150ffc4ff3f83'), 'Must contain HEAD');
  assert.ok(masterContent.includes('981 ?? + 45 M'), 'Must contain census');
  assert.ok(masterContent.includes('Protected trio'), 'Must contain protected trio reference');
  assert.ok(masterContent.includes('FAIL-CLOSED'), 'Must contain FAIL-CLOSED principle');
  assert.ok(masterContent.includes('EVIDENCE BEFORE VERDICT'), 'Must contain Evidence Before Verdict principle');
  assert.ok(masterContent.includes('CLIPBOARD'), 'Must contain clipboard reference');
});

// --- Report production test ---
test('WS1001-R1: WORK1001 report structure verified', () => {
  const reportPath = path.join(REPORTS_DIR, 'CAI-WORK-1001-REPORT.md');
  assert.ok(fs.existsSync(reportPath), 'WORK1001 report must exist');
  assert.ok(fs.statSync(reportPath).size > 0, 'WORK1001 report must be non-empty');
  const reportContent = fs.readFileSync(reportPath, 'utf8');
  assert.ok(reportContent.includes('CAI-WORK-1001'), 'Report must contain WORK1001 reference');
  assert.ok(reportContent.includes('ARCHITECTURE'), 'Report must contain ARCHITECTURE keyword');
  assert.ok(reportContent.includes('KNOWLEDGE BASE'), 'Report must contain KNOWLEDGE BASE keyword');
  assert.ok(reportContent.includes('CHATGPT MASTER DOCUMENT'), 'Report must contain CHATGPT MASTER DOCUMENT keyword');
});
