// Builds the CPU conformance test, runs it on Arm's FVP reference model and on the emulator,
// and compares the two serial logs.   node test/cpu/run.js [blocks] [seed]
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const { Emulator } = require('../../src/core.js');
const blocks = process.argv[2] || '4000', seed = process.argv[3] || '1';
const keil = process.env.KEIL_ARM || path.join(process.env.LOCALAPPDATA, 'Keil_v5', 'ARM');
const bin = path.join(keil, 'ARMCLANG', 'bin');
const fvp = path.join(keil, 'avh-fvp', 'bin', 'models', 'FVP_MPS2_Cortex-M0plus.exe');
const here = __dirname, work = fs.mkdtempSync(path.join(os.tmpdir(), 'kl28z-cpu-'));
const run = (exe, args, opt) => { try { return execFileSync(exe, args, Object.assign({ stdio: ['ignore', 'pipe', 'pipe'], cwd: work }, opt || {})).toString(); } catch (e) { if (opt && opt.timeout) throw e; console.log(path.basename(exe) + ' failed:'); console.log(String(e.stdout || '') + String(e.stderr || '')); process.exit(3); } };

execFileSync(process.execPath, [path.join(here, 'gen.js'), blocks, seed, path.join(work, 'fuzz.S')], { stdio: 'inherit' });
const cc = ['--target=arm-arm-none-eabi', '-mcpu=cortex-m0plus', '-mthumb', '-c'];
run(path.join(bin, 'armclang.exe'), [...cc, '-O1', '-ffreestanding', '-fno-builtin', '-std=c11', path.join(here, 'main.c'), '-o', 'main.o']);
run(path.join(bin, 'armclang.exe'), [...cc, path.join(here, 'support.S'), '-o', 'support.o']);
run(path.join(bin, 'armclang.exe'), [...cc, 'fuzz.S', '-o', 'fuzz.o']);
run(path.join(bin, 'armlink.exe'), ['--cpu=Cortex-M0plus', '--scatter', path.join(here, 'link.sct'), '--entry', 'Reset_Handler', '--no_scanlib', '--diag_suppress=L6306,L6305', 'main.o', 'support.o', 'fuzz.o', '-o', 'test.axf']);
console.log('built test.axf');

// reference run
const refFile = path.join(work, 'ref.txt');
let fvpErr = '';
try {
  run(fvp, ['-a', 'test.axf', '-C', 'fvp_mps2.UART0.out_file=' + refFile, '-C', 'fvp_mps2.UART0.shutdown_on_eot=1', '-C', 'fvp_mps2.UART0.unbuffered_output=1',
    '-C', 'fvp_mps2.mps2_visualisation.disable-visualisation=1', '-C', 'fvp_mps2.telnetterminal0.start_telnet=0', '-C', 'fvp_mps2.telnetterminal1.start_telnet=0',
    '-C', 'fvp_mps2.telnetterminal2.start_telnet=0', '-C', 'armcortexm0plusct.semihosting-enable=0'], { timeout: 300000 });
} catch (e) { fvpErr = (e.stdout || '') + (e.stderr || '') + e.message; }
const haveRef = fs.existsSync(refFile);
if (!haveRef) console.log('The Arm reference model is not available (it needs a licence). Showing the emulator output only.');
const ref = haveRef ? fs.readFileSync(refFile, 'latin1').replace(/\r/g, '').replace(/\x04/g, '') : '';

// emulator run
const emu = new Emulator();
emu.pauseOnFault = false;
let mine = '', done = false;
emu.devices.set(0x40004, { read: () => 0, write: (off, v) => { if (off === 0) { if ((v & 0xFF) === 4) done = true; else mine += String.fromCharCode(v & 0xFF); } } });
const img = fs.readFileSync(path.join(work, 'test.axf'));
emu.loadImage(img.buffer.slice(img.byteOffset, img.byteOffset + img.length), 'test.axf');
const logs = [];
emu.onLog = m => logs.push(m.text);
for (let i = 0; i < 4000 && !done; i++) { const why = emu.run(500000); if (why && why !== 'hardfault') { mine += `\n[emulator stopped: ${why} ${emu.faultText || ''}]`; break; } }

if (!haveRef) {
  console.log(mine.slice(mine.indexOf('FUZZ-END')));
  if (logs.length) console.log('emulator messages:\n' + logs.join('\n'));
  fs.rmSync(work, { recursive: true, force: true });
  process.exit(done ? 0 : 1);
}
const a = ref.split('\n'), b = mine.split('\n');
let bad = -1;
for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) { bad = i; break; }
fs.writeFileSync(path.join(work, 'mine.txt'), mine);
console.log(`reference: ${a.length} lines, emulator: ${b.length} lines, finished: ${done}`);
if (bad < 0) console.log('PASS: the emulator output matches the Arm reference model exactly.');
else {
  console.log(`FAIL at line ${bad + 1}`);
  for (let i = Math.max(0, bad - 3); i < bad + 4; i++) console.log(`${i === bad ? '>>' : '  '} ref: ${a[i] === undefined ? '<none>' : a[i]}\n${i === bad ? '>>' : '  '} emu: ${b[i] === undefined ? '<none>' : b[i]}`);
  console.log('work dir kept: ' + work);
  if (logs.length) console.log('emulator messages:\n' + logs.slice(0, 8).join('\n'));
  process.exit(1);
}
fs.rmSync(work, { recursive: true, force: true });
