'use strict';
// The drop folder other programs use to add clips to the history, such as the
// MCP server in mcp/server.js. A program writes one small JSON file per clip
// into <data dir>/inbox; the app adds each one to the history and deletes the
// file. Nothing here reads the history, and the clipboard is never touched.
// No Electron dependencies, so it can be tested with plain Node.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_TEXT = 4 * 1024 * 1024; // characters, same limit as the history
const MAX_FILE = 16 * 1024 * 1024; // bytes: 4M characters of UTF-8 plus JSON escaping, roughly
const MAX_LABEL = 120;
const MAX_SOURCE = 40;
const MAX_PER_SCAN = 200;

function inboxDir(dataDir) {
  return path.join(dataDir, 'inbox');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {}
}

function clean(s, max) {
  if (typeof s !== 'string') return '';
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}

// Checks a clip before it is written or after it is read.
// Returns { ok: true, clip: { text, label, source } } or { ok: false, reason }.
function validate(input) {
  if (!input || typeof input !== 'object') return { ok: false, reason: 'Expected an object.' };
  const { text } = input;
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: 'The text is empty.' };
  if (text.length > MAX_TEXT) return { ok: false, reason: `The text is longer than ${MAX_TEXT.toLocaleString('en-US')} characters.` };
  return {
    ok: true,
    clip: { text, label: clean(input.label, MAX_LABEL), source: clean(input.source, MAX_SOURCE) || 'Another app' },
  };
}

// Writes one clip into the drop folder. The file appears under its final name
// in one step (written to a hidden temporary name, then renamed), so the app
// never reads half a file. Names sort in the order the clips were added.
let seq = 0;
function write(dataDir, input) {
  const res = validate(input);
  if (!res.ok) return res;
  const dir = inboxDir(dataDir);
  ensureDir(dir);
  const name = `${Date.now()}-${String(seq++ % 1e6).padStart(6, '0')}-${crypto.randomBytes(4).toString('hex')}.json`;
  const tmp = path.join(dir, `.${name}.tmp`);
  const file = path.join(dir, name);
  fs.writeFileSync(tmp, JSON.stringify(res.clip), { mode: 0o600 });
  fs.renameSync(tmp, file);
  return { ok: true, file };
}

// Adds every waiting clip, oldest first, by calling add(clip), and deletes the
// files. Anything that is not a plain, valid clip file is deleted unread or
// after failing the check. Returns how many clips were added.
function drain(dataDir, add) {
  const dir = inboxDir(dataDir);
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  names = names.filter((n) => /^\d+-\d+-[0-9a-f]+\.json$/.test(n)).sort().slice(0, MAX_PER_SCAN);
  let added = 0;
  for (const name of names) {
    const file = path.join(dir, name);
    let clip = null;
    try {
      const st = fs.lstatSync(file);
      if (st.isFile() && st.size <= MAX_FILE) {
        const res = validate(JSON.parse(fs.readFileSync(file, 'utf8')));
        if (res.ok) clip = res.clip;
      }
    } catch {}
    try {
      fs.unlinkSync(file);
    } catch {
      continue; // could not remove it: skip rather than add it again next time
    }
    if (clip) {
      add(clip);
      added++;
    }
  }
  return added;
}

module.exports = { inboxDir, ensureDir, validate, write, drain, MAX_TEXT, MAX_LABEL };
