# Google Instant Theme

Userscript that switches Google Search between light and dark as soon as the device theme changes, without a reload. Works on desktop and mobile.

Google renders its theme on the server and only learns the device theme from a report sent on page load, so an open page never changes and the next load can still have the old theme. This script sends the report when the theme changes, fetches the same page in the other theme and patches the differences in place. Scroll position and typed text stay as they are.

- The first switch on a page takes one request to Google. Later switches on that page reuse both versions.
- Background tabs switch when they become visible.
- A fixed light or dark choice in Google's settings wins. Use "Device default" there.
- Firefox for Android gets a basic Google page that has no dark theme. The script inverts its colours instead.
- Active on the homepage, search results and image search, on all www.google.* domains.

## Install

With Tampermonkey or Violentmonkey installed, open [google-instant-theme.user.js](https://github.com/autowert66/google-instant-theme/raw/main/google-instant-theme.user.js). This also works in Firefox for Android.

## Test

Needs macOS or Linux, Node, geckodriver and Firefox. The test uses a disposable headless profile, installs the script through Tampermonkey and compares colours with Google's own dark page.

```sh
node test/e2e.mjs                 # all sites
node test/e2e.mjs desktop mobile  # some of: desktop, mobile, mobile-basic
```

| Variable | Default |
| --- | --- |
| `FIREFOX_BIN` | Firefox Developer Edition in /Applications |
| `GECKODRIVER` | `geckodriver` from PATH |
| `TAMPERMONKEY_XPI` | downloaded from addons.mozilla.org |
| `OUT` | temporary directory for screenshots |

Search results are not covered, because Google shows automated browsers a captcha there.
