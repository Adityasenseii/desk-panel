'use strict';
/* Wake word ("Hey Jarvis") detector, run in a worker so the screen never stutters.
   It is a direct port of openWakeWord's streaming pipeline:
   16 kHz audio -> melspectrogram model -> speech embedding model -> wake word model.
   Everything runs on the phone; no audio leaves it. */

const BASE = new URL('../', self.location.href).href;
importScripts(BASE + 'vendor/ort/ort.wasm.min.js');
ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = BASE + 'vendor/ort/';

const CHUNK = 1280;          // 80 ms
let mel, emb, ww, ready = false;
let threshold = 0.5, cooldownUntil = 0, warm = 0, nIn = 16, modelName = 'hey_jarvis_v0.1';
let raw = new Float32Array(CHUNK + 480);
let melBuf = [];             // rows of 32 floats
let feat = [];               // rows of 96 floats (last 16 kept)
let queue = Promise.resolve(), pending = 0;

async function melspec(samples) {
  const out = await mel.run({ input: new ort.Tensor('float32', samples, [1, samples.length]) });
  const t = out.output, d = t.data, n = t.dims[0] * t.dims[1] * t.dims[2];
  const rows = [];
  for (let i = 0; i < n; i++) { const r = new Float32Array(32); for (let j = 0; j < 32; j++) r[j] = d[i * 32 + j] / 10 + 2; rows.push(r); }
  return rows;
}
async function embed(windows) {                     // windows: array of 76-row windows
  const n = windows.length, x = new Float32Array(n * 76 * 32);
  windows.forEach((w, k) => w.forEach((r, i) => x.set(r, (k * 76 + i) * 32)));
  const out = await emb.run({ input_1: new ort.Tensor('float32', x, [n, 76, 32, 1]) });
  const d = out[emb.outputNames[0]].data, res = [];
  for (let k = 0; k < n; k++) res.push(d.slice(k * 96, k * 96 + 96));
  return res;
}
async function score() {
  const x = new Float32Array(nIn * 96);
  feat.slice(-nIn).forEach((r, i) => x.set(r, i * 96));
  const out = await ww.run({ [ww.inputNames[0]]: new ort.Tensor('float32', x, [1, nIn, 96]) });
  return out[ww.outputNames[0]].data[0];
}

async function init(opts) {
  const o = { executionProviders: ['wasm'] };
  // A model trained for plain "Jarvis" is used when wake/jarvis.onnx exists; otherwise the built-in "Hey Jarvis" model.
  modelName = 'hey_jarvis_v0.1';
  if (opts && opts.phrase === 'jarvis') { try { const r = await fetch(BASE + 'wake/jarvis.onnx', { method: 'HEAD' }); if (r.ok) modelName = 'jarvis'; } catch (e) {} }
  [mel, emb, ww] = await Promise.all(['melspectrogram', 'embedding_model', modelName].map(f => ort.InferenceSession.create(BASE + 'wake/' + f + '.onnx', o)));
  try { const d = ww.inputMetadata && ww.inputMetadata[0] && ww.inputMetadata[0].shape; if (d && typeof d[1] === 'number') nIn = d[1]; } catch (e) {}
  reset();
  // Same start-up state as openWakeWord: 76 rows of ones, and features from 10 s of silence.
  const silent = await melspec(new Float32Array(16000 * 10));
  const wins = []; for (let i = 0; i + 76 <= silent.length; i += 8) wins.push(silent.slice(i, i + 76));
  feat = (await embed(wins.slice(-Math.max(16, nIn))));
  if (opts && opts.threshold) threshold = opts.threshold;
  ready = true;
}
function reset() { cooldownUntil = 0; raw = new Float32Array(CHUNK + 480); melBuf = []; for (let i = 0; i < 76; i++) melBuf.push(new Float32Array(32).fill(1)); warm = 0; }

async function process(chunk) {
  // keep the last 1280 + 480 samples, as openWakeWord does for each 80 ms step
  raw.copyWithin(0, CHUNK); raw.set(chunk, 480);
  const rows = await melspec(raw);
  melBuf.push(...rows); if (melBuf.length > 970) melBuf = melBuf.slice(-970);
  feat.push((await embed([melBuf.slice(-76)]))[0]); if (feat.length > nIn) feat = feat.slice(-nIn);
  const s = await score();
  if (warm < 5) { warm++; return 0; }          // first predictions are ignored, as in openWakeWord
  return s;
}

self.onmessage = e => {
  const m = e.data;
  if (m.type === 'init') { init(m).then(() => postMessage({ type: 'ready', model: modelName }), err => postMessage({ type: 'error', error: String(err && err.message || err) })); return; }
  if (m.type === 'threshold') { threshold = m.value; return; }
  if (m.type === 'reset') { reset(); return; }
  if (m.type === 'audio' && ready) {
    if (pending > 12) return;                    // if the phone falls behind, drop audio rather than lag
    pending++;
    const chunk = m.data, report = !!m.report;
    queue = queue.then(() => process(chunk)).then(s => {
      pending--;
      if (report) postMessage({ type: 'score', score: s });
      if (s >= threshold && Date.now() > cooldownUntil) { cooldownUntil = Date.now() + 2000; postMessage({ type: 'wake', score: s }); }
    }).catch(err => { pending--; postMessage({ type: 'error', error: String(err && err.message || err) }); });
  }
};
