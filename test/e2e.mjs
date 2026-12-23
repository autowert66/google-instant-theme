// Installs the userscript through Tampermonkey in a disposable Firefox profile and checks it on the live
// Google homepage. See README.md for the environment variables.
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startFirefox, sleep } from './webdriver.mjs';

const SCRIPT = new URL('../google-instant-theme.user.js', import.meta.url);
const HOME = 'https://www.google.com/?hl=en';
const OUT = process.env.OUT || await mkdtemp(join(tmpdir(), 'google-instant-theme-'));
await mkdir(OUT, { recursive: true });

let xpi = process.env.TAMPERMONKEY_XPI;
if (!xpi) {
  xpi = join(OUT, 'tampermonkey.xpi');
  const response = await fetch('https://addons.mozilla.org/firefox/downloads/latest/tampermonkey/latest.xpi');
  if (!response.ok) throw new Error('Tampermonkey download failed: ' + response.status);
  await writeFile(xpi, Buffer.from(await response.arrayBuffer()));
}

const SITES = {
  desktop: { width: 1280 },
  mobile: { width: 500, userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36' },
  'mobile-basic': { width: 500, basic: true, userAgent: 'Mozilla/5.0 (Android 16; Mobile; rv:163.0) Gecko/163.0 Firefox/163.0' },
};

let failures = 0;
const check = (site, name, ok, detail = '') => {
  if (!ok) failures++;
  console.log((ok ? 'PASS ' : 'FAIL ') + site + ': ' + name + (detail === '' ? '' : ' (' + detail + ')'));
};

async function installScript(browser, port) {
  await browser.call('POST', '/moz/addon/install', { path: xpi, temporary: true });
  await sleep(3000);
  const main = await browser.call('GET', '/window');
  // Tampermonkey cancels the navigation and opens its own tab, so waiting for the page load is pointless.
  await browser.call('POST', '/timeouts', { pageLoad: 3000 });
  await browser.go('http://127.0.0.1:' + port + '/google-instant-theme.user.js').catch(() => {});
  for (let i = 0; i < 40; i++) {
    await sleep(500);
    for (const handle of await browser.call('GET', '/window/handles')) {
      await browser.call('POST', '/window', { handle });
      const clicked = await browser.js("const b = [...document.querySelectorAll('input[type=button],button')].find(b => /^(re)?install$/i.test((b.value || b.textContent).trim())); if (!b || !location.protocol.startsWith('moz-ext')) return false; b.click(); return true;").catch(() => false);
      if (!clicked) continue;
      await sleep(1500);
      const handles = await browser.call('GET', '/window/handles');
      await browser.call('POST', '/window', { handle: handles.includes(main) ? main : handles[0] });
      await browser.call('POST', '/timeouts', { pageLoad: 30000 });
      return;
    }
  }
  throw new Error('Tampermonkey install page did not appear');
}

const rejectCookies = browser => browser.js("[...document.querySelectorAll('button,input[type=submit]')].find(b => /reject all/i.test(b.textContent || b.value))?.click()");

// Waits for the page to be painted in the given theme; returns the milliseconds since the call.
async function waitForTheme(browser, dark, basic, timeout = 5000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    const isDark = await browser.js(basic
      ? "return !!document.querySelector('style[data-instant-theme=invert]')"
      : "return document.body.dataset.dt === '1' && Number(getComputedStyle(document.body).backgroundColor.match(/\\d+/)[0]) < 128");
    if (isDark === dark) return Date.now() - start;
    await sleep(10);
  }
  return null;
}

// Computed colours of every visible element, keyed by its position in the document.
const colours = browser => browser.js(`
  const out = {};
  const visit = (el, path) => {
    if (/^(SCRIPT|STYLE|LINK)$/.test(el.tagName)) return;
    const box = el.getBoundingClientRect();
    if (box.width && box.height) {
      const c = getComputedStyle(el);
      out[path] = [c.color, c.backgroundColor, c.borderTopColor, c.fill, c.boxShadow, el.tagName === 'IMG' ? el.src.slice(0, 200) : ''].join(' | ');
    }
    const seen = {};
    for (const child of el.children) {
      const name = child.tagName + '.' + (child.getAttribute('class') || '').split(' ')[0];
      seen[name] = (seen[name] || 0) + 1;
      visit(child, path + '>' + name + ':' + seen[name]);
    }
  };
  visit(document.body, 'body');
  return out;
`);

function compareColours(site, name, patched, native) {
  const shared = Object.keys(native).filter(k => k in patched);
  const different = shared.filter(k => native[k] !== patched[k]);
  check(site, name, shared.length > 30 && different.length === 0, shared.length + ' elements compared, ' + different.length + ' differ');
  for (const k of different.slice(0, 8)) console.log('     ' + k.split('>').slice(-3).join('>') + '\n       patched ' + patched[k] + '\n       native  ' + native[k]);
}

async function testSite(site, { basic, ...options }, port) {
  const browser = await startFirefox(options);
  try {
    await installScript(browser, port);
    for (let i = 0; i < 2; i++) {
      await browser.go(HOME);
      await sleep(2000);
      await rejectCookies(browser);
      await sleep(2000);
    }
    await browser.go(HOME);
    await sleep(2500);
    await browser.js("document.documentElement.dataset.stillSamePage = '1'");
    await browser.type('textarea[name=q],input[name=q]', 'unsent text');
    const settled = async () => { await sleep(1000); return colours(browser); };
    const samePage = () => browser.js("return document.documentElement.dataset.stillSamePage === '1' && document.querySelector('textarea[name=q],input[name=q]').value === 'unsent text'");

    await browser.screenshot(join(OUT, site + '-1-light.png'));
    const lightBefore = await colours(browser);

    await browser.setDark(true);
    let ms = await waitForTheme(browser, true, basic);
    check(site, 'first switch to dark', ms !== null, ms + ' ms');
    const darkPatched = await settled();
    await browser.screenshot(join(OUT, site + '-2-dark-switched.png'));

    await browser.setDark(false);
    ms = await waitForTheme(browser, false, basic);
    check(site, 'switch back to light', ms !== null && ms < 200, ms + ' ms');
    compareColours(site, 'light colours fully restored', await settled(), lightBefore);
    await browser.screenshot(join(OUT, site + '-3-light-switched.png'));

    await browser.setDark(true);
    ms = await waitForTheme(browser, true, basic);
    check(site, 'second switch to dark', ms !== null && ms < 200, ms + ' ms');
    check(site, 'page not reloaded, typed text kept', await samePage());

    await sleep(500);
    await browser.go(HOME);
    ms = await waitForTheme(browser, true, basic);
    check(site, 'next load starts dark', ms !== null && ms < 200, ms + ' ms');
    await sleep(2500);
    if (!basic) {
      await browser.type('textarea[name=q],input[name=q]', 'unsent text');
      compareColours(site, 'dark colours equal native dark page', darkPatched, await settled());
    }
    await browser.screenshot(join(OUT, site + '-4-dark-native.png'));

    await browser.go('about:blank');
    await browser.setDark(false);
    await browser.go(HOME);
    ms = await waitForTheme(browser, false, basic);
    check(site, 'theme changed while Google was closed', ms !== null, ms + ' ms');
  } catch (error) {
    check(site, 'run', false, error.message);
  } finally {
    await browser.quit();
  }
}

const server = createServer(async (request, response) => {
  response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
  response.end(await readFile(SCRIPT));
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

const only = process.argv.slice(2);
for (const [site, options] of Object.entries(SITES)) {
  if (!only.length || only.includes(site)) await testSite(site, options, server.address().port);
}
server.close();
console.log('Screenshots: ' + OUT);
process.exit(failures ? 1 : 0);
