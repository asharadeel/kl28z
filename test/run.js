// Headless runner: node test/run.js <axf> <seconds> [script]
// script: comma list of time:action, e.g. "1.0:press B1,1.1:release B1,2:type faster\r\n,3:pot VR1 0.8"
const fs = require('fs'), path = require('path');
const { Emulator, BOARD } = require('../src/core.js');
const [,, file, secs = '5', script = ''] = process.argv;
const emu = new Emulator();
emu.pauseOnFault = true;
emu.onLog = m => console.log(`[${m.time.toFixed(4)}s] ${m.level.toUpperCase()}: ${m.text}`);
let line = '';
emu.onSerial = (b, baud) => { if (b === 10) { console.log(`[${emu.now().toFixed(4)}s] SERIAL(${Math.round(baud)}): ${JSON.stringify(line)}`); line = ''; } else if (b !== 13) line += String.fromCharCode(b); };
const buf = fs.readFileSync(file);
emu.loadImage(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), path.basename(file));
const actions = script.split(',').filter(Boolean).map(s => { const i = s.indexOf(':'); return { t: +s.slice(0, i), a: s.slice(i + 1) }; }).sort((a, b) => a.t - b.t);
const snap = () => BOARD.leds.map(l => { const v = emu.led(l.id); return l.id + '=' + (v === 0 ? '0' : v === 1 ? '1' : v.toFixed(2)); }).join(' ');
let last = '', t0 = Date.now();
const step = 0.001;
for (let t = 0; t < +secs; t += step) {
  while (actions.length && actions[0].t <= t) {
    const a = actions.shift().a, w = a.split(' ');
    if (w[0] === 'press') emu.press(w[1], true);
    else if (w[0] === 'release') emu.press(w[1], false);
    else if (w[0] === 'pot') emu.setPot(w[1], +w[2]);
    else if (w[0] === 'type') emu.serialIn(Buffer.from(a.slice(5).split('\\r').join('\r').split('\\n').join('\n')));
    console.log(`[${t.toFixed(4)}s] >>> ${a}`);
  }
  const why = emu.run(emu.coreHz * step);
  const s = snap();
  if (s !== last) { console.log(`[${emu.now().toFixed(4)}s] ${s}`); last = s; }
  if (why) { console.log(`STOPPED: ${why} pc=${emu.symbolize(emu.pc)}`); break; }
}
if (line) console.log(`SERIAL (no newline yet): ${JSON.stringify(line)}`);
const wall = (Date.now() - t0) / 1000;
console.log(`-- ${emu.now().toFixed(3)}s emulated in ${wall.toFixed(2)}s wall (${(emu.now() / wall).toFixed(1)}x real time), pc=${emu.symbolize(emu.pc)}`);
if (process.env.WATCH) for (const n of process.env.WATCH.split(',')) { const v = emu.vars.get(n); console.log(n, v ? emu.peek(v.addr, Math.min(v.size || 4, 4)) : 'not found'); }
