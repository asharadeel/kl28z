// Builds test/periph/main.c against NXP's SDK drivers (from the Keil device pack), runs it in the
// emulator and checks what the drivers saw.   node test/periph/run.js
const { execFileSync } = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');
const { Emulator } = require('../../src/core.js');
const local = process.env.LOCALAPPDATA;
const bin = path.join(process.env.KEIL_ARM || path.join(local, 'Keil_v5', 'ARM'), 'ARMCLANG', 'bin');
const dfp = path.join(local, 'Arm', 'Packs', 'NXP', 'MKL28Z7_DFP', '11.0.1');
const cmsisRoot = path.join(local, 'Arm', 'Packs', 'ARM', 'CMSIS');
const cmsis = path.join(cmsisRoot, fs.readdirSync(cmsisRoot).sort().pop(), 'CMSIS', 'Core', 'Include');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'kl28z-periph-'));
const run = (exe, args) => { try { return execFileSync(path.join(bin, exe), args, { cwd: work, stdio: ['ignore', 'pipe', 'pipe'] }).toString(); } catch (e) { console.log(exe + ' failed:\n' + String(e.stdout || '') + String(e.stderr || '')); process.exit(3); } };

const cc = ['--target=arm-arm-none-eabi', '-mcpu=cortex-m0plus', '-mthumb', '-c', '-Oz', '-ffunction-sections', '-fdata-sections', '-std=c99', '-w',
  '-DCPU_MKL28Z512VLL7', '-DNDEBUG', '-D__MICROLIB', '-I', dfp, '-I', path.join(dfp, 'drivers'), '-I', cmsis];
const srcs = [path.join(__dirname, 'main.c'), path.join(dfp, 'system_MKL28Z7.c'),
  ...['fsl_clock', 'fsl_lpi2c', 'fsl_tsi_v4', 'fsl_lptmr', 'fsl_rtc', 'fsl_crc', 'fsl_adc16', 'fsl_dac', 'fsl_intmux', 'fsl_wdog32', 'fsl_common'].map(n => path.join(dfp, 'drivers', n + '.c'))];
const objs = [];
for (const s of srcs) { const o = path.basename(s, '.c') + '.o'; run('armclang.exe', [...cc, s, '-o', o]); objs.push(o); }
run('armasm.exe', ['--cpu=Cortex-M0+', '--pd', '__MICROLIB SETA 1', path.join(dfp, 'arm', 'startup_MKL28Z7.s'), '-o', 'startup.o']);
run('armlink.exe', ['--cpu=Cortex-M0+', '--library_type=microlib', '--scatter', path.join(__dirname, 'link.sct'), '--remove',
  '--diag_suppress=L6314,L6329,L6306,L6305', ...objs, 'startup.o', '-o', 'test.axf']);
console.log('built test.axf with the NXP SDK drivers');

const emu = new Emulator();
const logs = []; emu.onLog = m => logs.push(`[${m.time.toFixed(4)}s] ${m.level}: ${m.text}`);
const img = fs.readFileSync(path.join(work, 'test.axf'));
emu.loadImage(img.buffer.slice(img.byteOffset, img.byteOffset + img.length), 'test.axf');
emu.setTilt(0, 30);                       // rolled 30 degrees: x = -0.5 g, z = +0.866 g
emu.sense.gz = 100;                       // turning at 100 degrees per second
emu.sense.light = 0.5;
const v = n => emu.vars.get(n) || (() => { throw new Error('symbol not found: ' + n); })();
const word = (n, i) => emu.peek(v(n).addr + 4 * (i || 0), 4) >>> 0;
const stageAt = {};
let last = 0, why = null, snap = new Array(48).fill(0);
let tPrev = 0;
for (let i = 0; i < 800000 && !emu.resets; i++) {
  tPrev = emu.now();
  why = emu.run(200);
  if (why || emu.resets) break;
  const st = word('stage');
  if (st !== last) { stageAt[st] = emu.now(); last = st; }
  if (st >= 1) for (let k = 0; k < 48; k++) snap[k] = word('res', k);
  if (word('want_touch') === 1) { emu.sense.touch = 0.25; emu.write32(v('want_touch').addr, 2); }
}
const resetAt = emu.resets ? logs.find(l => l.includes('watchdog')) : null;

let fails = 0;
const res = i => word('res', i), s32 = x => x | 0;
const check = (name, got, ok, expect) => { const pass = !!ok; if (!pass) fails++; console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}: ${got}${pass ? '' : '   (expected ' + expect + ')'}`); };
const near = (x, t, tol) => Math.abs(x - t) <= tol;
if (!emu.resets) {
  // the program never reached the watchdog reset: show where it stopped
  console.log(`stopped: ${why}, stage ${last}, pc ${emu.symbolize(emu.pc)}`);
}
// res[] is wiped by the watchdog reset, so the values were captured just before it
check('I2C read accelerometer WHO_AM_I', `status ${snap[0]}, value 0x${snap[1].toString(16)}`, snap[0] === 0 && snap[1] === 0xC7, 'status 0, 0xc7');
check('I2C read gyroscope WHO_AM_I', `status ${snap[2]}, value 0x${snap[3].toString(16)}`, snap[2] === 0 && snap[3] === 0xD7, 'status 0, 0xd7');
check('I2C address with no device gives NAK', `status ${snap[4]}`, snap[4] === 902, '902 (kStatus_LPI2C_Nak)');
check('accelerometer data-ready status', `0x${snap[7].toString(16)}`, snap[5] === 0 && snap[6] === 0 && snap[7] === 0x0F, '0xf');
check('accelerometer X at 30 deg roll (counts, 4096/g)', s32(snap[8]), near(s32(snap[8]), -2048, 12), '-2048');
check('accelerometer Y', s32(snap[9]), near(s32(snap[9]), 0, 12), '0');
check('accelerometer Z', s32(snap[10]), near(s32(snap[10]), 3547, 12), '3547');
check('gyroscope Z at 100 deg/s (16 counts per deg/s)', s32(snap[13]), snap[11] === 0 && snap[12] === 0 && near(s32(snap[13]), 1600, 12), '1600');
check('touch slider untouched (two pads)', `${snap[14]}, ${snap[15]}`, near(snap[14], snap[15], snap[14] * 0.03) && snap[14] > 100, 'equal counts');
check('touch slider touched near pad 1', `${snap[16]}, ${snap[17]}`, snap[16] > snap[14] * 1.3 && snap[17] > snap[15] * 1.1 && snap[16] > snap[17], 'both higher, first highest');
check('light sensor through ADC0_SE6b (16-bit)', snap[18], near(snap[18], (0.05 + 1.5) / 3.3 * 65535, 200), Math.round((0.05 + 1.5) / 3.3 * 65535));
check('DAC half scale read back on ADC channel 23', snap[19], near(snap[19], 32768, 200), '32768');
check('CRC-16/CCITT-FALSE of "123456789"', '0x' + snap[20].toString(16), snap[20] === 0x29B1, '0x29b1');
check('CRC-32 of "123456789"', '0x' + snap[21].toString(16), snap[21] === 0xCBF43926, '0xcbf43926');
check('CRC-16/ARC of "123456789"', '0x' + snap[22].toString(16), snap[22] === 0xBB3D, '0xbb3d');
const lp = stageAt[7] - stageAt[6];
check('LPTMR0: ten 50 ms interrupts take', lp.toFixed(4) + ' s', near(lp, 0.5, 0.003), '0.5 s');
check('LPTMR1 through INTMUX0: 20 ms interrupts in that time', snap[23], snap[23] === 24 || snap[23] === 25, '24 or 25');
const rt = stageAt[9] - stageAt[8];
check('RTC: third seconds interrupt after', rt.toFixed(4) + ' s', near(rt, 3, 0.01), '3 s');
check('RTC rolled over midnight', `day ${snap[25]}, ${snap[26]} s into the day`, snap[25] === 4 && snap[26] === 1, 'day 4, 1 s');
const wd = resetAt ? tPrev - stageAt[10] : NaN;
check('watchdog reset after the last refresh', resetAt ? wd.toFixed(4) + ' s' : 'no reset', resetAt && near(wd, 0.1, 0.005), '0.1 s');
const other = logs.filter(l => !l.includes('watchdog'));
if (other.length) console.log('emulator messages:\n  ' + other.join('\n  '));
fs.rmSync(work, { recursive: true, force: true });
console.log(fails ? `${fails} check(s) FAILED` : 'all peripheral checks passed');
process.exit(fails ? 1 : 0);
