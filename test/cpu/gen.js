// Generates fuzz.S: random ARMv6-M instruction blocks plus the register values each block starts from.
// node gen.js <blocks> <seed> <out.S>
const fs = require('fs');
const N = +process.argv[2] || 4000;
let seed = (+process.argv[3] || 1) >>> 0;
const out = process.argv[4] || 'fuzz.S';
const rnd = () => { seed ^= seed << 13; seed >>>= 0; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed; };
const r = n => rnd() % n;
const pick = a => a[r(a.length)];


// interesting 32-bit values: edge cases mixed with random ones
const edge = [0, 1, 2, 3, 0x7F, 0x80, 0xFF, 0x100, 0x7FFF, 0x8000, 0xFFFF, 0x10000, 0x7FFFFFFF, 0x80000000, 0xFFFFFFFF, 0xFFFFFFFE, 31, 32, 33, 255, 256, 0x55555555, 0xAAAAAAAA];
const val = () => { const k = r(4); return k === 0 ? pick(edge) : k === 1 ? r(64) : k === 2 ? (rnd() & 0xFF) << (r(4) * 8) >>> 0 : rnd(); };
const lo = () => r(8);
const hi = () => r(13);             // r0..r12
const bits = v => { let n = 0; for (; v; v >>>= 1) n += v & 1; return n; };

// A non-memory instruction: returns a 16-bit opcode
function plain() {
  switch (r(15)) {
    case 0: return (r(3) << 11) | (r(32) << 6) | (lo() << 3) | lo();                 // LSL/LSR/ASR imm
    case 1: return 0x1800 | (r(4) << 9) | (r(8) << 6) | (lo() << 3) | lo();          // ADD/SUB reg or imm3
    case 2: return 0x2000 | (r(4) << 11) | (lo() << 8) | (rnd() & 0xFF);             // MOV/CMP/ADD/SUB imm8
    case 3: case 4: case 5: case 6:
      return 0x4000 | (r(16) << 6) | (lo() << 3) | lo();                             // data processing
    case 7: { const rd = hi(), rm = hi(); return 0x4400 | ((rd >> 3) << 7) | (rm << 3) | (rd & 7); }  // ADD hi
    case 8: { let rn = hi(), rm = hi(); if (rn < 8 && rm < 8) rm = 8 + r(5); return 0x4500 | ((rn >> 3) << 7) | (rm << 3) | (rn & 7); } // CMP hi
    case 9: { const rd = hi(), rm = hi(); return 0x4600 | ((rd >> 3) << 7) | (rm << 3) | (rd & 7); }  // MOV hi
    case 10: return 0xA000 | (lo() << 8) | r(16);                                    // ADR
    case 11: return 0xA800 | (lo() << 8) | r(60);                                    // ADD rd, sp, #imm
    case 12: return 0xB200 | (r(4) << 6) | (lo() << 3) | lo();                       // SXTH SXTB UXTH UXTB
    case 13: return 0xBA00 | (pick([0, 1, 3]) << 6) | (lo() << 3) | lo();            // REV REV16 REVSH
    default: return 0x4800 | (lo() << 8) | r(6);                                     // LDR literal (reads nearby code)
  }
}

const table = [], body = [];
for (let b = 0; b < N; b++) {
  const regs = []; for (let i = 0; i < 13; i++) regs.push(val());
  const flags = (r(16) << 28) >>> 0;
  const ops = [];
  const fix = {};                    // registers that must hold an address or offset: reg -> expression
  const kind = r(10);
  if (kind < 3) {
    // memory instruction first, while register contents are still known
    const m = r(6);
    if (m === 0) { let rn = lo(), rm = lo(); while (rm === rn) rm = lo();
      const opB = r(8); const sz = [4, 2, 1, 1, 4, 2, 1, 2][opB];
      fix.a = [rn, 4 * r(16)]; fix.b = [rm, r(48 / sz) * sz];
      ops.push(0x5000 | (opB << 9) | (rm << 6) | (rn << 3) | lo());
    } else if (m === 1) { const rn = lo(); fix.a = [rn, 4 * r(16)];
      ops.push(pick([0x6000, 0x6800]) | (r(32) << 6) | (rn << 3) | lo());             // STR/LDR imm (max 124 + 60 < 256)
    } else if (m === 2) { const rn = lo(); fix.a = [rn, r(64)];
      ops.push(pick([0x7000, 0x7800]) | (r(32) << 6) | (rn << 3) | lo());             // STRB/LDRB imm
    } else if (m === 3) { const rn = lo(); fix.a = [rn, 2 * r(32)];
      ops.push(pick([0x8000, 0x8800]) | (r(32) << 6) | (rn << 3) | lo());             // STRH/LDRH imm
    } else if (m === 4) {
      ops.push(pick([0x9000, 0x9800]) | (lo() << 8) | (2 + r(60)));                   // STR/LDR sp-relative
    } else { const rn = lo(); fix.a = [rn, 4 * r(24)];
      const load = r(2); let list = 1 + r(255);
      if (!load) { list &= ~(1 << rn); if (!list) list = 1 << ((rn + 1) & 7); }
      ops.push((load ? 0xC800 : 0xC000) | (rn << 8) | list);                          // LDMIA / STMIA
    }
  } else if (kind === 3) {
    // PUSH then POP of the same number of (different) registers
    const a = 1 + r(255); let c;
    do { c = 1 + r(255); } while (bits(c) !== bits(a));
    ops.push(0xB400 | a, 0xBC00 | c);
  } else if (kind === 4) {
    ops.push(0xD000 | (r(14) << 8));                                                  // B<cond> over the next instruction
    ops.push(plain());
  }
  const extra = 1 + r(3);
  for (let i = 0; i < extra; i++) ops.push(plain());
  const d = (fix.a ? fix.a[0] | (fix.a[1] << 4) : 15) | ((fix.b ? fix.b[0] : 15) << 12) | ((fix.b ? fix.b[1] : 0) << 16);
  table.push('  .word 0x' + (d >>> 0).toString(16));
  body.push('  bl load_state');
  for (const o of ops) body.push('  .inst.n 0x' + o.toString(16));
  body.push('  bl record');
  if (b % 64 === 63) body.push('  b 1f', '  .ltorg', '1:');
}
const src = `  .syntax unified
  .cpu cortex-m0plus
  .thumb
  .eabi_attribute 24, 1
  .eabi_attribute 25, 1
  .section .rodata.fuzz, "a", %progbits
  .balign 4
  .global fuzz_desc
fuzz_desc:
${table.join('\n')}

  .text
  .balign 4
  .thumb_func
  .global fuzz_body
fuzz_body:
  push {r4, lr}
${body.join('\n')}
  pop {r4, pc}
`;
fs.writeFileSync(out, src);
console.log(`generated ${N} blocks -> ${out}`);
