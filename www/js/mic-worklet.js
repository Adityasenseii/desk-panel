/* Collects microphone audio in 80 ms chunks (1280 samples at 16 kHz) for the wake word worker. */
class Mic16k extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(1280); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = Math.max(-32768, Math.min(32767, Math.round(ch[i] * 32767)));
      if (this.n === 1280) { this.port.postMessage(this.buf, [this.buf.buffer]); this.buf = new Float32Array(1280); this.n = 0; }
    }
    return true;
  }
}
registerProcessor('mic-16k', Mic16k);
