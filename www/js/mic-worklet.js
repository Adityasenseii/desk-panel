/* Microphone tap at 16 kHz.
   - Sends 80 ms chunks (1280 samples) to the wake word worker.
   - Optionally spots a double clap: two short, sharp sounds 0.12 to 0.7 s apart, then quiet.
     Speech never qualifies because vowels keep the sound going for longer than a clap. */
class Mic16k extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.buf = new Float32Array(1280); this.n = 0;
    this.clapOn = !!(options && options.processorOptions && options.processorOptions.clap);
    this.t = 0;                 // blocks of 128 samples (8 ms)
    this.floor = 0.004;         // background level
    this.inHit = false; this.hitStart = 0; this.hitPeak = 0; this.loud = 0;
    this.claps = []; this.armedAt = -1; this.quietUntil = 0; this.cool = 0;
  }
  clap(ch) {
    let e = 0, pk = 0;
    for (let i = 0; i < ch.length; i++) { const v = ch[i]; e += v * v; const a = v < 0 ? -v : v; if (a > pk) pk = a; }
    const rms = Math.sqrt(e / ch.length), t = ++this.t;
    if (!this.inHit) {
      if (rms > 0.035 && rms > this.floor * 10 && pk > 0.15 && t > this.cool) { this.inHit = true; this.hitStart = t; this.hitPeak = rms; this.tonal = Mic16k.tone(ch); }
      else this.floor = Math.max(0.0005, this.floor * 0.99 + rms * 0.01);
    } else {
      if (rms > this.hitPeak) this.hitPeak = rms;
      if (rms > this.hitPeak * 0.5) this.tonal = Math.max(this.tonal, Mic16k.tone(ch));
      const dur = t - this.hitStart;
      if (rms < this.hitPeak * 0.2 || rms < this.floor * 3) {
        this.inHit = false;
        if (dur <= 9 && this.tonal < 0.8) this.hit(t); else this.reset(t);   // too long, or a beep (a pure tone): not a clap
      } else if (dur > 12) { this.inHit = false; this.reset(t); }
    }
    // a double clap counts once nothing else follows for 0.4 s
    if (this.armedAt > 0 && t - this.armedAt > 50) { this.armedAt = -1; this.claps = []; this.cool = t + 120; this.port.postMessage({ clap: true }); }
  }
  /* How tone-like a block is: a beep repeats itself almost exactly, a clap is noise. */
  static tone(x) {
    let best = 0, e0 = 0;
    for (let i = 0; i < x.length; i++) e0 += x[i] * x[i];
    if (e0 <= 0) return 0;
    for (let lag = 4; lag <= 64; lag++) {
      let s = 0, e1 = 0;
      for (let i = lag; i < x.length; i++) { s += x[i] * x[i - lag]; e1 += x[i] * x[i]; }
      const r = s / Math.sqrt(e1 * e0 + 1e-12);
      if (r > best) best = r;
    }
    return best;
  }
  hit(t) {
    this.claps = this.claps.filter(c => t - c < 88);
    if (this.claps.length && t - this.claps[this.claps.length - 1] < 15) return;   // echo of the same clap
    this.claps.push(t);
    if (this.claps.length === 2) this.armedAt = t;
    else if (this.claps.length > 2) { this.armedAt = -1; }                         // applause or knocking
  }
  reset(t) { this.claps = []; this.armedAt = -1; this.cool = t + 25; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      if (this.clapOn) this.clap(ch);
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = Math.max(-32768, Math.min(32767, Math.round(ch[i] * 32767)));
        if (this.n === 1280) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(1280); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('mic-16k', Mic16k);
