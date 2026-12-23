// ==UserScript==
// @name         Google Instant Theme
// @namespace    google-instant-theme
// @version      1.0.2
// @description  Switches Google Search between light and dark the moment the device theme changes, without a reload. Desktop and mobile.
// @match        https://www.google.com/*
// @include      /^https:\/\/www\.google\.(com?\.)?[a-z]{2}\//
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

/*
 * Google renders its theme on the server. The page reports the device theme once per load
 * (GET /client_204?cs=1 for light, cs=2 for dark), and only the next load uses it.
 *
 * On a theme change this script sends that report itself, fetches the same URL in the other
 * theme and patches the differences into the live page. Each patch stores both values, so
 * switching again needs no page fetch.
 *
 * A results page that arrives in the wrong theme is reloaded once instead. AI Overviews are
 * generated per request and streamed in later, so a second copy of the page has no counterpart
 * for their styles.
 */
(() => {
  'use strict';

  if (!/^\/(webhp|imghp|search)?$/.test(location.pathname)) return;

  const STORE = 'google-instant-theme';
  const media = matchMedia('(prefers-color-scheme: dark)');
  const wantedTheme = () => (media.matches ? 'dark' : 'light');
  const other = theme => (theme === 'dark' ? 'light' : 'dark');

  // ---- persisted state: colour variables per theme, and a theme Google refused to serve ----

  const load = () => {
    try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch { return {}; }
  };
  const save = change => {
    try { localStorage.setItem(STORE, JSON.stringify({ ...load(), ...change })); } catch { /* storage unavailable */ }
  };

  // ---- reading a document ----

  // Parsed documents expose the content of <noscript>, where Google hides the whole page.
  const inlineStyles = doc => [...doc.querySelectorAll('style')]
    .filter(s => !s.dataset.instantTheme && !s.closest('noscript'));

  const rootVars = doc => {
    const vars = {};
    for (const style of inlineStyles(doc)) {
      for (const [, body] of style.textContent.matchAll(/(?<=^|[},])\s*:root\s*\{([^}]*)\}/g)) {
        for (const [, name, value] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) vars[name] = value.trim();
      }
    }
    return vars;
  };

  // Google marks dark documents with data-dt on <body>.
  const markedTheme = doc => (doc.body.dataset.dt === '1' ? 'dark' : 'light');

  const paintedTheme = () => {
    const [r, g, b, a = 1] = (getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g) || []).map(Number);
    return a > 0 && 0.299 * r + 0.587 * g + 0.114 * b < 128 ? 'dark' : 'light';
  };

  // ---- patches: {apply(theme)} ----

  let patches = null;

  const attrPatch = (el, name, values) => ({
    apply(theme) {
      if (values[theme] == null) el.removeAttribute(name);
      else el.setAttribute(name, values[theme]);
    },
  });

  // Light/dark pairs learned from styles present in both documents. Google's scripts add more
  // styles later on, which repeat some of these rules in the theme the page was served in.
  const pairedVars = {}; // variable name -> {light, dark}
  const pairedRules = { light: new Map(), dark: new Map() }; // target theme -> 'selector{body' -> body

  const rulesOf = css => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, s, body]) => [s.trim(), body]);

  const learnPairs = css => {
    const [light, dark] = [new Map(rulesOf(css.light)), new Map(rulesOf(css.dark))];
    for (const [selector, a] of light) {
      const b = dark.get(selector);
      if (b === undefined || a === b || selector === ':root') continue;
      pairedRules.dark.set(selector + '{' + a, b);
      pairedRules.light.set(selector + '{' + b, a);
    }
  };

  const translate = (css, theme) => css.replace(/([^{}]+)\{([^{}]*)\}/g, (rule, selector, body) => {
    if (selector.trim() === ':root') {
      return selector + '{' + body.replace(/(--[\w-]+)(\s*:\s*)([^;]+)/g, (declaration, name, colon, value) => {
        const pair = pairedVars[name];
        return pair && value.trim() === pair[other(theme)] ? name + colon + pair[theme] : declaration;
      }) + '}';
    }
    const paired = pairedRules[theme].get(selector.trim() + '{' + body);
    return paired === undefined ? rule : selector + '{' + paired + '}';
  });

  const translatedPatch = el => {
    const css = el.textContent;
    for (const theme of ['dark', 'light']) {
      const translated = translate(css, theme);
      if (translated === css) continue;
      const values = { [other(theme)]: css, [theme]: translated };
      return { apply(t) { if (el.textContent !== values[t]) el.textContent = values[t]; } };
    }
    return null;
  };

  const watchLateStyles = () => new MutationObserver(records => {
    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const styles = node.tagName === 'STYLE' ? [node] : node.querySelectorAll('style');
        for (const el of styles) {
          const patch = !el.dataset.instantTheme && translatedPatch(el);
          if (!patch) continue;
          patches.push(patch);
          patch.apply(shown);
        }
      }
    }
  }).observe(document, { childList: true, subtree: true });

  const selectorsOf = css => new Set([...css.matchAll(/([^{}]+)\{/g)].map(m => m[1].trim()));

  const stylePatches = (doc, from, to) => {
    const vars = { [from]: rootVars(document), [to]: rootVars(doc) };
    for (const [name, value] of Object.entries(vars[to])) {
      const old = vars[from][name];
      if (old !== undefined && old !== value) pairedVars[name] = { [from]: old, [to]: value };
    }
    const live = inlineStyles(document).map(el => ({ el, css: el.textContent }));
    const target = inlineStyles(doc).map(el => el.textContent);
    const result = [];

    const unmatched = target.filter(css => {
      const same = live.findIndex(l => l.css === css);
      if (same >= 0) live.splice(same, 1);
      return same < 0;
    });
    for (const l of live) l.selectors = selectorsOf(l.css);

    for (const css of unmatched) {
      const selectors = selectorsOf(css);
      let best = null;
      let bestScore = 0.5;
      for (const l of live) {
        const shared = [...selectors].filter(s => l.selectors.has(s)).length;
        const score = shared / Math.max(selectors.size, l.selectors.size, 1);
        if (score > bestScore) [best, bestScore] = [l, score];
      }
      if (best) {
        live.splice(live.indexOf(best), 1);
        const values = { [from]: best.css, [to]: css };
        learnPairs(values);
        result.push({ apply(theme) { best.el.textContent = values[theme]; } });
      } else {
        const el = document.createElement('style');
        el.dataset.instantTheme = 'extra';
        el.textContent = css;
        el.media = 'not all';
        document.head.append(el);
        result.push(attrPatch(el, 'media', { [from]: 'not all', [to]: 'all' }));
      }
    }
    for (const { el } of live) {
      const patch = translatedPatch(el);
      if (patch) result.push(patch);
    }
    return result;
  };

  // The theme is encoded in the URL of the main stylesheet. Both versions stay in the page and
  // the media attribute picks one, so a switch never leaves the page unstyled.
  const linkPatches = async (doc, from, to) => {
    const sheets = root => [...root.querySelectorAll('link[rel=stylesheet][href*="/xjs/_/ss/"]')];
    const kind = link => link.getAttribute('href').match(/\/k=([^/]+)/)?.[1];
    const live = sheets(document);
    const result = [];
    await Promise.all(sheets(doc).map(async target => {
      const href = new URL(target.getAttribute('href'), location.href).href;
      if (live.some(l => l.href === href)) return;
      const old = live.find(l => kind(l) === kind(target));
      if (!old) return;
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.media = 'not all';
      link.href = href;
      const loaded = new Promise(resolve => {
        link.onload = () => resolve(true);
        link.onerror = () => resolve(false);
        setTimeout(resolve, 4000, false);
      });
      old.after(link);
      if (!await loaded) return link.remove();
      result.push(
        attrPatch(link, 'media', { [from]: 'not all', [to]: 'all' }),
        attrPatch(old, 'media', { [from]: old.getAttribute('media'), [to]: 'not all' }),
      );
    }));
    return result;
  };

  const servedClasses = new WeakMap();

  const elementPatches = (doc, from, to) => {
    const result = [];
    const children = el => [...el.children].filter(c => !/^(SCRIPT|STYLE|LINK)$/.test(c.tagName));
    const key = el => [el.tagName, el.getAttribute('jsname'), el.getAttribute('jscontroller'),
      (servedClasses.get(el) ?? el.getAttribute('class') ?? '').trim().split(/\s+/)[0]].join('|');

    const compared = new Set();
    const compare = (live, target) => {
      compared.add(live);
      const before = new Set((servedClasses.get(live) ?? live.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));
      const after = new Set((target.getAttribute('class') ?? '').split(/\s+/).filter(Boolean));
      const added = [...after].filter(c => !before.has(c));
      const removed = [...before].filter(c => !after.has(c));
      // Only a small change on an otherwise equal class list is a theme variant.
      if (before.size && added.length + removed.length > 0 && added.length + removed.length <= 2) {
        result.push({
          apply(theme) {
            for (const c of added) live.classList.toggle(c, theme === to);
            for (const c of removed) live.classList.toggle(c, theme === from);
          },
        });
      }
      const rest = children(target);
      for (const child of children(live)) {
        const i = rest.findIndex(t => key(t) === key(child));
        if (i >= 0) compare(child, rest.splice(0, i + 1).pop());
      }
    };
    compare(document.body, doc.body);
    // The account bar carries its theme as a class; its position among its siblings varies.
    const [bar, targetBar] = [document.getElementById('gb'), doc.getElementById('gb')];
    if (bar && targetBar && !compared.has(bar)) compare(bar, targetBar);

    const logos = root => [...root.querySelectorAll('img[src*="/logos/"],img[src*="/images/branding/"]')];
    const targetLogos = logos(doc);
    logos(document).forEach((img, i, all) => {
      if (all.length !== targetLogos.length) return;
      for (const name of ['src', 'srcset']) {
        const [a, b] = [img.getAttribute(name), targetLogos[i].getAttribute(name)];
        if (a !== b) result.push(attrPatch(img, name, { [from]: a, [to]: b }));
      }
    });

    let meta = document.querySelector('meta[name="color-scheme"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'color-scheme';
      document.head.append(meta);
    }
    // Same value as in Google's dark pages. A plain "dark" would pin prefers-color-scheme in Firefox.
    result.push(attrPatch(meta, 'content', { light: null, dark: 'dark light' }));
    result.push(attrPatch(document.body, 'data-dt', { light: null, dark: '1' }));
    return result;
  };

  // ---- talking to Google ----

  const reportTheme = theme =>
    fetch('/client_204?cs=' + (theme === 'dark' ? 2 : 1), { cache: 'no-store' }).catch(() => {});

  const parse = html => {
    // google.com may require Trusted Types for HTML parsing.
    const policy = window.trustedTypes?.createPolicy('google-instant-theme', { createHTML: s => s });
    return new DOMParser().parseFromString(policy ? policy.createHTML(html) : html, 'text/html');
  };

  const fetchCounterpart = async () => {
    const url = new URL(location.href);
    url.hash = '';
    // Requesting an AI Mode conversation again would run its prompt again.
    if (url.searchParams.get('udm') === '50') url.search = '?udm=50';
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok || new URL(response.url).pathname !== url.pathname) return null;
    const doc = parse(await response.text());
    // Interstitials (captcha, consent, script check) have none of Google's colour variables.
    return Object.keys(rootVars(doc)).length ? doc : null;
  };

  // ---- temporary and fallback styling ----

  const ownStyle = (id, css) => {
    let el = document.querySelector('style[data-instant-theme="' + id + '"]');
    if (!css) return el?.remove();
    if (!el) {
      el = document.createElement('style');
      el.dataset.instantTheme = id;
      (document.head || document.documentElement).append(el);
    }
    el.textContent = css;
  };

  // Colours known from earlier pages, shown while the counterpart is being fetched.
  const showCachedColours = theme => {
    const cached = load()[theme] || {};
    const current = rootVars(document);
    const css = Object.keys(current).filter(n => cached[n]).map(n => n + ':' + cached[n]).join(';');
    ownStyle('cache', css && ':root:root{' + css + '}');
  };

  // The basic mobile page has no theme of its own: invert it, and invert images back.
  const INVERT = [
    'html{filter:invert(.87) hue-rotate(180deg);background:#fff}',
    'img,video,iframe,canvas,[style*="background-image"]{filter:invert(1) hue-rotate(180deg)}',
  ].join('');

  // ---- results pages served in the wrong theme ----

  const RELOADED = STORE + '-reloaded'; // sessionStorage: theme this tab was last reloaded for
  let reloading = false;
  let reloadCheckedEarly = false;

  // Returns true if the page is about to be replaced. Reloads at most once per page load: if the
  // theme is still wrong afterwards, sync() patches the page or records that Google refused.
  const reloadInWantedTheme = () => {
    if (reloading) return true;
    // Reloading an AI Mode conversation would run its prompt again.
    if (location.pathname !== '/search' || new URLSearchParams(location.search).get('udm') === '50') return false;
    // Interstitials and the basic page have none of Google's colour variables.
    if (!Object.keys(rootVars(document)).length) return false;
    const theme = wantedTheme();
    try {
      const reloadedFor = sessionStorage.getItem(RELOADED);
      sessionStorage.removeItem(RELOADED);
      if (markedTheme(document) === theme || reloadedFor === theme || load().refused === theme) return false;
      sessionStorage.setItem(RELOADED, theme);
      if (sessionStorage.getItem(RELOADED) !== theme) return false;
    } catch { return false; } // without storage a reload loop could not be prevented
    reloading = true;
    ownStyle('reload', 'html{background:' + (theme === 'dark' ? '#22242a' : '#fff') + '!important}body{opacity:0!important}');
    Promise.race([reportTheme(theme), new Promise(resolve => setTimeout(resolve, 2000))])
      .then(() => location.reload());
    return true;
  };

  // The theme is known as soon as <body> opens, long before the results have arrived.
  const watchForBody = () => new MutationObserver((_, observer) => {
    if (!document.body) return;
    observer.disconnect();
    reloadCheckedEarly = Object.keys(rootVars(document)).length > 0;
    if (reloadCheckedEarly) reloadInWantedTheme();
  }).observe(document, { childList: true, subtree: true });

  // ---- switching ----

  let served; // theme the server rendered this page in
  let shown; // theme currently visible
  let basic; // page without native theme support
  let busy = false;

  const sync = async ({ initial = false } = {}) => {
    if (!served || busy || document.hidden) return;
    const theme = wantedTheme();
    if (theme === shown) return;

    if (basic) {
      ownStyle('invert', theme === served ? '' : INVERT);
      shown = theme;
      reportTheme(theme);
      return;
    }
    if (patches) {
      for (const p of patches) p.apply(theme);
      shown = theme;
      reportTheme(theme);
      return;
    }
    // An explicit light or dark choice in Google's settings wins over the device theme.
    if (initial && load().refused === theme) return;

    busy = true;
    try {
      if (load().refused !== theme) showCachedColours(theme);
      await reportTheme(theme);
      const doc = await fetchCounterpart();
      if (doc && markedTheme(doc) === theme) {
        const from = other(theme);
        const links = await linkPatches(doc, from, theme);
        patches = [...stylePatches(doc, from, theme), ...links, ...elementPatches(doc, from, theme)];
        for (const p of patches) p.apply(theme);
        watchLateStyles();
        save({ [theme]: rootVars(doc), refused: undefined });
      } else if (doc) {
        save({ refused: theme });
      }
      shown = theme;
    } catch (error) {
      console.warn('[Google Instant Theme]', error);
      shown = theme;
    } finally {
      // Without a counterpart the cached colours would be a half-applied theme.
      ownStyle('cache', '');
      busy = false;
    }
    sync(); // the device theme may have changed again meanwhile
  };

  const init = () => {
    if (reloading || (!reloadCheckedEarly && reloadInWantedTheme())) return;
    for (const el of document.body.querySelectorAll('[class]')) servedClasses.set(el, el.getAttribute('class'));
    const vars = rootVars(document);
    basic = Object.keys(vars).length === 0;
    served = shown = basic ? paintedTheme() : markedTheme(document);
    if (!basic) save({ [served]: vars, ...(load().refused === served && { refused: undefined }) });
    sync({ initial: true });
  };

  media.addEventListener('change', () => sync());
  document.addEventListener('visibilitychange', () => sync());
  addEventListener('pageshow', () => sync());
  if (document.readyState === 'loading') {
    watchForBody();
    document.addEventListener('DOMContentLoaded', init);
  } else init();
})();
