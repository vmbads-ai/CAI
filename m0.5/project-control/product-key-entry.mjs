// WS861: nhap key bang o hien len tren may nguoi dung, khong copy script.
// Ethan yeu cau 2026-12-25: khi CAI can key thi o nhap hien luon de dan,
// khong phai chay script tay nua. Co che: Muse/CAI ghi file yeu cau
// (key-request.json, khong chua key) vao .cai-agy-bridge; agent chay
// trong phien dang nhap cua Ethan (tools/cai-key/cai-key-agent.py) thay
// yeu cau thi bat hop thoai an chu (yad/zenity), Ethan dan key, agent ghi
// file <provider>.env quyen 600. Neu agent chua cai, trang Bat dau
// (loopback) hien o nhap du phong qua /api/key-entry. Key khong bao gio
// vao log/chat/ket qua: file ket qua chi ghi trang thai saved/cancelled.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  storeSecret, lookupSecret, clearSecret, keyStoreMode, keyStoreStatus,
  keyStoreReasonNotice,
} from './product-key-store.mjs';

export { keyStoreStatus };

export const KEY_REQUEST_FILE = 'key-request.json';
export const KEY_MULTI_REQUEST_FILE = 'key-request-multi.json';
export const KEY_ENTRY_MAX_PROVIDERS = 20;
export const KEY_RESULT_FILE = 'key-result.json';
export const KEY_REQUEST_TTL_MS = 15 * 60 * 1000;
const PROVIDER_RE = /^[a-z0-9][a-z0-9-]{1,31}$/;
const ENV_VAR_RE = /^[A-Z][A-Z0-9_]{2,63}$/;
const ENV_FILE_RE = /^[a-z0-9][a-z0-9-]{1,31}\.env$/;

// Provider da biet: ten hien thi + bien moi truong + file env local.
// Provider moi khong can them dong nao: deriveKeyProvider tu suy ra
// ten hien thi/bien moi truong/file env tu slug. Bang nay chi ghi de
// ten dep/bien dac biet cho provider da biet.
export const KEY_PROVIDERS = {
  voyage: { label: 'Voyage AI', envVar: 'VOYAGE_API_KEY', envFile: 'voyage.env' },
  alibaba: { label: 'Alibaba Model Studio', envVar: 'ALIBABA_API_KEY', envFile: 'alibaba.env' },
  nvidia: { label: 'NVIDIA NIM', envVar: 'NVIDIA_API_KEY', envFile: 'nvidia.env' },
  plugsky: { label: 'Plugsky', envVar: 'PLUGSKY_API_KEY', envFile: 'plugsky.env' },
  inferaft: { label: 'Inferaft', envVar: 'INFERAFT_API_KEY', envFile: 'inferaft.env' },
  xapikey: { label: 'x-apikey', envVar: 'XAPIKEY_API_KEY', envFile: 'xapikey.env' },
  claudemi: { label: 'Claudemi', envVar: 'CLAUDEMI_API_KEY', envFile: 'claudemi.env' },
  freellmapi: { label: 'FreeLLMAPI', envVar: 'FREELLMAPI_API_KEY', envFile: 'freellmapi.env' },
  sambanova: { label: 'SambaNova', envVar: 'SAMBANOVA_API_KEY', envFile: 'sambanova.env' },
  tavily: { label: 'Tavily', envVar: 'TAVILY_API_KEY', envFile: 'tavily.env' },
  cohere: { label: 'Cohere', envVar: 'COHERE_API_KEY', envFile: 'cohere.env' },
  exa: { label: 'Exa', envVar: 'EXA_API_KEY', envFile: 'exa.env' },
  jina: { label: 'Jina AI', envVar: 'JINA_API_KEY', envFile: 'jina.env' },
  langsearch: { label: 'LangSearch', envVar: 'LANGSEARCH_API_KEY', envFile: 'langsearch.env' },
  duang: { label: 'Duang', envVar: 'DUANG_API_KEY', envFile: 'duang.env' },
  serper: { label: 'Serper', envVar: 'SERPER_API_KEY', envFile: 'serper.env' },
  firecrawl: { label: 'Firecrawl', envVar: 'FIRECRAWL_API_KEY', envFile: 'firecrawl.env' },
  steel: { label: 'Steel.dev', envVar: 'STEEL_API_KEY', envFile: 'steel.env' },
  zai: { label: 'Z.ai', envVar: 'ZAI_API_KEY', envFile: 'zai.env' },
  gonkabroker: { label: 'Gonka Broker', envVar: 'GONKABROKER_API_KEY', envFile: 'gonkabroker.env' },
  fpt: { label: 'FPT AI Factory', envVar: 'FPT_API_KEY', envFile: 'fpt.env' },
  coderouter: { label: 'CodeRouter', envVar: 'CODEROUTER_API_KEY', envFile: 'coderouter.env' },
  freestyle: { label: 'Freestyle', envVar: 'FREESTYLE_API_KEY', envFile: 'freestyle.env' },
  anubis: { label: 'Anubis Router', envVar: 'ANUBIS_API_KEY', envFile: 'anubis.env' },
  routeway: { label: 'Routeway', envVar: 'ROUTEWAY_API_KEY', envFile: 'routeway.env' },
  daytona: { label: 'Daytona', envVar: 'DAYTONA_API_KEY', envFile: 'daytona.env' },
  deepgram: { label: 'Deepgram', envVar: 'DEEPGRAM_API_KEY', envFile: 'deepgram.env' },
  ocrspace: { label: 'OCR.space', envVar: 'OCR_SPACE_API_KEY', envFile: 'ocrspace.env' },
  deepl: { label: 'DeepL', envVar: 'DEEPL_API_KEY', envFile: 'deepl.env' },
  speechify: { label: 'Speechify', envVar: 'SPEECHIFY_API_KEY', envFile: 'speechify.env' },
  cloudflare: { label: 'Cloudflare Workers AI', envVar: 'CLOUDFLARE_API_TOKEN', envFile: 'cloudflare.env' },
  llamaparse: { label: 'LlamaParse', envVar: 'LLAMAPARSE_API_KEY', envFile: 'llamaparse.env' },
  mapricot: { label: 'Mapricot', envVar: 'MAPRICOT_API_KEY', envFile: 'mapricot.env' },
  creatomate: { label: 'Creatomate', envVar: 'CREATOMATE_API_KEY', envFile: 'creatomate.env' },
  browserless: { label: 'Browserless', envVar: 'BROWSERLESS_API_KEY', envFile: 'browserless.env' },
  zilliz: { label: 'Zilliz Cloud', envVar: 'ZILLIZ_API_KEY', envFile: 'zilliz.env' },
  neon: { label: 'Neon Postgres', envVar: 'NEON_DATABASE_URL', envFile: 'neon.env' },
  healthchecks: { label: 'Healthchecks.io', envVar: 'HEALTHCHECKS_PING_URL', envFile: 'healthchecks.env' },
  betterstack: { label: 'Better Stack', envVar: 'BETTERSTACK_API_KEY', envFile: 'betterstack.env' },
  cartesia: { label: 'Cartesia', envVar: 'CARTESIA_API_KEY', envFile: 'cartesia.env' },
  onlinecompiler: { label: 'OnlineCompiler', envVar: 'ONLINECOMPILER_API_KEY', envFile: 'onlinecompiler.env' },
  'cloudinary-cloud': { label: 'Cloudinary — Cloud name', envVar: 'CLOUDINARY_CLOUD_NAME', envFile: 'cloudinary-cloud.env' },
  'cloudinary-key': { label: 'Cloudinary — API Key', envVar: 'CLOUDINARY_API_KEY', envFile: 'cloudinary-key.env' },
  'cloudinary-secret': { label: 'Cloudinary — API Secret', envVar: 'CLOUDINARY_API_SECRET', envFile: 'cloudinary-secret.env' },
};

export function deriveKeyProvider(provider) {
  if (!PROVIDER_RE.test(String(provider ?? ''))) return null;
  const known = KEY_PROVIDERS[provider];
  if (known) return { provider, ...known };
  const label = provider.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return { provider, label, envVar: provider.replace(/-/g, '_').toUpperCase() + '_API_KEY', envFile: provider + '.env' };
}

// WS863: file yeu cau/ket qua phai doc duoc boi ca hai user (muse-cai ghi
// yeu cau, agent cua Ethan doc; agent ghi ket qua, muse-cai doc). chmod 600
// dat ACL mask rong, giet quyen ACL mac dinh cua user con lai -> hop khong
// bat (do that 2026-12-25). Yeu cau/ket qua khong chua key nen 660 trong
// thu muc .cai-agy-bridge 770 (chi Ethan + muse-cai qua ACL); file env
// chua key van 600.
function writeAtomic(file, content, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fs.writeFileSync(tmp, content, { mode });
  fs.renameSync(tmp, file);
  fs.chmodSync(file, mode);
}

function validateProviderSpec(spec) {
  if (!spec || typeof spec !== 'object') return null;
  const { provider, label, envVar, envFile } = spec;
  if (!PROVIDER_RE.test(String(provider ?? ''))) return null;
  if (!ENV_VAR_RE.test(String(envVar ?? ''))) return null;
  if (!ENV_FILE_RE.test(String(envFile ?? ''))) return null;
  return { provider, label: String(label ?? provider).slice(0, 80), envVar, envFile };
}

export function validateKeyRequest(req, now = Date.now()) {
  if (!req || typeof req !== 'object') return null;
  const { id, createdAt, expiresAt } = req;
  if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return null;
  if (typeof createdAt !== 'number' || typeof expiresAt !== 'number') return null;
  if (expiresAt <= now || expiresAt - createdAt > KEY_REQUEST_TTL_MS + 60000) return null;
  const rawProviders = Array.isArray(req.providers) ? req.providers : [req];
  if (rawProviders.length < 1 || rawProviders.length > KEY_ENTRY_MAX_PROVIDERS) return null;
  const providers = rawProviders.map(validateProviderSpec);
  if (providers.some((x) => !x)) return null;
  for (const field of ['provider', 'envVar', 'envFile']) {
    if (new Set(providers.map((x) => x[field])).size !== providers.length) return null;
  }
  const first = providers[0];
  return {
    id,
    provider: first.provider,
    label: providers.length === 1 ? first.label : providers.map((x) => x.label).join(', '),
    envVar: first.envVar,
    envFile: first.envFile,
    providers,
    createdAt,
    expiresAt,
  };
}

function normalizeProviderInput(input) {
  if (typeof input === 'string') {
    const known = deriveKeyProvider(input);
    return known ? { ...known } : { provider: input };
  }
  if (!input || typeof input !== 'object') return null;
  const known = deriveKeyProvider(input.provider);
  return {
    provider: input.provider,
    label: input.label ?? known?.label ?? input.provider,
    envVar: input.envVar ?? known?.envVar,
    envFile: input.envFile ?? known?.envFile,
  };
}

// Ghi yeu cau nhap mot hoac nhieu key trong mot form. Khong chua key.
// Yeu cau nhieu provider ghi file rieng de agent cu (chi hieu mot key)
// khong an mat cac o con lai; agent moi + trang Bat dau doc ca hai file.
export function requestKeyEntries({ dir, providers, now = Date.now() } = {}) {
  const specs = (Array.isArray(providers) ? providers : []).map(normalizeProviderInput);
  const req = {
    id: crypto.randomBytes(16).toString('hex'),
    providers: specs,
    createdAt: now,
    expiresAt: now + KEY_REQUEST_TTL_MS,
  };
  const valid = validateKeyRequest(req, now);
  if (!valid) throw new Error('KEY_REQUEST_INVALID');
  const file = valid.providers.length > 1 ? KEY_MULTI_REQUEST_FILE : KEY_REQUEST_FILE;
  const stored = valid.providers.length > 1
    ? { id: valid.id, providers: valid.providers, createdAt: valid.createdAt, expiresAt: valid.expiresAt }
    : { id: valid.id, ...valid.providers[0], createdAt: valid.createdAt, expiresAt: valid.expiresAt };
  writeAtomic(path.join(dir, file), JSON.stringify(stored) + '\n', 0o660);
  // Chi mot yeu cau cho tai mot thoi diem: xoa file yeu cau con lai + ket qua cu.
  const other = file === KEY_MULTI_REQUEST_FILE ? KEY_REQUEST_FILE : KEY_MULTI_REQUEST_FILE;
  try { fs.unlinkSync(path.join(dir, other)); } catch { /* khong co yeu cau cu */ }
  try { fs.unlinkSync(path.join(dir, KEY_RESULT_FILE)); } catch { /* chua co ket qua cu */ }
  return valid;
}

// Ghi yeu cau nhap key. Khong chua key. Tra ve yeu cau da ghi.
export function requestKeyEntry({ dir, provider, label, envVar, envFile, now = Date.now() } = {}) {
  return requestKeyEntries({ dir, providers: [{ provider, label, envVar, envFile }], now });
}

export function readKeyRequest({ dir, now = Date.now() } = {}) {
  for (const file of [KEY_MULTI_REQUEST_FILE, KEY_REQUEST_FILE]) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      const valid = validateKeyRequest(raw, now);
      if (!valid) {
        try { fs.unlinkSync(path.join(dir, file)); } catch { /* bo qua */ }
        continue;
      }
      return valid;
    } catch { /* thu file con lai */ }
  }
  return null;
}

export function readKeyResult({ dir } = {}) {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(dir, KEY_RESULT_FILE), 'utf8'));
    if (!r || typeof r.id !== 'string' || !['saved', 'cancelled'].includes(r.status)) return null;
    const providers = Array.isArray(r.providers)
      ? r.providers.filter((x) => x && PROVIDER_RE.test(String(x.provider ?? ''))
        && ['saved', 'skipped', 'cancelled'].includes(x.status))
        .map((x) => ({ provider: x.provider, status: x.status, ...(x.backend === 'secret-service' || x.backend === 'file-0600' ? { backend: x.backend } : {}) }))
      : [];
    return {
      id: r.id,
      provider: String(r.provider ?? providers[0]?.provider ?? ''),
      providers,
      status: r.status,
      at: Number(r.at ?? 0),
    };
  } catch { return null; }
}

function finish({ dir, req, status, providerResults, now }) {
  for (const file of [KEY_REQUEST_FILE, KEY_MULTI_REQUEST_FILE]) {
    try { fs.unlinkSync(path.join(dir, file)); } catch { /* da xoa */ }
  }
  const providers = providerResults ?? req.providers.map((x) => ({ provider: x.provider, status }));
  const result = { id: req.id, provider: req.provider, providers, status, at: now };
  writeAtomic(path.join(dir, KEY_RESULT_FILE), JSON.stringify(result) + '\n', 0o660);
  return result;
}

// Luu nhieu key Ethan vua dan trong mot form. O trong duoc bo qua; moi key
// chi di thang vao file env 600 rieng, khong tra ve, khong ghi log. Kiem tra
// tat ca o co chu truoc khi ghi bat ky file nao.
export function submitKeys({ dir, id, keys, now = Date.now(), keyStore, keyStoreRunner, env = process.env } = {}) {
  const req = readKeyRequest({ dir, now });
  if (!req || req.id !== id) return { ok: false, reason: 'NO_PENDING_REQUEST', notice: 'Chưa có yêu cầu nhập key nào đang chờ, hoặc yêu cầu đã hết hạn. Máy của bạn không bị đụng gì cả.' };
  const input = keys && typeof keys === 'object' && !Array.isArray(keys) ? keys : {};
  // WS869: provider la/trung gia tri = import sai/dang do -> tu choi toan bo,
  // khong luu mot phan (all-or-nothing).
  const known = new Set(req.providers.map((x) => x.provider));
  if (Object.keys(input).some((k) => !known.has(k) && String(input[k] ?? '').trim())) {
    return { ok: false, reason: 'KEY_PROVIDER_UNKNOWN', notice: 'Có ô key không thuộc yêu cầu đang chờ nên CAI chưa lưu gì. Bạn mở lại form rồi dán đúng ô giúp CAI.' };
  }
  const entries = req.providers.map((spec) => ({ spec, value: String(input[spec.provider] ?? '').trim() }));
  const filledValues = entries.map((x) => x.value).filter(Boolean);
  if (new Set(filledValues).size !== filledValues.length) {
    return { ok: false, reason: 'KEY_DUPLICATE_VALUE', notice: 'Hai ô đang chứa cùng một key nên CAI chưa lưu gì. Bạn dán mỗi key vào đúng ô của nó giúp CAI.' };
  }
  if (entries.some(({ value }) => value.length > 4096 || /[\r\n\0]/.test(value))) {
    return { ok: false, reason: 'KEY_INVALID', notice: 'Có ô key quá dài hoặc chứa ký tự xuống dòng nên CAI chưa lưu gì. Bạn kiểm tra lại rồi bấm Lưu giúp CAI.' };
  }
  const filled = entries.filter(({ value }) => value);
  if (!filled.length) {
    return { ok: false, reason: 'KEY_EMPTY', notice: 'Các ô nhập đang trống nên CAI chưa lưu gì. Bạn dán ít nhất một key rồi bấm Lưu giúp CAI.' };
  }
  // WS869 nguyen tu: chup ban cu trong bo nho, ghi loi giua chung thi
  // rollback toan bo (khoi phuc ban cu/xoa ban moi do dang), khong de
  // trang thai nua chung. Key khong vao thong bao loi/log.
  const prior = new Map();
  for (const { spec } of filled) {
    try { prior.set(spec.envFile, fs.readFileSync(path.join(dir, spec.envFile), 'utf8')); }
    catch { prior.set(spec.envFile, null); }
    try { prior.set(spec.provider + '.keystore.json', fs.readFileSync(path.join(dir, spec.provider + '.keystore.json'), 'utf8')); }
    catch { prior.set(spec.provider + '.keystore.json', null); }
  }
  // WS1001: uu tien kho khoa he dieu hanh (Secret Service) khi dung duoc;
  // khong dung duoc thi lui file env 600 va bao ro trong notice. Che do
  // 'secret-service' bat buoc: kho loi thi khong luu gi ca. Thu muc tam
  // (test) o che do auto chi dung file, khong dung kho khoa that cua may.
  const { mode } = keyStoreMode({ keyStore, env, dir });
  const inKeyring = new Map(); // provider -> gia tri cu trong kho (rollback)
  const fallbackReasons = [];
  const rollbackKeyring = () => {
    for (const [provider, before] of inKeyring) {
      try {
        if (before === null) clearSecret({ provider, env, runner: keyStoreRunner });
        else storeSecret({ provider, value: before, env, runner: keyStoreRunner });
      } catch { /* rollback co gang het suc */ }
    }
  };
  if (mode !== 'file') {
    for (const { spec, value } of filled) {
      const before = lookupSecret({ provider: spec.provider, env, runner: keyStoreRunner });
      const stored = storeSecret({ provider: spec.provider, value, env, runner: keyStoreRunner });
      if (stored.ok) {
        inKeyring.set(spec.provider, before.ok ? before.value : null);
      } else if (mode === 'secret-service') {
        rollbackKeyring();
        return { ok: false, reason: 'KEY_STORE_UNAVAILABLE', notice: `Kho khóa hệ điều hành chưa dùng được (${keyStoreReasonNotice(stored.reason)}) nên CAI chưa lưu gì cả, đúng như bạn đã chọn chỉ lưu vào kho hệ thống. Bạn mở khóa kho đăng nhập rồi thử lại giúp CAI.` };
      } else {
        fallbackReasons.push(stored.reason);
      }
    }
  }
  try {
    for (const { spec, value } of filled) {
      if (inKeyring.has(spec.provider)) {
        // Key chi o kho he thong; file dau chi ghi noi luu, khong chua key.
        writeAtomic(path.join(dir, spec.provider + '.keystore.json'),
          JSON.stringify({ provider: spec.provider, backend: 'secret-service', service: 'cai', at: now }) + '\n', 0o600);
        try { fs.unlinkSync(path.join(dir, spec.envFile)); } catch { /* chua co file env */ }
      } else {
        const quoted = "'" + value.replace(/'/g, "'\\''") + "'";
        writeAtomic(path.join(dir, spec.envFile), `${spec.envVar}=${quoted}\n`, 0o600);
        try { fs.unlinkSync(path.join(dir, spec.provider + '.keystore.json')); } catch { /* chua co dau kho */ }
      }
      try { fs.unlinkSync(path.join(dir, spec.provider + '.revoked.json')); } catch { /* chua tung thu hoi */ }
    }
  } catch {
    for (const { spec } of filled) {
      for (const name of [spec.envFile, spec.provider + '.keystore.json']) {
        const before = prior.get(name);
        try {
          if (before === null) fs.unlinkSync(path.join(dir, name));
          else writeAtomic(path.join(dir, name), before, 0o600);
        } catch { /* rollback co gang het suc, loi goc van duoc bao */ }
      }
    }
    rollbackKeyring();
    return { ok: false, reason: 'KEY_WRITE_FAILED', notice: 'Máy không ghi được key nên CAI đã quay lại trạng thái cũ, không lưu dở dang. Bạn kiểm tra dung lượng/quyền thư mục rồi thử lại giúp CAI.' };
  }
  const providerResults = entries.map(({ spec, value }) => ({
    provider: spec.provider,
    status: value ? 'saved' : 'skipped',
    ...(value ? { backend: inKeyring.has(spec.provider) ? 'secret-service' : 'file-0600' } : {}),
  }));
  const result = finish({ dir, req, status: 'saved', providerResults, now });
  const savedLabels = filled.map(({ spec }) => spec.label).join(', ');
  const skipped = entries.length - filled.length;
  const where = inKeyring.size === filled.length
    ? 'vào kho khóa hệ điều hành trên máy này'
    : inKeyring.size > 0
      ? `trên máy này (${inKeyring.size} key vào kho khóa hệ điều hành, còn lại trong file quyền riêng tư 0600 vì ${keyStoreReasonNotice(fallbackReasons[0])})`
      : `trên máy này trong file quyền riêng tư (0600), chưa vào kho khóa hệ điều hành${fallbackReasons.length ? ` vì ${keyStoreReasonNotice(fallbackReasons[0])}` : ''}`;
  return {
    ok: true,
    status: result.status,
    provider: req.provider,
    providers: providerResults,
    notice: `Đã lưu ${filled.length} key (${savedLabels}) ${where}.${skipped ? ` ${skipped} ô trống đã bỏ qua.` : ''} CAI không hiện lại key.`,
  };
}

export function submitKey({ dir, id, key, now = Date.now(), keyStore, keyStoreRunner, env = process.env } = {}) {
  const req = readKeyRequest({ dir, now });
  if (!req || req.id !== id) return { ok: false, reason: 'NO_PENDING_REQUEST', notice: 'Chưa có yêu cầu nhập key nào đang chờ, hoặc yêu cầu đã hết hạn. Máy của bạn không bị đụng gì cả.' };
  return submitKeys({ dir, id, keys: { [req.provider]: key }, now, keyStore, keyStoreRunner, env });
}

export function cancelKeyEntry({ dir, id, now = Date.now() } = {}) {
  const req = readKeyRequest({ dir, now });
  if (!req || req.id !== id) return { ok: false, reason: 'NO_PENDING_REQUEST', notice: 'Chưa có yêu cầu nhập key nào đang chờ.' };
  const result = finish({ dir, req, status: 'cancelled', now });
  return { ok: true, status: 'cancelled', provider: req.provider, providers: result.providers, notice: 'Đã bỏ qua, CAI không lưu gì cả.' };
}

// Muc tu khoi dong agent trong phien dang nhap cua Ethan (cai mot lan).
export function keyAgentAutostartEntry({ pythonPath = '/usr/bin/python3', agentPath, rootPath } = {}) {
  if (!agentPath || !path.isAbsolute(agentPath)) throw new Error('agentPath must be absolute');
  const lines = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=CAI — Hộp nhập key',
    'Comment=Khi CAI cần key, hộp nhập hiện lên để bạn dán, key chỉ lưu trên máy này',
    `Exec=${pythonPath} ${agentPath}`,
  ];
  if (rootPath && path.isAbsolute(rootPath)) lines.push(`Path=${rootPath}`);
  lines.push('Icon=dialog-password', 'Terminal=false', 'Categories=Utility;',
    'X-GNOME-Autostart-enabled=true', 'X-CAI-KeyAgent=opt-in;revocable', '');
  return lines.join('\n');
}

// WS869 + WS1001: xoa/thu hoi/doi key + chinh sach luu tru. WS1001 them
// kho khoa he dieu hanh (Secret Service qua secret-tool): uu tien kho he
// thong khi co phien DBus + kho dang nhap mo duoc, khong co thi lui file
// env quyen 0600 va bao ro trang thai, khong gia vo da vao kho he thong.
// Khoa that cu khong tu di chuyen; chi key luu moi/doi moi vao kho.
export function keyStoragePolicy() {
  return {
    storage: 'secret-service-preferred',
    fallback: 'plain-file-0600',
    encryptedAtRest: 'secret-service-only',
    keyring: 'preferred-when-available',
    limits: [
      'Ai doc duoc thu muc nha cua ban (tai khoan cua ban hoac root) thi doc duoc key; khoa man hinh va tai khoan rieng la lop bao ve chinh.',
      'Key khong vao log/chat/clipboard/goi chan doan/sao luu; form nhap la trang Bat dau tren may (loopback).',
    ],
    betaConditions: [
      'Moi nguoi thu dung tai khoan/thu muc nha rieng, khong dung chung key voi Ethan hay nguoi thu khac.',
      'Chi dung key free/trial khong phuong thuc thanh toan; nghi lo key thi thu hoi tren trang nha cung cap ngay.',
      'Het beta hoac dung beta: xoa key khoi may nguoi thu va thu hoi tren trang nha cung cap.',
    ],
    notice: 'Key chi luu tren may nay: uu tien kho khoa he dieu hanh khi dung duoc, khong dung duoc thi file quyen rieng tu (0600) va CAI bao ro. Ai vao duoc tai khoan cua ban khi may dang mo thi van doc duoc key, nen hay khoa may va dung tai khoan rieng.',
  };
}
function keySpecFor(provider) { return deriveKeyProvider(String(provider ?? '')); }
export function deleteKeyEntry({ dir, provider, keyStoreRunner, env = process.env } = {}) {
  const spec = keySpecFor(provider);
  if (!spec || !dir) return { ok: false, reason: 'KEY_PROVIDER_INVALID' };
  let existed = false;
  try { fs.unlinkSync(path.join(dir, spec.envFile)); existed = true; } catch { /* khong co file env */ }
  let hadMarker = false;
  try { fs.unlinkSync(path.join(dir, spec.provider + '.keystore.json')); hadMarker = true; } catch { /* khong co dau kho */ }
  // Xoa ca trong kho he thong neu doc duoc kho; khong doc duoc kho thi
  // bao ro co the con ban trong kho, khong tuyen bo da xoa sach.
  const cleared = clearSecret({ provider: spec.provider, env, runner: keyStoreRunner });
  if (cleared.ok) existed = existed || hadMarker;
  const leftover = hadMarker && !cleared.ok;
  return { ok: true, provider: spec.provider, status: existed ? 'deleted' : 'not-found',
    backend: cleared.ok ? 'secret-service+file-0600' : 'file-0600',
    notice: leftover
      ? `Da xoa file key ${spec.label}, nhung kho khoa he dieu hanh chua mo duoc nen ban trong kho co the con; ban mo khoa kho dang nhap roi xoa lai giup CAI.`
      : existed ? `Da xoa key ${spec.label} khoi may nay.` : `May nay chua co key ${spec.label} de xoa.` };
}

// Doc key de dung: dau thu hoi chan truoc; uu tien kho he thong khi co
// dau kho hoac kho doc duoc, lui file env 600 cho key cu. Tra ca noi luu
// + ly do de noi goi bao dung trang thai, khong doan.
export function readKeyValue({ dir, provider, keyStoreRunner, env = process.env } = {}) {
  const spec = keySpecFor(provider);
  if (!spec || !dir) return { ok: false, value: null, backend: null, reason: 'KEY_PROVIDER_INVALID' };
  if (isKeyRevoked({ dir, provider: spec.provider })) {
    return { ok: false, value: null, backend: null, reason: 'KEY_REVOKED' };
  }
  let marker = false;
  try { fs.accessSync(path.join(dir, spec.provider + '.keystore.json')); marker = true; } catch { /* key cu o file */ }
  const fromStore = lookupSecret({ provider: spec.provider, env, runner: keyStoreRunner });
  if (fromStore.ok && fromStore.value) {
    return { ok: true, value: fromStore.value, backend: 'secret-service', reason: null };
  }
  if (marker) {
    return { ok: false, value: null, backend: 'secret-service', reason: fromStore.reason ?? 'not-found' };
  }
  try {
    const raw = fs.readFileSync(path.join(dir, spec.envFile), 'utf8');
    const m = raw.match(new RegExp('^' + spec.envVar + "='((?:[^']|'\\\\'')*)'\\s*$", 'm'));
    if (m) return { ok: true, value: m[1].replace(/'\\\\''/g, "'"), backend: 'file-0600', reason: null };
    return { ok: false, value: null, backend: 'file-0600', reason: 'KEY_FILE_UNPARSEABLE' };
  } catch {
    return { ok: false, value: null, backend: 'file-0600', reason: 'not-found' };
  }
}
export function isKeyRevoked({ dir, provider } = {}) {
  const spec = keySpecFor(provider);
  if (!spec || !dir) return true;
  try { fs.accessSync(path.join(dir, spec.provider + '.revoked.json')); return true; } catch { return false; }
}
// Thu hoi: xoa key + dat dau thu hoi de duong dung key chan ngay ke ca khi
// file env bi chep lai; chi luu key moi qua form moi go dau thu hoi.
export function revokeKeyEntry({ dir, provider, now = Date.now(), keyStoreRunner, env = process.env } = {}) {
  const spec = keySpecFor(provider);
  if (!spec || !dir) return { ok: false, reason: 'KEY_PROVIDER_INVALID' };
  deleteKeyEntry({ dir, provider: spec.provider, keyStoreRunner, env });
  writeAtomic(path.join(dir, spec.provider + '.revoked.json'),
    JSON.stringify({ provider: spec.provider, revokedAt: now }) + '\n', 0o600);
  return { ok: true, provider: spec.provider, status: 'revoked',
    notice: `Da thu hoi key ${spec.label} tren may nay va chan dung lai. Ban thu hoi them tren trang nha cung cap neu key co the da lo.` };
}
// Doi key (rotate): ghi nguyen tu key moi, go dau thu hoi, khong tra key ra.
export function rotateKeyEntry({ dir, provider, key, keyStore, keyStoreRunner, env = process.env, now = Date.now() } = {}) {
  const spec = keySpecFor(provider);
  const value = String(key ?? '').trim();
  if (!spec || !dir) return { ok: false, reason: 'KEY_PROVIDER_INVALID' };
  if (!value || value.length > 4096 || /[\r\n\0]/.test(value)) {
    return { ok: false, reason: 'KEY_INVALID', notice: 'Key moi trong hoac chua ky tu xuong dong nen CAI giu nguyen key cu.' };
  }
  // WS1001: doi key cung uu tien kho he thong nhu luu moi; che do bat
  // buoc kho ma kho loi thi giu nguyen key cu, khong luu file thay the.
  const { mode } = keyStoreMode({ keyStore, env, dir });
  let backend = 'file-0600';
  let fallbackReason = null;
  if (mode !== 'file') {
    const stored = storeSecret({ provider: spec.provider, value, env, runner: keyStoreRunner });
    if (stored.ok) backend = 'secret-service';
    else if (mode === 'secret-service') {
      return { ok: false, reason: 'KEY_STORE_UNAVAILABLE', notice: `Kho khóa hệ điều hành chưa dùng được (${keyStoreReasonNotice(stored.reason)}) nên CAI giữ nguyên key cũ, chưa đổi gì cả.` };
    } else fallbackReason = stored.reason;
  }
  if (backend === 'secret-service') {
    writeAtomic(path.join(dir, spec.provider + '.keystore.json'),
      JSON.stringify({ provider: spec.provider, backend: 'secret-service', service: 'cai', at: now }) + '\n', 0o600);
    try { fs.unlinkSync(path.join(dir, spec.envFile)); } catch { /* chua co file env */ }
  } else {
    const quoted = "'" + value.replace(/'/g, "'\\''") + "'";
    writeAtomic(path.join(dir, spec.envFile), `${spec.envVar}=${quoted}\n`, 0o600);
    try { fs.unlinkSync(path.join(dir, spec.provider + '.keystore.json')); } catch { /* chua co dau kho */ }
  }
  try { fs.unlinkSync(path.join(dir, spec.provider + '.revoked.json')); } catch { /* chua thu hoi */ }
  return { ok: true, provider: spec.provider, status: 'rotated', backend,
    notice: backend === 'secret-service'
      ? `Da doi key ${spec.label} va luu vao kho khoa he dieu hanh tren may nay. Key cu ban thu hoi tren trang nha cung cap.`
      : `Da doi key ${spec.label} tren may nay trong file quyen rieng tu (0600), chua vao kho khoa he dieu hanh${fallbackReason ? ` vi ${keyStoreReasonNotice(fallbackReason)}` : ''}. Key cu ban thu hoi tren trang nha cung cap.` };
}
