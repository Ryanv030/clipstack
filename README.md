# ClipStack

Clipboard history for macOS that stays on this Mac. It sits in the menu bar,
remembers what you copy (text, formatted text, images, files), and lets you
paste any earlier clip back with a couple of keys.

## Using it

- **⇧⌘V** opens the history by default. To use other keys: menu bar icon → Shortcut →
  Record a Different Shortcut…, then press them. Opening the app again from Alfred,
  Spotlight or Finder also shows the history.
- Type to search. **↑ ↓** move, **↵** pastes the selected clip into the app you were in.
- **⌘1 – ⌘9** paste one of the first nine clips directly. Clicking a clip pastes it too.
- **⇧↵** pastes as plain text, **⌥↵** copies without pasting.
- **⌘P** pins a clip (pinned clips are never cleared), **⌘D** deletes it.
- **⇥** switches between All / Pinned / Text / Links / Images / Files. **esc** closes.

Pasting for you needs one macOS permission: System Settings → Privacy &
Security → Accessibility → turn on ClipStack. Without it, choosing a clip only
copies it and you press ⌘V yourself.

## Privacy

ClipStack is built to keep your clipboard on your Mac. It is not a vault: read
the limits below before trusting it with secrets.

**What it does**

- **Nothing leaves the Mac.** The app's code makes no network requests. There is
  no account, sync, analytics, crash reporting or auto-update.
- **History is private to your macOS account.** It lives in
  `~/Library/Application Support/ClipStack` (`history.json`, `images/`,
  `settings.json`), in a folder and files only your user can read.
- **It keeps a bounded amount.** Up to 1,000 clips and 150 images, oldest dropped
  first; pinned clips stay until you unpin or delete them.
- **Hidden clips are skipped.** Anything a password manager marks as concealed or
  temporary is not recorded, and neither is anything copied while 1Password,
  Passwords, Keychain Access or Bitwarden is in front. Add other apps under
  `ignoreBundleIds` in `settings.json`.
- **You can stop or wipe it.** "Pause Recording" in the menu bar stops recording
  entirely, **⌘D** deletes one clip, and "Clear History…" deletes everything
  except pinned clips.
- **Clips are treated as untrusted text.** The panel only ever shows them as plain
  text, in a sandboxed page that cannot load anything from the internet.

**What it does not do**

- **History is not encrypted.** Any program running as you can read the history
  file and the saved images, and backups such as Time Machine include them.
- **Clips do not expire.** A token or one-time code you copied stays until 1,000
  newer clips push it out or you delete it.
- **Skipping secrets is best-effort.** It depends on the source app marking the
  clip, or on one of the listed apps being in front. A password or key copied
  from a terminal, a web page or a chat is recorded like anything else.
- **Recent clips are visible on screen.** The menu bar menu lists the last 8
  clips and the panel shows the whole history, which matters when sharing your
  screen.
- **Automatic paste needs the Accessibility permission**, which lets an app send
  key presses. ClipStack uses it for one thing: pressing ⌘V after you choose a
  clip. Without the permission it only copies.

## Building

    npm install
    npm test          # history storage tests
    npm start         # run from source
    npm run build     # build ClipStack.app and install it into ~/Applications

The app is signed for this Mac only. After every rebuild macOS treats it as a
new app for the Accessibility permission: remove ClipStack from that list and
add it again.

## How it works

- `src/pbwatch.jxa.js`, run by `osascript`, watches the clipboard's change
  counter and reports the data types and the app in front. It never reads the
  contents.
- `src/main.js` reads the clip, saves it through `src/store.js`, owns the menu
  bar icon, the shortcut and the panel, and presses ⌘V after putting a clip back.
- `renderer/` is the panel. Clip contents are only ever shown as plain text.
- `scripts/clip.jxa.js` is a test helper that saves the clipboard to disk, sets
  known test clips, and restores the original.
- `src/debug.js` is a development aid: when run from source with
  `CLIPSTACK_DEBUG_PORT` set, it opens a control server on this machine only,
  with no password, that can read the history. It is off by default and is left
  out of the built app.

## License

MIT. See [LICENSE](LICENSE).
