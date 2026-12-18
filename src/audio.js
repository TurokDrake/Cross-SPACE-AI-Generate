/*
 * CROSS SPACE — tiny WebAudio synth. No audio files; square waves only.
 */
(function (root) {
  'use strict';
  const CS = root.CS = root.CS || {};

  class Sfx {
    constructor(muted) {
      this.ctx = null;
      this.master = null;
      this.muted = !!muted;
    }

    ensure() {
      if (this.ctx) {
        if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
        return true;
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.muted ? 0 : 1;
        this.master.connect(this.ctx.destination);
        return true;
      } catch (e) {
        this.ctx = null;
        return false;
      }
    }

    setMuted(m) {
      this.muted = !!m;
      if (this.master) this.master.gain.value = this.muted ? 0 : 1;
    }

    _tone(freq, start, dur, type, vol, endFreq) {
      if (!this.ctx || this.muted) return;
      const t0 = this.ctx.currentTime + start;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type || 'square';
      osc.frequency.setValueAtTime(freq, t0);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol || 0.12, t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g); g.connect(this.master);
      osc.start(t0); osc.stop(t0 + dur + 0.02);
    }

    step() {
      if (!this.ensure()) return;
      this._tone(420, 0, 0.045, 'square', 0.055, 360);
    }

    bump() {
      if (!this.ensure()) return;
      this._tone(120, 0, 0.07, 'square', 0.07, 90);
    }

    portal() {
      if (!this.ensure()) return;
      this._tone(260, 0, 0.24, 'square', 0.075, 1100);
      this._tone(780, 0.14, 0.18, 'triangle', 0.09, 1560);
    }

    trap() {
      if (!this.ensure()) return;
      this._tone(190, 0, 0.18, 'sawtooth', 0.1, 55);
      this._tone(95, 0.03, 0.2, 'square', 0.07, 48);
    }

    fruit() {
      if (!this.ensure()) return;
      this._tone(660, 0, 0.08, 'square', 0.07);
      this._tone(990, 0.07, 0.11, 'square', 0.07);
    }

    win() {
      if (!this.ensure()) return;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((f, i) => this._tone(f, i * 0.085, 0.16, 'square', 0.075));
      this._tone(261.63, 0.36, 0.32, 'triangle', 0.09);
    }

    fail() {
      if (!this.ensure()) return;
      [329.63, 246.94, 185.0, 123.47].forEach((f, i) => this._tone(f, i * 0.11, 0.18, 'square', 0.075));
      this._tone(70, 0.36, 0.3, 'sawtooth', 0.08, 45);
    }

    click() {
      if (!this.ensure()) return;
      this._tone(620, 0, 0.035, 'square', 0.05);
    }

    toggle() {
      if (!this.ensure()) return;
      this._tone(520, 0, 0.055, 'square', 0.06);
      this._tone(780, 0.05, 0.07, 'square', 0.06);
    }
  }

  CS.Sfx = Sfx;
})(typeof globalThis !== 'undefined' ? globalThis : this);
