# ChromeTabs

[![Support on Ko-fi](https://img.shields.io/badge/Support-Ko--fi-FF5E5B?logo=ko-fi&logoColor=white)](https://ko-fi.com/seankealey)

Opens many browser sessions of one web address inside a single window. Each session has its own
cookies, logins and storage, so a site sees them as separate visitors. Sessions are temporary and
disappear when you close the app.

![ChromeTabs showing 15 separate Costco sessions in Grid view](docs/images/screenshot.png)

## Requirements

- Windows 10 or 11 (the launcher is a `.bat`; the app itself is Electron and may run elsewhere, untested)
- [Node.js](https://nodejs.org) 18 or newer to run the app (22 or newer to run the tests).
  `ChromeTabs.bat` offers to install it for you if it's missing.

## Run

1. On GitHub, click **Code → Download ZIP** and **extract** it (running the `.bat` from inside the zip won't work).
2. Double-click **ChromeTabs.bat**. If Windows says it protected your PC, click **More info → Run anyway**.
3. If Node.js isn't installed, it asks to install it (via `winget`). Say **Y**, then run `ChromeTabs.bat`
   again once it finishes. Without `winget` it opens the Node.js download page instead.
4. The first run downloads the app's dependencies (about a minute). Later runs start straight away.

Or from a terminal:

```
npm install
npm start
```

Enter an address and how many sessions you want, then press **Open**. Pressing Open again
replaces the current set with fresh sessions, after asking you to confirm. To keep the ones you have and add more, press **+ Add**
instead: with 20 open and 20 in the box, Add gives you 40. Going over 100 sessions asks you to confirm first.

To send one session somewhere else, click the address in its header, type a new one and press Enter
(Esc cancels). Only that session moves.

To continue one session in your own Google Chrome, press **↗** in its header. It opens a new
Chrome window with a temporary profile and copies that session's cookies and site storage, so
sign-ins and most queue passes come along; the session in ChromeTabs stays open. Some sites'
bot protection ties cookies to the browser that made them and may ask you to sign in or queue
again. While that Chrome window is open, other programs on your PC can control it through
Chrome's local debugging port; close it when you're done. Temporary profiles are deleted after a day.

To close one session, press its **×**, middle-click its number in the Tabs strip, or press Ctrl+W.
**Close all** closes everything.

## Views

- **Grid** shows up to 25 sessions per page. Use ◀ ▶, the page dots, or PgUp/PgDn (from the top bar) to change page.
- **Tabs** shows one session at a time. Click a number, or use the ⤢ button on any pane; its ⤡ button takes you back to the grid.

## Keys

| Key | Does |
|-----|------|
| Ctrl+1 … Ctrl+9 | Go to session 1–9 |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous session |
| → / ← | Next / previous session in Tabs view, wrapping around (also while a captcha is open; not while typing in a field) |
| PgDn / PgUp | Next / previous grid page (when the top bar has focus) |
| Ctrl+W | Close the current session |
| F12 | Developer tools for the current session (to see a page's errors) |
| F2 | Jump to the next captcha, then the next session that got through |
| F3 | Draw a click region |
| F4 | Start / stop auto-click |
| Esc | Stop auto-click, or cancel drawing |

## Click assist

For people who can't click over and over. It clicks for you, at a human pace, in one session.

1. Go to the session (Tabs view is easiest) and press **✚ Region** (F3). Drag a box over the button.
   Draw up to 3 regions, for example "Add to cart" plus where an error popup's OK button appears.
2. Set the time between clicks in the **ms** box (25 or more).
3. Press **▶ Auto-click** (F4). Clicks cycle through your regions at a random spot inside each one.
4. It stops on its own when the session moves to a new page. The session turns green, dings, and
   comes to the front so you can check out. It also stops on F4, Esc, ■ Stop, Close all, or after the time limit.

Clicks are tied to the page position you drew on. If you switch views or resize, redraw the regions.

### settings.json

`settings.json` sits next to `ChromeTabs.bat` and is created on first run. Edit it while the app is
running and the changes apply within a second. Changing the ms box saves back to it.

```json
{
  "clickIntervalMs": 200,
  "jitterPercent": 20,
  "maxRunMinutes": 10
}
```

| Setting | Range | Meaning |
|---------|-------|---------|
| `clickIntervalMs` | 25 or more | Time between clicks |
| `jitterPercent` | 0–50 | Random extra time added to each gap (never faster than `clickIntervalMs`) |
| `maxRunMinutes` | 1–60 | Safety stop |

## Through alert

Any session that moves to a new page on its own (for example, out of a waiting room) turns green,
dings, and shows in the "N through" counter. F2 jumps to it. Looking at it clears the flag.

## Captchas

When a session shows a reCAPTCHA (or hCaptcha) challenge, its border turns red and the top bar shows
"N need attention". If you can't see that session, the app also dings and flashes in the taskbar.
F2 takes you to each one in turn. When you solve the captcha you're looking at, the app moves to the
next one by itself.

The app alerts you to captchas; it never solves them.

## Tests

```
npm test       # unit tests
npm run e2e    # launches the real app against local test pages
```

## Support

ChromeTabs is free. If it makes your day a little better, you can
[buy me a coffee on Ko-fi](https://ko-fi.com/seankealey). ♥ The **♥ Ko-fi** button in the app's top bar opens the same page.

## License

[MIT](LICENSE)

