'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clipstack-test-'));
const png = (n) => Buffer.from(`fake-png-${n}`);

test('newest first, and copying the same text again moves it to the top', () => {
  const s = new Store(tmp());
  s.addText({ text: 'one' });
  s.addText({ text: 'two' });
  s.addText({ text: 'one' });
  const { items, total } = s.list();
  assert.deepStrictEqual(items.map((x) => x.preview), ['one', 'two']);
  assert.strictEqual(total, 2);
  assert.strictEqual(items[0].count, 2);
});

test('blank and oversized text is not kept', () => {
  const s = new Store(tmp());
  assert.strictEqual(s.addText({ text: '   \n ' }), null);
  assert.strictEqual(s.addText({ text: 'x'.repeat(4 * 1024 * 1024 + 1) }), null);
  assert.strictEqual(s.list().total, 0);
});

test('search matches every word, in text, file names and app names', () => {
  const s = new Store(tmp());
  s.addText({ text: 'git commit -m "fix login"', app: { name: 'iTerm2' } });
  s.addText({ text: 'https://example.com/login', app: { name: 'Arc' } });
  s.addFiles({ files: ['/Users/me/Desktop/Login Notes.pdf'] });
  assert.strictEqual(s.list({ query: 'login' }).matched, 3);
  assert.strictEqual(s.list({ query: 'LOGIN git' }).matched, 1);
  assert.strictEqual(s.list({ query: 'arc' }).matched, 1);
  assert.strictEqual(s.list({ query: 'nothing-here' }).matched, 0);
});

test('a match deep inside long text is brought into the preview', () => {
  const s = new Store(tmp());
  s.addText({ text: `${'filler '.repeat(200)}needle and more` });
  const [item] = s.list({ query: 'needle' }).items;
  assert.ok(item.preview.includes('needle'));
  assert.ok(item.preview.startsWith('…'));
});

test('filters by type', () => {
  const s = new Store(tmp());
  s.addText({ text: 'plain words' });
  s.addText({ text: 'https://example.com' });
  s.addText({ text: '#ff8800' });
  s.addFiles({ files: ['/tmp/a.txt', '/tmp/b.txt'] });
  s.addImage({ png: png(1), width: 10, height: 20 });
  const tags = (filter) => s.list({ filter }).items.map((x) => x.tag).sort();
  assert.deepStrictEqual(tags('text'), ['color', 'text']);
  assert.deepStrictEqual(tags('link'), ['link']);
  assert.deepStrictEqual(tags('file'), ['file']);
  assert.deepStrictEqual(tags('image'), ['image']);
  assert.strictEqual(s.list({ filter: 'pinned' }).matched, 0);
  assert.strictEqual(s.list({ filter: 'file' }).items[0].preview, '2 files: a.txt, b.txt');
});

test('old clips are dropped past the limit, pinned ones are kept', () => {
  const s = new Store(tmp(), { maxItems: 3 });
  const first = s.addText({ text: 'keep me' });
  s.togglePin(first.id);
  for (let i = 0; i < 5; i++) s.addText({ text: `clip ${i}` });
  const previews = s.list().items.map((x) => x.preview);
  assert.deepStrictEqual(previews, ['clip 4', 'clip 3', 'clip 2', 'keep me']);
});

test('images are saved as files, deduplicated, limited and cleaned up', () => {
  const dir = tmp();
  const s = new Store(dir, { maxImages: 2 });
  const a = s.addImage({ png: png(1), thumb: png('t1'), width: 1, height: 1 });
  s.addImage({ png: png(1), thumb: png('t1'), width: 1, height: 1 });
  assert.strictEqual(s.list().total, 1);
  assert.ok(fs.existsSync(s.imagePath(a)));
  s.addImage({ png: png(2), width: 1, height: 1 });
  s.addImage({ png: png(3), width: 1, height: 1 });
  assert.strictEqual(s.list().total, 2);
  assert.ok(!fs.existsSync(s.imagePath(a)), 'oldest image file is deleted');
  assert.strictEqual(fs.readdirSync(path.join(dir, 'images')).length, 4);
  s.clear();
  assert.strictEqual(fs.readdirSync(path.join(dir, 'images')).length, 0);
});

test('touch moves a clip to the top without counting a copy', () => {
  const s = new Store(tmp());
  const a = s.addText({ text: 'a' });
  s.addText({ text: 'b' });
  s.touch(a.id);
  const { items } = s.list();
  assert.strictEqual(items[0].preview, 'a');
  assert.strictEqual(items[0].count, 1);
});

test('copying text again keeps the latest formatting', () => {
  const s = new Store(tmp());
  s.addText({ text: 'hello', html: '<b>hello</b>' });
  const again = s.addText({ text: 'hello' });
  assert.strictEqual(again.html, undefined);
});

test('history survives a restart with private file permissions', () => {
  const dir = tmp();
  const s = new Store(dir);
  s.addText({ text: 'remember me' });
  const pinned = s.addText({ text: 'pinned' });
  s.togglePin(pinned.id);
  s.flush();
  assert.strictEqual(fs.statSync(path.join(dir, 'history.json')).mode & 0o777, 0o600);
  const again = new Store(dir);
  assert.deepStrictEqual(again.list().items.map((x) => [x.preview, x.pinned]), [['pinned', true], ['remember me', false]]);
});

test('an unreadable history file is set aside, not overwritten', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'history.json'), '{ not json');
  const s = new Store(dir);
  assert.strictEqual(s.list().total, 0);
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('history.json.corrupt-')));
});

test('remove and clear', () => {
  const s = new Store(tmp());
  const a = s.addText({ text: 'a' });
  const b = s.addText({ text: 'b' });
  s.togglePin(b.id);
  assert.strictEqual(s.remove(a.id), true);
  assert.strictEqual(s.remove('missing'), false);
  s.addText({ text: 'c' });
  s.clear();
  assert.deepStrictEqual(s.list().items.map((x) => x.preview), ['b']);
});

// ---- shortcuts ------------------------------------------------------------
const shortcut = require('../src/shortcut');

test('shortcuts are checked, tidied and shown with Mac symbols', () => {
  assert.deepStrictEqual(shortcut.check('Command+Shift+V'), { ok: true, accel: 'Shift+Command+V', label: '⇧⌘V', words: 'Shift + Command + V', warning: null });
  assert.strictEqual(shortcut.label('Control+Alt+Space'), '⌃⌥Space');
  const shiftTab = shortcut.check('Shift+Tab');
  assert.strictEqual(shiftTab.ok, true);
  assert.strictEqual(shiftTab.label, '⇧⇥');
  assert.match(shiftTab.warning, /^Shift \+ Tab will no longer/);
  assert.strictEqual(shortcut.check('F5').ok, true);
});

test('shortcuts that would break typing or make no sense are refused', () => {
  for (const bad of ['V', 'Shift+V', 'Shift+1', 'Tab', 'Command', 'Command+Command+V', 'Hyper+V', 'Command+Escape', '']) {
    assert.strictEqual(shortcut.check(bad).ok, false, bad);
  }
});
