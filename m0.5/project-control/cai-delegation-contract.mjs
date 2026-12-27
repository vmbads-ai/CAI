// CAI-WORK-858 — Bidirectional ChatGPT <-> OpenCode task delegation contract.
//
// PURE LOGIC ONLY: no timers, no daemon, no polling, no spawn, no sockets, no
// file I/O. This module is the *contract* (schema + adapters + envelopes), not
// a runtime. Transports stay where they already live:
//   ChatGPT -> OpenCode : extensions/chatgpt-opencode/ (MV3) + opencode server
//   OpenCode -> ChatGPT : scripts/cai-report-clipboard.mjs (--short-only) and
//                         the same server API (assistant message readback)
// Task identity stays in m0.5/project-control/TASK-LEDGER.json — this module
// only *maps* to it; it never writes a second ledger or task engine.

export const CONTRACT_VERSION = "cai-delegation-contract-v1";

/* ------------------------------------------------------------------ *
 * 1. Enums
 * ------------------------------------------------------------------ */

export const ASSIGNED_BY_VALUES = ["CHATGPT", "OPENCODE"];

export const TASK_TYPES = [
  "research",
  "analysis",
  "implementation",
  "review",
  "verification",
];

// §3 `status` is expressed through the EXISTING TASK-LEDGER state enum so no
// new state machine is introduced. §4 (lifecycle wording) was not available in
// the received order; this mapping is derived from observed ledger states and
// must be re-confirmed against §4 before it is treated as authoritative.
export const STATUS_TO_LEDGER_STATE = {
  ASSIGNED: "CREATED",
  IN_PROGRESS: "PARTIAL",
  RESULT_SUBMITTED: "VERIFIED",
  DONE: "DONE_VERIFIED",
  REVISION_REQUESTED: "PARTIAL",
  BLOCKED: "BLOCKED_USER_ACTION",
};

export const LEDGER_STATES = Object.values(STATUS_TO_LEDGER_STATE);

export const REVIEW_STATUS = [
  "PENDING",
  "ACCEPTED",
  "REJECTED",
  "REVISION_REQUESTED",
  "BLOCKED",
];

export const VERDICTS = ["PASS", "FAIL", "BLOCKED", "NOT_TESTED"];

export const HISTORY_EVENTS = [
  "TASK_ASSIGNED",
  "TASK_ACKNOWLEDGED",
  "RESULT_SUBMITTED",
  "REVISION_REQUESTED",
  "REVIEW_ACCEPTED",
  "REVIEW_REJECTED",
  "BLOCKED",
];

/* ------------------------------------------------------------------ *
 * 2. Schema (§3 fields)
 * ------------------------------------------------------------------ */

export const TASK_FIELD_TYPES = {
  task_id: "string",
  parent_task_id: "string|null",
  assigned_by: "string",
  assigned_to: "string",
  task_type: "string",
  objective: "string",
  baseline: "string",
  workspace: "string",
  authorized_scope: "string[]",
  denied_scope: "string[]",
  dependencies: "string[]",
  acceptance_criteria: "string[]",
  expected_artifacts: "string[]",
  status: "string",
  evidence_refs: "string[]",
  result: "string",
  blockers: "string[]",
  review_status: "string",
  contract_version: "string",
  requested_by: "string",
};

export const REQUIRED_TASK_FIELDS = [
  "task_id",
  "assigned_by",
  "assigned_to",
  "task_type",
  "objective",
  "baseline",
  "workspace",
  "authorized_scope",
  "denied_scope",
  "acceptance_criteria",
  "expected_artifacts",
  "status",
  "review_status",
];

export const OPTIONAL_TASK_FIELDS = [
  "parent_task_id",
  "dependencies",
  "evidence_refs",
  "result",
  "blockers",
  "contract_version",
  "requested_by",
];

export const RESULT_FIELD_TYPES = {
  task_id: "string",
  status: "string",
  artifacts: "string[]",
  evidence_refs: "string[]",
  result: "string",
  blockers: "string[]",
  verdict: "string",
};

export const REQUIRED_RESULT_FIELDS = [
  "task_id",
  "status",
  "artifacts",
  "evidence_refs",
  "result",
];

/* ------------------------------------------------------------------ *
 * 3. Validation helpers (hand-rolled: no ajv/zod dependency reused)
 * ------------------------------------------------------------------ */

function isString(v) { return typeof v === "string"; }
function isNonEmptyString(v) { return isString(v) && v.trim().length > 0; }
function isStringArray(v) {
  return Array.isArray(v) && v.every((x) => isString(x));
}

function typeOk(value, type) {
  switch (type) {
    case "string": return isString(value);
    case "string|null": return isNonEmptyString(value) || value === null;
    case "string[]": return isStringArray(value);
    default: return false;
  }
}

function validateAgainstSchema(obj, fieldTypes, required, label, errors, warnings) {
  if (obj === null || typeof obj !== "object" || Array.isArray(obj)) {
    errors.push(`${label} must be an object`);
    return;
  }
  for (const [field, type] of Object.entries(fieldTypes)) {
    if (!(field in obj)) continue;
    if (!typeOk(obj[field], type)) {
      errors.push(`${label}.${field} must be ${type} (got ${JSON.stringify(obj[field])})`);
    }
  }
  for (const field of required) {
    if (!(field in obj) || obj[field] === undefined || obj[field] === null) {
      errors.push(`${label}.${field} is required`);
    } else if (fieldTypes[field] === "string" && !isNonEmptyString(obj[field])) {
      // AC1: baseline/objective/workspace phải "rõ ràng" — chuỗi rỗng không đạt
      errors.push(`${label}.${field} is required and must be a non-empty string`);
    }
  }
  for (const field of Object.keys(obj)) {
    if (!(field in fieldTypes)) warnings.push(`${label}.${field} is not part of contract ${CONTRACT_VERSION}`);
  }
}

/** AC1 — task request must be contract-valid before any execution. */
export function validateTaskRequest(task) {
  const errors = [];
  const warnings = [];
  validateAgainstSchema(task, TASK_FIELD_TYPES, REQUIRED_TASK_FIELDS, "task", errors, warnings);

  if (errors.length === 0) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(task.task_id)) {
      errors.push("task.task_id must match ^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$");
    }
    if (!ASSIGNED_BY_VALUES.includes(task.assigned_by)) {
      errors.push(`task.assigned_by must be one of ${ASSIGNED_BY_VALUES.join("|")}`);
    }
    if (!TASK_TYPES.includes(task.task_type)) {
      errors.push(`task.task_type must be one of ${TASK_TYPES.join("|")}`);
    }
    if (!(task.status in STATUS_TO_LEDGER_STATE)) {
      errors.push(`task.status must be one of ${Object.keys(STATUS_TO_LEDGER_STATE).join("|")}`);
    }
    if (!REVIEW_STATUS.includes(task.review_status)) {
      errors.push(`task.review_status must be one of ${REVIEW_STATUS.join("|")}`);
    }
    if (task.assigned_by === "CHATGPT" && task.assigned_to !== "OPENCODE") {
      errors.push("a CHATGPT task must be assigned_to OPENCODE");
    }
    if (task.assigned_by === "OPENCODE" && task.assigned_to !== "CHATGPT") {
      errors.push("an OPENCODE task must be assigned_to CHATGPT");
    }
    if (task.status === "BLOCKED" && (task.blockers || []).length === 0) {
      errors.push("task.status BLOCKED requires at least one blocker");
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** AC2 — a submitted result must carry identity, status, artifacts, evidence. */
export function validateTaskResult(result) {
  const errors = [];
  const warnings = [];
  validateAgainstSchema(result, RESULT_FIELD_TYPES, REQUIRED_RESULT_FIELDS, "result", errors, warnings);

  if (errors.length === 0) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/.test(result.task_id)) {
      errors.push("result.task_id must match ^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$");
    }
    if (!(result.status in STATUS_TO_LEDGER_STATE)) {
      errors.push(`result.status must be one of ${Object.keys(STATUS_TO_LEDGER_STATE).join("|")}`);
    }
    if (!VERDICTS.includes(result.verdict)) {
      errors.push(`result.verdict must be one of ${VERDICTS.join("|")}`);
    }
    if (result.status === "BLOCKED" && (result.blockers || []).length === 0) {
      errors.push("a BLOCKED result must state its blockers (reason + continue condition)");
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

/* ------------------------------------------------------------------ *
 * 4. Factories
 * ------------------------------------------------------------------ */

export function buildTaskRequest(input = {}) {
  const task = {
    task_id: input.task_id,
    parent_task_id: input.parent_task_id ?? null,
    assigned_by: input.assigned_by,
    assigned_to: input.assigned_to,
    task_type: input.task_type,
    objective: input.objective,
    baseline: input.baseline,
    workspace: input.workspace,
    authorized_scope: [...(input.authorized_scope || [])],
    denied_scope: [...(input.denied_scope || [])],
    dependencies: [...(input.dependencies || [])],
    acceptance_criteria: [...(input.acceptance_criteria || [])],
    expected_artifacts: [...(input.expected_artifacts || [])],
    status: input.status || "ASSIGNED",
    evidence_refs: [...(input.evidence_refs || [])],
    result: input.result || "",
    blockers: [...(input.blockers || [])],
    review_status: input.review_status || "PENDING",
    ...(input.contract_version ? { contract_version: input.contract_version } : { contract_version: CONTRACT_VERSION }),
  };
  const check = validateTaskRequest(task);
  if (!check.ok) {
    const err = new Error("task request không hợp lệ: " + check.errors.join("; "));
    err.code = "INVALID_TASK_REQUEST";
    err.errors = check.errors;
    throw err;
  }
  return task;
}

export function buildTaskResult(input = {}) {
  const result = {
    task_id: input.task_id,
    status: input.status,
    artifacts: [...(input.artifacts || [])],
    evidence_refs: [...(input.evidence_refs || [])],
    result: input.result || "",
    blockers: [...(input.blockers || [])],
    verdict: input.verdict || "PASS",
  };
  const check = validateTaskResult(result);
  if (!check.ok) {
    const err = new Error("task result không hợp lệ: " + check.errors.join("; "));
    err.code = "INVALID_TASK_RESULT";
    err.errors = check.errors;
    throw err;
  }
  return result;
}

/** Task IDs must be unique inside one delegation batch. */
export function findDuplicateTaskIds(tasks) {
  const seen = new Map();
  const dups = [];
  for (const t of tasks) {
    const n = (seen.get(t.task_id) || 0) + 1;
    seen.set(t.task_id, n);
    if (n === 2) dups.push(t.task_id);
  }
  return dups;
}

/* ------------------------------------------------------------------ *
 * 5. Scope guard (§1: no new repository/system/production permissions)
 * ------------------------------------------------------------------ */

export function assertScopeAllowed(task, action) {
  const hay = String(action || "").toLowerCase();
  for (const denied of task.denied_scope || []) {
    const needle = String(denied).toLowerCase().trim();
    if (needle && hay.includes(needle)) {
      return { allowed: false, code: "DENIED_SCOPE", reason: `"${action}" khớp denied_scope "${denied}"` };
    }
  }
  if ((task.authorized_scope || []).length === 0) {
    return { allowed: false, code: "NO_AUTHORIZED_SCOPE", reason: "task không khai báo authorized_scope" };
  }
  return { allowed: true, code: "SCOPE_OK", reason: "" };
}

/* ------------------------------------------------------------------ *
 * 6. Review + revision (AC3 / AC4)
 * ------------------------------------------------------------------ */

/** AC3 — review compares the result against the task's acceptance criteria. */
export function reviewResult(task, result) {
  if (!result || result.task_id !== task.task_id) {
    return {
      verdict: "FAIL",
      unmet: ["identity"],
      rationale: `result.task_id (${result?.task_id}) không khớp task.task_id (${task.task_id})`,
      review_status: "REJECTED",
    };
  }
  const evidence = `${result.result || ""}\n${(result.evidence_refs || []).join("\n")}`;
  const unmet = [];
  for (const criterion of task.acceptance_criteria) {
    const key = String(criterion).split("::")[0];
    if (!evidence.includes(key)) unmet.push(criterion);
  }
  if (result.verdict === "BLOCKED" || result.status === "BLOCKED") {
    return {
      verdict: "BLOCKED",
      unmet,
      rationale: `executor báo BLOCKED: ${(result.blockers || []).join("; ") || "không ghi lý do"}`,
      review_status: "BLOCKED",
    };
  }
  if (unmet.length > 0) {
    return {
      verdict: "FAIL",
      unmet,
      rationale: `chưa đạt ${unmet.length} acceptance criteria`,
      review_status: "REVISION_REQUESTED",
    };
  }
  return {
    verdict: "PASS",
    unmet: [],
    rationale: `đạt ${task.acceptance_criteria.length} acceptance criteria với evidence_refs`,
    review_status: "ACCEPTED",
  };
}

/** AC4 — a revision keeps task lineage (parent_task_id chain) intact. */
export function nextRevisionId(taskId) {
  const m = String(taskId).match(/^(.*)-R(\d+)$/);
  if (m) return `${m[1]}-R${Number(m[2]) + 1}`;
  return `${taskId}-R1`;
}

export function revisionRequest(task, { reason, requested_by = "CHATGPT", acceptance_criteria, revision_id } = {}) {
  if (!isNonEmptyString(reason)) throw Object.assign(new Error("revision phải có lý do"), { code: "REVISION_REASON_REQUIRED" });
  const childId = revision_id || nextRevisionId(task.task_id);
  const revised = buildTaskRequest({
    ...task,
    task_id: childId,
    parent_task_id: task.task_id,
    acceptance_criteria: acceptance_criteria || task.acceptance_criteria,
    requested_by,
    status: "REVISION_REQUESTED",
    review_status: "REVISION_REQUESTED",
    blockers: [...task.blockers, `revision: ${reason}`],
    evidence_refs: [...task.evidence_refs],
    result: "",
  });
  return {
    revision_of: task.task_id,
    revision_id: childId,
    task: revised,
    history: { event: "REVISION_REQUESTED", note: reason, at: new Date().toISOString() },
  };
}

/* ------------------------------------------------------------------ *
 * 7. Ledger mapping (read-only; TASK-LEDGER.json is protected, never written)
 * ------------------------------------------------------------------ */

export function toLedgerTask(taskRequest) {
  return {
    task_id: taskRequest.task_id,
    work_package: taskRequest.assigned_by === "CHATGPT" ? "delegation-chatgpt" : "delegation-opencode",
    title: taskRequest.objective,
    priority: "P1",
    dependencies: taskRequest.dependencies,
    assigned_to: taskRequest.assigned_to,
    executed_on: taskRequest.assigned_to,
    model_id: null,
    provider_id: null,
    state: STATUS_TO_LEDGER_STATE[taskRequest.status] || "CREATED",
    acceptance_criteria: taskRequest.acceptance_criteria.join("; "),
    inputs: [],
    outputs: [],
    evidence: taskRequest.evidence_refs,
    blocker: taskRequest.blockers.join("; ") || null,
    next_action: "",
    history: [{ at: new Date().toISOString(), event: "TASK_ASSIGNED", note: `assigned_by=${taskRequest.assigned_by}` }],
  };
}

export function fromLedgerTask(ledgerEntry) {
  const state = Object.keys(STATUS_TO_LEDGER_STATE).find(
    (k) => STATUS_TO_LEDGER_STATE[k] === ledgerEntry.state,
  );
  return {
    task_id: ledgerEntry.task_id,
    parent_task_id: null,
    assigned_by: ledgerEntry.work_package === "delegation-chatgpt" ? "CHATGPT" : "OPENCODE",
    assigned_to: ledgerEntry.assigned_to,
    task_type: "analysis",
    objective: ledgerEntry.title,
    baseline: "",
    workspace: "",
    authorized_scope: [],
    denied_scope: [],
    dependencies: ledgerEntry.dependencies || [],
    acceptance_criteria: String(ledgerEntry.acceptance_criteria || "").split(";").map((s) => s.trim()).filter(Boolean),
    expected_artifacts: [],
    status: state || "ASSIGNED",
    evidence_refs: ledgerEntry.evidence || [],
    result: "",
    blockers: ledgerEntry.blocker ? [ledgerEntry.blocker] : [],
    review_status: ledgerEntry.state === "DONE_VERIFIED" ? "ACCEPTED" : "PENDING",
  };
}

/* ------------------------------------------------------------------ *
 * 8. Transport payloads — ride the EXISTING bridge, nothing new
 * ------------------------------------------------------------------ */

export const PAYLOAD_OPEN = "<!--CAI-TASK-CONTRACT-->";
export const PAYLOAD_CLOSE = "<!--/CAI-TASK-CONTRACT-->";

/** Encode a task as the text prompt the extension already sends. */
export function encodeWorkOrder(task) {
  const check = validateTaskRequest(task);
  if (!check.ok) throw Object.assign(new Error("task không hợp lệ: " + check.errors.join("; ")), { code: "INVALID_TASK_REQUEST", errors: check.errors });
  return `[Work Order ${task.task_id} từ ${task.assigned_by}]\n\n${PAYLOAD_OPEN}\n${JSON.stringify(task, null, 1)}\n${PAYLOAD_CLOSE}\n\nObjective: ${task.objective}\nBaseline: ${task.baseline}\nScope allow: ${task.authorized_scope.join(", ") || "—"}\nScope deny: ${task.denied_scope.join(", ") || "—"}\nAcceptance: ${task.acceptance_criteria.join(" | ")}`;
}

function extractPayloadJson(text, open, close) {
  const src = String(text || "");
  const idx = src.indexOf(open);
  if (idx < 0) return null;
  const rest = src.slice(idx + open.length);
  const end = rest.indexOf(close);
  if (end < 0) return null;
  return rest.slice(0, end).trim();
}

export function decodeWorkOrder(text) {
  const raw = extractPayloadJson(text, PAYLOAD_OPEN, PAYLOAD_CLOSE);
  if (raw === null) return { ok: false, errors: ["payload contract không có trong work order"] };
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return { ok: false, errors: ["payload không phải JSON hợp lệ: " + e.message] }; }
  const check = validateTaskRequest(parsed);
  return { ok: check.ok, task: parsed, errors: check.errors, warnings: check.warnings };
}

export function encodeResultPayload(result) {
  const check = validateTaskResult(result);
  if (!check.ok) throw Object.assign(new Error("result không hợp lệ: " + check.errors.join("; ")), { code: "INVALID_TASK_RESULT", errors: check.errors });
  return `[Task Result ${result.task_id}]\n\n${PAYLOAD_OPEN}\n${JSON.stringify(result, null, 1)}\n${PAYLOAD_CLOSE}`;
}

export function decodeResultPayload(text) {
  const raw = extractPayloadJson(text, PAYLOAD_OPEN, PAYLOAD_CLOSE);
  if (raw === null) return { ok: false, errors: ["payload result không có trong message"] };
  let parsed;
  try { parsed = JSON.parse(raw); } catch (e) { return { ok: false, errors: ["payload không phải JSON hợp lệ: " + e.message] }; }
  const check = validateTaskResult(parsed);
  return { ok: check.ok, result: parsed, errors: check.errors, warnings: check.warnings };
}