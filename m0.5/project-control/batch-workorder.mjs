// CAI-WORK-701 (WS-B) — work-order parsing & decomposition.
//
// Parses a markdown/plain-text work order into an explicit requirement list,
// then decomposes every requirement into exactly one atomic ledger task.
// Zero-omission rule: every extracted requirement MUST produce a task, and
// content lines the parser cannot classify are reported as warnings instead
// of being silently dropped. Parsing is deterministic (no model call).
//
// Requirement line forms (inside or outside sections):
//   - [ ] text                     (checkbox)
//   - text                         (bullet)
//   1. text / 12) text             (numbered)
//   R7: text / REQ-7: text         (explicit id)
//   R7 — text                      (explicit id, em dash)
// Optional inline directives anywhere in the line:
//   depends on R2, R3 | after R2 | @depends=R2     -> dependencies
//   `cmd: <shell command>`                         -> task.command
//   files: a.mjs, b.md                             -> task.file_ownership
//   inputs: a.txt, dir/b.md                        -> task.inputs (staged-executor materialize list, WS789)
//   worker: NAME                                   -> task.assigned_worker
//   acceptance: <text>                             -> task.acceptance_criteria
// Sections: `#`/`##`/`###` headers group requirements (`section` field).

function reqId(n) { return `R${n}`; }

function parseDirectives(text) {
  const out = { depends_on: [], command: null, file_ownership: [], inputs: [], worker: null, acceptance: null, network: null, clean: text };
  let clean = text;
  const depMatch = clean.match(/(?:depends on|after|blocked by|@depends=|phụ thuộc vào|phụ thuộc|phu thuoc vao|phu thuoc)\s*((?:R\d+\s*,?\s*)+)/i);
  if (depMatch) {
    out.depends_on = [...depMatch[1].matchAll(/R(\d+)/g)].map((m) => reqId(Number(m[1])));
    clean = clean.replace(depMatch[0], '').trim();
  }
  const cmdMatch = clean.match(/`cmd:\s*([^`]+)`/);
  if (cmdMatch) { out.command = cmdMatch[1].trim(); clean = clean.replace(cmdMatch[0], '').trim(); }
  const filesMatch = clean.match(/\bfiles:\s*([A-Za-z0-9_./-]+(?:\s*,\s*[A-Za-z0-9_./-]+)*)/i);
  if (filesMatch) {
    out.file_ownership = filesMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    clean = clean.replace(filesMatch[0], '').trim();
  }
  const inputsMatch = clean.match(/\binputs:\s*([A-Za-z0-9_./-]+(?:\s*,\s*[A-Za-z0-9_./-]+)*)/i);
  if (inputsMatch) {
    out.inputs = inputsMatch[1].split(',').map((s) => s.trim()).filter(Boolean);
    clean = clean.replace(inputsMatch[0], '').trim();
  }
  const workerMatch = clean.match(/\bworker:\s*([A-Za-z0-9_-]+)/i);
  if (workerMatch) { out.worker = workerMatch[1]; clean = clean.replace(workerMatch[0], '').trim(); }
  const netMatch = clean.match(/\bnetwork:\s*(hosted|local|any)/i);
  if (netMatch) { out.network = netMatch[1].toUpperCase(); clean = clean.replace(netMatch[0], '').trim(); }
  const accMatch = clean.match(/[;|]\s*acceptance:\s*(.+)$/i) || clean.match(/\bacceptance:\s*(.+)$/i);
  if (accMatch) { out.acceptance = accMatch[1].trim(); clean = clean.slice(0, clean.indexOf(accMatch[0])).trim(); }
  out.clean = clean.replace(/\s{2,}/g, ' ').replace(/[\s;|]+$/, '').trim();
  return out;
}

const REQUIREMENT_PATTERNS = [
  /^\s*-\s*\[[ xX]\]\s+(.+)$/,          // checkbox
  /^\s*[-*]\s+(.+)$/,                    // bullet
  /^\s*(\d+)[.)]\s+(.+)$/,               // numbered (author numbering = explicit id)
  /^\s*(?:REQ[-\s]?|R)(\d+)\s*(?::|—|-)\s+(.+)$/, // explicit id
];

export function parseWorkOrder(text) {
  const requirements = [];
  const warnings = [];
  const usedExplicit = new Set();
  let section = '(root)';
  let counter = 0;
  const lines = String(text ?? '').split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const header = trimmed.match(/^#{1,6}\s+(.+)$/);
    if (header) { section = header[1].trim(); return; }
    if (trimmed.startsWith('```')) return; // fenced code is context, not a requirement line
    let matched = null;
    let explicitId = null;
    for (const p of REQUIREMENT_PATTERNS) {
      const m = raw.match(p);
      if (m) {
        const isExplicit = p === REQUIREMENT_PATTERNS[2] || p === REQUIREMENT_PATTERNS[3];
        matched = isExplicit ? m[2] : m[1];
        if (isExplicit) explicitId = reqId(Number(m[1]));
        break;
      }
    }
    if (!matched) {
      // Zero-omission: prose lines are never requirements, but never silently
      // dropped either — they are surfaced so a human can confirm intent.
      warnings.push({ line: lineNo, kind: 'UNCLASSIFIED_LINE', text: trimmed.slice(0, 120) });
      return;
    }
    counter += 1;
    const id = explicitId ?? reqId(counter);
    if (explicitId) {
      if (usedExplicit.has(id)) warnings.push({ line: lineNo, kind: 'DUPLICATE_EXPLICIT_ID', text: trimmed.slice(0, 120) });
      usedExplicit.add(id);
      counter = Math.max(counter, Number(id.slice(1)));
    }
    const d = parseDirectives(matched);
    requirements.push({
      id,
      text: d.clean || matched.trim(),
      section,
      line: lineNo,
      depends_on: d.depends_on,
      command: d.command,
      file_ownership: d.file_ownership,
      inputs: d.inputs,
      worker: d.worker,
      network: d.network,
      acceptance: d.acceptance,
    });
  });
  // Reject self-dependency and dangling refs up front (still recorded).
  const ids = new Set(requirements.map((r) => r.id));
  for (const r of requirements) {
    r.depends_on = [...new Set((r.depends_on || []).filter((d) => d !== r.id))];
    for (const d of r.depends_on) {
      if (!ids.has(d)) warnings.push({ line: r.line, kind: 'DANGLING_DEPENDENCY', text: `${r.id} depends on missing ${d}` });
    }
  }
  return { requirements, warnings };
}

/**
 * One atomic task per requirement. Task ids are stable: `<batchId>-T<NN>`
 * in requirement order. Dependencies reference task ids (mapped from
 * requirement ids); a dependency on an unknown requirement is dropped from
 * the task but preserved as a decomposition warning.
 */
export function decomposeRequirements(requirements, { batchId = 'BATCH', nowIsoStr = null } = {}) {
  const warnings = [];
  const reqToTask = new Map();
  requirements.forEach((r, i) => {
    reqToTask.set(r.id, `${batchId}-T${String(i + 1).padStart(2, '0')}`);
  });
  const now = nowIsoStr ?? new Date().toISOString();
  const tasks = requirements.map((r, i) => {
    const deps = [];
    for (const d of r.depends_on || []) {
      if (reqToTask.has(d)) deps.push(reqToTask.get(d));
      else warnings.push({ kind: 'DROPPED_DEPENDENCY', requirement: r.id, depends_on: d });
    }
    return {
      task_id: reqToTask.get(r.id),
      requirement_ref: r.id,
      description: r.text,
      title: r.text.slice(0, 80),
      work_package: batchId,
      priority: 'P2',
      task_class: 'LIGHT',
      state: 'READY',
      assigned_to: 'AUTO',
      assigned_worker: r.worker || 'AUTO',
      file_ownership: Array.isArray(r.file_ownership) ? r.file_ownership : [],
      inputs: Array.isArray(r.inputs) ? r.inputs : [],
      command: r.command || null,
      network: r.network || null,
      requires_network: r.network === 'HOSTED',
      acceptance_criteria: r.acceptance
        ? r.acceptance
        : `Requirement ${r.id} demonstrated: ${r.text} — verified by a checksum-checked evidence artifact.`,
      dependencies: deps,
      required_capabilities: [],
      required_tools: [],
      required_model_capabilities: [],
      resource_requirements: { ram_mb: 0, cpu_cores: 0, disk_mb: 0 },
      attempt_count: 0,
      max_attempts: null,
      next_attempt_at: null,
      owner: null,
      lease_id: null,
      lease_expires_at: null,
      heartbeat_at: null,
      fencing_token: 0,
      checkpoint: null,
      evidence: [],
      outputs: [],
      history: [{ at: now, event: 'CREATED', source: 'batch-workorder', requirement: r.id, section: r.section }],
      created_at: now,
      updated_at: now,
      completed_at: null,
      final_result: null,
    };
  });
  return { tasks, warnings, reqToTask: Object.fromEntries(reqToTask) };
}
