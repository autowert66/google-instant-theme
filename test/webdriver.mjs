// Minimal WebDriver client for a disposable Firefox profile, driven through geckodriver.
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';

const FIREFOX = process.env.FIREFOX_BIN || '/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox';
const GECKODRIVER = process.env.GECKODRIVER || 'geckodriver';
const SCHEME_PREF = 'layout.css.prefers-color-scheme.content-override';

let nextPort = 4600 + Math.floor(Math.random() * 300);
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function startFirefox({ userAgent, width = 1280, dark = false } = {}) {
  const port = nextPort++;
  const driver = spawn(GECKODRIVER, ['--port', port, '--websocket-port', port + 1000, '--allow-system-access'].map(String), { stdio: 'ignore' });
  const base = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) {
    try { await fetch(base + '/status'); break; } catch { await sleep(100); }
  }
  const call = async (method, path, body) => {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
    const { value } = await response.json();
    if (value?.error) throw new Error(value.error + ': ' + value.message);
    return value;
  };
  let session;
  try {
    ({ sessionId: session } = await call('POST', '/session', { capabilities: { alwaysMatch: {
      'moz:firefoxOptions': {
        binary: FIREFOX,
        args: ['-headless'],
        prefs: {
          [SCHEME_PREF]: dark ? 0 : 1,
          'intl.accept_languages': 'en-US,en',
          ...(userAgent && { 'general.useragent.override': userAgent }),
        },
      },
    } } }));
  } catch (error) {
    driver.kill();
    throw error;
  }
  const s = '/session/' + session;
  const browser = {
    call: (method, path, body) => call(method, s + path, body),
    go: url => call('POST', s + '/url', { url }),
    js: (script, ...args) => call('POST', s + '/execute/sync', { script, args }),
    async setDark(dark) {
      await call('POST', s + '/moz/context', { context: 'chrome' });
      try {
        await call('POST', s + '/execute/sync', { script: 'Services.prefs.setIntPref(arguments[0], arguments[1])', args: [SCHEME_PREF, dark ? 0 : 1] });
      } finally {
        await call('POST', s + '/moz/context', { context: 'content' });
      }
    },
    async type(selector, text) {
      const element = await call('POST', s + '/element', { using: 'css selector', value: selector });
      await call('POST', s + '/element/' + Object.values(element)[0] + '/value', { text });
    },
    async screenshot(path) { await writeFile(path, Buffer.from(await call('GET', s + '/screenshot'), 'base64')); },
    async quit() { try { await call('DELETE', s); } finally { driver.kill(); } },
  };
  await browser.call('POST', '/window/rect', { width, height: 900 });
  return browser;
}
