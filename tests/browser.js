// Drives the installed Chrome in headless mode over the DevTools protocol, with a
// throwaway profile and without any packages. Set CHROME if the browser is elsewhere.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CANDIDATES = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

const findChrome = () => CANDIDATES.find((p) => p && fs.existsSync(p)) || null;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(check, what, timeout = 15000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) { last = error; }
    await sleep(100);
  }
  throw new Error(`Timed out waiting for ${what}${last ? `: ${last.message}` : ''}`);
}

async function launch() {
  const executable = findChrome();
  if (!executable) throw new Error('Chrome not found. Set CHROME to its path.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gscai-chrome-'));
  const chrome = spawn(executable, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--lang=en-US', 'about:blank'], { stdio: 'ignore' });
  const exited = new Promise((resolve) => chrome.once('exit', resolve));

  const close = async () => {
    chrome.kill();
    await Promise.race([exited, sleep(5000)]);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  };

  try {
    // Chrome writes the port it picked into its profile folder.
    const port = await until(() => fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0], 'Chrome to start');
    const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json())
      .find((t) => t.type === 'page'), 'a browser tab');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });

    let id = 0;
    const waiting = new Map();
    const errors = []; // uncaught exceptions and console errors of the pages
    socket.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails;
        errors.push(details.exception?.description || details.text);
      }
      if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
        errors.push(message.params.args.map((a) => a.value ?? a.description).join(' '));
      }
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    };
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const own = ++id;
      waiting.set(own, (m) => (m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result)));
      socket.send(JSON.stringify({ id: own, method, params }));
    });
    // Runs a function body in the page; use return to get a value back.
    const run = async (body) => {
      const result = await send('Runtime.evaluate', { expression: `(async () => { ${body} })()`, awaitPromise: true, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception.description);
      return result.result.value;
    };
    await send('Runtime.enable');
    // A headless tab has no focus of its own; without this, focus() fires no events.
    await send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // Loads a page and waits until the extension has added its dialog entry.
    const navigate = async (url) => {
      await run('window.__old = true;');
      await send('Page.navigate', { url });
      await until(() => run("return !window.__old && Boolean(document.querySelector('.gscai-entry'));"), url);
    };
    return { send, run, navigate, errors, close: async () => { socket.close(); await close(); } };
  } catch (error) {
    await close();
    throw error;
  }
}

module.exports = { findChrome, launch, sleep, until };
