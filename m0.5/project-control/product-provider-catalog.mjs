// WS895: catalog provider free/trial tach khoi
// product-free-providers.mjs de product-provider-attributes.mjs
// (hoc runtime) doc catalog ma khong tao vong import
// free-providers <-> attributes (ws732 import graph acyclic).
// Noi dung catalog giu nguyen WS864/865/891/893; module cu
// re-export de caller/test cu khong doi.
export const FREE_PROVIDER_CATALOG = Object.freeze({
  sambanova: Object.freeze({
    provider: 'sambanova', envVar: 'SAMBANOVA_API_KEY', host: 'api.sambanova.ai',
    cost_class: 'FREE', classification: 'FREE_CONDITIONAL_PREVIEW',
    edison_p0: true, terms_reviewed_at: '2026-12-25T00:00:00+07:00',
    quota_period: 'day', cap_units: 160_000, cap_unit: 'token/ngay/model',
    cap_requests: 16, endpoints: Object.freeze(['/v1/chat/completions']),
    models: Object.freeze(['gpt-oss-120b', 'gemma-4-31B-it']),
    free_limit: '20 req/phut, 20 req/ngay, 200k token/ngay/model (Preview, chi plan/review cong khai); payment method xuat hien la tu tat',
    internal_cap: '80%: 16 req/ngay/model, 160k token/ngay/model, max_tokens <= 4096',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  tavily: Object.freeze({
    provider: 'tavily', envVar: 'TAVILY_API_KEY', host: 'api.tavily.com',
    cost_class: 'FREE', classification: 'FREE_PERIODIC',
    edison_p0: true, terms_reviewed_at: '2026-12-25T00:00:00+07:00',
    quota_period: 'month', cap_units: 800, cap_unit: 'credits/thang',
    endpoints: Object.freeze(['/search']),
    models: Object.freeze(['search-basic']),
    free_limit: '1000 credits/thang dinh ky, pay-as-you-go tat',
    internal_cap: '80%: 800 credits/thang, chi search basic (1 credit), toi da 5 ket qua',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  cohere: Object.freeze({
    provider: 'cohere', envVar: 'COHERE_API_KEY', host: 'api.cohere.com',
    cost_class: 'TRIAL', classification: 'TRIAL_PROTOTYPE_ONLY',
    edison_p0: true, terms_reviewed_at: '2026-12-25T00:00:00+07:00',
    quota_period: 'month', cap_units: 800, cap_unit: 'calls/thang',
    endpoints: Object.freeze(['/v2/embed', '/v2/rerank']),
    models: Object.freeze(['embed-v4.0', 'rerank-v3.5']),
    free_limit: '1000 calls/thang, trial/prototype only, khong production/beta that/thuong mai',
    internal_cap: '80%: 800 calls/thang, chi embed/rerank prototype',
    recheck_by: '2027-03-25T23:59:59+07:00',
  }),
  exa: Object.freeze({
    provider: 'exa', envVar: 'EXA_API_KEY', host: 'api.exa.ai',
    cost_class: 'GIFTED', classification: 'FREE_CREDIT_GIFTED_PERIODIC',
    edison_p0: true, terms_reviewed_at: '2026-12-25T00:00:00+07:00',
    quota_period: 'month', cap_units: 2000, cap_unit: 'lite search/thang',
    cap_usd: 8, endpoints: Object.freeze(['/search']),
    models: Object.freeze(['search-lite']),
    free_limit: 'credit $10/thang dinh ky + bonus onboarding mot lan tach rieng (so du $20), khong the, khong FREE thuan',
    internal_cap: '80%: tran $8/10 credit thang = 2000 lite search/thang, toi da 10 ket qua; khong dung bonus onboarding vuot tran thang',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  jina: Object.freeze({
    provider: 'jina', envVar: 'JINA_API_KEY', host: 'api.jina.ai',
    cost_class: 'GIFTED', classification: 'GIFTED_TRIAL_FINITE_NONCOMMERCIAL',
    edison_p0: true, terms_reviewed_at: '2026-12-25T00:00:00+07:00',
    quota_period: 'lifetime', cap_units: 9_500_000, cap_unit: 'token tron doi',
    endpoints: Object.freeze(['/v1/embeddings', '/v1/rerank']),
    models: Object.freeze(['jina-embeddings-v5-text-small', 'jina-reranker-v3.5']),
    free_limit: '10M token huu han mot lan, non-commercial, 100 RPM, auto top-up tat',
    internal_cap: '95% huu han: toi da 9,5M token tron doi, chi embedding/rerank non-commercial (khong Reader/Search host khac)',
    recheck_by: '2027-03-25T23:59:59+07:00',
  }),
  // WS865: 4 provider search/data Ethan dan key 2026-12-25.
  langsearch: Object.freeze({
    provider: 'langsearch', envVar: 'LANGSEARCH_API_KEY', host: 'api.langsearch.com',
    cost_class: 'FREE', endpoints: Object.freeze(['/v1/web-search']),
    models: Object.freeze(['web-search']),
    free_limit: 'Free Plan $0, han token/ngay (khong cong bo so), reset 00:00 UTC, 5 RPS tai khoan moi',
    internal_cap: '100 req/ngay, toi da 5 ket qua, chi snippet (khong full text/highlights)',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  duang: Object.freeze({
    provider: 'duang', envVar: 'DUANG_API_KEY', host: 'api.duang.ai',
    cost_class: 'GIFTED', endpoints: Object.freeze(['/mcp']),
    models: Object.freeze(['mcp-discover-inspect']),
    free_limit: '$1 credit mot lan, khong the, khong auto-recharge; call data tra theo capability',
    internal_cap: 'chi MCP initialize/tools-list/discover/inspect; DENY call/get_call/connect_account',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  serper: Object.freeze({
    provider: 'serper', envVar: 'SERPER_API_KEY', host: 'google.serper.dev',
    cost_class: 'GIFTED', endpoints: Object.freeze(['/search']),
    models: Object.freeze(['google-search']),
    free_limit: '2500 query mot lan khong the, khong tai khoan thu hai',
    internal_cap: '2000 credits tong, toi da 10 ket qua (1 credit), chi /search',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  firecrawl: Object.freeze({
    provider: 'firecrawl', envVar: 'FIRECRAWL_API_KEY', host: 'api.firecrawl.dev',
    cost_class: 'FREE', endpoints: Object.freeze(['/v2/scrape', '/v2/search']),
    models: Object.freeze(['scrape-markdown', 'search']),
    free_limit: '1000 credits/thang khong the, khong rollover, het han 402 neu khong co the',
    internal_cap: '800 credits/thang; scrape markdown 1 credit/trang, search 2 credits/10 ket qua',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS891: Steel.dev Ethan dan key 2026-12-25. Launch $0/thang +
  // usage, $30 credit mot lan han 90 ngay, khong the; scrape
  // $5/1000 lan + thoi gian trinh duyet $0.10/gio (toi da 45s/lan).
  // GIFTED huu han, khong FREE thuan; proxy/captcha/stealth can nap
  // $10 paid credits de xac minh -> cam tuyet doi. Het credit/90
  // ngay thi DENY + loai, khong nap/top-up/paid fallback.
  steel: Object.freeze({
    provider: 'steel', envVar: 'STEEL_API_KEY', host: 'api.steel.dev',
    cost_class: 'GIFTED', classification: 'GIFTED_CREDIT_FINITE_90D',
    endpoints: Object.freeze(['/v1/scrape']),
    models: Object.freeze(['scrape-markdown']),
    free_limit: '$30 credit mot lan han 90 ngay, Launch $0/thang khong the; scrape $5/1000 + $0.10/gio trinh duyet',
    internal_cap: '1000 scrape tong (<=~$6.25 worst-case, duoi 80% credit); chi markdown trang cong khai, cam proxy/captcha/screenshot/pdf/session/dang nhap',
    recheck_by: '2027-03-25T23:59:59+07:00',
  }),
  // WS893: Z.ai (Ethan dan key 2026-12-25, verify that glm-4.5-flash
  // HTTP 200 chi phi 0 USD). Bang gia chinh thuc docs.z.ai ghi
  // glm-4.5-flash + glm-4.7-flash Free; model khac tra phi tren
  // cung key/endpoint nen DENY ngoai allowlist truoc mang.
  zai: Object.freeze({
    provider: 'zai', envVar: 'ZAI_API_KEY', host: 'api.z.ai',
    cost_class: 'FREE', classification: 'FREE_FLASH_MODELS',
    terms_reviewed_at: '2026-12-25T00:00:00+07:00',
    quota_period: 'day', cap_units: 160_000, cap_unit: 'token/ngay/model',
    cap_requests: 16, endpoints: Object.freeze(['/api/paas/v4/chat/completions']),
    models: Object.freeze(['glm-4.5-flash', 'glm-4.7-flash']),
    free_limit: 'glm-4.5-flash/glm-4.7-flash Free theo bang gia chinh thuc; gioi han toc do khong cong bo ro',
    internal_cap: '16 req/ngay/model, 160k token/ngay/model, max_tokens <= 4096, chi du lieu cong khai/da loc',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS903: Gonka Broker (Ethan dan key 2026-12-26, verify that
  // DeepSeek-V4-Flash HTTP 200 dap 42, 11 token). Trang chinh thuc
  // gonkabroker.com/free-llm-api: >=1M token/thang moi model, gia
  // han ngay 1, khong the, free tieu truoc paid; kich hoat free can
  // xac minh SMS (1 free/so). Model khac (GPT/Claude...) tra phi
  // tren cung key/endpoint -> allowlist hep 3 model mo, DENY ngoai
  // allowlist truoc mang. Mang GPU phi tap trung, tuyen bo khong luu
  // prompt chua kiem chung doc lap -> chi cong khai/da loc.
  // Khong API so du: bat buoc xac nhan khong nap tien/PAYG
  // (edison_p0) + tran 80% de khong cham paid khi free het.
  gonkabroker: Object.freeze({
    provider: 'gonkabroker', envVar: 'GONKABROKER_API_KEY',
    host: 'proxy.gonkabroker.com',
    cost_class: 'FREE', classification: 'FREE_MONTHLY_SMS_VERIFIED',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 800_000, cap_unit: 'token/thang',
    endpoints: Object.freeze(['/v1/chat/completions']),
    models: Object.freeze(['deepseek-ai/DeepSeek-V4-Flash-0731',
      'zai-org/GLM-5.3-Flash', 'MiniMaxAI/MiniMax-M2.7']),
    free_limit: '>=1M token/thang gia han ngay 1, khong the, free tieu truoc; kich hoat can SMS, ~6 req/phut free',
    internal_cap: '80%: 800k token/thang reserve worst-case, max_tokens <= 4096, chi du lieu cong khai/da loc, xac nhan khong nap tien',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS904: FPT AI Factory (key local fpt.env, verify that 2026-12-26:
  // GET token-api.fpt.ai/v1/models 200; chat GLM-5.4 200 dap 42,
  // 41 token, ~110s, response model ghi GLM-5.3, khong truong chi
  // phi). Bang gia factory.fpt.ai/pricing: GLM-5.4 $0.00/$0.00,
  // Z.ai:GLM-5.4 $1.40/$4.40 va moi model khac tra phi -> allowlist
  // DUY NHAT GLM-5.4. FPT thuong can credits/nap tien, $0 co the la
  // khuyen mai: edison_p0=true de gate bat buoc xac nhan khong nap
  // tien/PAYG con han (30 ngay) + dieu khoan chua cu, thieu thi
  // DENY truoc mang ke ca route tu dong.
  fpt: Object.freeze({
    provider: 'fpt', envVar: 'FPT_API_KEY', host: 'token-api.fpt.ai',
    cost_class: 'FREE', classification: 'FREE_CONDITIONAL_PROMO',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'day', cap_units: 160_000, cap_unit: 'token/ngay',
    cap_requests: 16, endpoints: Object.freeze(['/v1/chat/completions']),
    models: Object.freeze(['GLM-5.4']),
    free_limit: 'GLM-5.4 $0.00/$0.00 theo bang gia chinh thuc factory.fpt.ai/pricing; Z.ai:GLM-5.4 $1.40/$4.40, model khac tra phi; $0 co the la khuyen mai',
    internal_cap: '16 req/ngay + 160k token/ngay (reserve worst-case ledger), max_tokens <= 4096, chi du lieu cong khai/da loc, bat buoc xac nhan khong nap tien/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS906: CodeRouter TokenWatt promo (key local coderouter.env,
  // verify that 2026-12-26: POST www.coderouter.io/api/v1/chat/
  // completions model tokenwatt-qwen3.8-27b-opencode HTTP 200,
  // 2938ms, dap 42, 22 token, header x-coderouter-cost 0.000000,
  // x-coderouter-promo tokenwatt-free, x-coderouter-model khop).
  // Docs chinh thuc coderouter.io/docs/integrations: 5 model
  // TokenWatt mien phi den 2027-01-06T00:00Z tren moi plan ke ca
  // free trial, chi khi goi dung ten model (smart routing khong
  // bao gio gui toi chung); 100 req/tai khoan/ngay UTC dung chung
  // 5 model + 1 concurrent tu 2026-12-07, qua la 429. NGUY HIEM:
  // Direct mode co prepaid credit qua 100/ngay bi tinh gia list,
  // sau 2027-01-06 tinh gia list ($0.06/$2.00 per 1M Qwen3.8).
  // Vi vay TRIAL_PROMO_FREE + edison_p0=true: bat buoc xac nhan
  // khong prepaid credit/PAYG con han, thieu thi DENY truoc mang;
  // allowlist DUY NHAT 5 model tokenwatt, auto/smart/model tra
  // phi DENY truoc mang; tran noi bo 80 req + 800k token/ngay
  // DUNG CHUNG (ledger shared_daily_cap, khong tach theo model
  // de khong vuot 100/ngay); header cost phai dung 0 + promo
  // tokenwatt-free moi nhan ket qua. recheck_by = moc het promo:
  // qua 2027-01-06T00:00:00Z gate DENY cung (RECHECK_EXPIRED),
  // registry trial_expires_at cung moc de monitor tu go.
  coderouter: Object.freeze({
    provider: 'coderouter', envVar: 'CODEROUTER_API_KEY', host: 'www.coderouter.io',
    cost_class: 'TRIAL', classification: 'TRIAL_PROMO_FREE',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'day', cap_units: 800_000, cap_unit: 'token/ngay dung chung 5 model',
    cap_requests: 80, shared_daily_cap: true,
    endpoints: Object.freeze(['/api/v1/chat/completions']),
    models: Object.freeze(['tokenwatt-qwen3.8-27b', 'tokenwatt-qwen3.8-27b-pi',
      'tokenwatt-qwen3.8-27b-opencode', 'tokenwatt-qwen3.8-27b-hermes',
      'tokenwatt-qwen3.6-35b-a3b']),
    free_limit: '5 model TokenWatt mien phi den 2027-01-06T00:00Z moi plan ke ca free trial, chi khi goi dung ten model; 100 req/tai khoan/ngay UTC dung chung + 1 concurrent, qua la 429; Direct mode co prepaid credit qua 100/ngay hoac sau han bi tinh gia list',
    internal_cap: '80%: 80 req/ngay + 800k token/ngay dung chung 5 model (reserve worst-case ledger dung chung, san 10k token/req), max_tokens <= 4096, chi du lieu cong khai/da loc, bat buoc xac nhan khong prepaid credit/PAYG con han, header x-coderouter-cost phai = 0',
    recheck_by: '2027-01-06T00:00:00Z',
  }),
  // WS907: Freestyle sandbox VM cho kiem thu (Ethan chon
  // 2026-12-26). Gia chinh thuc freestyle.sh/pricing.md doc
  // 2026-12-26: Free $0, "Free never bills for usage", han muc
  // cung 200 vCPU-gio + 400 GiB-gio RAM + 60000 GiB-gio luu tru
  // + 50GB/thang, het han muc VM tam dung toi reset, khong
  // overage tra phi. Them the la tuy chon xac minh $1 hoan lai
  // (mo them han muc) -> CAI CAM them the; nguon ben thu ba do
  // khong the chi duoc 100 vCPU-gio/5 VM nen tran noi bo lay
  // 80% cua 100 vCPU-gio. VM mac dinh 4 vCPU/8GiB/32GB, toi da
  // Free 4/8/32. Chi du lieu cong khai/da loc, firewall rong
  // (khong mang), TTL/max-run khoa, xoa VM sau moi lan chay.
  // Chua co key local -> chua DONE_VERIFIED live; can Ethan
  // dang nhap OAuth tao token, dan hop nhap local + xac nhan
  // dashboard Free khong the/khong PAYG (edison_p0).
  freestyle: Object.freeze({
    provider: 'freestyle', envVar: 'FREESTYLE_API_KEY', host: 'api.freestyle.sh',
    cost_class: 'FREE', classification: 'FREE_SANDBOX_VM_HARD_CAP',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 288_000, cap_unit: 'vCPU-giay/thang',
    endpoints: Object.freeze(['/v5/vms', '/v5/vms/{id}/exec-await', '/v5/vms/{id}']),
    models: Object.freeze(['vm-default-4vcpu-8gib']),
    free_limit: 'Free $0 khong bao gio tinh phi vuot han muc; 200 vCPU-gio/400 GiB-gio/50GB thang, het thi tam dung; khong the co the chi 100 vCPU-gio',
    internal_cap: '80% cua 100 vCPU-gio khong the = 288000 vCPU-giay/thang reserve worst-case; 1 VM/lan, maxRun<=3600s, exec<=300s, firewall rong, xoa sau chay',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS923: Daytona sandbox (Ethan dang ky 2026-12-26, credit
  // tang 200 USD khong the; het credit la PAYG nen edison_p0,
  // chi routing khi xac nhan khong the/PAYG con han).
  daytona: Object.freeze({
    provider: 'daytona', envVar: 'DAYTONA_API_KEY', host: 'app.daytona.io',
    cost_class: 'GIFTED', classification: 'GIFTED_SANDBOX_CREDIT_200USD',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'lifetime', cap_units: 16_000,
    cap_unit: 'cent-USD tron doi (80% credit tang 200 USD)',
    endpoints: Object.freeze(['/api/sandbox', '/api/sandbox/{id}']),
    models: Object.freeze(['sandbox-default']),
    free_limit: 'Credit tang 200 USD mot lan, khong the; tinh theo giay 0.0504 USD/vCPU-gio + 0.0162 USD/GiB-gio; het credit chuyen PAYG',
    internal_cap: '80% credit = 160 USD reserve worst-case tron doi; 1 sandbox/lan, ttl<=60 phut, exec<=300s, networkBlockAll, xoa sau chay',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS908: Anubis Router (Ethan dan key 2026-12-26). Trang chinh
  // thuc anubisrouter.com/articles/free-ai-api-models (catalog
  // 2026-12-25): 12 model free khong the/khong credit, quota ngay
  // rieng tung model (het -> 429 free_quota_exhausted + resets_at),
  // gioi han kich thuoc moi call (vuot -> 400 free_input_limit).
  // Cung key/endpoint co model tra phi + nap credit tra truoc nen
  // allowlist hep 12 model free, DENY ngoai allowlist truoc mang,
  // edison_p0 bat xac nhan khong nap tien con han truoc routing.
  anubis: Object.freeze({
    provider: 'anubis', envVar: 'ANUBIS_API_KEY', host: 'api.anubisrouter.com',
    cost_class: 'FREE', classification: 'FREE_MODELS_DAILY_QUOTA',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'day', cap_units: 160_000, cap_unit: 'token/ngay/model',
    cap_requests: 16, endpoints: Object.freeze(['/v1/chat/completions']),
    models: Object.freeze(['qwen/qwen3-coder-plus', 'qwen/qwen3-max',
      'qwen/qwen3.6-plus', 'qwen/qwen3.7-plus', 'qwen/qwen3.7-flash',
      'qwen/qwen3.8-max-preview', 'google/gemma-4-31b-it',
      'google/gemma-4-26b-a4b-it', 'nvidia/nemotron-3-ultra-550b-a55b',
      'nvidia/nemotron-3.5-super-vl', 'cohere/command-a-reasoning',
      'cohere/north-mini-code']),
    free_limit: '12 model free khong the/khong credit, quota ngay/model khong cong bo so, gioi han kich thuoc/call',
    internal_cap: '16 req/ngay/model, 160k token/ngay/model, max_tokens <= 4096, chi du lieu cong khai/da loc',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS911: Routeway (Ethan dan key 2026-12-26). Docs chinh thuc
  // docs.routeway.ai/getting-started/models + /faq (doc
  // 2026-12-26): model duoi :free gia $0.00, tran 200 req/ngay
  // dung chung reset 00:00 UTC, 20 req/phut (trang rate-limits
  // ghi 5/phut, lay muc thap hon lam tran noi bo), 1 concurrent,
  // khong can the/so du. Cung key co model PAYG khong hau to
  // (can so du duong moi goi duoc) nen allowlist hep dung 6
  // model :free do that 2026-12-26 (pricing input/output/cache
  // deu 0), DENY model khong hau to :free truoc mang, edison_p0
  // bat xac nhan khong nap tien/so du PAYG con han truoc routing.
  routeway: Object.freeze({
    provider: 'routeway', envVar: 'ROUTEWAY_API_KEY', host: 'api.routeway.ai',
    cost_class: 'FREE', classification: 'FREE_MODELS_DAILY_QUOTA',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'day', cap_units: 1_600_000,
    cap_unit: 'token/ngay dung chung 6 model :free',
    cap_requests: 160, shared_daily_cap: true,
    endpoints: Object.freeze(['/v1/chat/completions']),
    models: Object.freeze(['gemma-4-26b-a4b-it-chimerax:free',
      'gemma-4-26b-a4b-it-darksoul:free',
      'gemma-4-26b-a4b-it-luminous:free',
      'gemma-4-26b-a4b-it-moonlight:free',
      'gemma-4-26b-a4b-it-musica:free',
      'gemma-4-26b-a4b-it-meromero:free']),
    free_limit: 'model duoi :free $0.00, 200 req/ngay dung chung reset 00:00 UTC, 5-20 req/phut, 1 concurrent, khong the/so du; model khong hau to la PAYG can so du',
    internal_cap: '80%: 160 req/ngay + 1,6tr token/ngay dung chung 6 model :free (reserve worst-case ledger dung chung, san 10k token/req), max_tokens <= 4096, chi du lieu cong khai/da loc',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS924: Deepgram GIFTED credit 200 USD tai khoan moi, khong
  // the (console kiem chung 2026-12-26: credit $200.00, Pay As
  // You Go, khong phuong thuc thanh toan). Trang gia noi credit
  // khong het han, tai lieu dev noi credit khuyen mai het han 1
  // nam -> CAI lay moc chat 2027-12-26, qua han DENY + tu go,
  // khong gia han/nap tien/gan the. Khong the thi het credit
  // API tra 402 dung an toan. Allowlist duy nhat nova-3 chep
  // loi; model/tinh nang khac (TTS/voice agent/add-on tinh phi
  // rieng) DENY truoc mang. edison_p0: bat xac nhan khong the/
  // PAYG con han truoc routing. Audio roi may -> chi cong
  // khai/da loc hoac Ethan chon gui, private/secret DENY.
  deepgram: Object.freeze({
    provider: 'deepgram', envVar: 'DEEPGRAM_API_KEY', host: 'api.deepgram.com',
    cost_class: 'GIFTED', classification: 'GIFTED_CREDIT_NO_CARD',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'lifetime', cap_units: 2_064_000,
    cap_unit: 'giay audio tron doi credit (80% cua ~43.000 phut Nova-3)',
    endpoints: Object.freeze(['/v1/listen']),
    models: Object.freeze(['nova-3']),
    free_limit: 'credit 200 USD mot lan tai khoan moi, khong the, ~43.000 phut Nova-3; het credit khong the thi 402 dung, khong tu tru tien',
    internal_cap: '80% credit: 2.064.000 giay audio tron doi reserve worst-case theo maxDurationSeconds khai truoc (toi da 1800s/luot), chi audio cong khai/da loc, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-12-26T23:59:59+07:00',
  }),
  // WS929: OCR.space FREE (Ethan gui 2026-12-26, kiem chung
  // freellmapihub + dieu khoan: 25.000 luot/thang + 500
  // luot/ngay/IP, file <=1MB, PDF <=3 trang, khong the/khong
  // dien thoai, chi email lay key; du lieu xoa sau xu ly,
  // khong train. Engine 3 chay ha tang doi tac + quota rieng
  // nen CAI chi Engine 2, chi anh cong khai/da loc, private/
  // secret DENY truoc mang. Cung key co goi PRO tra phi nen
  // edison_p0 bat xac nhan khong the/PAYG truoc routing, het
  // quota dung an toan khong paid fallback.
  ocrspace: Object.freeze({
    provider: 'ocrspace', envVar: 'OCR_SPACE_API_KEY', host: 'api.ocr.space',
    cost_class: 'FREE', classification: 'FREE_OCR_DAILY_QUOTA',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'day', cap_units: 400,
    cap_unit: 'luot OCR/ngay (80% tran 500/ngay/IP)',
    cap_requests: 400, shared_daily_cap: true,
    endpoints: Object.freeze(['/parse/image']),
    models: Object.freeze(['engine-2']),
    free_limit: '25.000 luot/thang, 500 luot/ngay/IP, file <=1MB, PDF <=3 trang, khong the/dien thoai, chi email lay key',
    internal_cap: '80%: 400 luot/ngay reserve worst-case ledger ngay, chi Engine 2, chi anh https cong khai/da loc khai truoc <=1MB, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS930: DeepL API Developer mien phi 1 trieu ky tu mot lan,
  // khong the, khong reset (dang ky kiem chung 2026-12-26: goi
  // Developer tong gia free, khong nhap the/thanh toan). Het
  // 1 trieu ky tu thi dung dich, khong tu tru tien; CAI khong
  // nang Growth/tra phi. Dieu khoan Developer cam du lieu ca
  // nhan -> chi van ban cong khai/da loc, private/secret DENY.
  // edison_p0: bat xac nhan khong the/PAYG con han truoc
  // routing. Allowlist duy nhat /v2/translate tren host free
  // api-free.deepl.com; dich file/glossary/style DENY.
  deepl: Object.freeze({
    provider: 'deepl', envVar: 'DEEPL_API_KEY', host: 'api-free.deepl.com',
    cost_class: 'GIFTED', classification: 'GIFTED_CREDIT_NO_CARD',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'lifetime', cap_units: 800_000,
    cap_unit: 'ky tu dich tron doi (80% cua 1 trieu ky tu mot lan)',
    endpoints: Object.freeze(['/v2/translate']),
    models: Object.freeze(['deepl-api-developer']),
    free_limit: '1.000.000 ky tu mot lan goi Developer, khong the, khong reset; het thi dung, khong tu tru tien',
    internal_cap: '80%: 800.000 ky tu tron doi reserve worst-case theo tong ky tu gui (toi da 10.000 ky tu/luot), chi van ban cong khai/da loc, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS931: Speechify TTS tieng Viet free 333K ky tu/thang
  // simba-3.5, khong the, het dung (freellmapihub 2026-12-26).
  // Chi van ban cong khai/da loc; private/secret DENY truoc
  // mang. edison_p0: xac nhan khong the/PAYG truoc routing.
  speechify: Object.freeze({
    provider: 'speechify', envVar: 'SPEECHIFY_API_KEY', host: 'api.speechify.ai',
    cost_class: 'FREE', classification: 'FREE_TTS_MONTHLY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 266_400,
    cap_unit: 'ky tu TTS/thang (80% cua 333K)',
    endpoints: Object.freeze(['/v1/audio/speech']),
    models: Object.freeze(['simba-3.5']),
    free_limit: '333.000 ky tu/thang simba-3.5, khong the, het dung khong tru tien',
    internal_cap: '80%: 266.400 ky tu/thang reserve worst-case theo ky tu gui (toi da 2.000/luot), chi van ban cong khai/da loc, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS931: Cloudflare Workers AI free 10.000 Neurons/ngay,
  // Workers Free het quota loi 429 khong overage; Workers Paid
  // vuot quota bi tinh tien nen edison_p0 bat xac nhan Free +
  // khong the/PAYG, chua xac nhan DENY truoc mang.
  cloudflare: Object.freeze({
    provider: 'cloudflare', envVar: 'CLOUDFLARE_API_TOKEN', host: 'api.cloudflare.com',
    cost_class: 'FREE', classification: 'FREE_WORKERS_AI_DAILY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'day', cap_units: 8_000, shared_daily_cap: true,
    cap_unit: 'neurons/ngay (80% cua 10.000)',
    endpoints: Object.freeze(['/client/v4/accounts/{id}/ai/run/{model}']),
    models: Object.freeze(['@cf/google/gemma-4-26b-a4b-it', '@cf/baai/bge-m3']),
    free_limit: '10.000 Neurons/ngay Workers Free, reset 00:00 UTC, het quota loi khong overage',
    internal_cap: '80%: 8.000 neurons/ngay reserve worst-case co dinh 1.000 neurons/luot viec nho, chi du lieu cong khai/da loc, bat buoc xac nhan Workers Free khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS931: LlamaParse free 10.000 credits/thang, tier fast
  // 1/trang cost_effective 3/trang; agentic/agentic_plus DENY.
  // Chi tai lieu cong khai/da loc (retention chua ro han xoa),
  // khong auto-reload/the; edison_p0 xac nhan truoc routing.
  llamaparse: Object.freeze({
    provider: 'llamaparse', envVar: 'LLAMAPARSE_API_KEY', host: 'api.cloud.llamaindex.ai',
    cost_class: 'FREE', classification: 'FREE_PARSE_MONTHLY_CREDITS',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 8_000,
    cap_unit: 'credits/thang (80% cua 10.000)',
    endpoints: Object.freeze(['/api/v2/parse', '/api/v2/parse/{id}']),
    models: Object.freeze(['fast', 'cost_effective']),
    free_limit: '10.000 credits/thang, fast 1/trang, cost_effective 3/trang, khong the',
    internal_cap: '80%: 8.000 credits/thang reserve worst-case theo so trang khai truoc (toi da 100 trang/luot), chi tai lieu https cong khai/da loc, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS936: Mapricot FREE 250.000 luot/30 ngay khong the
  // (verify live 2026-12-26 geocoding HTTP 200, 1 luot).
  // Chi geocoding search cong khai/da loc; places/routing/
  // ip-geolocation/tiles DENY o ban nay. Het free tra loi,
  // khong tu nap; edison_p0 xac nhan khong the truoc routing.
  mapricot: Object.freeze({
    provider: 'mapricot', envVar: 'MAPRICOT_API_KEY', host: 'api.mapricot.com',
    cost_class: 'FREE', classification: 'FREE_GEOCODING_MONTHLY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 200_000, shared_daily_cap: true,
    cap_unit: 'luot geocoding/thang (80% cua 250.000/30 ngay)',
    endpoints: Object.freeze(['/geocoding/v1/search']),
    models: Object.freeze(['geocoding-search']),
    free_limit: '250.000 luot/30 ngay dung chung, khong the, het free tra loi khong tu nap',
    internal_cap: '80%: 200.000 luot/thang reserve 1/luot, chi geocoding search q<=200 ky tu limit<=5, chi du lieu cong khai/da loc, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS936: Creatomate 50 credit free mot lan khong the
  // (verify live 2026-12-26 render anh png 480x270 HTTP 202
  // planned, 1 credit). Chi render ANH tu source chu (1
  // credit/anh), video/template/webhook DENY de worst-case
  // co dinh; ban free xem truoc <=480px. Het credit dung,
  // khong nang goi; edison_p0 xac nhan truoc routing.
  creatomate: Object.freeze({
    provider: 'creatomate', envVar: 'CREATOMATE_API_KEY', host: 'api.creatomate.com',
    cost_class: 'GIFTED', classification: 'GIFTED_CREDIT_NO_CARD',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'lifetime', cap_units: 40,
    cap_unit: 'credits tron doi (80% cua 50 credit free mot lan)',
    endpoints: Object.freeze(['/v2/renders']),
    models: Object.freeze(['image-render']),
    free_limit: '50 credit mot lan khong the, anh 1 credit, ban free xem truoc <=480px, het dung khong tru tien',
    internal_cap: '80%: 40 credits tron doi reserve 1/render anh source chu <=480px, video/template/webhook DENY, chi noi dung cong khai/da loc, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS936: Browserless Free 1.000 units/thang khong the
  // (verify live 2026-12-26 /content example.com HTTP 200).
  // Chi /content trang https cong khai; captcha/proxy/
  // unblock/function/session DENY. Het units tam dung thang
  // sau; edison_p0 xac nhan khong the truoc routing.
  browserless: Object.freeze({
    provider: 'browserless', envVar: 'BROWSERLESS_API_KEY', host: 'production-sfo.browserless.io',
    cost_class: 'FREE', classification: 'FREE_BROWSER_MONTHLY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 800, shared_daily_cap: true,
    cap_unit: 'units/thang (80% cua 1.000; reserve 4/luot = tran phien 2 phut)',
    endpoints: Object.freeze(['/content']),
    models: Object.freeze(['content']),
    free_limit: '1.000 units/thang khong the, het units tam dung den thang sau, khong overage',
    internal_cap: '80%: 800 units/thang reserve worst-case 4/luot, chi /content URL https cong khai, cam captcha/proxy/unblock/function/dang nhap, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS936: Zilliz free cluster 5GB/2,5tr vCU/thang khong
  // the (verify live 2026-12-26 describe RUNNING + list
  // collections HTTP 200 code 0). Chi doc describe/list;
  // ghi/xoa du lieu, cluster tra phi DENY. Trial 100 USD
  // khong dung. edison_p0 xac nhan truoc routing.
  zilliz: Object.freeze({
    provider: 'zilliz', envVar: 'ZILLIZ_API_KEY', host: 'api.cloud.zilliz.com',
    cost_class: 'FREE', classification: 'FREE_VECTOR_CLUSTER',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 2_000_000, shared_daily_cap: true,
    cap_unit: 'vCU/thang (80% cua 2,5tr; dem 1/luot doc)',
    endpoints: Object.freeze(['/v2/clusters/{id}', '/v2/vectordb/collections/list']),
    models: Object.freeze(['free-cluster']),
    free_limit: 'cluster free 5GB, 2,5tr vCU/thang, 5 collections, khong the; trial 100 USD khong dung lam nen',
    internal_cap: '80%: 2tr vCU/thang dem 1/luot, chi describe cluster + list collections (doc), ghi/xoa/search du lieu rieng DENY, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS943: Neon Free vinh vien khong the (chinh thuc neon.com:
  // 100 CU-hours + 1GB/project/thang, het han treo compute
  // khong tru tien; verify live 2026-12-26 SELECT 1 HTTP 200
  // ap-southeast-1). Chi ping SELECT 1 doc; ghi/xoa/DDL DENY.
  neon: Object.freeze({
    provider: 'neon', envVar: 'NEON_DATABASE_URL', host: 'aws.neon.tech',
    cost_class: 'FREE', classification: 'FREE_POSTGRES_MONTHLY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 8_000, shared_daily_cap: true,
    cap_unit: 'luot ping/thang (tran noi bo, duoi han 100 CU-hours free)',
    endpoints: Object.freeze(['/sql']),
    models: Object.freeze(['postgres-select-1']),
    free_limit: 'Free $0 vinh vien khong the, 100 CU-hours + 1GB/project/thang, het han treo compute khong tru tien',
    internal_cap: 'tran noi bo 8.000 luot/thang reserve 1/luot, chi SELECT 1 co dinh qua HTTP SQL, ghi/xoa/DDL DENY, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS943: Healthchecks Hobbyist $0 khong the (chinh thuc
  // healthchecks.io/pricing: 20 checks; verify live 2026-12-26
  // ping check CAI hourly HTTP 200 OK). Chi ping dung check
  // da tao; tao/xoa check, SMS/phone credits DENY.
  healthchecks: Object.freeze({
    provider: 'healthchecks', envVar: 'HEALTHCHECKS_PING_URL', host: 'hc-ping.com',
    cost_class: 'FREE', classification: 'FREE_HEARTBEAT_CHECKS',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 8_000, shared_daily_cap: true,
    cap_unit: 'ping/thang (tran noi bo; Hobbyist 20 checks $0)',
    endpoints: Object.freeze(['/{id}']),
    models: Object.freeze(['ping']),
    free_limit: 'Hobbyist $0/thang khong the, 20 checks, 100 log entries/check, khong SMS/phone credits',
    internal_cap: 'tran noi bo 8.000 ping/thang reserve 1/luot, chi GET ping URL hc-ping.com/<uuid> da tao, tao/xoa check DENY, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS943: Better Stack free khong the (chinh thuc
  // betterstack.com: 10 monitors + heartbeats, 1 status page;
  // verify live 2026-12-26 list monitors HTTP 200, 1 monitor
  // up). Chi doc danh sach monitor; tao/sua/xoa, logs/traces
  // PAYG, responder DENY.
  betterstack: Object.freeze({
    provider: 'betterstack', envVar: 'BETTERSTACK_API_KEY', host: 'uptime.betterstack.com',
    cost_class: 'FREE', classification: 'FREE_UPTIME_MONITORS',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 800, shared_daily_cap: true,
    cap_unit: 'luot doc/thang (tran noi bo; free 10 monitors/heartbeats)',
    endpoints: Object.freeze(['/api/v2/monitors']),
    models: Object.freeze(['monitors-list']),
    free_limit: 'Free $0 khong the, 10 monitors + heartbeats, 1 status page, check 3 phut; PAYG/responder tra phi khong dung',
    internal_cap: 'tran noi bo 800 luot/thang reserve 1/luot, chi GET list monitors (tra so luong/trang thai, khong ten/URL), ghi/xoa/logs DENY, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS943: Cartesia Free khong the (chinh thuc cartesia.ai/
  // pricing: 20.000 credits/thang, overage khong co tren Free,
  // het credit chan request; verify live 2026-12-26 TTS tieng
  // Viet 8 ky tu HTTP 200 wav). Chi TTS sonic-3, 1 credit/ky
  // tu; voice agent/clone/STT DENY. Free khong thuong mai.
  cartesia: Object.freeze({
    provider: 'cartesia', envVar: 'CARTESIA_API_KEY', host: 'api.cartesia.ai',
    cost_class: 'FREE', classification: 'FREE_TTS_CREDITS_MONTHLY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 16_000, shared_daily_cap: true,
    cap_unit: 'credits/thang (80% cua 20.000; 1 credit/ky tu TTS)',
    endpoints: Object.freeze(['/tts/bytes']),
    models: Object.freeze(['sonic-3']),
    free_limit: 'Free $0 khong the, 20.000 credits/thang TTS/STT, overage khong co tren Free, khong thuong mai',
    internal_cap: '80%: 16.000 credits/thang reserve theo so ky tu (toi da 2.000/luot), chi TTS sonic-3 tieng Viet/Anh noi dung cong khai/da loc, agent/clone/STT DENY, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
  // WS947: OnlineCompiler Free khong the (chinh thuc
  // onlinecompiler.io/pricing, doi chieu 2026-12-26: $0,
  // 100.000 runs/thang, 60/phut, 4 dong thoi, 512MB/run;
  // vuot han dung HTTP 429 den dau thang sau UTC, khong
  // overage/tu charge; verify live 2026-12-26 python-3.14
  // print(1+1) HTTP 200 output 2). Chi chay code cong
  // khai/da loc qua run-code-sync; run-tests/judge/MCP/
  // widget/async callback/files/args DENY o ban nay.
  // Code/output luu trong lich su chay cua tai khoan ->
  // private/secret DENY truoc mang.
  onlinecompiler: Object.freeze({
    provider: 'onlinecompiler', envVar: 'ONLINECOMPILER_API_KEY', host: 'api.onlinecompiler.io',
    cost_class: 'FREE', classification: 'FREE_CODE_RUNS_MONTHLY',
    edison_p0: true, terms_reviewed_at: '2026-12-26T00:00:00+07:00',
    quota_period: 'month', cap_units: 80_000, shared_daily_cap: true,
    cap_unit: 'runs/thang (80% cua 100.000; 1 run/luot chay)',
    endpoints: Object.freeze(['/api/run-code-sync/']),
    models: Object.freeze(['python-3.14', 'nodejs-24', 'gcc-15', 'g++-15', 'g++-15-cpp20', 'go-1.26']),
    free_limit: 'Free $0 khong the, 100.000 runs/thang, 60/phut, 4 dong thoi, 512MB/run, vuot han HTTP 429 khong charge, reset dau thang UTC',
    internal_cap: '80%: 80.000 runs/thang reserve 1/luot, toi da 48/phut trong tien trinh, code/input toi da 64KB, chi run-code-sync code cong khai/da loc, run-tests/judge/MCP/widget/files/args/private/secret DENY, bat buoc xac nhan khong the/PAYG con han',
    recheck_by: '2027-02-23T23:59:59+07:00',
  }),
});
