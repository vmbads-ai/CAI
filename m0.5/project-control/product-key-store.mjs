// WS1001: kho khoa he dieu hanh (Secret Service qua secret-tool) cho CAI.
// Uu tien kho he thong khi co phien DBus + secret-tool + kho dang nhap mo
// duoc; khong co thi lui file env quyen 600 va bao ro, khong gia vo da
// vao kho he thong. Khoa chi di qua stdin cua secret-tool, khong qua
// argv/log/ket qua. Do that 2026-12-27 tren may Ethan:
// - phien muse-cai: co DBus + secret-tool nhung khong co kho "login"
//   (Object does not exist .../collection/login) -> lui file 600.
// - phien cach ly rieng (HOME tam + gnome-keyring mo bang mat khau gia):
//   ghi/doc/xoa khoa gia canary dat, don sach sau do.
// Phien dang nhap cua Ethan chua do duoc tu user muse-cai (khac user/
// phien), khong tuyen bo thay.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const KEY_STORE_SERVICE = 'cai';
const PROVIDER_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const MODES = ['auto', 'file', 'secret-service'];

export function secretToolPath(env = process.env) {
  for (const dir of String(env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, 'secret-tool');
    try { fs.accessSync(candidate, fs.constants.X_OK); return candidate; } catch { /* thu tiep */ }
  }
  return null;
}

// Che do luu khoa: 'auto' (mac dinh, uu tien kho he thong), 'file' (chi
// file 600), 'secret-service' (bat buoc kho he thong, loi thi khong luu).
// Thu muc tam (test/cach ly) o che do auto chi dung file de khong dung
// kho khoa that cua may; muon thu kho he thong phai chi dinh ro.
export function keyStoreMode({ keyStore, env = process.env, dir } = {}) {
  let mode = MODES.includes(keyStore) ? keyStore
    : MODES.includes(env.CAI_KEY_STORE) ? env.CAI_KEY_STORE : 'auto';
  if (mode === 'auto' && dir) {
    const resolved = path.resolve(dir);
    const tmp = path.resolve(os.tmpdir());
    if (resolved === tmp || resolved.startsWith(tmp + path.sep)) {
      return { mode: 'file', reason: 'temp-dir-isolation' };
    }
  }
  return { mode, reason: null };
}

export function probeKeyStore({ env = process.env, runner } = {}) {
  if (!env.DBUS_SESSION_BUS_ADDRESS) {
    return { available: false, backend: 'file-0600', reason: 'no-dbus-session' };
  }
  if (!runner && !secretToolPath(env)) {
    return { available: false, backend: 'file-0600', reason: 'no-secret-tool' };
  }
  return { available: true, backend: 'secret-service', reason: null };
}

function defaultRunner(args, input, env, timeoutMs) {
  const r = spawnSync('secret-tool', args, {
    input, encoding: 'utf8', timeout: timeoutMs, env, maxBuffer: 65536,
  });
  return { status: r.status, stdout: r.stdout ?? '', error: r.error ? String(r.error.code ?? 'spawn-error') : null };
}

function run({ args, input = '', env, runner, timeoutMs = 8000 }) {
  try {
    return (runner ?? defaultRunner)(args, input, env, timeoutMs);
  } catch {
    return { status: null, stdout: '', error: 'runner-error' };
  }
}

function attrs(provider) {
  return ['service', KEY_STORE_SERVICE, 'provider', provider];
}

export function storeSecret({ provider, value, env = process.env, runner, timeoutMs } = {}) {
  if (!PROVIDER_RE.test(String(provider ?? '')) || !value) {
    return { ok: false, backend: 'file-0600', reason: 'invalid' };
  }
  const probe = probeKeyStore({ env, runner });
  if (!probe.available) return { ok: false, backend: 'file-0600', reason: probe.reason };
  const stored = run({
    args: ['store', `--label=CAI ${provider}`, ...attrs(provider)],
    input: value, env, runner, timeoutMs,
  });
  if (stored.status !== 0) {
    return { ok: false, backend: 'file-0600', reason: stored.error ?? 'secret-tool-store-failed' };
  }
  // Doc lai de chac chan da vao kho; lech thi xoa va bao loi, khong
  // tuyen bo da luu. Gia tri chi so sanh trong bo nho, khong tra ra.
  const back = lookupSecret({ provider, env, runner, timeoutMs });
  if (!back.ok || back.value !== value) {
    clearSecret({ provider, env, runner, timeoutMs });
    return { ok: false, backend: 'file-0600', reason: 'verify-failed' };
  }
  return { ok: true, backend: 'secret-service', reason: null };
}

export function lookupSecret({ provider, env = process.env, runner, timeoutMs } = {}) {
  if (!PROVIDER_RE.test(String(provider ?? ''))) {
    return { ok: false, value: null, backend: 'file-0600', reason: 'invalid' };
  }
  const probe = probeKeyStore({ env, runner });
  if (!probe.available) return { ok: false, value: null, backend: 'file-0600', reason: probe.reason };
  const r = run({ args: ['lookup', ...attrs(provider)], env, runner, timeoutMs });
  if (r.status !== 0) {
    return { ok: false, value: null, backend: 'secret-service', reason: r.error ?? 'not-found' };
  }
  return { ok: true, value: String(r.stdout).replace(/\r?\n$/, ''), backend: 'secret-service', reason: null };
}

export function clearSecret({ provider, env = process.env, runner, timeoutMs } = {}) {
  if (!PROVIDER_RE.test(String(provider ?? ''))) {
    return { ok: false, backend: 'file-0600', reason: 'invalid' };
  }
  const probe = probeKeyStore({ env, runner });
  if (!probe.available) return { ok: false, backend: 'file-0600', reason: probe.reason };
  const r = run({ args: ['clear', ...attrs(provider)], env, runner, timeoutMs });
  if (r.status !== 0) {
    // Khong co muc nao cung coi nhu da xoa xong.
    const back = lookupSecret({ provider, env, runner, timeoutMs });
    if (!back.ok) return { ok: true, backend: 'secret-service', reason: null };
    return { ok: false, backend: 'secret-service', reason: r.error ?? 'secret-tool-clear-failed' };
  }
  return { ok: true, backend: 'secret-service', reason: null };
}

const REASON_NOTICE = {
  'no-dbus-session': 'chưa có phiên đăng nhập đồ họa (DBus)',
  'no-secret-tool': 'máy chưa có công cụ kho khóa secret-tool',
  'secret-tool-store-failed': 'kho khóa hệ thống chưa mở được (có thể chưa có kho đăng nhập hoặc đang khóa)',
  'temp-dir-isolation': 'thư mục tạm cách ly nên chỉ dùng file',
};

export function keyStoreReasonNotice(reason) {
  return REASON_NOTICE[reason] ?? 'kho khóa hệ thống chưa dùng được';
}

export function keyStoreStatus({ dir, keyStore, env = process.env, runner } = {}) {
  const { mode, reason: modeReason } = keyStoreMode({ keyStore, env, dir });
  if (mode === 'file') {
    return {
      mode, available: false, backend: 'file-0600', reason: modeReason ?? 'file-mode',
      notice: 'Key lưu trong file quyền riêng tư (0600) trên máy này, chưa vào kho khóa hệ điều hành.',
    };
  }
  const probe = probeKeyStore({ env, runner });
  return {
    mode, available: probe.available, backend: probe.backend, reason: probe.reason,
    notice: probe.available
      ? 'Kho khóa hệ điều hành dùng được: key mới sẽ lưu vào kho khóa của hệ thống.'
      : `Kho khóa hệ điều hành chưa dùng được (${keyStoreReasonNotice(probe.reason)}); key lưu trong file quyền riêng tư (0600), chưa vào kho hệ thống.`,
  };
}
