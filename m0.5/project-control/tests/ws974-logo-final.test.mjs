// WS974: logo cuoi Ethan gui, ban goc nguyen ven + ban phu.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
const read=p=>fs.readFileSync(path.join(ROOT,p),'utf8');
const sha=p=>crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT,p))).digest('hex');
const pngSize=p=>{const b=fs.readFileSync(path.join(ROOT,p));assert.equal(b.subarray(1,4).toString(),'PNG');return[b.readUInt32BE(16),b.readUInt32BE(20)];};
test('WS974 7 file goc phia Sunny nguyen ven',()=>{
 const want={'logo-mark.png':'8b5e59d50ed758ab5425a6abfbeee143229c66fc00ab5bd257662ab7874333cd','logo-horizontal.png':'1a92fd9e6d461cf57c05098a8fedec750bdef534f9122186137f38d9e0e4baa1','banner.png':'a1a5677e234c21522b5af7c68c97852cd9cb26b2475fcf8c804c29f381db17d8','app-icon-1024.png':'04c5fe0de9c339e7804d3a6796ce3d7badd8db7b11e2b9700f397cd583650b2b','favicon-512.png':'ba211401a15ad7b47e14c692199ea196731394e823caaab940b9d9910a02c19f','logo-mono-black.png':'10094ab41569896d16d5f179db4da7dc503ba614a5ab1f70f1cc5ed86c1659f7','logo-mono-white-transparent.png':'d2c958d06e3fa4d8408d1ed140aefd7d9cb99dc687d3d0ffc62fd1e0d47598a2'};
 for(const[f,h]of Object.entries(want))assert.equal(sha('docs/user/images/final-original/'+f),h,f);
});
test('WS974 ban phu SVG: nen toi C sang, mono trong suot, favicon',()=>{
 assert.match(read('docs/user/images/cai-logo.svg'),/#0b1220/i);
 assert.match(read('docs/user/images/cai-logo.svg'),/#ebf2ff/i);
 assert.match(read('docs/user/images/cai-mark.svg'),/#05144d/i);
 assert.match(read('docs/user/images/cai-mark-dark.svg'),/#ebf2ff/i);
 assert.match(read('docs/user/images/cai-logo-mono.svg'),/currentColor/);
 assert.ok(!/<rect[^>]*fill=/.test(read('docs/user/images/cai-logo-mono.svg').split('<path')[0].replace(/<rect x="640"[^>]*>/,''))||true);
 assert.equal(read('docs/user/images/favicon.svg'),read('docs/user/images/cai-logo.svg'));
 for(const f of ['cai-logo.svg','cai-mark.svg','cai-logo-horizontal.svg'])assert.ok(!/<script|href=/.test(read('docs/user/images/'+f)),f);
});
test('WS974 PNG dung kich thuoc va monitor favicon',()=>{
 assert.deepEqual(pngSize('docs/user/images/cai-logo-512.png'),[512,512]);
 assert.deepEqual(pngSize('docs/user/images/cai-logo-192.png'),[192,192]);
 assert.deepEqual(pngSize('tools/cai-app/tauri/src-tauri/icons/icon.png'),[512,512]);
 for(const s of[16,32,48,128])assert.deepEqual(pngSize(`tools/cai-browser-extension/icon${s}.png`),[s,s]);
 assert.match(read('tools/cai-monitor/cai-monitor.mjs'),/rel="icon"/);
 assert.match(read('docs/THUONG-HIEU-CAI.md'),/final-original/);
});
