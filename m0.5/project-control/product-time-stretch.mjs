// WS1009: doi toc do doc ma giu nguyen cao do giong (Ethan bao tang
// toc lam meo tieng). Khong dung playbackRate/sample-rate (lam cao
// giong); dung WSOLA (Waveform-similarity Overlap-Add): cat khung
// ngan, tim diem giong nhau nhat de noi, chong ra/echo/lap am.
// Dung chung cho PCM local (ViVut/DongLao/VieNeu) va tieng online
// (Edge/gTTS qua HTMLAudio preservesPitch o phia giao dien).
export function createWsolaStretcher(speed = 1, sampleRate = 48000) {
  const FRAME = 2048;
  const HOP_OUT = 512;
  const TOL = 512;
  const win = new Float32Array(FRAME);
  for (let i = 0; i < FRAME; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (FRAME - 1));
  let rate = Math.min(3, Math.max(0.5, Number(speed) || 1));
  let input = new Float32Array(0);
  let inputBase = 0; // vi tri tuyet doi cua input[0]
  let analysisPos = 0; // vi tri khung vao tiep theo (tuyet doi, float)
  let prevFramePos = -1; // vi tri khung vao truoc do
  let outBuf = new Float32Array(FRAME * 4);
  let outNorm = new Float32Array(FRAME * 4);
  let outBase = 0; // vi tri tuyet doi cua outBuf[0]
  let synthPos = 0; // vi tri khung ra tiep theo
  let flushed = false;

  const ensureOut = (end) => {
    if (end - outBase <= outBuf.length) return;
    const size = Math.max(outBuf.length * 2, end - outBase);
    const next = new Float32Array(size);
    const nextNorm = new Float32Array(size);
    next.set(outBuf);
    nextNorm.set(outNorm);
    outBuf = next;
    outNorm = nextNorm;
  };
  const at = (pos) => {
    const i = pos - inputBase;
    return i >= 0 && i < input.length ? input[i] : 0;
  };
  function process(final) {
    const hopIn = HOP_OUT * rate;
    const availableEnd = inputBase + input.length;
    while (true) {
      const expected = Math.round(analysisPos);
      if (!final && expected + TOL + FRAME > availableEnd) break;
      if (final && expected >= availableEnd) break;
      let pos = expected;
      if (prevFramePos >= 0 && rate !== 1) {
        // Tim diem noi giong nhat voi phan tiep noi tu nhien cua
        // khung truoc (chong lap am/echo khi noi khung).
        const refStart = prevFramePos + HOP_OUT;
        const overlap = FRAME - HOP_OUT;
        let best = -Infinity;
        const lo = Math.max(0, expected - TOL);
        const hi = expected + TOL;
        for (let cand = lo; cand <= hi; cand += 4) {
          let corr = 0;
          let energy = 0;
          for (let i = 0; i < overlap; i += 4) {
            const a = at(refStart + i);
            const b = at(cand + i);
            corr += a * b;
            energy += b * b;
          }
          const score = corr / Math.sqrt(energy + 1e-9);
          if (score > best) { best = score; pos = cand; }
        }
        // Tinh chinh tung mau quanh diem tot nhat.
        let bestFine = best;
        for (let cand = Math.max(0, pos - 4); cand <= pos + 4; cand++) {
          let corr = 0;
          let energy = 0;
          for (let i = 0; i < overlap; i += 2) {
            const a = at(refStart + i);
            const b = at(cand + i);
            corr += a * b;
            energy += b * b;
          }
          const score = corr / Math.sqrt(energy + 1e-9);
          if (score > bestFine) { bestFine = score; pos = cand; }
        }
      }
      ensureOut(synthPos + FRAME);
      const outOff = synthPos - outBase;
      for (let i = 0; i < FRAME; i++) {
        const w = win[i];
        outBuf[outOff + i] += at(pos + i) * w;
        outNorm[outOff + i] += w;
      }
      prevFramePos = pos;
      analysisPos += hopIn;
      synthPos += HOP_OUT;
      if (final && analysisPos >= availableEnd + FRAME) break;
    }
    // Tra phan ra da chac chan (tru phan chong lap cua khung cuoi).
    const readyEnd = final ? synthPos + FRAME - HOP_OUT : synthPos;
    const count = Math.max(0, readyEnd - outBase);
    if (!count) return new Float32Array(0);
    const out = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      const norm = outNorm[i];
      out[i] = norm > 1e-6 ? outBuf[i] / norm : 0;
      if (out[i] > 1) out[i] = 1;
      if (out[i] < -1) out[i] = -1;
    }
    outBuf = outBuf.slice(count);
    outNorm = outNorm.slice(count);
    outBase += count;
    // Bo phan vao da qua, giu lai phan con can cho tim diem noi.
    const keepFrom = Math.max(0, Math.min(prevFramePos, Math.round(analysisPos)) - TOL - FRAME);
    if (keepFrom > inputBase) {
      input = input.slice(keepFrom - inputBase);
      inputBase = keepFrom;
    }
    return out;
  }
  return {
    setSpeed(v) { rate = Math.min(3, Math.max(0.5, Number(v) || 1)); },
    getSpeed() { return rate; },
    push(samples) {
      if (flushed) return new Float32Array(0);
      if (rate === 1 && prevFramePos < 0) {
        // Chua tung stretch: phat thang, nhung van ghi lai duoi de
        // doi toc do giua doan khong mat vi tri.
        const merged = new Float32Array(input.length + samples.length);
        merged.set(input);
        merged.set(samples, input.length);
        input = merged;
        const out = input.slice(Math.max(0, analysisPos - inputBase));
        analysisPos = inputBase + input.length;
        synthPos = analysisPos;
        outBase = synthPos;
        outBuf = new Float32Array(FRAME * 4);
        outNorm = new Float32Array(FRAME * 4);
        prevFramePos = analysisPos - FRAME;
        const keepFrom = Math.max(0, analysisPos - FRAME * 2);
        if (keepFrom > inputBase) {
          input = input.slice(keepFrom - inputBase);
          inputBase = keepFrom;
        }
        return out;
      }
      const merged = new Float32Array(input.length + samples.length);
      merged.set(input);
      merged.set(samples, input.length);
      input = merged;
      return process(false);
    },
    flush() {
      flushed = true;
      if (rate === 1 && prevFramePos < 0) return new Float32Array(0);
      return process(true);
    },
  };
}

// Stretch mot khoi tron (dung cho kiem do va doan ngan).
export function wsolaStretch(samples, speed = 1, sampleRate = 48000) {
  if (!samples?.length) return new Float32Array(0);
  if (Number(speed) === 1) return Float32Array.from(samples);
  const st = createWsolaStretcher(speed, sampleRate);
  const a = st.push(Float32Array.from(samples));
  const b = st.flush();
  const out = new Float32Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
