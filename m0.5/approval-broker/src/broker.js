import crypto from "node:crypto";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { appendAudit, redact } from "./audit.js";
import { executeMock } from "./mock-executor.js";
import { appendDispatchAuditRecord } from "./broker-audit-bridge.mjs";
// WS773: protected trio (lock.js/wal.js) is gitignored and may be absent in a
// clean clone. Load it lazily so this module still loads; any actual lock/WAL
// use without the module fails closed with an actionable UNAVAILABLE error
// (callers already convert those to DENY). Canonical behaviour is unchanged.
let acquireLockSync, releaseLockSync, MockWAL;
try {
  ({ acquireLockSync, releaseLockSync } = await import("./lock.js"));
} catch {
  acquireLockSync = () => { throw new Error("LOCK_MODULE_UNAVAILABLE: lock.js missing/unloadable - provision protected trio (see scripts/cai-environment-preflight.mjs)"); };
  releaseLockSync = () => {};
}
try {
  ({ MockWAL } = await import("./wal.js"));
} catch {
  const unavailable = async () => { throw new Error("WAL_MODULE_UNAVAILABLE: wal.js missing/unloadable - provision protected trio (see scripts/cai-environment-preflight.mjs)"); };
  MockWAL = class {
    constructor(filePath) { this.filePath = filePath; }
    async append() { return unavailable(); }
    async load() { return unavailable(); }
    async recover() { return unavailable(); }
    async truncateTornTail() { return unavailable(); }
    async compact() { return unavailable(); }
  };
}
import { evaluateDelegatedDispatch } from "./delegation-enforcer.mjs";
import { parseAndVerifyGrantEnvelope, parseAndVerifyTrustRoot } from "./owner-grant-contract.mjs";

const DEFAULT_TTL_MS = 60_000;
const GRANT_MAX_VALIDITY_MS = 86_400_000; // Owner policy D2: 24h max grant validity
const GRANT_CLOCK_SKEW_MARGIN_MS = 300_000; // Owner policy D2: 5m margin (retention slack; never extends grant life)
const MOCK_ONLY_NON_DISPATCH = 'MOCK_ONLY_NON_DISPATCH';

function isControlledDispatchAction(actionId, action) {
  if (typeof actionId === 'string' && actionId.startsWith('dispatch.')) return true;
  if (action && action.executionClass === 'CONTROLLED_DISPATCH') return true;
  return false;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function canonicalize(value) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "string") return JSON.stringify(value);
  if (t === "number") {
    if (!Number.isFinite(value)) throw new Error("UNSUPPORTED_NUMBER");
    return Object.is(value, -0) ? "0" : JSON.stringify(value);
  }
  if (t === "boolean") return value ? "true" : "false";
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalize(value[k])}`).join(",")}}`;
  }
  throw new Error(`UNSUPPORTED_TYPE:${t}`);
}

export function fingerprint(input) {
  return crypto.createHash("sha256").update(canonicalize(input)).digest("hex");
}

function hmac(secret, payload) {
  return crypto.createHmac("sha256", String(secret)).update(canonicalize(payload)).digest("hex");
}

export class ApprovalBroker {
  constructor({ allowlist, logDir, ttlMs = DEFAULT_TTL_MS, now = () => Date.now(), stateFile = null, requireBindings = false, currentPolicyVersion = null, approvalSecret = null, lockFile = null, lockTimeoutMs = 5_000, lockStaleMs = 30_000, walFile = null, dispatchAuditDir = null, webAuthnAdapter = null }) {
    this.allowlist = allowlist;
    this.logDir = logDir;
    this.dispatchAuditDir = dispatchAuditDir || (logDir ? path.join(logDir, 'dispatch-audit') : null);
    this.ttlMs = ttlMs;
    this.now = now;
    this.stateFile = stateFile;
    this.requireBindings = !!requireBindings;
    this.currentPolicyVersion = currentPolicyVersion;
    this.approvalSecret = approvalSecret; // mock-only shared secret; NOT independent authenticity
    this.lockFile = lockFile;
    this.lockTimeoutMs = lockTimeoutMs;
    this.lockStaleMs = lockStaleMs;
    this.walFile = walFile;
    this.wal = walFile ? new MockWAL(walFile) : null;
    this.walRecovery = null;
    this.webAuthnAdapter = webAuthnAdapter;
    this.requests = new Map();
    this.challenges = new Map(); // challengeId -> challenge
    this.handoffs = new Map(); // handoffId -> handoff record
  }

  _acquireLock() {
    if (!this.lockFile) return null;
    return acquireLockSync(this.lockFile, { staleMs: this.lockStaleMs, timeoutMs: this.lockTimeoutMs, now: this.now });
  }
  _releaseLock(token) {
    if (!this.lockFile || !token) return;
    releaseLockSync(this.lockFile, token);
  }
  async _withLock(fn) {
    const token = this._acquireLock();
    try { return await fn(); } finally { this._releaseLock(token); }
  }

  _persistSync() {
    if (!this.stateFile) return;
    fsSync.mkdirSync(path.dirname(this.stateFile), { recursive: true });
    const data = JSON.stringify({ requests: Array.from(this.requests.values()), challenges: Array.from(this.challenges.values()), handoffs: Array.from(this.handoffs.values()) });
    const tmp = `${this.stateFile}.tmp`;
    fsSync.writeFileSync(tmp, data, "utf8");
    fsSync.renameSync(tmp, this.stateFile);
  }

  async _persist() { this._persistSync(); }

  async _walAppend(entry) {
    if (!this.wal) return { ok: true, skipped: true };
    try { await this.wal.append(entry); return { ok: true }; }
    catch (e) { return { ok: false, error: String(e?.message || e) }; }
  }

  async _loadStateIfNeeded() {
    if (!this.stateFile) return;
    try {
      const raw = await fs.readFile(this.stateFile, "utf8");
      const parsed = JSON.parse(raw);
      const arr = Array.isArray(parsed) ? parsed : parsed?.requests;
      if (Array.isArray(arr)) for (const r of arr) { if (r?.requestId) { if (typeof r === 'object') delete r.inFlight; this.requests.set(r.requestId, r); } }
      const ch = Array.isArray(parsed?.challenges) ? parsed.challenges : [];
      for (const c of ch) if (c?.challengeId) this.challenges.set(c.challengeId, c);
      const ho = Array.isArray(parsed?.handoffs) ? parsed.handoffs : [];
      for (const h of ho) if (h?.handoffId) this.handoffs.set(h.handoffId, h);
    } catch (e) {
      if (e?.code !== "ENOENT") throw e;
    }
  }

  static async create(opts) {
    const b = new ApprovalBroker(opts);
    await b._withLock(async () => {
      await b._loadStateIfNeeded();
      // WS757 WAL recovery boundary (under the broker lock): eagerly and
      // idempotently repair a torn WAL tail left by a crash so subsequent
      // appends can never splice onto a partial line. Best-effort at
      // startup by design: IO errors / interior corruption are recorded
      // on b.walRecovery and still fail closed at append time through
      // MockWAL.append (never silently skipped); startup itself keeps the
      // existing tolerant semantics (e.g. walFile-as-directory surfaces as
      // WAL_BEGIN_FAILED integrity errors, not a create() throw).
      if (b.wal) {
        try { b.walRecovery = await b.wal.recover(); }
        catch (e) { b.walRecovery = { ok: false, error: String(e?.message || e) }; }
      }
    });
    return b;
  }

  _action(actionId) { return this.allowlist?.actions?.[actionId] || null; }

  validate(actionId, params) {
    const action = this._action(actionId);
    if (!action) return { ok: false, error: "ACTION_NOT_ALLOWED" };
    if (!isPlainObject(params)) return { ok: false, error: "PARAMS_INVALID" };
    const keys = Object.keys(params).sort();
    const required = [...(action.required || [])].sort();
    for (const r of required) if (!(r in params)) return { ok: false, error: `MISSING_PARAM:${r}` };
    for (const k of keys) if (!action.params[k]) return { ok: false, error: `UNKNOWN_PARAM:${k}` };
    for (const [k, rule] of Object.entries(action.params)) {
      if (!(k in params)) continue;
      const v = params[k];
      if (rule.type === "string") {
        if (typeof v !== "string") return { ok: false, error: `BAD_TYPE:${k}` };
        if (rule.pattern && !new RegExp(rule.pattern).test(v)) return { ok: false, error: `BAD_PATTERN:${k}` };
      } else if (rule.type === "number") {
        if (typeof v !== "number" || !Number.isFinite(v)) return { ok: false, error: `BAD_TYPE:${k}` };
      } else if (rule.type === "boolean") {
        if (typeof v !== "boolean") return { ok: false, error: `BAD_TYPE:${k}` };
      } else return { ok: false, error: `UNSUPPORTED_RULE:${k}` };
    }
    return { ok: true, action };
  }

  _normalizeBinding(meta = {}) {
    const out = {};
    for (const k of ["sessionId", "workspaceId", "requesterId", "policyVersion"]) {
      const v = meta[k];
      if (v === undefined || v === null || v === "") { out[k] = null; continue; }
      if (typeof v !== "string") throw new Error(`BAD_BINDING:${k}`);
      out[k] = v.slice(0, 200);
    }
    return out;
  }

  _validateBindings(binding, { requireAll = this.requireBindings } = {}) {
    const keys = ["sessionId", "workspaceId", "requesterId", "policyVersion"];
    if (requireAll) {
      for (const k of keys) if (!binding[k]) return { ok: false, error: `MISSING_BINDING:${k}` };
    }
    if (this.currentPolicyVersion && binding.policyVersion && binding.policyVersion !== this.currentPolicyVersion) {
      return { ok: false, error: "STALE_POLICY_VERSION" };
    }
    return { ok: true };
  }

  createRequest({ actionId, params, reason = "", sessionId, workspaceId, requesterId, policyVersion }) {
    const token = this._acquireLock();
    try {
      const v = this.validate(actionId, params);
      const binding = this._normalizeBinding({ sessionId, workspaceId, requesterId, policyVersion });
      const bCheck = this._validateBindings(binding);
      const requestId = `req_${crypto.randomUUID()}`;
      const createdAt = this.now();
      const expiresAt = createdAt + this.ttlMs;
      const base = { actionId, params, reason: String(reason).slice(0, 200), ...binding };
      const fp = fingerprint(base);
      const ok = v.ok && bCheck.ok;
      const record = {
        requestId, actionId, params: structuredClone(params), reason: String(reason).slice(0, 200),
        ...binding, fingerprint: fp, createdAt, expiresAt,
        status: ok ? "PENDING" : "REJECTED",
        decision: ok ? null : "REJECT",
        error: ok ? null : (v.ok ? bCheck.error : v.error),
        used: false, auditError: null, challengeId: null,
      };
      this.requests.set(requestId, record);
      if (this.stateFile) { try { this._persistSync(); } catch (e) { record.auditError = String(e?.message||e); } }
      return { ...record, params: redact(record.params) };
    } finally { this._releaseLock(token); }
  }

  getRequest(requestId) {
    const r = this.requests.get(requestId);
    if (!r) return null;
    return { ...r, params: redact(r.params) };
  }

  issueChallenge(requestId) {
    const token = this._acquireLock();
    try {
      const r = this.requests.get(requestId);
      if (!r) return { ok: false, error: "NOT_FOUND" };
      this._expireIfNeeded(r);
      if (r.status !== "PENDING") return { ok: false, error: r.status };
      const challengeId = `chal_${crypto.randomUUID()}`;
      const nonce = crypto.randomBytes(16).toString("hex");
      const issuedAt = this.now();
      const expiresAt = issuedAt + Math.min(this.ttlMs, 60_000);
      const payload = { challengeId, nonce, requestId: r.requestId, fingerprint: r.fingerprint, sessionId: r.sessionId, workspaceId: r.workspaceId, requesterId: r.requesterId, policyVersion: r.policyVersion, expiresAt };
      const sig = this.approvalSecret ? hmac(this.approvalSecret, payload) : null;
      const challenge = { ...payload, used: false, sig };
      this.challenges.set(challengeId, challenge);
      r.challengeId = challengeId;
      if (this.stateFile) { try { this._persistSync(); } catch {} }
      return { ok: true, challenge: { ...challenge, authenticity: "MOCK_ONLY_NOT_INDEPENDENT" } };
    } finally { this._releaseLock(token); }
  }

  _expireIfNeeded(r) {
    if (r && r.status === "PENDING" && this.now() > r.expiresAt) {
      r.status = "EXPIRED"; r.decision = "REJECT"; r.error = "EXPIRED";
    }
    return r;
  }

  async _safeAudit(record) {
    try {
      await appendAudit(this.logDir, {
        timestamp: new Date(this.now()).toISOString(),
        requestId: record.requestId, actionId: record.actionId || null, fingerprint: record.fingerprint || null,
        decision: record.decision || null, executionStatus: record.executionStatus || record.status || null,
        status: record.status || null, error: record.error || null, auditError: record.auditError || null,
        sessionId: record.sessionId || null, workspaceId: record.workspaceId || null,
        requesterId: record.requesterId || null, policyVersion: record.policyVersion || null,
        challengeId: record.challengeId || null,
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  }

  _checkProof(r, proof) {
    if (!proof) return { ok: false, error: "MISSING_PROOF" };
    if (!this.approvalSecret) return { ok: false, error: "APPROVAL_SECRET_NOT_CONFIGURED" };
    const c = this.challenges.get(proof.challengeId);
    if (!c) return { ok: false, error: "UNKNOWN_CHALLENGE" };
    if (c.used) return { ok: false, error: "NONCE_REUSED" };
    if (this.now() > c.expiresAt) return { ok: false, error: "CHALLENGE_EXPIRED" };
    if (c.requestId !== r.requestId) return { ok: false, error: "WRONG_REQUEST" };
    if (c.fingerprint !== r.fingerprint) return { ok: false, error: "FINGERPRINT_MISMATCH" };
    for (const k of ["sessionId","workspaceId","requesterId","policyVersion"]) {
      if (c[k] !== r[k]) return { ok: false, error: `BINDING_MISMATCH:${k}` };
    }
    const expected = { challengeId: c.challengeId, nonce: c.nonce, requestId: c.requestId, fingerprint: c.fingerprint, sessionId: c.sessionId, workspaceId: c.workspaceId, requesterId: c.requesterId, policyVersion: c.policyVersion, expiresAt: c.expiresAt };
    const sig = hmac(this.approvalSecret, expected);
    if (!proof.sig || proof.sig !== sig) return { ok: false, error: "INVALID_PROOF_SIG" };
    if (proof.nonce !== c.nonce) return { ok: false, error: "INVALID_NONCE" };
    c.used = true;
    return { ok: true };
  }

  async decideWithProof(args) { return this._withLock(() => this._decideWithProofUnlocked(args)); }
  async _decideWithProofUnlocked({ requestId, decision, fingerprint: fp, proof, sessionId, workspaceId, requesterId, policyVersion }) {
    const r = this.requests.get(requestId);
    if (!r) return { requestId, decision: "REJECT", status: "NOT_FOUND", error: "NOT_FOUND", authenticity: "MOCK_PROOF_ONLY" };
    this._expireIfNeeded(r);
    if (r.used || r.inFlight) return this._finalize(r, { decision: "REJECT", status: "REPLAYED", error: "ALREADY_USED_OR_IN_FLIGHT", authenticity: "MOCK_PROOF_ONLY" });
    if (r.status !== "PENDING") return this._finalize(r, { decision: "REJECT", status: r.status, error: r.error || "INVALID_STATE", authenticity: "MOCK_PROOF_ONLY" });
    if (fp !== r.fingerprint) return this._finalize(r, { decision: "REJECT", status: "FINGERPRINT_MISMATCH", error: "FINGERPRINT_MISMATCH", authenticity: "MOCK_PROOF_ONLY" });
    r.inFlight = true;

    const supplied = this._normalizeBinding({ sessionId, workspaceId, requesterId, policyVersion });
    for (const k of Object.keys(supplied)) {
      if (r[k] && supplied[k] && r[k] !== supplied[k]) return this._finalize(r, { decision: "REJECT", status: "BINDING_MISMATCH", error: `BINDING_MISMATCH:${k}`, authenticity: "MOCK_PROOF_ONLY" });
    }
    if (this.currentPolicyVersion && r.policyVersion && r.policyVersion !== this.currentPolicyVersion) {
      return this._finalize(r, { decision: "REJECT", status: "STALE_POLICY_VERSION", error: "STALE_POLICY_VERSION", authenticity: "MOCK_PROOF_ONLY" });
    }

    if (decision === "REJECT") {
      r.used = true; r.decision = "REJECT"; r.status = "REJECTED";
      return this._finalize(r, { decision: "REJECT", status: "REJECTED", execution: null, authenticity: "MOCK_PROOF_ONLY" });
    }
    if (decision !== "APPROVE") return this._finalize(r, { decision: "REJECT", status: "INVALID_DECISION", error: "INVALID_DECISION", authenticity: "MOCK_PROOF_ONLY" });
    // WS113-A: mock execution is never allowed for controlled-dispatch actions.
    if (isControlledDispatchAction(r.actionId, this._action(r.actionId))) {
      r.used = true; r.decision = "REJECT"; r.status = "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH"; r.error = "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH";
      return this._finalize(r, { decision: "REJECT", status: "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH", error: "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH", authenticity: "MOCK_PROOF_ONLY" });
    }

    const pCheck = this._checkProof(r, proof);
    if (!pCheck.ok) {
      r.used = true; r.decision = "REJECT"; r.status = "PROOF_REJECTED"; r.error = pCheck.error;
      return this._finalize(r, { decision: "REJECT", status: "PROOF_REJECTED", error: pCheck.error, authenticity: "MOCK_PROOF_ONLY" });
    }

    r.used = true; r.decision = "APPROVE"; r.status = "APPROVED_PENDING_AUDIT";
    const walBegin = await this._walAppend({ kind: "BEGIN", requestId: r.requestId, fingerprint: r.fingerprint, actionId: r.actionId });
    if (!walBegin.ok) {
      r.status = "ERROR_WAL_FAIL"; r.error = "WAL_WRITE_FAILED"; r.auditError = walBegin.error;
      if (this.stateFile) this._persistSync();
      await this._safeAudit({ ...r, executionStatus: "ERROR_WAL_FAIL" });
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_WAL_FAIL", error: "WAL_WRITE_FAILED", auditError: r.auditError, authenticity: "MOCK_PROOF_ONLY", execution: null };
    }
    const preAudit = await this._safeAudit({ ...r, executionStatus: "APPROVED_PENDING_AUDIT" });
    if (!preAudit.ok) {
      await this._walAppend({ kind: "ABORT", requestId: r.requestId, reason: "AUDIT_WRITE_FAILED" });
      r.status = "ERROR_AUDIT_FAIL"; r.error = "AUDIT_WRITE_FAILED"; r.auditError = preAudit.error;
      if (this.stateFile) this._persistSync();
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_AUDIT_FAIL", error: "AUDIT_WRITE_FAILED", auditError: preAudit.error, authenticity: "MOCK_PROOF_ONLY", execution: null };
    }
    let execution;
    try {
      execution = await executeMock(r.actionId, redact(r.params));
    } catch (e) {
      await this._walAppend({ kind: "ABORT", requestId: r.requestId, reason: "EXECUTION_FAILED" });
      r.status = "ERROR_EXECUTION_FAIL"; r.error = String(e?.message || e);
      if (this.stateFile) this._persistSync();
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_EXECUTION_FAIL", error: r.error, authenticity: "MOCK_PROOF_ONLY", execution: null };
    }
    const walCommit = await this._walAppend({ kind: "COMMIT", requestId: r.requestId, executionStatus: "EXECUTED_MOCK" });
    if (!walCommit.ok) {
      r.status = "ERROR_WAL_FAIL"; r.error = "WAL_WRITE_FAILED"; r.auditError = walCommit.error;
      if (this.stateFile) this._persistSync();
      await this._safeAudit({ ...r, executionStatus: "ERROR_WAL_FAIL" });
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_WAL_FAIL", error: "WAL_WRITE_FAILED", auditError: r.auditError, authenticity: "MOCK_PROOF_ONLY", execution: null };
    }
    r.status = "EXECUTED_MOCK"; r.error = null;
    const postAudit = await this._safeAudit({ ...r, executionStatus: "EXECUTED_MOCK" });
    if (!postAudit.ok) { r.auditError = postAudit.error; r.status = "EXECUTED_MOCK_AUDIT_FAIL"; r.error = "POST_AUDIT_WRITE_FAILED"; }
    await this._walAppend({ kind: "APPLY", requestId: r.requestId, status: r.status });
    if (this.stateFile) this._persistSync();
    return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "APPROVE", status: r.status, error: r.error, auditError: r.auditError, authenticity: "MOCK_PROOF_ONLY", execution };
  }

  async decide(args) { return this._withLock(() => this._decideUnlocked(args)); }
  async _decideUnlocked({ requestId, decision, fingerprint: fp, sessionId, workspaceId, requesterId, policyVersion }) {
    const r = this.requests.get(requestId);
    if (!r) return { requestId, decision: "REJECT", status: "NOT_FOUND", error: "NOT_FOUND", authenticity: "UNVERIFIED" };
    this._expireIfNeeded(r);
    if (r.used || r.inFlight) return this._finalize(r, { decision: "REJECT", status: "REPLAYED", error: "ALREADY_USED_OR_IN_FLIGHT" });
    if (r.status === "EXPIRED") return this._finalize(r, { decision: "REJECT", status: "EXPIRED", error: "EXPIRED" });
    if (r.status !== "PENDING") return this._finalize(r, { decision: "REJECT", status: r.status, error: r.error || "INVALID_STATE" });
    if (fp !== r.fingerprint) return this._finalize(r, { decision: "REJECT", status: "FINGERPRINT_MISMATCH", error: "FINGERPRINT_MISMATCH" });
    r.inFlight = true;

    const supplied = this._normalizeBinding({ sessionId, workspaceId, requesterId, policyVersion });
    for (const k of Object.keys(supplied)) {
      if (r[k] && supplied[k] && r[k] !== supplied[k]) return this._finalize(r, { decision: "REJECT", status: "BINDING_MISMATCH", error: `BINDING_MISMATCH:${k}` });
    }
    const bCheck = this._validateBindings(r, { requireAll: this.requireBindings });
    if (this.requireBindings && !bCheck.ok) return this._finalize(r, { decision: "REJECT", status: "MISSING_BINDING", error: bCheck.error });
    if (this.currentPolicyVersion && r.policyVersion && r.policyVersion !== this.currentPolicyVersion) return this._finalize(r, { decision: "REJECT", status: "STALE_POLICY_VERSION", error: "STALE_POLICY_VERSION" });

    if (decision === "REJECT") { r.used = true; r.decision = "REJECT"; r.status = "REJECTED"; return this._finalize(r, { decision: "REJECT", status: "REJECTED", execution: null }); }
    if (decision !== "APPROVE") return this._finalize(r, { decision: "REJECT", status: "INVALID_DECISION", error: "INVALID_DECISION" });
    // WS113-A: mock execution is never allowed for controlled-dispatch actions.
    if (isControlledDispatchAction(r.actionId, this._action(r.actionId))) {
      r.used = true; r.decision = "REJECT"; r.status = "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH"; r.error = "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH";
      return this._finalize(r, { decision: "REJECT", status: "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH", error: "MOCK_EXECUTION_FORBIDDEN_FOR_DISPATCH" });
    }

    r.used = true; r.decision = "APPROVE"; r.status = "APPROVED_PENDING_AUDIT";
    const walBegin = await this._walAppend({ kind: "BEGIN", requestId: r.requestId, fingerprint: r.fingerprint, actionId: r.actionId });
    if (!walBegin.ok) {
      r.status = "ERROR_WAL_FAIL"; r.error = "WAL_WRITE_FAILED"; r.auditError = walBegin.error;
      if (this.stateFile) this._persistSync();
      await this._safeAudit({ ...r, executionStatus: "ERROR_WAL_FAIL" });
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_WAL_FAIL", error: "WAL_WRITE_FAILED", auditError: r.auditError, authenticity: "UNVERIFIED", execution: null };
    }
    const preAudit = await this._safeAudit({ ...r, executionStatus: "APPROVED_PENDING_AUDIT" });
    if (!preAudit.ok) {
      await this._walAppend({ kind: "ABORT", requestId: r.requestId, reason: "AUDIT_WRITE_FAILED" });
      r.status = "ERROR_AUDIT_FAIL"; r.error = "AUDIT_WRITE_FAILED"; r.auditError = preAudit.error;
      if (this.stateFile) this._persistSync();
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_AUDIT_FAIL", error: "AUDIT_WRITE_FAILED", auditError: preAudit.error, authenticity: "UNVERIFIED", execution: null };
    }
    let execution;
    try {
      execution = await executeMock(r.actionId, redact(r.params));
    } catch (e) {
      await this._walAppend({ kind: "ABORT", requestId: r.requestId, reason: "EXECUTION_FAILED" });
      r.status = "ERROR_EXECUTION_FAIL"; r.error = String(e?.message || e);
      if (this.stateFile) this._persistSync();
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_EXECUTION_FAIL", error: r.error, authenticity: "UNVERIFIED", execution: null };
    }
    const walCommit = await this._walAppend({ kind: "COMMIT", requestId: r.requestId, executionStatus: "EXECUTED_MOCK" });
    if (!walCommit.ok) {
      r.status = "ERROR_WAL_FAIL"; r.error = "WAL_WRITE_FAILED"; r.auditError = walCommit.error;
      if (this.stateFile) this._persistSync();
      await this._safeAudit({ ...r, executionStatus: "ERROR_WAL_FAIL" });
      return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "REJECT", status: "ERROR_WAL_FAIL", error: "WAL_WRITE_FAILED", auditError: r.auditError, authenticity: "UNVERIFIED", execution: null };
    }
    r.status = "EXECUTED_MOCK"; r.error = null;
    const postAudit = await this._safeAudit({ ...r, executionStatus: "EXECUTED_MOCK" });
    if (!postAudit.ok) { r.auditError = postAudit.error; r.status = "EXECUTED_MOCK_AUDIT_FAIL"; r.error = "POST_AUDIT_WRITE_FAILED"; }
    await this._walAppend({ kind: "APPLY", requestId: r.requestId, status: r.status });
    if (this.stateFile) this._persistSync();
    return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision: "APPROVE", status: r.status, error: r.error, auditError: r.auditError, authenticity: "UNVERIFIED", execution };
  }

  async registerTrustedHandoff(record = {}) {
    return this._withLock(() => this._registerTrustedHandoffUnlocked(record));
  }

  _validateHandoffBindingFields(obj, { requireHandoffId = false } = {}) {
    if (!isPlainObject(obj)) return { ok: false, reason: 'HANDOFF_INVALID' };
    const forbidden = ['VERIFIED','ALLOW','approved','decision','status','verified','assertion','clientDataJSON','authenticatorData','signature'];
    for (const f of forbidden) if (f in obj) return { ok: false, reason: 'CALLER_SUPPLIED_DECISION_FORBIDDEN', field: f };
    const req = ['requestId','actionId','paramsFingerprint','workspaceId','sessionId','requesterId','policyVersion','issuedAt','expiresAt','challengeId','requestFingerprint'];
    for (const k of req) { if (typeof obj[k] !== 'string' || !obj[k]) return { ok: false, reason: 'HANDOFF_BINDING_MISSING', field: k }; }
    if (requireHandoffId && (typeof obj.handoffId !== 'string' || !obj.handoffId)) return { ok: false, reason: 'HANDOFF_ID_INVALID' };
    if (Number.isNaN(Date.parse(obj.issuedAt)) || Number.isNaN(Date.parse(obj.expiresAt))) return { ok: false, reason: 'HANDOFF_EXPIRY_INVALID' };
    if (Date.parse(obj.expiresAt) <= Date.parse(obj.issuedAt)) return { ok: false, reason: 'HANDOFF_EXPIRY_INVALID' };
    return { ok: true };
  }

  async _registerTrustedHandoffUnlocked(record = {}) {
    const v = this._validateHandoffBindingFields(record, { requireHandoffId: false });
    if (!v.ok) {
      return { ok: false, decision: 'DENY', reason: v.reason, status: 'DENIED_HANDOFF_INVALID' };
    }
    const handoffId = typeof record.handoffId === 'string' && record.handoffId ? record.handoffId.slice(0, 200) : `hof_${crypto.randomUUID()}`;
    if (this.handoffs.has(handoffId)) {
      return { ok: false, decision: 'DENY', reason: 'HANDOFF_ALREADY_EXISTS', status: 'DENIED_HANDOFF_REPLAY' };
    }
    if (this.now() >= Date.parse(record.expiresAt)) {
      return { ok: false, decision: 'DENY', reason: 'HANDOFF_EXPIRED', status: 'DENIED_HANDOFF_EXPIRED' };
    }
    const stored = {
      schema: 'cai-webauthn-handoff-v1',
      handoffId,
      requestId: record.requestId,
      actionId: record.actionId,
      paramsFingerprint: record.paramsFingerprint,
      workspaceId: record.workspaceId,
      sessionId: record.sessionId,
      requesterId: record.requesterId,
      policyVersion: record.policyVersion,
      issuedAt: record.issuedAt,
      expiresAt: record.expiresAt,
      challengeId: record.challengeId,
      requestFingerprint: record.requestFingerprint,
      source: isPlainObject(record.source) ? { sessionSid: record.source.sessionSid || null, verifiedBy: record.source.verifiedBy || 'c2-1-adapter' } : { sessionSid: null, verifiedBy: 'c2-1-adapter' },
      credential_id: record.credential_id || null,
      owner_ref: record.owner_ref || null,
      consumed: false,
      consumedAt: null,
      createdAt: new Date(this.now()).toISOString(),
    };
    // Persist before audit/success so a crash doesn't create phantom-consumable state from audit alone.
    this.handoffs.set(handoffId, stored);
    if (this.stateFile) { try { this._persistSync(); } catch (e) { this.handoffs.delete(handoffId); return { ok: false, decision: 'DENY', reason: 'HANDOFF_PERSIST_FAILED', status: 'DENIED_HANDOFF_PERSIST' }; } }
    const audit = await this._safeAudit({ requestId: stored.requestId, actionId: stored.actionId, fingerprint: stored.requestFingerprint, decision: 'DENY', status: 'AUTH_HANDOFF_REGISTERED', executionStatus: 'AUTH_HANDOFF_REGISTERED', sessionId: stored.sessionId, workspaceId: stored.workspaceId, requesterId: stored.requesterId, policyVersion: stored.policyVersion, challengeId: stored.challengeId, auditError: null });
    const dispatchAudit = await this._recordDispatchAudit(stored, 'AUTH_HANDOFF_REGISTERED');
    if (!audit.ok || !dispatchAudit.ok) {
      // Audit failure must never produce a consumable successful handoff.
      this.handoffs.delete(handoffId);
      if (this.stateFile) { try { this._persistSync(); } catch {} }
      return { ok: false, decision: 'DENY', reason: 'AUDIT_INTEGRITY_FAIL_CLOSED', status: 'AUDIT_INTEGRITY_FAIL_CLOSED', auditIntegrityOk: false, auditIntegrityError: dispatchAudit.reason || dispatchAudit.error || audit.error || 'AUDIT_FAILED' };
    }
    return { ok: true, decision: 'DENY', reason: 'HANDOFF_REGISTERED_NOT_ACTIVATED', status: 'HANDOFF_REGISTERED', handoffId, requestId: stored.requestId, requestFingerprint: stored.requestFingerprint, auditIntegrityOk: true, execution: null };
  }

  async consumeTrustedHandoff(input = {}) {
    return this._withLock(() => this._consumeTrustedHandoffUnlocked(input));
  }

  async _consumeTrustedHandoffUnlocked(input = {}) {
    if (!isPlainObject(input)) return { decision: 'DENY', reason: 'HANDOFF_INVALID', status: 'DENIED_HANDOFF_INVALID', execution: null };
    const forbidden = ['VERIFIED','ALLOW','approved','decision','status','verified','assertion','clientDataJSON','authenticatorData','signature'];
    for (const f of forbidden) if (f in input) return { decision: 'DENY', reason: 'CALLER_SUPPLIED_DECISION_FORBIDDEN', status: 'DENIED_HANDOFF_INVALID', execution: null };
    const handoffId = typeof input.handoffId === 'string' ? input.handoffId : '';
    if (!handoffId) return { decision: 'DENY', reason: 'HANDOFF_ID_INVALID', status: 'DENIED_HANDOFF_INVALID', execution: null };
    const rec = this.handoffs.get(handoffId);
    if (!rec) return { decision: 'DENY', reason: 'HANDOFF_UNKNOWN', status: 'DENIED_HANDOFF_UNKNOWN', execution: null };

    const v = this._validateHandoffBindingFields(input, { requireHandoffId: true });
    if (!v.ok) return { decision: 'DENY', reason: v.reason, status: 'DENIED_HANDOFF_INVALID', execution: null };

    // Full binding equality check
    const fields = ['requestId','actionId','paramsFingerprint','workspaceId','sessionId','requesterId','policyVersion','issuedAt','expiresAt','challengeId','requestFingerprint'];
    for (const f of fields) {
      if (rec[f] !== input[f]) return { decision: 'DENY', reason: 'REQUEST_BINDING_MISMATCH', status: 'DENIED_BINDING_MISMATCH', field: f, execution: null };
    }

    if (this.now() >= Date.parse(rec.expiresAt)) return { decision: 'DENY', reason: 'HANDOFF_EXPIRED', status: 'DENIED_HANDOFF_EXPIRED', execution: null };
    if (rec.consumed) return { decision: 'DENY', reason: 'HANDOFF_REPLAYED', status: 'DENIED_HANDOFF_REPLAY', execution: null };

    // Atomic consume: mark consumed + persist before success.
    rec.consumed = true;
    rec.consumedAt = new Date(this.now()).toISOString();
    rec.consumedByRequestId = input.requestId;
    if (this.stateFile) {
      try { this._persistSync(); }
      catch (e) { return { decision: 'DENY', reason: 'HANDOFF_PERSIST_FAILED', status: 'DENIED_HANDOFF_PERSIST', execution: null }; }
    }

    const audit = await this._safeAudit({ requestId: rec.requestId, actionId: rec.actionId, fingerprint: rec.requestFingerprint, decision: 'DENY', status: 'AUTH_HANDOFF_CONSUMED_VERIFIED_NOT_ACTIVATED', executionStatus: 'AUTH_HANDOFF_CONSUMED_VERIFIED_NOT_ACTIVATED', sessionId: rec.sessionId, workspaceId: rec.workspaceId, requesterId: rec.requesterId, policyVersion: rec.policyVersion, challengeId: rec.challengeId, auditError: null });
    const dispatchAudit = await this._recordDispatchAudit(rec, 'AUTH_HANDOFF_CONSUMED_VERIFIED_NOT_ACTIVATED');
    if (!audit.ok || !dispatchAudit.ok) {
      // Handoff already consumed (fail-closed) but audit failed; never report success.
      return { decision: 'DENY', reason: 'AUDIT_INTEGRITY_FAIL_CLOSED', status: 'AUDIT_INTEGRITY_FAIL_CLOSED', auditIntegrityOk: false, auditIntegrityError: dispatchAudit.reason || dispatchAudit.error || audit.error || 'AUDIT_FAILED', execution: null };
    }

    return { decision: 'DENY', reason: 'VERIFIED_NOT_ACTIVATED', status: 'VERIFIED_NOT_ACTIVATED', handoffId, requestId: rec.requestId, requestFingerprint: rec.requestFingerprint, auditIntegrityOk: true, authenticity: 'TRUSTED_HANDOFF_VERIFIED_NOT_ACTIVATED', execution: null };
  }

  async authorizeWebAuthnProof(request = {}) {
    return this._withLock(() => this._authorizeWebAuthnProofUnlocked(request));
  }

  async _authorizeWebAuthnProofUnlocked(request = {}) {
    const actionId = typeof request.actionId === "string" ? request.actionId : "";
    const params = isPlainObject(request.params) ? structuredClone(request.params) : request.params;
    const requestId = typeof request.requestId === "string" && request.requestId ? request.requestId.slice(0, 200) : `req_${crypto.randomUUID()}`;
    const reason = typeof request.reason === "string" ? request.reason.slice(0, 200) : "";
    const challenge = isPlainObject(request.challenge) ? request.challenge : null;
    const assertion = isPlainObject(request.assertion) ? request.assertion : null;

    // Never trust caller-supplied decision fields.
    for (const f of ["VERIFIED","ALLOW","approved","decision","status","verified"]) {
      if (f in request || (challenge && f in challenge) || (assertion && f in assertion)) {
        return this._dispatchDeny({ requestId, actionId, reason, error: "CALLER_SUPPLIED_DECISION_FORBIDDEN", status: "INVALID_REQUEST" });
      }
    }

    let binding;
    try { binding = this._normalizeBinding(request); }
    catch (e) { return this._dispatchDeny({ requestId, actionId, reason, error: String(e?.message || e), status: "INVALID_BINDING" }); }

    const v = this.validate(actionId, isPlainObject(params) ? params : {});
    const bCheck = this._validateBindings(binding);
    const fp = (() => { try { return fingerprint({ actionId, params: isPlainObject(params) ? params : null, reason, ...binding }); } catch { return null; } })();
    const base = { requestId, actionId, params: isPlainObject(params) ? params : null, reason, ...binding, fingerprint: fp, createdAt: this.now() };

    // BROKER2 (CAI-GRANT-P2-WS44-BROKER2): WAL BEGIN once the audit base exists.
    // walFile=null => _walAppend is a no-op ({ok:true, skipped:true}) and this path
    // is byte-for-byte behaviourally identical to pre-extension.
    const walBegin = await this._walAppend({ kind: "BEGIN", requestId, fingerprint: fp, actionId });
    const walOkInit = walBegin.ok !== false;

    if (!v.ok) return this._dispatchDeny({ ...base, error: v.error, status: "INVALID_REQUEST", walStarted: true, walOk: walOkInit });
    if (!bCheck.ok) return this._dispatchDeny({ ...base, error: bCheck.error, status: "BINDING_REJECTED", walStarted: true, walOk: walOkInit });
    if (!challenge || !assertion) return this._dispatchDeny({ ...base, error: "PROOF_MISSING", status: "PROOF_MISSING", walStarted: true, walOk: walOkInit });
    if (!this.webAuthnAdapter || typeof this.webAuthnAdapter.verifySessionAssertion !== "function") {
      return this._dispatchDeny({ ...base, error: "WEBAUTHN_ADAPTER_NOT_CONFIGURED", status: "WEBAUTHN_ADAPTER_NOT_CONFIGURED", walStarted: true, walOk: walOkInit });
    }

    const existing = this.requests.get(requestId);
    if (existing && (existing.used || existing.inFlight)) {
      return this._dispatchDeny({ ...base, error: "ALREADY_USED_OR_IN_FLIGHT", status: "REPLAYED", walStarted: true, walOk: walOkInit });
    }

    // Binding is validated by broker (action+params+binding) and by trusted adapter (challenge-bound request snapshot).

    // Mark in-flight/used before verification to enforce one-time consumption.
    const record = {
      ...base,
      expiresAt: this.now() + this.ttlMs,
      status: "PENDING_WEBAUTHN_VERIFICATION",
      decision: "DENY",
      error: null,
      used: true,
      inFlight: false,
      auditError: null,
      challengeId: challenge.challengeId || null,
      dispatch: true,
      dispatchKind: typeof request.kind === "string" ? request.kind.slice(0, 64) : null,
      executionClass: v.action?.executionClass || null,
      webauthn: { proofConsumed: true },
    };
    this.requests.set(requestId, record);
    if (this.stateFile) { try { this._persistSync(); } catch (e) { record.auditError = String(e?.message || e); } }

    const requestSnapshot = {
      requestId,
      actionId,
      paramsFingerprint: typeof request.paramsFingerprint === "string" ? request.paramsFingerprint : fp,
      workspaceId: binding.workspaceId,
      sessionId: binding.sessionId,
      requesterId: binding.requesterId,
      policyVersion: binding.policyVersion,
      issuedAt: new Date(base.createdAt).toISOString(),
      expiresAt: new Date(record.expiresAt).toISOString(),
    };

    let vres;
    try {
      vres = await this.webAuthnAdapter.verifySessionAssertion({ request: requestSnapshot, challenge, assertion });
    } catch (e) {
      record.status = "DENIED_VERIFIER_ERROR";
      record.error = "VERIFIER_ERROR";
      const audit = await this._safeAudit({ ...record, executionStatus: record.status });
      const dispatchAudit = await this._recordDispatchAudit(record, record.status);
      if (!dispatchAudit.ok) record.auditError = (record.auditError ? record.auditError + ";" : "") + (dispatchAudit.reason || dispatchAudit.error || "DISPATCH_AUDIT_FAILED");
      // BROKER2: terminal WAL ABORT; WAL failure lowers integrity only (decision/status unchanged).
      const walAbort = await this._walAppend({ kind: "ABORT", requestId, reason: record.error });
      const walErr = (!walOkInit || !walAbort.ok) ? (!walOkInit ? "WAL_BEGIN_FAILED" : (walAbort.error || walAbort.reason || "WAL_APPEND_FAILED")) : null;
      const integrityOk = dispatchAudit.ok && !walErr;
      const integrityErr = integrityOk ? null : (!dispatchAudit.ok ? (dispatchAudit.reason || dispatchAudit.error || "DISPATCH_AUDIT_FAILED") : walErr);
      if (walErr) record.auditError = (record.auditError ? record.auditError + ";" : "") + walErr;
      if (this.stateFile) { try { this._persistSync(); } catch {} }
      return { decision: "DENY", reason: "VERIFIER_ERROR", requestId, auditRef: requestId, actionId, fingerprint: fp, status: record.status, authenticity: "WEBAUTHN", execution: null, auditIntegrityOk: integrityOk, auditIntegrityError: integrityErr };
    }

    if (!vres || vres.verified !== true) {
      record.status = "DENIED_WEBAUTHN_PROOF_INVALID";
      record.error = vres?.reason || "WEBAUTHN_PROOF_INVALID";
      const audit = await this._safeAudit({ ...record, executionStatus: record.status });
      if (!audit.ok) record.auditError = audit.error;
      const dispatchAudit = await this._recordDispatchAudit(record, record.status);
      if (!dispatchAudit.ok) record.auditError = (record.auditError ? record.auditError + ";" : "") + (dispatchAudit.reason || dispatchAudit.error || "DISPATCH_AUDIT_FAILED");
      // BROKER2: terminal WAL ABORT; WAL failure lowers integrity only (decision/status unchanged).
      const walAbort = await this._walAppend({ kind: "ABORT", requestId, reason: record.error });
      const walErr = (!walOkInit || !walAbort.ok) ? (!walOkInit ? "WAL_BEGIN_FAILED" : (walAbort.error || walAbort.reason || "WAL_APPEND_FAILED")) : null;
      const integrityOk = dispatchAudit.ok && !walErr;
      const integrityErr = integrityOk ? null : (!dispatchAudit.ok ? (dispatchAudit.reason || dispatchAudit.error || "DISPATCH_AUDIT_FAILED") : walErr);
      if (walErr) record.auditError = (record.auditError ? record.auditError + ";" : "") + walErr;
      if (this.stateFile) { try { this._persistSync(); } catch {} }
      return { decision: "DENY", reason: record.error, requestId, auditRef: requestId, actionId, fingerprint: fp, status: record.status, authenticity: "WEBAUTHN", execution: null, auditIntegrityOk: integrityOk, auditIntegrityError: integrityErr };
    }

    // Valid proof was independently verified and consumed, but activation/dispatch remains blocked.
    record.status = "VERIFIED_NOT_ACTIVATED";
    record.error = "VERIFIED_NOT_ACTIVATED";
    record.webauthn = { proofConsumed: true, credential_id: vres.credential_id || null, owner_ref: vres.owner_ref || null };
    const audit = await this._safeAudit({ ...record, executionStatus: record.status });
    if (!audit.ok) record.auditError = audit.error;
    const dispatchAudit = await this._recordDispatchAudit(record, record.status);
    if (!dispatchAudit.ok) record.auditError = (record.auditError ? record.auditError + ";" : "") + (dispatchAudit.reason || dispatchAudit.error || "DISPATCH_AUDIT_FAILED");
    // BROKER2: verified-present terminal also appends ABORT (no COMMIT/APPLY; nothing is activated).
    // A WAL failure here is treated exactly like a dispatch-audit failure: a single integrity
    // semantics for this function => AUDIT_INTEGRITY_FAIL_CLOSED.
    const walAbort = await this._walAppend({ kind: "ABORT", requestId, reason: "VERIFIED_NOT_ACTIVATED" });
    const walErr = (!walOkInit || !walAbort.ok) ? (!walOkInit ? "WAL_BEGIN_FAILED" : (walAbort.error || walAbort.reason || "WAL_APPEND_FAILED")) : null;
    if (walErr) record.auditError = (record.auditError ? record.auditError + ";" : "") + walErr;
    if (this.stateFile) { try { this._persistSync(); } catch {} }
    if (!dispatchAudit.ok || walErr) {
      return { decision: "DENY", reason: "AUDIT_INTEGRITY_FAIL_CLOSED", requestId, auditRef: requestId, actionId, fingerprint: fp, status: "AUDIT_INTEGRITY_FAIL_CLOSED", authenticity: "WEBAUTHN_VERIFIED_NOT_ACTIVATED", execution: null, auditIntegrityOk: false, auditIntegrityError: dispatchAudit.ok ? walErr : (dispatchAudit.reason || dispatchAudit.error || "DISPATCH_AUDIT_FAILED") };
    }
    return { decision: "DENY", reason: "VERIFIED_NOT_ACTIVATED", requestId, auditRef: requestId, actionId, fingerprint: fp, status: "VERIFIED_NOT_ACTIVATED", authenticity: "WEBAUTHN_VERIFIED_NOT_ACTIVATED", execution: null, auditIntegrityOk: true, auditIntegrityError: null };
  }

  /**
   * G-F5 / D-1: dispatch authorization gate.
   *
   * Validates the dispatch request against the same allowlist + binding/policy
   * checks used for normal approvals, then STOPS. It never executes the action,
   * never calls executeMock, and never self-grants.
   *
   * Until an authenticated Owner proof exists (WebAuthn, future phase), the only
   * honest decision is DENY. This keeps the single authorization boundary
   * fail-closed while making the broker the decision point.
   */
  async authorizeDispatch(request = {}) {
    return this._withLock(() => this._authorizeDispatchUnlocked(request));
  }

  // Verification-only (CAI-WORK-440, D=B): verifies a signed Owner grant envelope
  // against a Trust Root and the D2 policy (24h max validity; A1 workspace binding).
  // Always returns DENY: never allows dispatch, never executes, never consumes a
  // nonce, never writes state. Nonce consumption/ALLOW activation are deferred (D4).
  async verifySignedGrant(input = {}) {
    const deny = (reason, extra = {}) => ({
      ok: false, verified: false, decision: "DENY", status: "GRANT_VERIFICATION_DENIED",
      reason, execution_valid: false, execution: null, ...extra,
    });
    return this._withLock(async () => {
      if (!isPlainObject(input)) return deny("GRANT_INPUT_INVALID");
      const { grantBytes, trustRootBytes, expectedWorkspace, actionId = null, nowMs = null, expectedFingerprint = null, expectedManifest = null, expectedDependencyHashes = null } = input;
      const isBytes = (v) => Buffer.isBuffer(v) || v instanceof Uint8Array || typeof v === "string";
      if (!isBytes(grantBytes) || !isBytes(trustRootBytes)) return deny("GRANT_INPUT_INVALID");
      if (typeof expectedWorkspace !== "string" || !expectedWorkspace) return deny("GRANT_WORKSPACE_REQUIRED");
      const now = nowMs === null || nowMs === undefined ? this.now() : nowMs;
      if (!Number.isFinite(now) || !Number.isInteger(now)) return deny("GRANT_NOW_INVALID");

      const tr = parseAndVerifyTrustRoot(trustRootBytes, { nowMs: now, expectedFingerprint: expectedFingerprint || undefined });
      if (!tr || tr.status !== "TRUST_ROOT_VALID") {
        return deny("TRUST_ROOT_NOT_VALID", { trust_status: tr?.status || null, trust_reason: tr?.reason || null });
      }

      const gv = parseAndVerifyGrantEnvelope(grantBytes, {
        trustRoot: tr, nowMs: now,
        ...(expectedManifest ? { expectedManifest } : {}),
        ...(expectedDependencyHashes ? { expectedDependencyHashes } : {}),
      });
      if (!gv || gv.status !== "CONTRACT_VALID" || gv.contract_valid !== true) {
        return deny("GRANT_NOT_CONTRACT_VALID", { grant_status: gv?.status || null, grant_reason: gv?.reason || null });
      }

      // Policy checks on verified fields only (never on unverified input).
      if (!gv.scope || gv.scope.workspace !== expectedWorkspace) return deny("GRANT_SCOPE_WORKSPACE_MISMATCH");
      if (actionId !== null && actionId !== undefined) {
        if (typeof actionId !== "string" || !Array.isArray(gv.scope.allowed_actions) || !gv.scope.allowed_actions.includes(actionId)) {
          return deny("GRANT_SCOPE_ACTION_NOT_ALLOWED");
        }
      }
      const notBeforeMs = Date.parse(gv.not_before);
      const expiresAtMs = Date.parse(gv.expires_at);
      if (!Number.isFinite(notBeforeMs) || !Number.isFinite(expiresAtMs) || expiresAtMs <= notBeforeMs) return deny("GRANT_TIME_WINDOW_INVALID");
      if ((expiresAtMs - notBeforeMs) > GRANT_MAX_VALIDITY_MS) return deny("GRANT_VALIDITY_EXCEEDS_MAX");

      return {
        ok: true, verified: true, decision: "DENY",
        status: "GRANT_CONTRACT_VALID_NOT_ACTIVATED",
        reason: "GRANT_VERIFICATION_ONLY_NOT_ACTIVATED",
        execution_valid: false, execution_status: "NOT_EVALUATED", execution: null,
        grant_id: gv.grant_id, trust_root_id: gv.trust_root_id, key_id: gv.key_id,
        manifest_sha256: gv.manifest_sha256, nonce: gv.nonce,
        scope: gv.scope, not_before: gv.not_before, expires_at: gv.expires_at,
      };
    });
  }

  async _authorizeDispatchUnlocked(request = {}) {
    const actionId = typeof request.actionId === "string" ? request.actionId : "";
    const params = isPlainObject(request.params) ? structuredClone(request.params) : request.params;
    const requestId = typeof request.requestId === "string" && request.requestId
      ? request.requestId.slice(0, 200)
      : `req_${crypto.randomUUID()}`;
    const reason = typeof request.reason === "string" ? request.reason.slice(0, 200) : "";

    let binding;
    try {
      binding = this._normalizeBinding(request);
    } catch (e) {
      return this._dispatchDeny({ requestId, actionId, reason, error: String(e?.message || e), status: "INVALID_BINDING" });
    }

    const v = this.validate(actionId, isPlainObject(params) ? params : {});
    const bCheck = this._validateBindings(binding);
    const fp = (() => {
      try { return fingerprint({ actionId, params: isPlainObject(params) ? params : null, reason, ...binding }); }
      catch { return null; }
    })();

    const base = {
      requestId, actionId, params: isPlainObject(params) ? params : null,
      reason, ...binding, fingerprint: fp, createdAt: this.now(),
    };

    // DF-8 (CAI-GRANT-P2-WS34-BROKER): WAL lifecycle for the dispatch path, mirroring
    // decide(). Decision semantics are unchanged (DENY-only); a WAL failure only
    // degrades the reported audit integrity.
    const walBegin = await this._walAppend({ kind: "BEGIN", requestId, fingerprint: fp, actionId });
    const walOkInit = walBegin.ok !== false;
    if (!v.ok) return this._dispatchDeny({ ...base, error: v.error, status: "INVALID_REQUEST", walStarted: true, walOk: walOkInit });
    if (!bCheck.ok) return this._dispatchDeny({ ...base, error: bCheck.error, status: "BINDING_REJECTED", walStarted: true, walOk: walOkInit });

    // Replay guard (best-effort, same store as normal requests).
    const existing = this.requests.get(requestId);
    if (existing && (existing.used || existing.inFlight)) {
      return this._dispatchDeny({ ...base, error: "ALREADY_USED_OR_IN_FLIGHT", status: "REPLAYED", walStarted: true, walOk: walOkInit });
    }

    // Optional delegation enforcement (fail-closed). Even a PASS never activates dispatch.
    if (request.delegation && typeof request.delegation === "object") {
      const del = request.delegation;
      let evalResult;
      try {
        evalResult = evaluateDelegatedDispatch({
          policy: del.policy,
          request: { ...base, requestId, actionId, params: isPlainObject(params) ? params : {}, source: del.source || "controlled-dispatch", decision_id: del.decision_id, grant_id: del.grant_id, permission_id: del.permission_id },
          auditDir: del.auditDir,
          expectedExecutionPermissionId: del.permission_id || null,
          nowMs: this.now(),
        });
      } catch (e) {
        evalResult = { ok: false, reason: "DELEGATION_EVALUATION_ERROR", error: String(e?.message || e) };
      }
      if (!evalResult.ok) {
        return this._dispatchDeny({ ...base, error: evalResult.reason || "DELEGATION_DENIED", status: "DELEGATION_DENIED", walStarted: true, walOk: walOkInit });
      }
      // All checks passed but activation is intentionally disabled.
      const record = {
        ...base,
        expiresAt: this.now() + this.ttlMs,
        status: "DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED",
        decision: "DENY",
        error: "DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED",
        used: false,
        inFlight: false,
        auditError: null,
        challengeId: null,
        dispatch: true,
        dispatchKind: typeof request.kind === "string" ? request.kind.slice(0, 64) : null,
        executionClass: v.action?.executionClass || null,
        delegation: { policy_id: del.policy?.policy_id || null, decision_id: del.decision_id || null, grant_id: del.grant_id || null, permission_id: del.permission_id || null },
      };
      this.requests.set(requestId, record);
      if (this.stateFile) { try { this._persistSync(); } catch (e) { record.auditError = String(e?.message || e); } }
      const audit = await this._safeAudit({ ...record, executionStatus: "DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED" });
      if (!audit.ok) record.auditError = audit.error;
      const dispatchAudit = await this._recordDispatchAudit(record, "DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED");
      if (!dispatchAudit.ok) {
        record.auditError = record.auditError ? `${record.auditError};${dispatchAudit.error || dispatchAudit.reason || 'DISPATCH_AUDIT_FAILED'}` : (dispatchAudit.error || dispatchAudit.reason || 'DISPATCH_AUDIT_FAILED');
        record.dispatchAuditOk = false;
        record.dispatchAuditReason = dispatchAudit.reason || dispatchAudit.error || 'DISPATCH_AUDIT_FAILED';
      } else {
        record.dispatchAuditOk = true;
        record.dispatchAuditRef = dispatchAudit.record?.record_id || null;
      }
      const walAbortDel = await this._walAppend({ kind: "ABORT", requestId, reason: record.error });
      if (!walOkInit || !walAbortDel.ok) {
        const werr = !walOkInit ? 'WAL_BEGIN_FAILED' : (walAbortDel.error || walAbortDel.reason || 'WAL_APPEND_FAILED');
        record.auditError = record.auditError ? `${record.auditError};${werr}` : werr;
        record.dispatchAuditOk = false;
        record.dispatchAuditReason = werr;
      }
      if (this.stateFile) { try { this._persistSync(); } catch {} }
      return {
        decision: "DENY",
        reason: "DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED",
        requestId,
        auditRef: requestId,
        auditIntegrityOk: record.dispatchAuditOk !== false,
        auditIntegrityError: record.dispatchAuditOk === false ? (record.dispatchAuditReason || record.auditError) : null,
        actionId,
        fingerprint: fp,
        status: "DELEGATED_ENFORCEMENT_PASS_BUT_DISPATCH_NOT_ACTIVATED",
        authenticity: "NONE",
        execution: null,
      };
    }

    // Record the request as seen but NOT approved/executed.
    const record = {
      ...base,
      expiresAt: this.now() + this.ttlMs,
      status: "PENDING_OWNER_APPROVAL",
      decision: "DENY",
      error: "OWNER_APPROVAL_REQUIRED",
      used: false,
      inFlight: false,
      auditError: null,
      challengeId: null,
      dispatch: true,
      dispatchKind: typeof request.kind === "string" ? request.kind.slice(0, 64) : null,
      executionClass: v.action?.executionClass || null,
    };
    this.requests.set(requestId, record);
    if (this.stateFile) { try { this._persistSync(); } catch (e) { record.auditError = String(e?.message || e); } }

    // Audit the denial (best-effort legacy log; never blocks the deny).
    const audit = await this._safeAudit({ ...record, executionStatus: "DENIED_OWNER_APPROVAL_REQUIRED" });
    if (!audit.ok) record.auditError = audit.error;
    // WS113-B: integrity-verified dispatch audit (fail-closed on audit failure; no silent bypass)
    const dispatchAudit = await this._recordDispatchAudit(record, "DENIED_OWNER_APPROVAL_REQUIRED");
    if (!dispatchAudit.ok) {
      record.auditError = record.auditError ? `${record.auditError};${dispatchAudit.error || dispatchAudit.reason || 'DISPATCH_AUDIT_FAILED'}` : (dispatchAudit.error || dispatchAudit.reason || 'DISPATCH_AUDIT_FAILED');
      record.dispatchAuditOk = false;
      record.dispatchAuditReason = dispatchAudit.reason || dispatchAudit.error || 'DISPATCH_AUDIT_FAILED';
    } else {
      record.dispatchAuditOk = true;
      record.dispatchAuditRef = dispatchAudit.record?.record_id || null;
    }
    const walAbort = await this._walAppend({ kind: "ABORT", requestId, reason: record.error });
    if (!walOkInit || !walAbort.ok) {
      const werr = !walOkInit ? 'WAL_BEGIN_FAILED' : (walAbort.error || walAbort.reason || 'WAL_APPEND_FAILED');
      record.auditError = record.auditError ? `${record.auditError};${werr}` : werr;
      record.dispatchAuditOk = false;
      record.dispatchAuditReason = werr;
    }
    if (this.stateFile) { try { this._persistSync(); } catch {} }

    return {
      decision: "DENY",
      reason: "OWNER_APPROVAL_REQUIRED",
      requestId,
      auditRef: requestId,
      auditIntegrityOk: record.dispatchAuditOk !== false,
      auditIntegrityError: record.dispatchAuditOk === false ? (record.dispatchAuditReason || record.auditError) : null,
      actionId,
      fingerprint: fp,
      status: "PENDING_OWNER_APPROVAL",
      authenticity: "NONE",
      execution: null,
    };
  }

  async _recordDispatchAudit(record, eventStatus) {
    // C-06-aligned dispatch audit: verify-before-append + hash-chain store. Fail closed on audit failure.
    if (!this.dispatchAuditDir) return { ok: false, error: 'DISPATCH_AUDIT_DIR_MISSING' };
    const input = {
      schema: 'cai-broker-dispatch-audit-v1',
      record_id: `bda_${crypto.randomUUID()}`,
      ts: new Date(this.now()).toISOString(),
      event: eventStatus || record.status || 'DISPATCH_DENY',
      request_id: record.requestId || null,
      action_id: record.actionId || null,
      fingerprint: record.fingerprint || null,
      decision: record.decision || 'DENY',
      status: record.status || null,
      reason: record.error || record.reason || null,
      session_id: record.sessionId || null,
      workspace_id: record.workspaceId || null,
      requester_id: record.requesterId || null,
      policy_version: record.policyVersion || null,
      execution: null,
    };
    try {
      return appendDispatchAuditRecord(this.dispatchAuditDir, input);
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  }

  async _dispatchDeny({ requestId, actionId = "", params = null, reason = "", fingerprint: fp = null, error, status,
    sessionId = null, workspaceId = null, requesterId = null, policyVersion = null, createdAt = this.now(), walStarted = false, walOk = true }) {
    const record = {
      requestId, actionId, params, reason,
      sessionId, workspaceId, requesterId, policyVersion,
      fingerprint: fp, createdAt, expiresAt: createdAt + this.ttlMs,
      status, decision: "DENY", error, used: false, inFlight: false, auditError: null, challengeId: null, dispatch: true,
    };
    if (requestId) this.requests.set(requestId, record);
    if (this.stateFile) { try { this._persistSync(); } catch (e) { record.auditError = String(e?.message || e); } }
    const audit = await this._safeAudit({ ...record, executionStatus: status });
    if (!audit.ok) record.auditError = audit.error;
    // WS113-B: integrity-verified dispatch audit (fail-closed on audit failure; no silent bypass)
    const dispatchAudit = await this._recordDispatchAudit(record, status);
    if (!dispatchAudit.ok) {
      record.auditError = record.auditError ? `${record.auditError};${dispatchAudit.error || dispatchAudit.reason || 'DISPATCH_AUDIT_FAILED'}` : (dispatchAudit.error || dispatchAudit.reason || 'DISPATCH_AUDIT_FAILED');
      record.dispatchAuditOk = false;
      record.dispatchAuditReason = dispatchAudit.reason || dispatchAudit.error || 'DISPATCH_AUDIT_FAILED';
    } else {
      record.dispatchAuditOk = true;
      record.dispatchAuditRef = dispatchAudit.record?.record_id || null;
    }
    if (walStarted) {
      const walAbort = await this._walAppend({ kind: "ABORT", requestId, reason: error });
      if (!walOk || !walAbort.ok) {
        const werr = !walOk ? 'WAL_BEGIN_FAILED' : (walAbort.error || walAbort.reason || 'WAL_APPEND_FAILED');
        record.auditError = record.auditError ? `${record.auditError};${werr}` : werr;
        record.dispatchAuditOk = false;
        record.dispatchAuditReason = werr;
      }
    }
    if (this.stateFile) { try { this._persistSync(); } catch {} }
    return {
      decision: "DENY",
      reason: error,
      requestId,
      auditRef: requestId,
      auditIntegrityOk: record.dispatchAuditOk !== false,
      auditIntegrityError: record.dispatchAuditOk === false ? (record.dispatchAuditReason || record.auditError) : null,
      actionId,
      fingerprint: fp,
      status,
      authenticity: "NONE",
      execution: null,
    };
  }

  async _finalize(r, { decision, status, error = null, execution = null, authenticity = "UNVERIFIED" }) {
    if (status === "REJECTED") { r.used = true; r.status = "REJECTED"; r.decision = "REJECT"; }
    if (["INVALID_DECISION","BINDING_MISMATCH","FINGERPRINT_MISMATCH","MISSING_BINDING","STALE_POLICY_VERSION","PROOF_REJECTED"].includes(status)) { r.error = error; }
    const audit = await this._safeAudit({ ...r, decision, status, error, executionStatus: execution?.status || status });
    if (!audit.ok) r.auditError = audit.error;
    if (this.stateFile) this._persistSync();
    return { requestId: r.requestId, actionId: r.actionId, fingerprint: r.fingerprint, decision, status, error, auditError: r.auditError, authenticity, execution };
  }
}

export async function loadAllowlist(allowlistPath) {
  const raw = await fs.readFile(allowlistPath, "utf8");
  return JSON.parse(raw);
}
