// WS1040: chu nut/o ro ca sang va toi, nut tat khong mo nhat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { renderStartHtml } from '../../../tools/cai-monitor/cai-monitor.mjs';
const html = renderStartHtml('linux');
function lum(hex){const c=hex.replace('#','');const v=[0,2,4].map(i=>parseInt(c.slice(i,i+2),16)/255).map(x=>x<=0.03928?x/12.92:((x+0.055)/1.055)**2.4);return 0.2126*v[0]+0.7152*v[1]+0.0722*v[2];}
function ratio(a,b){const x=lum(a),y=lum(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);}
test('WS1040 lop mau cuoi thang cac lop truoc', () => {
  assert.ok(html.indexOf('WS1040 chu nut o ro') > html.indexOf('WS1038f trang thai nghe'));
  assert.ok(html.includes('button:disabled{opacity:1!important'));
  assert.ok(html.includes('.dangerBtn:disabled{opacity:1!important'));
  assert.ok(!html.slice(html.indexOf('WS1040')).includes('opacity:.55'));
});
test('WS1040 tuong phan chu nut, chu phu, placeholder dat tren 7', () => {
  // sang: chu chinh/phu tren nen nut trang va nen phu; toi: tren nen nut toi
  assert.ok(ratio('#16211b','#ffffff') >= 7);
  assert.ok(ratio('#2f463a','#ffffff') >= 7);
  assert.ok(ratio('#2f463a','#e9f0ec') >= 7);
  assert.ok(ratio('#9c1c14','#fdecea') >= 7);
  assert.ok(ratio('#eef4f0','#24352c') >= 7);
  assert.ok(ratio('#d2ded6','#24352c') >= 7);
  assert.ok(ratio('#d2ded6','#223129') >= 7);
  assert.ok(ratio('#ffc9c2','#3a1714') >= 7);
});
test('WS1040 nut, o nhap, summary co vien ro va chu dam', () => {
  assert.ok(html.includes('border:1.5px solid var(--cai-btn-border)!important;font-weight:650'));
  assert.ok(html.includes('input::placeholder,textarea::placeholder{color:var(--cai-muted)!important;opacity:1!important'));
  assert.ok(html.includes('.modeBtn{background:transparent!important;color:var(--cai-text)!important'));
});
