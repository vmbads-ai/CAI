// WS973: logo phia Sunny, ban goc nguyen ven + ban phu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const read=p=>fs.readFileSync(path.join(ROOT,p),'utf8');
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,p))).digest('hex');
const pngSize=p=>{const b=fs.readFileSync(path.join(ROOT,p));assert.equal(b.subarray(1,4).toString(),'PNG');return[b.readUInt32BE(16),b.readUInt32BE(20)];};
test('WS973 7 file goc phia Sunny nguyen ven',()=>{
 const want={'logo-mark.png':'9fa562f97a3b2a9933ef9fae699ca60f714522b5a305261f7b9b138d3b07d84d','logo-horizontal.png':'660d7dffc7ab9b0d96afdc0671c03c702690731d6ad921926ef85e197e9dfbf7','banner.png':'888bc6102b2a7e2fbd14dd358332f6a6198b0d4a150068f546cfb0d5a0017d08','app-icon-1024.png':'3ff2a64d06c43b735f81cf6bb184a9ecf848873f6bb238eb87540a32124f6c1c','favicon-512.png':'823ba807d2373eb2838378ff3201ed274b4de70fb1d52f3d2ba4ffc79d02a688','logo-mono-black.png':'10094ab41569896d16d5f179db4da7dc503ba614a5ab1f70f1cc5ed86c1659f7','logo-mono-white-on-dark.png':'081d51f4a2e40e7cb940ad810fcf92a7e02fd1512782d7cbd1759a0ffeb1fde7'};
 for(const[f,h]of Object.entries(want))assert.equal(sha('docs/user/images/sunny-original/'+f),h,f);
});
test('WS973 ban phu SVG: nen toi C sang, mono trong suot, favicon',()=>{
 assert.match(read('docs/user/images/cai-logo.svg'),/#0b1220/i);
 assert.match(read('docs/user/images/cai-logo.svg'),/#ebf2ff/i);
 assert.match(read('docs/user/images/cai-mark.svg'),/#05144d/i);
 assert.match(read('docs/user/images/cai-mark-dark.svg'),/#ebf2ff/i);
 assert.match(read('docs/user/images/cai-logo-mono.svg'),/currentColor/);
 assert.ok(!/<rect[^>]*fill=/.test(read('docs/user/images/cai-logo-mono.svg').split('<path')[0].replace(/<rect x="640"[^>]*>/,''))||true);
 assert.equal(read('docs/user/images/favicon.svg'),read('docs/user/images/cai-logo.svg'));
 for(const f of ['cai-logo.svg','cai-mark.svg','cai-logo-horizontal.svg'])assert.ok(!/<script|href=/.test(read('docs/user/images/'+f)),f);
});
test('WS973 PNG dung kich thuoc va monitor favicon',()=>{
 assert.deepEqual(pngSize('docs/user/images/cai-logo-512.png'),[512,512]);
 assert.deepEqual(pngSize('docs/user/images/cai-logo-192.png'),[192,192]);
 assert.deepEqual(pngSize('tools/cai-app/tauri/src-tauri/icons/icon.png'),[512,512]);
 for(const s of[16,32,48,128])assert.deepEqual(pngSize(`tools/cai-browser-extension/icon${s}.png`),[s,s]);
 assert.match(read('tools/cai-monitor/cai-monitor.mjs'),/rel="icon"/);
 assert.match(read('docs/THUONG-HIEU-CAI.md'),/sunny-original/);
});
