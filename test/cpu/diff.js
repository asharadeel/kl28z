// Differential CPU test: random ARMv6-M instruction sequences are run on the emulator and on the
// Unicorn engine (an independent implementation derived from QEMU); every register, the flags and
// the touched memory must agree.
//   pip install unicorn          (once; or set PYLIB to a folder that contains it)
//   node test/cpu/diff.js [cases] [seed]
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const { Emulator } = require('../../src/core.js');
const N = +process.argv[2] || 50000;
let seed = (+process.argv[3] || 1) >>> 0;
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed; };
const r = n => rnd() % n, pick = a => a[r(a.length)], lo = () => r(8), hi = () => r(13);
const bits = v => { let n = 0; for (; v; v >>>= 1) n += v & 1; return n; };
const CODE = 0x1000, SCRATCH = 0x20000000, SP = 0x20002000, PAD = 8;
const edge = [0, 1, 2, 3, 0x7F, 0x80, 0xFF, 0x100, 0x7FFF, 0x8000, 0xFFFF, 0x10000, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF, 0xFFFFFFFE, 31, 32, 33, 255, 256, 0x55555555, 0xAAAAAAAA];
const val = () => { const k = r(4); return k === 0 ? pick(edge) : k === 1 ? r(64) : k === 2 ? ((rnd() & 0xFF) << (r(4) * 8)) >>> 0 : rnd(); };

function plain() {
  switch (r(15)) {
    case 0: return (r(3) << 11) | (r(32) << 6) | (lo() << 3) | lo();
    case 1: return 0x1800 | (r(4) << 9) | (r(8) << 6) | (lo() << 3) | lo();
    case 2: return 0x2000 | (r(4) << 11) | (lo() << 8) | (rnd() & 0xFF);
    case 3: case 4: case 5: case 6: return 0x4000 | (r(16) << 6) | (lo() << 3) | lo();
    case 7: { const rd = hi(), rm = hi(); return 0x4400 | ((rd >> 3) << 7) | (rm << 3) | (rd & 7); }
    case 8: { let rn = hi(), rm = hi(); if (rn < 8 && rm < 8) rm = 8 + r(5); return 0x4500 | ((rn >> 3) << 7) | (rm << 3) | (rn & 7); }
    case 9: { const rd = hi(), rm = hi(); return 0x4600 | ((rd >> 3) << 7) | (rm << 3) | (rd & 7); }
    case 10: return 0xA000 | (lo() << 8) | r(6);
    case 11: return 0xA800 | (lo() << 8) | r(60);
    case 12: return 0xB200 | (r(4) << 6) | (lo() << 3) | lo();
    case 13: return 0xBA00 | (pick([0, 1, 3]) << 6) | (lo() << 3) | lo();
    default: return 0x4800 | (lo() << 8) | r(4);
  }
}
function makeCase() {
  const regs = []; for (let i = 0; i < 13; i++) regs.push(val());
  const ops = [], kind = r(14);
  const tail = 1 + r(3);                       // plain instructions appended after the special one
  if (kind < 3) {
    const m = r(6);
    if (m === 0) { let rn = lo(), rm = lo(); while (rm === rn) rm = lo();
      const opB = r(8), sz = [4, 2, 1, 1, 4, 2, 1, 2][opB];
      regs[rn] = SCRATCH + 4 * r(16); regs[rm] = r(48 / sz) * sz;
      ops.push(0x5000 | (opB << 9) | (rm << 6) | (rn << 3) | lo());
    } else if (m === 1) { const rn = lo(); regs[rn] = SCRATCH + 4 * r(16); ops.push(pick([0x6000, 0x6800]) | (r(32) << 6) | (rn << 3) | lo()); }
    else if (m === 2) { const rn = lo(); regs[rn] = SCRATCH + r(64); ops.push(pick([0x7000, 0x7800]) | (r(32) << 6) | (rn << 3) | lo()); }
    else if (m === 3) { const rn = lo(); regs[rn] = SCRATCH + 2 * r(32); ops.push(pick([0x8000, 0x8800]) | (r(32) << 6) | (rn << 3) | lo()); }
    else if (m === 4) ops.push(pick([0x9000, 0x9800]) | (lo() << 8) | r(60));
    else { const rn = lo(); regs[rn] = SCRATCH + 4 * r(24); const load = r(2); let list = 1 + r(255);
      if (!load) { list &= ~(1 << rn); if (!list) list = 1 << ((rn + 1) & 7); }
      ops.push((load ? 0xC800 : 0xC000) | (rn << 8) | list); }
  } else if (kind === 3) { const a = 1 + r(255); let c; do { c = 1 + r(255); } while (bits(c) !== bits(a)); ops.push(0xB400 | a, 0xBC00 | c); }
  else if (kind === 4) { ops.push(0xD000 | (r(14) << 8)); ops.push(plain()); }           // B<cond> over one instruction
  else if (kind === 5) { ops.push(0xE000); ops.push(plain()); }                           // B over one instruction
  else if (kind === 6) { ops.push(0xF000, 0xF800 | 1); ops.push(plain()); }               // BL over one instruction
  else if (kind === 7) {                                                                   // BX / BLX to the end of the sequence
    const rm = r(13), blx = r(2);
    regs[rm] = (CODE + 2 * (1 + tail)) | 1;
    ops.push(0x4700 | (blx << 7) | (rm << 3));
  } else if (kind === 8) { const k = r(64); ops.push(0xB080 | k, plain(), 0xB000 | k); }  // SUB sp / ADD sp
  for (let i = 0; i < tail; i++) ops.push(plain());
  return { regs, flags: r(16), ops };
}

const emu = new Emulator();
emu.loaded = true;
function runMine(c) {
  const end = CODE + 2 * c.ops.length;
  c.ops.forEach((o, i) => { emu.f16[(CODE >> 1) + i] = o; });
  for (let i = 0; i < PAD; i++) emu.f16[(end >> 1) + i] = (0x1357 * (i + 1)) & 0xFFFF;
  for (let i = 0; i < 13; i++) emu.r[i] = c.regs[i];
  emu.r[13] = SP; emu.r[14] = 0x00000FF1;
  emu.N = (c.flags >> 3) & 1; emu.Z = (c.flags >> 2) & 1; emu.C = (c.flags >> 1) & 1; emu.V = c.flags & 1;
  emu.T = 1; emu.ipsr = 0; emu.primask = 0; emu.pc = CODE;
  const s0 = SCRATCH - 0x1FFF8000, p0 = SP - 256 - 0x1FFF8000;
  for (let i = 0; i < 256; i++) { emu.m8[s0 + i] = (i * 7 + 3) & 0xFF; }
  for (let i = 0; i < 512; i++) { emu.m8[p0 + i] = (i * 13 + 5) & 0xFF; }
  let steps = 0, err = null;
  try { while (emu.pc !== end && steps++ < 16) emu.step(); } catch (e) { err = e.fault || String(e); }
  if (emu.pc !== end && !err) err = 'did not reach end, pc=' + emu.pc.toString(16);
  const res = { regs: [], err };
  for (let i = 0; i < 15; i++) res.regs.push(emu.r[i] >>> 0);
  res.flags = (emu.N << 3) | (emu.Z << 2) | (emu.C << 1) | emu.V;
  let h = 2166136261;
  for (let i = 0; i < 256; i++) h = Math.imul(h ^ emu.m8[s0 + i], 16777619);
  for (let i = 0; i < 512; i++) h = Math.imul(h ^ emu.m8[p0 + i], 16777619);
  res.mem = h >>> 0;
  return res;
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kl28z-diff-'));
const cases = [], mine = [];
for (let i = 0; i < N; i++) { const c = makeCase(); cases.push(c); mine.push(runMine(c)); }
fs.writeFileSync(path.join(work, 'cases.json'), JSON.stringify({ CODE, SCRATCH, SP, PAD, cases }));
const env = Object.assign({}, process.env);
let out;
try { out = execFileSync('python', ['-I', path.join(__dirname, 'unicorn_ref.py'), path.join(work, 'cases.json'), path.join(work, 'ref.json'), process.env.PYLIB || ''], { env, stdio: ['ignore', 'pipe', 'pipe'] }).toString(); }
catch (e) { console.log('Could not run the Unicorn reference:\n' + String(e.stderr || e.message).slice(0, 1500)); process.exit(2); }
const ref = JSON.parse(fs.readFileSync(path.join(work, 'ref.json'), 'utf8'));
const dis = c => c.ops.map(o => o.toString(16).padStart(4, '0')).join(' ');
let fails = 0, skipped = 0;
for (let i = 0; i < N; i++) {
  const a = mine[i], b = ref[i];
  if (b.err) { skipped++; if (!a.err && skipped <= 3) console.log(`note: reference rejected case ${i} [${dis(cases[i])}] (${b.err}) but the emulator ran it`); continue; }
  const same = !a.err && a.flags === b.flags && a.mem === b.mem && a.regs.every((v, k) => v === b.regs[k]);
  if (!same && fails++ < 12) {
    console.log(`MISMATCH case ${i}: ops [${dis(cases[i])}] flags-in ${cases[i].flags.toString(2).padStart(4, '0')}`);
    console.log('  in  ', cases[i].regs.map(v => (v >>> 0).toString(16)).join(' '));
    console.log('  emu ', a.err || '', a.regs.map(v => v.toString(16)).join(' '), 'NZCV', a.flags.toString(2).padStart(4, '0'), 'mem', a.mem.toString(16));
    console.log('  ref ', b.regs.map(v => v.toString(16)).join(' '), 'NZCV', b.flags.toString(2).padStart(4, '0'), 'mem', b.mem.toString(16));
  }
}
console.log(`${N} cases, ${skipped} skipped by the reference, ${fails} mismatches`);
fs.rmSync(work, { recursive: true, force: true });
process.exit(fails ? 1 : 0);
