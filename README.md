# Google Instant Theme

Google Instant Theme switches an open Google Search page between light and dark when your device theme changes. The page changes in place, with no reload, so text you typed and your scroll position stay put.

It is a single-file userscript. Install it in a userscript manager such as Tampermonkey or Violentmonkey and it runs on Google Search pages in that browser. There is no account, no build step, and no settings of its own to configure.

![Google Search results for "blood lang" switching between light and dark in place](docs/theme-switch.gif)

## Install

You need a browser and a userscript manager. A userscript manager is a browser extension that installs small scripts like this one and runs them on matching pages.

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) for your browser.
2. Open [google-instant-theme.user.js](https://raw.githubusercontent.com/autowert66/google-instant-theme/main/google-instant-theme.user.js). Your userscript manager shows an install page for Google Instant Theme. Confirm the install.
3. Open Google Search in a tab.

In Firefox for Android, install a userscript manager that supports that browser first, then open the same link.

## Set Google's own theme choice to Device default

Google has Light and Dark choices in its own Search settings. If you set one of those, it wins over the device theme and this script leaves the page alone. Set Google's choice to Device default if you want pages to follow your device theme.

## Check that it worked

Switch your system between light and dark while a Google Search tab is open. The page should change theme in place, without reloading, and text in the search box should stay. The next Google Search page you load also starts in the new theme, because the script reports the theme change to Google.

## Notes

- Runs on the Google Search homepage, search results, and image search, on www.google.* domains.
- The first switch on a page fetches the same page in the other theme from Google. Later switches on that page reuse what was fetched, so they need no page fetch.
- A tab in the background switches when you bring it to the front.
- If Google serves a results page in the wrong theme, for example on the first search in a private window, the script reloads that page once as soon as it starts loading. AI Overviews cannot be recoloured reliably in place.
- Firefox for Android serves a basic Google page with no dark theme. On those pages the script inverts the colours instead, and inverts images back.

## Remove it

Disable or delete Google Instant Theme in your userscript manager. The script stores the colours it learns for each theme in the browser's local storage for google.* sites, under the key `google-instant-theme`. Deleting the script stops it from running. Clear that stored site data as well if you want the cached colours gone.

## Run the tests

The test in `test/` installs the script through Tampermonkey in a disposable headless Firefox profile, opens the live Google homepage, switches themes, and compares the colours of the visible elements with Google's own page in that theme. It also checks that typed text survives a switch and that the page is not reloaded.

Needs macOS or Linux, Node, Firefox, and geckodriver. On macOS, `test/webdriver.mjs` defaults to Firefox Developer Edition at `/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox`. Set `FIREFOX_BIN` to use a different Firefox binary.

```sh
node test/e2e.mjs
```

This runs all three cases: `desktop`, `mobile`, and `mobile-basic` (a Firefox for Android user agent on the basic page). To run only some cases:

```sh
node test/e2e.mjs desktop mobile
```

Each check prints a `PASS` or `FAIL` line. A passing run includes lines such as:

```
PASS desktop: first switch to dark (265 ms)
PASS desktop: page not reloaded, typed text kept
```

The run ends by printing the directory that holds the screenshots, and exits with code 1 if any check failed.

| Variable | Default |
| --- | --- |
| `FIREFOX_BIN` | `/Applications/Firefox Developer Edition.app/Contents/MacOS/firefox` |
| `GECKODRIVER` | `geckodriver` from PATH |
| `TAMPERMONKEY_XPI` | Downloaded from addons.mozilla.org into `OUT` |
| `OUT` | A new temporary directory with a `google-instant-theme-` prefix |

Tested on macOS 27.2.1 with Node 26.15.1, geckodriver 0.37.1, and Firefox Developer Edition: all three cases passed (8 desktop checks, 8 mobile checks, 7 mobile-basic checks).

The test covers the homepage only. Search results pages are not tested.

## License

MIT. See [LICENSE](LICENSE).
