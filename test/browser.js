// Drives the built page in headless Chrome over the DevTools protocol (needs Node 22+ and Chrome).
// node test/browser.js <page.html> <out.png> <waitSeconds> [js to run after 1.5 s]
const { spawn } = require('child_process'), path = require('path'), os = require('os'), fs = require('fs');
const [,, page, out, wait = '4', js = ''] = process.argv;
const chrome = process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const port = 9300 + Math.floor(Math.random() * 500);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'kl28z-chrome-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--no-first-run', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--window-size=1400,1250', 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let target;
  for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch (e) {} }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.addEventListener('open', r));
  let id = 0; const waiting = new Map();
  ws.addEventListener('message', m => {
    const d = JSON.parse(m.data);
    if (d.id && waiting.has(d.id)) { waiting.get(d.id)(d.result || d.error); waiting.delete(d.id); }
    if (d.method === 'Runtime.consoleAPICalled') console.log('console:', d.params.args.map(a => a.value ?? a.description).join(' '));
    if (d.method === 'Runtime.exceptionThrown') console.log('PAGE ERROR:', d.params.exceptionDetails.exception?.description || d.params.exceptionDetails.text);
  });
  const send = (method, params) => new Promise(r => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: 'file:///' + path.resolve(page).split(path.sep).join('/') });
  await sleep(1500);
  if (js) { const r = await send('Runtime.evaluate', { expression: js, awaitPromise: true }); if (r.exceptionDetails) console.log('JS ERROR:', r.exceptionDetails.exception?.description); }
  await sleep(+wait * 1000);
  const info = await send('Runtime.evaluate', { returnByValue: true, expression: `JSON.stringify({status: document.getElementById('status').textContent, cpu: document.getElementById('cpuline').textContent, term: document.getElementById('term').textContent, banner: document.getElementById('banner').textContent, log: document.getElementById('log').innerText, watch: document.getElementById('watch').innerText, pins: document.getElementById('pins').tBodies[0].rows.length, rgb: document.getElementById('rgbtxt').textContent})` });
  console.log(JSON.stringify(JSON.parse(info.result.value), null, 1));
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  ws.close(); proc.kill();
  setTimeout(() => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) {} process.exit(0); }, 500);
})().catch(e => { console.error(e); proc.kill(); process.exit(1); });
