// Builds the single-file emulator page: node build.js
const fs = require('fs'), path = require('path');
const ui = fs.readFileSync(path.join(__dirname, 'src/ui.html'), 'utf8');
const core = fs.readFileSync(path.join(__dirname, 'src/core.js'), 'utf8');
const tag = '<script src="core.js"></script>';
if (!ui.includes(tag)) throw new Error('core.js script tag not found in ui.html');
const out = ui.replace(tag, () => '<script>\n' + core + '</script>');
fs.writeFileSync(path.join(__dirname, 'KL28Z Emulator.html'), out);
console.log('Wrote KL28Z Emulator.html', (out.length / 1024).toFixed(0) + ' KB');
// Optional: node build.js --selftest <file.axf> writes a page that loads that program by itself (used for automated checks)
const i = process.argv.indexOf('--selftest');
if (i > 0) {
  const f = process.argv[i + 1], b64 = fs.readFileSync(f).toString('base64');
  const inject = `<script>addEventListener('load',()=>{const s=atob(${JSON.stringify(b64)}),u=new Uint8Array(s.length);for(let k=0;k<s.length;k++)u[k]=s.charCodeAt(k);window.loadProgram(u.buffer,${JSON.stringify(path.basename(f))});${process.argv[i + 2] || ''}});</script>`;
  fs.writeFileSync(process.argv[i + 3] || path.join(__dirname, 'test/selftest.html'), out.replace('</body>', () => inject + '</body>'));
  console.log('Wrote self-test page');
}
