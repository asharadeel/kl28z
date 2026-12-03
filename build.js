// Builds the single-file emulator page: node build.js
const fs = require('fs'), path = require('path');
const ui = fs.readFileSync(path.join(__dirname, 'src/ui.html'), 'utf8');
// every <script src="x.js"> that points into src/ is replaced by the file itself
let out = ui;
for (const name of ['core.js', 'editor.js']) {
  const tag = '<script src="' + name + '"></script>';
  if (!out.includes(tag)) throw new Error(name + ' script tag not found in ui.html');
  const code = fs.readFileSync(path.join(__dirname, 'src', name), 'utf8');
  out = out.replace(tag, () => '<script>\n' + code + '</script>');
}
fs.writeFileSync(path.join(__dirname, 'KL28Z Emulator.html'), out);
// the same page again as index.html, so the repository can be served as a website (GitHub Pages)
fs.writeFileSync(path.join(__dirname, 'index.html'), out);
console.log('Wrote KL28Z Emulator.html', (out.length / 1024).toFixed(0) + ' KB');
// Optional: node build.js --selftest <file.axf> writes a page that loads that program by itself (used for automated checks)
const i = process.argv.indexOf('--selftest');
if (i > 0) {
  const f = process.argv[i + 1], b64 = fs.readFileSync(f).toString('base64');
  const inject = `<script>addEventListener('load',()=>{const s=atob(${JSON.stringify(b64)}),u=new Uint8Array(s.length);for(let k=0;k<s.length;k++)u[k]=s.charCodeAt(k);window.loadProgram(u.buffer,${JSON.stringify(path.basename(f))});${process.argv[i + 2] || ''}});</script>`;
  fs.writeFileSync(process.argv[i + 3] || path.join(__dirname, 'test/selftest.html'), out.replace('</body>', () => inject + '</body>'));
  console.log('Wrote self-test page');
}
