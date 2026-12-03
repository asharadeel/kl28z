/* KL28Z emulator core: Cortex-M0+ CPU plus the MKL28Z512 peripherals used by the labs.
   Runs in a browser (window.KL28Z) and in Node (module.exports) so it can be tested headless. */
(function (root) {
'use strict';

const FLASH_SIZE = 0x80000;
const RAM_BASE = 0x1FFF8000, RAM_SIZE = 0x20000;
const VREF = 3.3;

const hex = (v, n) => '0x' + (v >>> 0).toString(16).toUpperCase().padStart(n || 8, '0');

/* What is wired to which pin on the FRDM-KL28Z and the lab shield. Ports are 0=A .. 4=E. */
const BOARD = {
  leds: [
    { id: 'RED',   port: 4, pin: 29, activeLow: true, label: 'RGB red (PTE29)' },
    { id: 'GREEN', port: 2, pin: 4,  activeLow: true, label: 'RGB green (PTC4)' },
    { id: 'BLUE',  port: 4, pin: 31, activeLow: true, label: 'RGB blue (PTE31)' },
    { id: 'LED1',  port: 3, pin: 0,  activeLow: true, label: 'LED1 (PTD0)' },
    { id: 'LED2',  port: 3, pin: 2,  activeLow: true, label: 'LED2 (PTD2)' },
    { id: 'LED3',  port: 3, pin: 3,  activeLow: true, label: 'LED3 (PTD3)' },
    { id: 'LED4',  port: 1, pin: 2,  activeLow: true, label: 'LED4 (PTB2)' },
    { id: 'LED5',  port: 3, pin: 7,  activeLow: true, label: 'LED5 (PTD7)' },
  ],
  // Pressing a button connects the pin to ground. B5 has hardware debounce and its own pull-up.
  buttons: [
    { id: 'B1', port: 1, pin: 10, label: 'B1 (PTB10)' },
    { id: 'B2', port: 1, pin: 11, label: 'B2 (PTB11)' },
    { id: 'B3', port: 1, pin: 0,  label: 'B3 (PTB0)' },
    { id: 'B4', port: 1, pin: 1,  label: 'B4 (PTB1)' },
    { id: 'B5', port: 4, pin: 6,  label: 'B5 (PTE6)', debounced: true },
  ],
  // maxVolts: the voltage at the top of the pot's travel (from readings taken on the real shield)
  pots: [
    { id: 'VR1', channel: 0, maxVolts: 33644 / 65535 * VREF, label: 'VR1 (PTE20)' },
    { id: 'VR2', channel: 4, maxVolts: 34272 / 65535 * VREF, label: 'VR2 (PTE21)' },
  ],
  // pin alternatives that route a TPM channel to a pin: "port.pin.mux" -> [tpm, channel]
  tpmPins: { '4.29.3': [0, 2], '2.4.4': [0, 3], '4.31.3': [0, 4] },
};

const PORT_NAMES = 'ABCDE';

/* Peripherals that exist on the chip but are not modelled: registers just hold what is written. */
const STUB_PAGES = {
  0x40001: 'MSCM', 0x40008: 'DMA0', 0x40020: 'FTFA', 0x40021: 'DMAMUX0', 0x40024: 'INTMUX0',
  0x40027: 'TRGMUX0', 0x40034: 'LPTMR0', 0x40038: 'RTC', 0x4003E: 'LPSPI2', 0x40042: 'LPI2C2',
  0x4004C: 'I2S0', 0x4004E: 'EMVSIM0', 0x40055: 'USB0', 0x40062: 'TSI0', 0x4006A: 'DAC0',
  0x4006E: 'CMP0', 0x40072: 'VREF', 0x40074: 'SIM', 0x40075: 'SIM', 0x40076: 'WDOG0',
  0x40078: 'CRC', 0x4007D: 'PMC', 0x4007E: 'SMC', 0x4007F: 'RCM', 0x400A5: 'TRNG',
  0x400A7: 'TRGMUX1', 0x400B5: 'LPTMR1', 0x400BC: 'LPSPI0', 0x400BD: 'LPSPI1', 0x400C0: 'LPI2C0',
  0x400C1: 'LPI2C1', 0x400CA: 'FLEXIO0', 0x400EF: 'CMP1', 0xF0000: 'MTB', 0xF0003: 'MCM',
};
const QUIET_STUBS = new Set(['WDOG0', 'SIM', 'RCM', 'SMC', 'PMC', 'MCM', 'MTB', 'FTFA', 'MSCM']);

/* ------------------------------------------------------------------ peripherals */

class Stub {
  constructor(emu, name) { this.emu = emu; this.name = name; this.regs = new Map(); }
  reset() { this.regs.clear(); }
  note() {
    if (!QUIET_STUBS.has(this.name))
      this.emu.warnOnce('stub:' + this.name, `${this.name} is not emulated: its registers only store what is written to them.`);
  }
  read(off) { this.note(); return this.regs.get(off) || 0; }
  write(off, v) { this.note(); this.regs.set(off, v >>> 0); }
}

/* PCC: per-peripheral clock gate (CGC, bit 30) and function clock select (PCS, bits 26:24) */
class Pcc {
  constructor(emu) { this.emu = emu; this.regs = new Uint32Array(128); }
  reset() { this.regs.fill(0); }
  read(off) { return (this.regs[(off >>> 2) & 127] | 0x80000000) >>> 0; }
  write(off, v) { this.emu.clockUpdate(() => { this.regs[(off >>> 2) & 127] = v & 0x47000000; }); }
}

/* SCG: system clock generator. Out of reset the core runs from the 8 MHz slow IRC. */
class Scg {
  constructor(emu) { this.emu = emu; this.reset(); }
  reset() {
    this.rccr = 0x02000001; this.vccr = 0x02000001; this.hccr = 0x02000001; this.clkout = 0;
    // each source: [csr, div, cfg]
    this.src = { 1: [0, 0, 0], 2: [0x00000005, 0, 1], 3: [0, 0, 0], 6: [0, 0, 0] };
    this.firctcfg = 0;
  }
  enabled(s) { return !!(this.src[s] && (this.src[s][0] & 1)); }
  srcHz(s) {
    if (!this.enabled(s)) return 0;
    if (s === 1) return 8000000;
    if (s === 2) return (this.src[2][2] & 1) ? 8000000 : 2000000;
    if (s === 3) return 48000000 + (this.src[3][2] & 3) * 4000000;
    const cfg = this.src[6][2];
    const inHz = (cfg & 1) ? this.srcHz(3) : this.srcHz(1);
    return inHz * (((cfg >>> 16) & 0x1F) + 16) / ((((cfg >>> 8) & 7) + 1) * 2);
  }
  coreHz() {
    const hz = this.srcHz((this.rccr >>> 24) & 0xF) || 8000000;
    return hz / (((this.rccr >>> 16) & 0xF) + 1);
  }
  // DIV3 output of a source: the "peripheral function clock". A divider field of 0 means off.
  div3Hz(s) {
    if (!this.src[s]) return 0;
    const n = (this.src[s][1] >>> 16) & 7;
    return n ? this.srcHz(s) / (1 << (n - 1)) : 0;
  }
  read(off) {
    if (off === 0x00) return 0x01000000;
    if (off === 0x10 || off === 0x14) return this.rccr;
    if (off === 0x18) return this.vccr;
    if (off === 0x1C) return this.hccr;
    if (off === 0x20) return this.clkout;
    const s = { 0x100: 1, 0x200: 2, 0x300: 3, 0x600: 6 }[off & 0xF00];
    if (s) {
      const i = (off & 0xFF) >>> 2;
      if (i === 0) {
        let v = this.src[s][0] & ~0x03000000;
        if (this.enabled(s)) v |= 0x01000000;
        if (((this.rccr >>> 24) & 0xF) === s) v |= 0x02000000;
        return v >>> 0;
      }
      if (i < 3) return this.src[s][i];
      if (s === 3 && off === 0x30C) return this.firctcfg;
    }
    return 0;
  }
  write(off, v) {
    this.emu.clockUpdate(() => {
      if (off === 0x14) {
        const s = (v >>> 24) & 0xF;
        if (!this.enabled(s)) {
          this.emu.warnOnce('scg:rccr' + s, `SCG->RCCR selected clock source ${s}, which is not enabled. The switch was ignored.`);
          return;
        }
        this.rccr = v & 0x0F0F000F;
      } else if (off === 0x18) this.vccr = v;
      else if (off === 0x1C) this.hccr = v;
      else if (off === 0x20) this.clkout = v;
      else {
        const s = { 0x100: 1, 0x200: 2, 0x300: 3, 0x600: 6 }[off & 0xF00];
        if (!s) return;
        const i = (off & 0xFF) >>> 2;
        if (i < 3) this.src[s][i] = v >>> 0;
        else if (s === 3 && off === 0x30C) this.firctcfg = v;
      }
    });
  }
}

/* One port: the PORTx pin-control registers and the GPIOx data registers. */
class Port {
  constructor(emu, idx) {
    this.emu = emu; this.idx = idx; this.name = PORT_NAMES[idx];
    this.pcr = new Uint32Array(32);
    this.prev = new Int8Array(32);
    this.extDrive = new Int8Array(32).fill(-1);  // -1 nothing connected, 0 driven low, 1 driven high
    this.extPull = new Int8Array(32).fill(-1);   // 1 = external pull-up fitted
    this.attached = new Array(32).fill(null);    // label of whatever is wired to the pin
    this.reset();
  }
  reset() {
    this.pcr.fill(0); this.prev.fill(0);
    this.isfr = 0; this.pdor = 0; this.pddr = 0; this.irqMask = 0; this.pdirCache = -1;
  }
  gateOk(what) {
    if (this.emu.gateOn(0, 90 + this.idx)) return true;
    this.emu.warnOnce('gate:port' + this.idx,
      `${what} was accessed while the clock to port ${this.name} is off (PCC_PORT${this.name} CGC not set). On the real board this normally ends in a HardFault.`);
    return false;
  }
  mux(i) { return (this.pcr[i] >>> 8) & 7; }
  /* What this pin is driving out: null if it is not an output, else the fraction of time it is high. */
  out(i) {
    const mux = this.mux(i);
    if (mux === 1) return ((this.pddr >>> i) & 1) ? ((this.pdor >>> i) & 1) : null;
    const t = BOARD.tpmPins[this.idx + '.' + i + '.' + mux];
    if (t) return this.emu.tpm[t[0]].duty(t[1]);
    return null;
  }
  /* Logic level on the pin: 0, 1, or -1 if nothing is driving or pulling it. */
  level(i) {
    const o = this.out(i);
    if (o !== null) return o >= 0.5 ? 1 : 0;
    if (this.extDrive[i] >= 0) return this.extDrive[i];
    if (this.extPull[i] === 1) return 1;
    if (this.pcr[i] & 2) return this.pcr[i] & 1;
    return -1;
  }
  pdir() {
    if (this.pdirCache !== -1) return this.pdirCache;
    let v = 0;
    for (let i = 0; i < 32; i++) {
      if (this.mux(i) === 0) continue;         // pin not set to a digital function reads 0
      const l = this.level(i);
      if (l === 1) v |= (1 << i);
      else if (l === -1 && this.attached[i] && this.mux(i) === 1 && !((this.pddr >>> i) & 1))
        this.emu.warnOnce('float:' + this.idx + '.' + i,
          `PT${this.name}${i} (${this.attached[i]}) is being read with no pull-up enabled, so the pin floats. The emulator reads it as 0; the real board reads noise.`);
    }
    this.pdirCache = v >>> 0;
    return this.pdirCache;
  }
  pinsChanged() {
    this.pdirCache = -1;
    this.emu.pinsDirty = true;
    if (this.irqMask) this.evalIrq(false);
  }
  evalIrq(resync) {
    for (let i = 0; i < 32; i++) {
      if (!((this.irqMask >>> i) & 1)) continue;
      let l = this.level(i); if (l < 0) l = 0;
      const p = this.prev[i], c = (this.pcr[i] >>> 16) & 0xF;
      let hit = false;
      if (c === 8) hit = l === 0;
      else if (c === 12) hit = l === 1;
      else if (!resync) {
        if (c === 9) hit = p === 0 && l === 1;
        else if (c === 10) hit = p === 1 && l === 0;
        else if (c === 11) hit = p !== l;
      }
      if (hit) this.isfr = (this.isfr | (1 << i)) >>> 0;
      this.prev[i] = l;
    }
    this.emu.setIrq(17 + this.idx, this.isfr !== 0);
  }
  setPcr(i, v) {
    if (v & 0x01000000) this.isfr = (this.isfr & ~(1 << i)) >>> 0;
    this.pcr[i] = v & 0x000F0757;
    const c = (this.pcr[i] >>> 16) & 0xF;
    if (c >= 8 && c <= 12 && this.mux(i) !== 0) this.irqMask = (this.irqMask | (1 << i)) >>> 0;
    else this.irqMask = (this.irqMask & ~(1 << i)) >>> 0;
    let l = this.level(i); if (l < 0) l = 0;
    this.prev[i] = l;
  }
  // PORTx register block
  read(off) {
    this.gateOk('PORT' + this.name);
    if (off < 0x80) { const i = off >>> 2; return (this.pcr[i] | (((this.isfr >>> i) & 1) << 24)) >>> 0; }
    if (off === 0xA0) return this.isfr;
    return 0;
  }
  write(off, v) {
    this.gateOk('PORT' + this.name);
    if (off < 0x80) this.setPcr(off >>> 2, v);
    else if (off === 0x80 || off === 0x84) {
      const base = off === 0x80 ? 0 : 16, we = v >>> 16, d = v & 0xFFFF;
      for (let b = 0; b < 16; b++) if ((we >>> b) & 1) this.setPcr(base + b, (this.pcr[base + b] & 0xFFFF0000) | d);
    } else if (off === 0xA0) this.isfr = (this.isfr & ~v) >>> 0;
    this.pdirCache = -1; this.emu.pinsDirty = true;
    this.evalIrq(true);
  }
  // GPIOx register block
  gpioRead(off) {
    if (off === 0x00) return this.pdor;
    if (off === 0x10) return this.pdir();
    if (off === 0x14) return this.pddr;
    return 0;
  }
  gpioWrite(off, v) {
    if (off === 0x00) this.pdor = v >>> 0;
    else if (off === 0x04) this.pdor = (this.pdor | v) >>> 0;
    else if (off === 0x08) this.pdor = (this.pdor & ~v) >>> 0;
    else if (off === 0x0C) this.pdor = (this.pdor ^ v) >>> 0;
    else if (off === 0x14) this.pddr = v >>> 0;
    else return;
    this.pinsChanged();
  }
  setExt(pin, drive) { this.extDrive[pin] = drive; this.pinsChanged(); }
}

class GpioBlock {
  constructor(emu) { this.emu = emu; }
  reset() {}
  read(off) { const p = this.emu.ports[off >>> 6]; return p ? p.gpioRead(off & 0x3F) : 0; }
  write(off, v) { const p = this.emu.ports[off >>> 6]; if (p) p.gpioWrite(off & 0x3F, v); }
}

/* LPIT: four 32-bit periodic down-counters. Period is (TVAL + 1) function-clock ticks. */
class Lpit {
  constructor(emu) { this.emu = emu; this.ch = [0, 1, 2, 3].map(() => ({})); this.reset(); }
  reset() {
    this.mcr = 0; this.msr = 0; this.mier = 0;
    for (const c of this.ch) { this.emu.cancel(c.ev); c.tval = 0; c.tctrl = 0; c.load = 0; c.elapsed = 0; c.t0 = 0; c.ev = null; }
  }
  tick() { const hz = this.emu.funcClk(0, 48); return hz ? this.emu.coreHz / hz : 0; }
  on(c) { return (this.mcr & 1) && (c.tctrl & 1); }
  settle() {
    const tk = this.tickNow;
    for (const c of this.ch) if (c.ev) { c.elapsed = (this.emu.cycles - c.t0) / tk; this.emu.cancel(c.ev); c.ev = null; }
  }
  resched() {
    const tk = this.tickNow = this.tick();
    this.ch.forEach((c, n) => {
      this.emu.cancel(c.ev); c.ev = null;
      if (!this.on(c)) return;
      if (!tk) {
        this.emu.warnOnce('lpit:clk', 'LPIT0 timer started but its function clock is off. Check PCC_LPIT0 (PCS and CGC) and that SCG->SIRCDIV has DIV3 enabled.');
        return;
      }
      c.t0 = this.emu.cycles - c.elapsed * tk;
      c.ev = this.emu.schedule(c.t0 + (Math.max(c.load, 1) + 1) * tk, at => this.fire(c, n, at));
    });
  }
  fire(c, n, at) {
    this.msr |= (1 << n);
    c.load = c.tval; c.elapsed = 0; c.t0 = at;
    c.ev = this.emu.schedule(at + (Math.max(c.load, 1) + 1) * this.tickNow, t => this.fire(c, n, t));
    this.updIrq();
  }
  updIrq() { this.emu.setIrq(9, (this.msr & this.mier & 0xF) !== 0); }
  gate() { if (!this.emu.gateOn(0, 48)) this.emu.warnOnce('gate:lpit', 'LPIT0 was accessed while its clock gate is off (PCC_LPIT0 CGC not set).'); }
  setEnable(n, en) {
    const c = this.ch[n], was = c.tctrl & 1;
    c.tctrl = en ? (c.tctrl | 1) : (c.tctrl & ~1);
    if (en && !was) { c.load = c.tval; c.elapsed = 0; }
  }
  read(off) {
    this.gate();
    if (off === 0x00) return 0x01000000;
    if (off === 0x04) return 0x00000404;
    if (off === 0x08) return this.mcr;
    if (off === 0x0C) return this.msr;
    if (off === 0x10) return this.mier;
    if (off === 0x14 || off === 0x18) return this.ch.reduce((a, c, n) => a | ((c.tctrl & 1) << n), 0);
    if (off >= 0x20 && off < 0x60) {
      const c = this.ch[(off - 0x20) >>> 4], r = off & 0xF;
      if (r === 0) return c.tval;
      if (r === 4) return c.ev ? Math.max(0, c.load - Math.floor((this.emu.cycles - c.t0) / this.tickNow)) >>> 0 : c.tval;
      if (r === 8) return c.tctrl;
    }
    return 0;
  }
  write(off, v) {
    this.gate();
    this.settle();
    if (off === 0x08) {
      if (v & 2) { this.reset(); this.mcr = v & 0xD; }
      else this.mcr = v & 0xF;
    } else if (off === 0x0C) this.msr &= ~v;
    else if (off === 0x10) this.mier = v & 0xF;
    else if (off === 0x14) { for (let n = 0; n < 4; n++) if ((v >>> n) & 1) this.setEnable(n, true); }
    else if (off === 0x18) { for (let n = 0; n < 4; n++) if ((v >>> n) & 1) this.setEnable(n, false); }
    else if (off >= 0x20 && off < 0x60) {
      const n = (off - 0x20) >>> 4, c = this.ch[n], r = off & 0xF;
      if (r === 0) c.tval = v >>> 0;
      else if (r === 8) { const en = v & 1; c.tctrl = (c.tctrl & 1) | (v & ~1); this.setEnable(n, !!en); }
    }
    this.resched();
    this.updIrq();
  }
}

/* TPM: 16-bit timer with PWM channels. The waveform is not simulated edge by edge:
   a PWM pin is represented by its duty cycle, and flags are raised once per counter period. */
class Tpm {
  constructor(emu, idx, pcc, pccIdx, irq, nch) {
    this.emu = emu; this.idx = idx; this.pcc = pcc; this.pccIdx = pccIdx; this.irq = irq; this.nch = nch;
    this.cnsc = new Uint32Array(6); this.cnv = new Uint32Array(6); this.ev = null;
    this.reset();
  }
  reset() {
    this.emu.cancel(this.ev); this.ev = null;
    this.sc = 0; this.mod = 0xFFFF; this.conf = 0; this.cnt0 = 0; this.t0 = 0; this.tickNow = 0;
    this.cnsc.fill(0); this.cnv.fill(0); this.other = new Map();
  }
  tick() {
    const hz = this.emu.funcClk(this.pcc, this.pccIdx);
    return hz ? this.emu.coreHz / hz * (1 << (this.sc & 7)) : 0;
  }
  period() { return (this.sc & 0x20) ? Math.max(2 * this.mod, 1) : this.mod + 1; }
  cur() { return this.ev ? (this.cnt0 + Math.floor((this.emu.cycles - this.t0) / this.tickNow)) % this.period() : this.cnt0; }
  settle() { this.cnt0 = this.cur(); this.t0 = this.emu.cycles; this.emu.cancel(this.ev); this.ev = null; }
  resched() {
    this.emu.cancel(this.ev); this.ev = null;
    this.tickNow = this.tick();
    if (((this.sc >>> 3) & 3) !== 1) return;
    if (!this.tickNow) {
      this.emu.warnOnce('tpm:clk' + this.idx, `TPM${this.idx} was started but its function clock is off. Check PCC_TPM${this.idx} (PCS and CGC) and that SCG->SIRCDIV has DIV3 enabled.`);
      return;
    }
    if (this.cnt0 >= this.period()) this.cnt0 = 0;
    this.t0 = this.emu.cycles;
    this.ev = this.emu.schedule(this.t0 + (this.period() - this.cnt0) * this.tickNow, at => this.overflow(at));
  }
  overflow(at) {
    this.sc |= 0x80;
    for (let c = 0; c < this.nch; c++) if (this.cnsc[c] & 0x3C) this.cnsc[c] |= 0x80;
    this.cnt0 = 0; this.t0 = at;
    this.ev = this.emu.schedule(at + this.period() * this.tickNow, t => this.overflow(t));
    this.updIrq();
  }
  updIrq() {
    let on = (this.sc & 0xC0) === 0xC0;
    for (let c = 0; c < this.nch; c++) if ((this.cnsc[c] & 0xC0) === 0xC0) on = true;
    this.emu.setIrq(this.irq, on);
  }
  /* Fraction of time the channel's pin is high, or null when the channel is not driving its pin. */
  duty(ch) {
    const m = this.cnsc[ch], mode = (m >>> 4) & 3, els = (m >>> 2) & 3;
    if (els === 0 || mode !== 2) return null;
    let f = 0;
    if (this.ev) {
      const top = (this.sc & 0x20) ? this.mod : this.mod + 1;
      f = top ? Math.min(this.cnv[ch], top) / top : (this.cnv[ch] ? 1 : 0);
    }
    return (els & 2) ? f : 1 - f;
  }
  gate() {
    if (!this.emu.gateOn(this.pcc, this.pccIdx))
      this.emu.warnOnce('gate:tpm' + this.idx, `TPM${this.idx} was accessed while its clock gate is off (PCC_TPM${this.idx} CGC not set).`);
  }
  read(off) {
    this.gate();
    if (off === 0x00) return 0x05000007;
    if (off === 0x04) return 0x00010000 | this.nch;
    if (off === 0x10) return this.sc;
    if (off === 0x14) return this.cur();
    if (off === 0x18) return this.mod;
    if (off === 0x1C) { let s = (this.sc & 0x80) ? 0x100 : 0; for (let c = 0; c < this.nch; c++) if (this.cnsc[c] & 0x80) s |= 1 << c; return s; }
    if (off >= 0x20 && off < 0x20 + 8 * this.nch) { const c = (off - 0x20) >>> 3; return (off & 4) ? this.cnv[c] : this.cnsc[c]; }
    if (off === 0x84) return this.conf;
    return this.other.get(off) || 0;
  }
  write(off, v) {
    this.gate();
    this.settle();
    if (off === 0x10) { const tof = (v & 0x80) ? 0 : (this.sc & 0x80); this.sc = (v & 0x7F) | tof; }
    else if (off === 0x14) this.cnt0 = 0;
    else if (off === 0x18) this.mod = v & 0xFFFF;
    else if (off === 0x1C) {
      if (v & 0x100) this.sc &= ~0x80;
      for (let c = 0; c < this.nch; c++) if ((v >>> c) & 1) this.cnsc[c] &= ~0x80;
    } else if (off >= 0x20 && off < 0x20 + 8 * this.nch) {
      const c = (off - 0x20) >>> 3;
      if (off & 4) this.cnv[c] = v & 0xFFFF;
      else this.cnsc[c] = (v & 0x7C) | ((v & 0x80) ? 0 : (this.cnsc[c] & 0x80));
    } else if (off === 0x84) this.conf = v >>> 0;
    else this.other.set(off, v >>> 0);
    this.resched();
    this.updIrq();
    this.emu.pinsDirty = true;
    for (const p of this.emu.ports) p.pdirCache = -1;
  }
}

/* LPUART: transmit data register + shifter, one-byte receiver, interrupt on status flags. */
const U_TDRE = 0x00800000, U_TC = 0x00400000, U_RDRF = 0x00200000, U_OR = 0x00080000;
class Lpuart {
  constructor(emu, idx, pcc, pccIdx, irq) {
    this.emu = emu; this.idx = idx; this.pcc = pcc; this.pccIdx = pccIdx; this.irq = irq;
    this.txEv = null; this.rxEv = null; this.reset();
  }
  reset() {
    this.emu.cancel(this.txEv); this.emu.cancel(this.rxEv); this.txEv = this.rxEv = null;
    this.baud = 0x0F000004; this.stat = 0x00C00000; this.ctrl = 0; this.rxData = 0;
    this.txBusy = false; this.txHold = -1; this.rxQueue = []; this.other = new Map();
  }
  baudRate() {
    const hz = this.emu.funcClk(this.pcc, this.pccIdx), sbr = this.baud & 0x1FFF;
    let osr = (this.baud >>> 24) & 0x1F; if (osr < 3) osr = 15;
    return hz && sbr ? hz / ((osr + 1) * sbr) : 0;
  }
  frameCycles() {
    const b = this.baudRate();
    if (!b) return 0;
    const bits = 10 + ((this.ctrl >>> 4) & 1) + ((this.baud >>> 13) & 1);
    return this.emu.coreHz / b * bits;
  }
  gate() {
    if (!this.emu.gateOn(this.pcc, this.pccIdx))
      this.emu.warnOnce('gate:uart' + this.idx, `LPUART${this.idx} was accessed while its clock gate is off (PCC_LPUART${this.idx} CGC not set).`);
  }
  updIrq() {
    const s = this.stat, c = this.ctrl;
    const on = ((c & 0x00800000) && (s & U_TDRE)) || ((c & 0x00400000) && (s & U_TC)) ||
               ((c & 0x00200000) && (s & U_RDRF)) || ((c & 0x08000000) && (s & U_OR)) ||
               ((c >>> 24) & 7 & (s >>> 16) & 7);
    this.emu.setIrq(this.irq, !!on);
  }
  startTx(b) {
    this.txBusy = true; this.stat &= ~U_TC;
    const fc = this.frameCycles();
    if (!fc) {
      this.emu.warnOnce('uart:clk' + this.idx, `LPUART${this.idx} is transmitting but has no baud clock, so nothing is sent. Check PCC_LPUART${this.idx} (PCS and CGC), SCG->SIRCDIV DIV3, and the BAUD register.`);
      return;
    }
    const rate = this.baudRate();
    this.txEv = this.emu.schedule(this.emu.cycles + fc, () => {
      this.txEv = null; this.txBusy = false;
      this.emu.serialOut(this.idx, b, rate);
      if (this.txHold >= 0) { const n = this.txHold; this.txHold = -1; this.stat |= U_TDRE; this.startTx(n); }
      else this.stat |= U_TC;
      this.updIrq();
    });
  }
  /* A byte arriving from the PC */
  receive(b) {
    this.rxQueue.push(b & 0xFF);
    if (!this.rxEv) this.pumpRx();
  }
  pumpRx() {
    if (!this.rxQueue.length) return;
    const fc = this.frameCycles() || this.emu.coreHz / 11520;
    this.rxEv = this.emu.schedule(this.emu.cycles + fc, () => {
      this.rxEv = null;
      const b = this.rxQueue.shift();
      if ((this.ctrl & 0x00040000) && this.frameCycles()) {
        if (this.stat & U_RDRF) this.stat |= U_OR; else { this.rxData = b; this.stat |= U_RDRF; }
        this.updIrq();
      }
      this.pumpRx();
    });
  }
  read(off) {
    this.gate();
    if (off === 0x00) return 0x04010003;
    if (off === 0x04) return 0x00000202;
    if (off === 0x10) return this.baud;
    if (off === 0x14) return this.stat >>> 0;
    if (off === 0x18) return this.ctrl >>> 0;
    if (off === 0x1C) { this.stat &= ~U_RDRF; this.updIrq(); return this.rxData; }
    return this.other.get(off) || 0;
  }
  write(off, v) {
    this.gate();
    if (off === 0x10) this.baud = v >>> 0;
    else if (off === 0x14) this.stat = (this.stat & ~(v & 0xC01FC000)) >>> 0;
    else if (off === 0x18) this.ctrl = v >>> 0;
    else if (off === 0x1C) {
      if (!(this.ctrl & 0x00080000)) {
        this.emu.warnOnce('uart:te' + this.idx, `A byte was written to LPUART${this.idx}->DATA while the transmitter is disabled (CTRL TE not set). It was not sent.`);
      } else if (this.txBusy) { this.txHold = v & 0xFF; this.stat &= ~U_TDRE; }
      else this.startTx(v & 0xFF);
    } else this.other.set(off, v >>> 0);
    this.updIrq();
  }
}

/* ADC0: software-triggered conversions on channel A, plus the self-calibration sequence. */
class Adc {
  constructor(emu) { this.emu = emu; this.ev = null; this.regs = new Uint32Array(28); this.reset(); }
  reset() {
    this.emu.cancel(this.ev); this.ev = null;
    this.regs.fill(0);
    this.regs[0] = this.regs[1] = 0x1F;
    this.regs[0x28 >> 2] = 4; this.regs[0x2C >> 2] = 0x8200; this.regs[0x30 >> 2] = 0x8200;
    const cal = [0x0A, 0x20, 0x200, 0x100, 0x80, 0x40, 0x20];
    cal.forEach((v, i) => { this.regs[(0x34 >> 2) + i] = v; this.regs[(0x54 >> 2) + i] = v; });
  }
  gateOk() {
    if (this.emu.gateOn(0, 102)) return true;
    this.emu.warnOnce('gate:adc', 'ADC0 was accessed while its clock gate is off (PCC_ADC0 CGC not set). Conversions will never complete.');
    return false;
  }
  sample() {
    const sc1 = this.regs[0], mode = (this.regs[2] >>> 2) & 3, ch = sc1 & 0x1F;
    if (sc1 & 0x20) {
      const bits = [9, 13, 11, 16][mode], max = (1 << (bits - 1)) - 1;
      const v = this.emu.analogDiff(ch) + this.emu.noise();
      const code = Math.max(-max - 1, Math.min(max, Math.round(v / VREF * max)));
      return code & 0xFFFF;
    }
    const bits = [8, 12, 10, 16][mode], max = (1 << bits) - 1;
    const v = this.emu.analog(ch) + this.emu.noise();
    return Math.max(0, Math.min(max, Math.round(v / VREF * max)));
  }
  start() {
    this.emu.cancel(this.ev); this.ev = null;
    if (!this.gateOk()) return;
    const sc3 = this.regs[9], avg = (sc3 & 4) ? [4, 8, 16, 32][sc3 & 3] : 1;
    const dur = Math.max(8, this.emu.coreHz * 20e-6 * avg);
    this.ev = this.emu.schedule(this.emu.cycles + dur, () => {
      this.ev = null;
      this.regs[4] = this.sample();
      this.regs[0] |= 0x80;
      if (this.regs[0] & 0x40) this.emu.setIrq(25, true);
      if ((this.regs[9] & 8) && (this.regs[0] & 0x1F) !== 0x1F) this.start();
    });
  }
  read(off) {
    this.gateOk();
    const i = off >>> 2;
    if (i >= 28) return 0;
    if (off === 0x10) { this.regs[0] &= ~0x80; this.emu.setIrq(25, false); }
    if (off === 0x14) this.regs[1] &= ~0x80;
    return this.regs[i];
  }
  write(off, v) {
    this.gateOk();
    const i = off >>> 2;
    if (i >= 28 || off === 0x10 || off === 0x14) return;
    if (off === 0x00) {
      this.regs[0] = v & 0x7F; this.emu.setIrq(25, false);
      this.emu.cancel(this.ev); this.ev = null;
      if ((v & 0x1F) !== 0x1F) this.start();
    } else if (off === 0x04) this.regs[1] = v & 0x7F;
    else if (off === 0x24) {
      let n = (this.regs[9] & 0x40) | (v & 0x0F);
      if (v & 0x40) n &= ~0x40;
      if (v & 0x80) {
        n |= 0x80;
        this.emu.cancel(this.ev);
        this.regs[0] &= ~0x80;
        if (this.gateOk()) this.ev = this.emu.schedule(this.emu.cycles + this.emu.coreHz * 0.002, () => {
          this.ev = null; this.regs[9] &= ~0xC0; this.regs[0] |= 0x80;
        });
      }
      this.regs[9] = n;
    } else this.regs[i] = v >>> 0;
  }
}

/* The Cortex-M0+ private peripheral bus: SysTick, NVIC and the system control block. */
class Ppb {
  constructor(emu) { this.emu = emu; this.ev = null; this.reset(); }
  reset() {
    this.emu.cancel(this.ev); this.ev = null;
    this.ctrl = 0; this.rvr = 0; this.val = 0; this.base = 0; this.countflag = 0; this.scr = 0;
  }
  div() { return (this.ctrl & 4) ? 1 : 16; }
  cur() {
    if (!(this.ctrl & 1)) return this.val;
    const e = Math.floor((this.emu.cycles - this.base) / this.div());
    if (e <= this.val) return this.val - e;
    if (!this.rvr) return 0;
    return this.rvr - ((e - this.val - 1) % (this.rvr + 1));
  }
  resched() {
    this.emu.cancel(this.ev); this.ev = null;
    if (!(this.ctrl & 1)) return;
    const d = this.div();
    let t;
    if (this.val > 0) t = this.base + this.val * d;
    else { if (!this.rvr) return; t = this.base + (this.rvr + 1) * d; }
    this.ev = this.emu.schedule(t, at => {
      this.countflag = 1;
      if (this.ctrl & 2) { this.emu.pend[15] = 1; this.emu.irqCheck = true; }
      this.val = 0; this.base = at; this.resched();
    });
  }
  read(off) {
    const e = this.emu;
    switch (off) {
      case 0x010: { const v = this.ctrl | (this.countflag << 16); this.countflag = 0; return v; }
      case 0x014: return this.rvr;
      case 0x018: return this.cur();
      case 0x01C: return 0;
      case 0x100: case 0x180: { let m = 0; for (let i = 0; i < 32; i++) if (e.enabled[16 + i]) m |= 1 << i; return m >>> 0; }
      case 0x200: case 0x280: { let m = 0; for (let i = 0; i < 32; i++) if (e.pend[16 + i]) m |= 1 << i; return m >>> 0; }
      case 0xD00: return 0x410CC601;
      case 0xD04: {
        let v = e.ipsr;
        const p = e.bestPending();
        if (p >= 0) v |= p << 12;
        for (let i = 16; i < 48; i++) if (e.pend[i]) { v |= 1 << 22; break; }
        if (e.pend[15]) v |= 1 << 26;
        if (e.pend[14]) v |= 1 << 28;
        if (e.pend[2]) v |= 1 << 31;
        return v >>> 0;
      }
      case 0xD08: return e.vtor;
      case 0xD0C: return 0xFA050000;
      case 0xD10: return this.scr;
      case 0xD14: return 0x208;
      case 0xD1C: return (e.prio[11] << 24) >>> 0;
      case 0xD20: return ((e.prio[14] << 16) | (e.prio[15] << 24)) >>> 0;
    }
    if (off >= 0x400 && off < 0x420) {
      const b = 16 + (off - 0x400);
      return (e.prio[b] | (e.prio[b + 1] << 8) | (e.prio[b + 2] << 16) | (e.prio[b + 3] << 24)) >>> 0;
    }
    return 0;
  }
  write(off, v) {
    const e = this.emu;
    e.irqCheck = true;
    switch (off) {
      case 0x010: this.val = this.cur(); this.base = e.cycles; this.ctrl = v & 7; this.resched(); return;
      case 0x014: this.val = this.cur(); this.base = e.cycles; this.rvr = v & 0xFFFFFF; this.resched(); return;
      case 0x018: this.val = 0; this.base = e.cycles; this.countflag = 0; this.resched(); return;
      case 0x100: for (let i = 0; i < 32; i++) if ((v >>> i) & 1) e.enabled[16 + i] = 1; return;
      case 0x180: for (let i = 0; i < 32; i++) if ((v >>> i) & 1) e.enabled[16 + i] = 0; return;
      case 0x200: for (let i = 0; i < 32; i++) if ((v >>> i) & 1) e.pend[16 + i] = 1; return;
      case 0x280:
        // a level interrupt that is still asserted and not being serviced stays pending
        for (let i = 0; i < 32; i++) if ((v >>> i) & 1) { const n = 16 + i; if (!(e.line[n] && !e.active[n])) e.pend[n] = 0; }
        return;
      case 0xD04:
        if (v & (1 << 31)) e.pend[2] = 1;
        if (v & (1 << 28)) e.pend[14] = 1;
        if (v & (1 << 27)) e.pend[14] = 0;
        if (v & (1 << 26)) e.pend[15] = 1;
        if (v & (1 << 25)) e.pend[15] = 0;
        return;
      case 0xD08: e.vtor = v & 0xFFFFFF80; return;
      case 0xD0C: if ((v >>> 16) === 0x05FA && (v & 4)) e.resetRequested = true; return;
      case 0xD10: this.scr = v & 0x16; return;
      case 0xD1C: e.prio[11] = (v >>> 24) & 0xC0; return;
      case 0xD20: e.prio[14] = (v >>> 16) & 0xC0; e.prio[15] = (v >>> 24) & 0xC0; return;
    }
    if (off >= 0x400 && off < 0x420) {
      const b = 16 + (off - 0x400);
      for (let i = 0; i < 4; i++) e.prio[b + i] = (v >>> (8 * i)) & 0xC0;
    }
  }
}

/* ------------------------------------------------------------------ the machine */

class Emulator {
  constructor() {
    this.flashBuf = new ArrayBuffer(FLASH_SIZE);
    this.f8 = new Uint8Array(this.flashBuf); this.f16 = new Uint16Array(this.flashBuf); this.f32 = new Uint32Array(this.flashBuf);
    this.ramBuf = new ArrayBuffer(RAM_SIZE);
    this.m8 = new Uint8Array(this.ramBuf); this.m16 = new Uint16Array(this.ramBuf); this.m32 = new Uint32Array(this.ramBuf);
    this.r = new Int32Array(16);
    this.pend = new Uint8Array(48); this.active = new Uint8Array(48); this.enabled = new Uint8Array(48);
    this.line = new Uint8Array(48); this.prio = new Int16Array(52);
    this.queue = [];
    this.cycles = 0; this.nextEvent = Infinity; this.runEnd = 0; this.limit = 0;
    this.coreHz = 8000000;
    this.funcs = []; this.vars = new Map(); this.loaded = false; this.imageName = '';
    this.warned = new Set(); this.log = [];
    this.onLog = null; this.onSerial = null;
    this.pauseOnFault = true; this.bounce = false; this.adcNoise = 0.0003;
    this.breakpoints = new Set();
    this.potFrac = {}; for (const p of BOARD.pots) this.potFrac[p.id] = 0.5;
    this.buttonDown = {};

    this.devices = new Map();
    this.scg = new Scg(this);
    this.pcc = [new Pcc(this), new Pcc(this)];
    this.ports = [0, 1, 2, 3, 4].map(i => new Port(this, i));
    this.gpio = new GpioBlock(this);
    this.lpit = new Lpit(this);
    this.tpm = [new Tpm(this, 0, 1, 44, 6, 6), new Tpm(this, 1, 1, 45, 7, 2), new Tpm(this, 2, 0, 46, 8, 2)];
    this.uart = [new Lpuart(this, 0, 1, 68, 12), new Lpuart(this, 1, 1, 69, 13), new Lpuart(this, 2, 0, 70, 37)];
    this.adc = new Adc(this);
    this.ppb = new Ppb(this);
    const map = (page, dev) => this.devices.set(page, dev);
    map(0x4007B, this.scg); map(0x4007A, this.pcc[0]); map(0x400FA, this.pcc[1]);
    this.ports.forEach((p, i) => map(0x4005A + i, p));
    map(0x4000F, this.gpio); map(0xF8000, this.gpio);
    map(0x40030, this.lpit);
    map(0x400AC, this.tpm[0]); map(0x400AD, this.tpm[1]); map(0x4002E, this.tpm[2]);
    map(0x400C4, this.uart[0]); map(0x400C5, this.uart[1]); map(0x40046, this.uart[2]);
    map(0x40066, this.adc);
    map(0xE000E, this.ppb);
    for (const page in STUB_PAGES) map(+page, new Stub(this, STUB_PAGES[page]));
    this.clocked = [this.lpit, ...this.tpm];
    this.devList = [...new Set(this.devices.values())];

    for (const b of BOARD.buttons) {
      const p = this.ports[b.port];
      p.attached[b.pin] = 'button ' + b.id;
      if (b.debounced) p.extPull[b.pin] = 1;
    }
    this.reset();
  }

  /* ---------- logging ---------- */
  logMsg(level, text) {
    const m = { time: this.now(), level, text };
    this.log.push(m); if (this.log.length > 500) this.log.shift();
    if (this.onLog) this.onLog(m);
  }
  warnOnce(key, text) { if (this.warned.has(key)) return; this.warned.add(key); this.logMsg('warn', text); }
  now() { return this.timeAcc + (this.cycles - this.cycMark) / this.coreHz; }

  /* ---------- clocks ---------- */
  gateOn(pcc, idx) { return (this.pcc[pcc].regs[idx] >>> 30) & 1; }
  funcClk(pcc, idx) {
    const pcs = (this.pcc[pcc].regs[idx] >>> 24) & 7;
    return (pcs === 1 || pcs === 2 || pcs === 3 || pcs === 6) ? this.scg.div3Hz(pcs) : 0;
  }
  clockUpdate(apply) {
    for (const d of this.clocked) d.settle();
    apply();
    const hz = this.scg.coreHz();
    if (hz !== this.coreHz) { this.timeAcc = this.now(); this.cycMark = this.cycles; this.coreHz = hz; }
    for (const d of this.clocked) d.resched();
  }

  /* ---------- event queue (times are in CPU cycles) ---------- */
  schedule(at, fn) {
    const ev = { t: at, fn, dead: false }, q = this.queue;
    let i = q.length;
    while (i > 0 && q[i - 1].t > at) i--;
    q.splice(i, 0, ev);
    this.updLimit();
    return ev;
  }
  cancel(ev) { if (ev) ev.dead = true; }
  updLimit() {
    const q = this.queue;
    while (q.length && q[0].dead) q.shift();
    this.nextEvent = q.length ? q[0].t : Infinity;
    this.limit = Math.min(this.runEnd, this.nextEvent);
  }
  runEvents() {
    const q = this.queue;
    while (q.length && q[0].t <= this.cycles) { const ev = q.shift(); if (!ev.dead) ev.fn(ev.t); }
    this.updLimit();
  }

  /* ---------- board-level inputs and outputs ---------- */
  rand() { let x = this.seed; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.seed = x; return (x >>> 0) / 4294967296; }
  noise() { return this.adcNoise ? (this.rand() + this.rand() + this.rand() - 1.5) * 2 * this.adcNoise : 0; }
  potVolts(id) { const p = BOARD.pots.find(q => q.id === id); return p ? this.potFrac[id] * p.maxVolts : 0; }
  analog(ch) {
    for (const p of BOARD.pots) if (p.channel === ch) return this.potVolts(p.id);
    if (ch === 26) return 0.716;
    if (ch === 27) return 1.0;
    if (ch === 29) return VREF;
    return 0;
  }
  analogDiff(ch) { return ch === 0 ? this.potVolts('VR1') - this.potVolts('VR2') : 0; }
  setPot(id, frac) { this.potFrac[id] = Math.max(0, Math.min(1, frac)); }
  press(id, down) {
    const b = BOARD.buttons.find(q => q.id === id);
    if (!b || !!this.buttonDown[id] === !!down) return;
    this.buttonDown[id] = !!down;
    const port = this.ports[b.port], target = down ? 0 : -1;
    if (this.bounce && !b.debounced) {
      // mechanical contact bounce: the level flips a few times over about a millisecond
      let t = this.cycles, lvl = target;
      const flips = 2 * (1 + Math.floor(this.rand() * 3));
      for (let i = 0; i < flips; i++) {
        const l = lvl;
        this.schedule(t, () => port.setExt(b.pin, l));
        lvl = lvl === 0 ? -1 : 0;
        t += this.coreHz * (0.00005 + this.rand() * 0.0004);
      }
      this.schedule(t, () => port.setExt(b.pin, this.buttonDown[id] ? 0 : -1));
    } else port.setExt(b.pin, target);
    this.irqCheck = true;
  }
  /* Brightness 0..1 of a board or shield LED */
  led(id) {
    const l = BOARD.leds.find(q => q.id === id);
    const o = this.ports[l.port].out(l.pin);
    if (o === null) return 0;
    return l.activeLow ? 1 - o : o;
  }
  serialIn(bytes, idx) { for (const b of bytes) this.uart[idx || 0].receive(b); }
  serialOut(idx, byte, baud) { if (this.onSerial) this.onSerial(byte, baud, idx); }

  /* ---------- program loading ---------- */
  loadImage(buf, name) {
    const u8 = new Uint8Array(buf);
    this.f8.fill(0xFF); this.funcs = []; this.vars = new Map();
    const place = (addr, bytes) => {
      addr >>>= 0;
      if (addr + bytes.length <= FLASH_SIZE) this.f8.set(bytes, addr);
      else if (addr >= RAM_BASE && addr + bytes.length <= RAM_BASE + RAM_SIZE) (this.ramInit = this.ramInit || []).push([addr - RAM_BASE, bytes.slice()]);
      else throw new Error(`Program data at ${hex(addr)} is outside the KL28Z's flash and RAM.`);
    };
    this.ramInit = null;
    if (u8[0] === 0x7F && u8[1] === 0x45 && u8[2] === 0x4C && u8[3] === 0x46) this.loadElf(u8, place);
    else if (u8[0] === 0x3A) this.loadHex(u8, place);
    else place(0, u8);
    this.loaded = true; this.imageName = name || '';
    this.warned.clear();
    this.reset();
  }
  loadElf(u8, place) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (u8[4] !== 1 || u8[5] !== 1 || dv.getUint16(18, true) !== 40) throw new Error('This ELF file is not a 32-bit little-endian ARM program.');
    const phoff = dv.getUint32(28, true), phentsize = dv.getUint16(42, true), phnum = dv.getUint16(44, true);
    for (let i = 0; i < phnum; i++) {
      const o = phoff + i * phentsize;
      if (dv.getUint32(o, true) !== 1) continue;
      const offset = dv.getUint32(o + 4, true), paddr = dv.getUint32(o + 12, true), filesz = dv.getUint32(o + 16, true);
      if (filesz) place(paddr, u8.subarray(offset, offset + filesz));
    }
    const shoff = dv.getUint32(32, true), shentsize = dv.getUint16(46, true), shnum = dv.getUint16(48, true);
    for (let i = 0; i < shnum && shoff; i++) {
      const o = shoff + i * shentsize;
      if (dv.getUint32(o + 4, true) !== 2) continue;     // SHT_SYMTAB
      const symoff = dv.getUint32(o + 16, true), symsize = dv.getUint32(o + 20, true), link = dv.getUint32(o + 24, true);
      const stroff = dv.getUint32(shoff + link * shentsize + 16, true);
      const str = at => { let e = stroff + at, s = ''; while (u8[e]) s += String.fromCharCode(u8[e++]); return s; };
      for (let s = symoff; s < symoff + symsize; s += 16) {
        const type = u8[s + 12] & 0xF, value = dv.getUint32(s + 4, true), size = dv.getUint32(s + 8, true);
        if (type !== 1 && type !== 2) continue;
        const nm = str(dv.getUint32(s, true));
        if (!nm || nm[0] === '$') continue;
        if (type === 2) this.funcs.push({ addr: (value & ~1) >>> 0, size, name: nm });
        else if (!this.vars.has(nm)) this.vars.set(nm, { addr: value, size });
      }
    }
    this.funcs.sort((a, b) => a.addr - b.addr);
  }
  loadHex(u8, place) {
    const text = new TextDecoder().decode(u8);
    let upper = 0;
    for (const line of text.split(/\r?\n/)) {
      if (line[0] !== ':') continue;
      const n = parseInt(line.substr(1, 2), 16), a = parseInt(line.substr(3, 4), 16), t = parseInt(line.substr(7, 2), 16);
      const d = new Uint8Array(n);
      for (let i = 0; i < n; i++) d[i] = parseInt(line.substr(9 + 2 * i, 2), 16);
      if (t === 0) place(upper + a, d);
      else if (t === 4) upper = ((d[0] << 8) | d[1]) * 65536;
      else if (t === 2) upper = ((d[0] << 8) | d[1]) * 16;
    }
  }
  symbolize(addr) {
    addr >>>= 0;
    let lo = 0, hi = this.funcs.length - 1, best = null;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (this.funcs[m].addr <= addr) { best = this.funcs[m]; lo = m + 1; } else hi = m - 1; }
    if (!best || addr - best.addr > Math.max(best.size, 2) + 0x400) return hex(addr);
    const d = addr - best.addr;
    return d ? `${best.name}+${hex(d, 1)}` : best.name;
  }
  funcAddr(name) { const f = this.funcs.find(q => q.name === name); return f ? f.addr : -1; }
  /* Read memory without side effects (flash and RAM only). Returns null if out of range. */
  peek(addr, size) {
    addr >>>= 0;
    let a8, o;
    if (addr + size <= FLASH_SIZE) { a8 = this.f8; o = addr; }
    else if (addr >= RAM_BASE && addr + size <= RAM_BASE + RAM_SIZE) { a8 = this.m8; o = addr - RAM_BASE; }
    else return null;
    let v = 0;
    for (let i = size - 1; i >= 0; i--) v = v * 256 + a8[o + i];
    return v;
  }

  /* ---------- reset ---------- */
  reset() {
    this.m8.fill(0);
    if (this.ramInit) for (const [o, b] of this.ramInit) this.m8.set(b, o);
    this.r.fill(0);
    this.N = this.Z = this.C = this.V = 0; this.T = 1;
    this.primask = 0; this.npriv = 0; this.spsel = 0; this.ipsr = 0; this.msp = 0; this.psp = 0; this.vtor = 0;
    this.pend.fill(0); this.active.fill(0); this.enabled.fill(0); this.line.fill(0); this.prio.fill(0);
    this.prio[2] = -2; this.prio[3] = -1;
    this.activeStack = [];
    this.queue = []; this.cycles = 0; this.timeAcc = 0; this.cycMark = 0;
    this.sleeping = false; this.irqCheck = false; this.resetRequested = false; this.pinsDirty = true;
    this.stopReason = null; this.faultText = null; this.seed = 0x2545F491;
    this.pcc.forEach(p => p.reset()); this.scg.reset();
    for (const d of this.devList) if (d !== this.scg && d.reset && !this.pcc.includes(d)) d.reset();
    this.coreHz = this.scg.coreHz();
    this.lpit.tickNow = 0;
    for (const id in this.buttonDown) {
      const b = BOARD.buttons.find(q => q.id === id);
      this.ports[b.port].extDrive[b.pin] = this.buttonDown[id] ? 0 : -1;
    }
    this.updLimit();
    this.r[13] = this.f32[0] & ~3;
    const entry = this.f32[1];
    this.pc = (entry & ~1) >>> 0; this.curPc = this.pc;
    this.T = entry & 1;
    this.r[14] = -1;
    if (!this.loaded) this.stopReason = 'No program loaded';
  }

  /* ---------- memory ---------- */
  fault(msg) { throw { fault: msg }; }
  read32(a) {
    a >>>= 0;
    if (a < FLASH_SIZE) { if (a & 3) this.fault(`unaligned 32-bit read at ${hex(a)}`); return this.f32[a >>> 2] | 0; }
    const o = (a - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) { if (a & 3) this.fault(`unaligned 32-bit read at ${hex(a)}`); return this.m32[o >>> 2] | 0; }
    return this.ioRead(a, 4) | 0;
  }
  read16(a) {
    a >>>= 0;
    if (a < FLASH_SIZE) { if (a & 1) this.fault(`unaligned 16-bit read at ${hex(a)}`); return this.f16[a >>> 1]; }
    const o = (a - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) { if (a & 1) this.fault(`unaligned 16-bit read at ${hex(a)}`); return this.m16[o >>> 1]; }
    return this.ioRead(a, 2);
  }
  read8(a) {
    a >>>= 0;
    if (a < FLASH_SIZE) return this.f8[a];
    const o = (a - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) return this.m8[o];
    return this.ioRead(a, 1);
  }
  write32(a, v) {
    a >>>= 0;
    const o = (a - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) { if (a & 3) this.fault(`unaligned 32-bit write at ${hex(a)}`); this.m32[o >>> 2] = v; return; }
    this.ioWrite(a, v, 4);
  }
  write16(a, v) {
    a >>>= 0;
    const o = (a - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) { if (a & 1) this.fault(`unaligned 16-bit write at ${hex(a)}`); this.m16[o >>> 1] = v; return; }
    this.ioWrite(a, v, 2);
  }
  write8(a, v) {
    a >>>= 0;
    const o = (a - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) { this.m8[o] = v; return; }
    this.ioWrite(a, v, 1);
  }
  ioRead(a, size) {
    if (a & (size - 1)) this.fault(`unaligned read at ${hex(a)}`);
    const dev = this.devices.get(a >>> 12);
    if (!dev) this.fault(`read from invalid address ${hex(a)}`);
    const off = a & 0xFFF, v = dev.read(off & ~3) >>> 0;
    if (size === 4) return v;
    return (v >>> ((off & 3) * 8)) & (size === 1 ? 0xFF : 0xFFFF);
  }
  ioWrite(a, v, size) {
    if (a < FLASH_SIZE) this.fault(`write to flash memory at ${hex(a)} (read-only)`);
    if (a & (size - 1)) this.fault(`unaligned write at ${hex(a)}`);
    const dev = this.devices.get(a >>> 12);
    if (!dev) this.fault(`write to invalid address ${hex(a)}`);
    const off = a & 0xFFF;
    if (size !== 4) {
      const sh = (off & 3) * 8, mask = (size === 1 ? 0xFF : 0xFFFF) << sh;
      v = ((dev.read(off & ~3) & ~mask) | ((v << sh) & mask)) >>> 0;
    }
    dev.write(off & ~3, v >>> 0);
  }

  /* ---------- interrupts and exceptions ---------- */
  setIrq(n, level) {
    if (n > 31) return;
    const e = 16 + n;
    if (level) { if (!this.line[e]) { this.line[e] = 1; this.pend[e] = 1; this.irqCheck = true; } }
    else this.line[e] = 0;
  }
  execPrio() {
    let p = 256;
    const s = this.activeStack;
    for (let i = 0; i < s.length; i++) if (this.prio[s[i]] < p) p = this.prio[s[i]];
    if (this.primask && p > 0) p = 0;
    return p;
  }
  bestPending() {
    let best = -1, bp = 256;
    const pend = this.pend;
    for (let e = 2; e < 48; e++) {
      if (!pend[e]) continue;
      if (e >= 16 && !this.enabled[e]) continue;
      if (this.prio[e] < bp) { bp = this.prio[e]; best = e; }
    }
    return best;
  }
  serviceInterrupts() {
    this.irqCheck = false;
    const e = this.bestPending();
    if (e < 0) return;
    if (this.sleeping) this.sleeping = false;
    if (this.prio[e] < this.execPrio()) this.enter(e, this.pc);
  }
  getXpsr() { return ((this.N << 31) | (this.Z << 30) | (this.C << 29) | (this.V << 28) | (this.T << 24) | this.ipsr) >>> 0; }
  setSpsel(v) {
    if (v === this.spsel) return;
    if (this.spsel) { this.psp = this.r[13]; this.r[13] = this.msp; } else { this.msp = this.r[13]; this.r[13] = this.psp; }
    this.spsel = v;
  }
  enter(e, ret) {
    const r = this.r;
    let sp = r[13] >>> 0;
    const align = (sp >>> 2) & 1;
    sp = ((sp - 32) & ~4) >>> 0;
    this.write32(sp, r[0]); this.write32(sp + 4, r[1]); this.write32(sp + 8, r[2]); this.write32(sp + 12, r[3]);
    this.write32(sp + 16, r[12]); this.write32(sp + 20, r[14]); this.write32(sp + 24, ret);
    this.write32(sp + 28, this.getXpsr() | (align << 9));
    r[13] = sp;
    r[14] = this.ipsr !== 0 ? 0xFFFFFFF1 : (this.spsel ? 0xFFFFFFFD : 0xFFFFFFF9);
    this.setSpsel(0);
    this.ipsr = e; this.active[e] = 1; this.activeStack.push(e); this.pend[e] = 0;
    const vec = this.read32((this.vtor + 4 * e) >>> 0);
    this.T = vec & 1; this.pc = (vec & ~1) >>> 0;
    this.cycles += 15; this.irqCheck = true; this.sleeping = false;
  }
  exceptionReturn(v) {
    const r = this.r, e = this.ipsr;
    const i = this.activeStack.lastIndexOf(e);
    if (i >= 0) this.activeStack.splice(i, 1);
    this.active[e] = 0;
    const mode = v & 0xF;
    if (mode === 0xD) this.setSpsel(1);
    else if (mode === 9) this.setSpsel(0);
    else if (mode !== 1) this.fault(`invalid exception return value ${hex(v)}`);
    let sp = r[13] >>> 0;
    r[0] = this.read32(sp); r[1] = this.read32(sp + 4); r[2] = this.read32(sp + 8); r[3] = this.read32(sp + 12);
    r[12] = this.read32(sp + 16); r[14] = this.read32(sp + 20);
    const pc = this.read32(sp + 24), x = this.read32(sp + 28);
    r[13] = (sp + 32) | (((x >>> 9) & 1) << 2);
    this.pc = (pc & ~1) >>> 0;
    this.N = x >>> 31; this.Z = (x >>> 30) & 1; this.C = (x >>> 29) & 1; this.V = (x >>> 28) & 1;
    this.T = (x >>> 24) & 1; this.ipsr = x & 0x3F;
    if (e >= 16 && this.line[e]) this.pend[e] = 1;     // level interrupt still asserted
    this.cycles += 13; this.irqCheck = true;
  }
  /* Branch that can change state or return from an exception (BX, BLX, POP {pc}) */
  branchX(v) {
    if (this.ipsr !== 0 && (v >>> 28) === 0xF) { this.exceptionReturn(v); return; }
    this.T = v & 1;
    this.pc = (v & ~1) >>> 0;
  }
  handleFault(msg) {
    const where = this.symbolize(this.curPc);
    if (this.execPrio() <= -1) {
      this.faultText = `Lockup: a second fault (${msg}) happened inside the HardFault handler, at ${where}.`;
      this.logMsg('error', this.faultText);
      this.stopReason = 'lockup';
      return;
    }
    this.faultText = `HardFault: ${msg}. It happened at PC ${hex(this.curPc)} (${where}).`;
    this.logMsg('error', this.faultText);
    try { this.enter(3, this.curPc); }
    catch (e) {
      if (!e || !e.fault) throw e;
      this.faultText = `Lockup: could not enter the HardFault handler (${e.fault}). The stack pointer is ${hex(this.r[13])}.`;
      this.logMsg('error', this.faultText);
      this.stopReason = 'lockup';
      return;
    }
    if (this.pauseOnFault) this.stopReason = 'hardfault';
  }

  /* ---------- CPU ---------- */
  addc(a, b, c) {
    const s = (a >>> 0) + (b >>> 0) + c, res = s | 0;
    this.C = s > 4294967295 ? 1 : 0;
    this.V = ((a ^ res) & (b ^ res)) >>> 31;
    this.N = res >>> 31; this.Z = res === 0 ? 1 : 0;
    return res;
  }
  cond(c) {
    switch (c) {
      case 0: return this.Z; case 1: return !this.Z;
      case 2: return this.C; case 3: return !this.C;
      case 4: return this.N; case 5: return !this.N;
      case 6: return this.V; case 7: return !this.V;
      case 8: return this.C && !this.Z; case 9: return !this.C || this.Z;
      case 10: return this.N === this.V; case 11: return this.N !== this.V;
      case 12: return !this.Z && this.N === this.V; default: return this.Z || this.N !== this.V;
    }
  }
  fetch16(pc) {
    if (pc < FLASH_SIZE) return this.f16[pc >>> 1];
    const o = (pc - RAM_BASE) >>> 0;
    if (o < RAM_SIZE) return this.m16[o >>> 1];
    this.fault(`tried to run code at invalid address ${hex(pc)}`);
  }
  undefined(op) { this.fault(`undefined instruction ${hex(op, 4)}`); }

  step() {
    const r = this.r, pc = this.pc;
    this.curPc = pc;
    if (!this.T) this.fault('branch to an address without the Thumb bit set (the function pointer or return address is corrupt)');
    const op = this.fetch16(pc);
    this.pc = pc + 2;
    let cyc = 1;
    switch (op >>> 11) {
      case 0: { // LSLS / MOVS
        const imm = (op >>> 6) & 31, v = r[(op >>> 3) & 7];
        let res = v;
        if (imm) { this.C = (v >>> (32 - imm)) & 1; res = v << imm; }
        r[op & 7] = res; this.N = res >>> 31; this.Z = res === 0 ? 1 : 0;
        break;
      }
      case 1: { // LSRS
        const imm = (op >>> 6) & 31, v = r[(op >>> 3) & 7];
        let res;
        if (imm) { this.C = (v >>> (imm - 1)) & 1; res = v >>> imm; } else { this.C = v >>> 31; res = 0; }
        r[op & 7] = res; this.N = res >>> 31; this.Z = res === 0 ? 1 : 0;
        break;
      }
      case 2: { // ASRS
        const imm = (op >>> 6) & 31, v = r[(op >>> 3) & 7];
        let res;
        if (imm) { this.C = (v >> (imm - 1)) & 1; res = v >> imm; } else { this.C = v >>> 31; res = v >> 31; }
        r[op & 7] = res; this.N = res >>> 31; this.Z = res === 0 ? 1 : 0;
        break;
      }
      case 3: { // ADDS / SUBS register or imm3
        const a = r[(op >>> 3) & 7];
        let b = (op >>> 6) & 7;
        if (!(op & 0x400)) b = r[b];
        r[op & 7] = (op & 0x200) ? this.addc(a, ~b, 1) : this.addc(a, b, 0);
        break;
      }
      case 4: { const v = op & 0xFF; r[(op >>> 8) & 7] = v; this.N = 0; this.Z = v === 0 ? 1 : 0; break; }
      case 5: this.addc(r[(op >>> 8) & 7], ~(op & 0xFF), 1); break;
      case 6: { const d = (op >>> 8) & 7; r[d] = this.addc(r[d], op & 0xFF, 0); break; }
      case 7: { const d = (op >>> 8) & 7; r[d] = this.addc(r[d], ~(op & 0xFF), 1); break; }
      case 8: {
        if (!(op & 0x400)) {
          const rd = op & 7, m = r[(op >>> 3) & 7], d = r[rd];
          let res;
          switch ((op >>> 6) & 15) {
            case 0: res = d & m; r[rd] = res; break;
            case 1: res = d ^ m; r[rd] = res; break;
            case 2: { const s = m & 255;
              if (s === 0) res = d; else if (s < 32) { this.C = (d >>> (32 - s)) & 1; res = d << s; }
              else if (s === 32) { this.C = d & 1; res = 0; } else { this.C = 0; res = 0; }
              r[rd] = res; break; }
            case 3: { const s = m & 255;
              if (s === 0) res = d; else if (s < 32) { this.C = (d >>> (s - 1)) & 1; res = d >>> s; }
              else if (s === 32) { this.C = d >>> 31; res = 0; } else { this.C = 0; res = 0; }
              r[rd] = res; break; }
            case 4: { const s = m & 255;
              if (s === 0) res = d; else if (s < 32) { this.C = (d >> (s - 1)) & 1; res = d >> s; }
              else { this.C = d >>> 31; res = d >> 31; }
              r[rd] = res; break; }
            case 5: res = this.addc(d, m, this.C); r[rd] = res; break;
            case 6: res = this.addc(d, ~m, this.C); r[rd] = res; break;
            case 7: { const s = m & 255;
              if (s === 0) res = d; else { const k = s & 31; res = k ? ((d >>> k) | (d << (32 - k))) : d; this.C = res >>> 31; }
              r[rd] = res; break; }
            case 8: res = d & m; break;
            case 9: res = this.addc(~m, 0, 1); r[rd] = res; break;
            case 10: res = this.addc(d, ~m, 1); break;
            case 11: res = this.addc(d, m, 0); break;
            case 12: res = d | m; r[rd] = res; break;
            case 13: res = Math.imul(d, m); r[rd] = res; break;
            case 14: res = d & ~m; r[rd] = res; break;
            default: res = ~m; r[rd] = res; break;
          }
          this.N = res >>> 31; this.Z = res === 0 ? 1 : 0;
        } else {
          const sub = (op >>> 8) & 3, rm = (op >>> 3) & 15;
          const vm = rm === 15 ? (pc + 4) | 0 : r[rm];
          if (sub === 3) {
            if (op & 0x80) r[14] = (pc + 2) | 1;
            this.branchX(vm >>> 0); cyc = 2;
          } else {
            const rd = (op & 7) | ((op >>> 4) & 8);
            const vd = rd === 15 ? (pc + 4) | 0 : r[rd];
            if (sub === 1) this.addc(vd, ~vm, 1);
            else {
              const res = sub === 0 ? (vd + vm) | 0 : vm;
              if (rd === 15) { this.pc = (res & ~1) >>> 0; cyc = 2; }
              else if (rd === 13) r[13] = res & ~3;
              else r[rd] = res;
            }
          }
        }
        break;
      }
      case 9: r[(op >>> 8) & 7] = this.read32((((pc + 4) & ~3) + ((op & 0xFF) << 2)) >>> 0); cyc = 2; break;
      case 10: case 11: {
        const a = (r[(op >>> 3) & 7] + r[(op >>> 6) & 7]) >>> 0, rt = op & 7;
        cyc = 2;
        switch ((op >>> 9) & 7) {
          case 0: this.write32(a, r[rt]); break;
          case 1: this.write16(a, r[rt] & 0xFFFF); break;
          case 2: this.write8(a, r[rt] & 0xFF); break;
          case 3: r[rt] = (this.read8(a) << 24) >> 24; break;
          case 4: r[rt] = this.read32(a); break;
          case 5: r[rt] = this.read16(a); break;
          case 6: r[rt] = this.read8(a); break;
          default: r[rt] = (this.read16(a) << 16) >> 16; break;
        }
        break;
      }
      case 12: this.write32((r[(op >>> 3) & 7] + (((op >>> 6) & 31) << 2)) >>> 0, r[op & 7]); cyc = 2; break;
      case 13: r[op & 7] = this.read32((r[(op >>> 3) & 7] + (((op >>> 6) & 31) << 2)) >>> 0); cyc = 2; break;
      case 14: this.write8((r[(op >>> 3) & 7] + ((op >>> 6) & 31)) >>> 0, r[op & 7] & 0xFF); cyc = 2; break;
      case 15: r[op & 7] = this.read8((r[(op >>> 3) & 7] + ((op >>> 6) & 31)) >>> 0); cyc = 2; break;
      case 16: this.write16((r[(op >>> 3) & 7] + (((op >>> 6) & 31) << 1)) >>> 0, r[op & 7] & 0xFFFF); cyc = 2; break;
      case 17: r[op & 7] = this.read16((r[(op >>> 3) & 7] + (((op >>> 6) & 31) << 1)) >>> 0); cyc = 2; break;
      case 18: this.write32((r[13] + ((op & 0xFF) << 2)) >>> 0, r[(op >>> 8) & 7]); cyc = 2; break;
      case 19: r[(op >>> 8) & 7] = this.read32((r[13] + ((op & 0xFF) << 2)) >>> 0); cyc = 2; break;
      case 20: r[(op >>> 8) & 7] = (((pc + 4) & ~3) + ((op & 0xFF) << 2)) | 0; break;
      case 21: r[(op >>> 8) & 7] = (r[13] + ((op & 0xFF) << 2)) | 0; break;
      case 22: case 23: {
        switch ((op >>> 8) & 15) {
          case 0: { const imm = (op & 0x7F) << 2; r[13] = (op & 0x80) ? r[13] - imm : r[13] + imm; break; }
          case 2: {
            const v = r[(op >>> 3) & 7], rd = op & 7;
            switch ((op >>> 6) & 3) {
              case 0: r[rd] = (v << 16) >> 16; break;
              case 1: r[rd] = (v << 24) >> 24; break;
              case 2: r[rd] = v & 0xFFFF; break;
              default: r[rd] = v & 0xFF; break;
            }
            break;
          }
          case 4: case 5: { // PUSH
            let n = 0;
            for (let i = 0; i < 9; i++) if ((op >>> i) & 1) n++;
            let sp = (r[13] - 4 * n) >>> 0;
            const base = sp;
            for (let i = 0; i < 8; i++) if ((op >>> i) & 1) { this.write32(sp, r[i]); sp += 4; }
            if (op & 0x100) this.write32(sp, r[14]);
            r[13] = base; cyc = 1 + n;
            break;
          }
          case 6: {
            if ((op & 0xFFEF) !== 0xB662) this.undefined(op);
            if (this.ipsr !== 0 || !this.npriv) { this.primask = (op >>> 4) & 1; this.irqCheck = true; }
            break;
          }
          case 10: {
            const v = r[(op >>> 3) & 7], rd = op & 7;
            switch ((op >>> 6) & 3) {
              case 0: r[rd] = ((v & 0xFF) << 24) | ((v & 0xFF00) << 8) | ((v >>> 8) & 0xFF00) | (v >>> 24); break;
              case 1: r[rd] = ((v & 0x00FF00FF) << 8) | ((v >>> 8) & 0x00FF00FF); break;
              case 3: r[rd] = (((v & 0xFF) << 24) >> 16) | ((v >>> 8) & 0xFF); break;
              default: this.undefined(op);
            }
            break;
          }
          case 12: case 13: { // POP
            let sp = r[13] >>> 0, n = 0;
            for (let i = 0; i < 8; i++) if ((op >>> i) & 1) { r[i] = this.read32(sp); sp += 4; n++; }
            if (op & 0x100) {
              const v = this.read32(sp) >>> 0;
              r[13] = sp + 4; cyc = 4 + n;
              this.branchX(v);
            } else { r[13] = sp; cyc = 1 + n; }
            break;
          }
          case 14: this.stopReason = 'bkpt'; this.logMsg('info', `Stopped at a BKPT instruction in ${this.symbolize(pc)}.`); break;
          case 15: {
            if (op & 0xF) this.undefined(op);
            if (((op >>> 4) & 15) === 3) this.sleeping = true;   // WFI
            break;
          }
          default: this.undefined(op);
        }
        break;
      }
      case 24: { // STMIA
        const rn = (op >>> 8) & 7;
        let a = r[rn] >>> 0, n = 0;
        for (let i = 0; i < 8; i++) if ((op >>> i) & 1) { this.write32(a, r[i]); a += 4; n++; }
        r[rn] = a; cyc = 1 + n;
        break;
      }
      case 25: { // LDMIA
        const rn = (op >>> 8) & 7;
        let a = r[rn] >>> 0, n = 0;
        for (let i = 0; i < 8; i++) if ((op >>> i) & 1) { r[i] = this.read32(a); a += 4; n++; }
        if (!((op >>> rn) & 1)) r[rn] = a;
        cyc = 1 + n;
        break;
      }
      case 26: case 27: {
        const c = (op >>> 8) & 15;
        if (c === 15) {
          if (this.execPrio() <= this.prio[11]) this.fault('SVC instruction used while interrupts are disabled or from inside a handler (RTX functions cannot be called there)');
          this.enter(11, this.pc);
        } else if (c === 14) this.undefined(op);
        else if (this.cond(c)) { this.pc = (pc + 4 + ((op << 24) >> 23)) >>> 0; cyc = 2; }
        break;
      }
      case 28: this.pc = (pc + 4 + ((op << 21) >> 20)) >>> 0; cyc = 2; break;
      case 30: {
        const op2 = this.fetch16(pc + 2);
        this.pc = pc + 4;
        if ((op2 & 0xD000) === 0xD000) { // BL
          const S = (op >>> 10) & 1, I1 = 1 - (((op2 >>> 13) & 1) ^ S), I2 = 1 - (((op2 >>> 11) & 1) ^ S);
          let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((op & 0x3FF) << 12) | ((op2 & 0x7FF) << 1);
          off = (off << 7) >> 7;
          r[14] = (pc + 4) | 1;
          this.pc = (pc + 4 + off) >>> 0; cyc = 3;
        } else if ((op & 0xFFF0) === 0xF380 && (op2 & 0xFF00) === 0x8800) { // MSR
          const v = r[op & 15], sysm = op2 & 0xFF, priv = this.ipsr !== 0 || !this.npriv;
          switch (sysm >>> 3) {
            case 0: if (!(sysm & 4)) { this.N = v >>> 31; this.Z = (v >>> 30) & 1; this.C = (v >>> 29) & 1; this.V = (v >>> 28) & 1; } break;
            case 1: if (priv) {
              if ((sysm & 7) === 0) { if (this.spsel) this.msp = v & ~3; else r[13] = v & ~3; }
              else if ((sysm & 7) === 1) { if (this.spsel) r[13] = v & ~3; else this.psp = v & ~3; }
            } break;
            case 2: if (priv) {
              if ((sysm & 7) === 0) { this.primask = v & 1; this.irqCheck = true; }
              else if ((sysm & 7) === 4) { this.npriv = v & 1; if (this.ipsr === 0) this.setSpsel((v >>> 1) & 1); }
            } break;
          }
          cyc = 3;
        } else if (op === 0xF3EF && (op2 & 0xF000) === 0x8000) { // MRS
          const sysm = op2 & 0xFF, priv = this.ipsr !== 0 || !this.npriv;
          let v = 0;
          switch (sysm >>> 3) {
            case 0:
              if (sysm & 1) v |= this.ipsr;
              if (!(sysm & 4)) v |= (this.N << 31) | (this.Z << 30) | (this.C << 29) | (this.V << 28);
              break;
            case 1: if (priv) {
              if ((sysm & 7) === 0) v = this.spsel ? this.msp : r[13];
              else if ((sysm & 7) === 1) v = this.spsel ? r[13] : this.psp;
            } break;
            case 2:
              if ((sysm & 7) === 0) v = priv ? this.primask : 0;
              else if ((sysm & 7) === 4) v = (this.spsel << 1) | this.npriv;
              break;
          }
          r[(op2 >>> 8) & 15] = v;
          cyc = 3;
        } else if (op === 0xF3BF && (op2 & 0xFF00) === 0x8F00) cyc = 3;  // DSB / DMB / ISB
        else this.undefined(op);
        break;
      }
      default: this.undefined(op);
    }
    this.cycles += cyc;
  }

  /* Run for a number of CPU cycles (or until something stops the machine). Returns stopReason. */
  run(budget) {
    if (!this.loaded) { this.stopReason = 'No program loaded'; return this.stopReason; }
    this.stopReason = null;
    this.runEnd = this.cycles + budget;
    this.updLimit();
    const end = this.runEnd, bp = this.breakpoints;
    let first = true;
    while (this.cycles < end && this.stopReason === null) {
      try {
        while (this.cycles < end && this.stopReason === null) {
          if (this.cycles >= this.nextEvent) this.runEvents();
          if (this.resetRequested) { this.reset(); this.logMsg('info', 'The program requested a system reset.'); return this.stopReason; }
          if (this.irqCheck) this.serviceInterrupts();
          if (this.sleeping) {
            this.cycles = Math.max(this.cycles + 1, Math.min(end, this.nextEvent));
            continue;
          }
          if (bp.size) {
            while (this.cycles < this.limit && !this.irqCheck && !this.sleeping && this.stopReason === null) {
              if (!first && bp.has(this.pc)) { this.stopReason = 'breakpoint'; break; }
              first = false;
              this.step();
            }
          } else {
            while (this.cycles < this.limit && !this.irqCheck && !this.sleeping && this.stopReason === null) this.step();
          }
        }
      } catch (e) {
        if (e && e.fault) this.handleFault(e.fault); else throw e;
      }
    }
    return this.stopReason;
  }
  /* Execute exactly one instruction (taking a pending interrupt first if there is one). */
  stepOne() {
    if (!this.loaded) return;
    this.stopReason = null;
    this.runEnd = Infinity; this.updLimit();
    try {
      if (this.cycles >= this.nextEvent) this.runEvents();
      if (this.irqCheck) this.serviceInterrupts();
      if (this.sleeping) { this.cycles = Math.max(this.cycles + 1, Math.min(this.cycles + this.coreHz / 1000, this.nextEvent)); return; }
      this.step();
    } catch (e) {
      if (e && e.fault) this.handleFault(e.fault); else throw e;
    }
  }
}

const api = { Emulator, BOARD, PORT_NAMES, VREF, hex };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.KL28Z = api;
})(typeof window !== 'undefined' ? window : globalThis);
