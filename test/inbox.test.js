'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const inbox = require('../src/inbox');
const { Store } = require('../src/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'clipstack-inbox-'));

test('clips dropped in the inbox are added oldest first, then deleted', () => {
  const dir = tmp();
  for (const text of ['one', 'two', 'three']) assert.strictEqual(inbox.write(dir, { text, label: `label ${text}`, source: 'Claude' }).ok, true);
  const got = [];
  assert.strictEqual(inbox.drain(dir, (c) => got.push(c)), 3);
  assert.deepStrictEqual(got.map((c) => c.text), ['one', 'two', 'three']);
  assert.deepStrictEqual(got[0], { text: 'one', label: 'label one', source: 'Claude' });
  assert.deepStrictEqual(fs.readdirSync(inbox.inboxDir(dir)), []);
  assert.strictEqual(inbox.drain(dir, () => assert.fail('nothing should be left')), 0);
  assert.strictEqual(fs.statSync(inbox.inboxDir(dir)).mode & 0o777, 0o700);
});

test('bad clips are refused, junk files are removed unread, other files are left alone', () => {
  const dir = tmp();
  assert.strictEqual(inbox.write(dir, { text: '   ' }).ok, false);
  assert.strictEqual(inbox.write(dir, { text: 42 }).ok, false);
  assert.strictEqual(inbox.write(dir, { text: 'x'.repeat(inbox.MAX_TEXT + 1) }).ok, false);
  const ib = inbox.inboxDir(dir);
  assert.strictEqual(fs.existsSync(ib), false, 'a refused clip writes nothing');
  inbox.ensureDir(ib);
  fs.writeFileSync(path.join(ib, '1-000001-aa.json'), '{not json');
  fs.writeFileSync(path.join(ib, '1-000002-bb.json'), JSON.stringify({ text: '' }));
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'do not read');
  fs.symlinkSync(path.join(dir, 'secret.txt'), path.join(ib, '1-000003-cc.json'));
  fs.writeFileSync(path.join(ib, 'notes.txt'), 'not a clip');
  fs.writeFileSync(path.join(ib, '.1-000004-dd.json.tmp'), JSON.stringify({ text: 'half written' }));
  assert.strictEqual(inbox.drain(dir, () => assert.fail('nothing valid was dropped')), 0);
  assert.deepStrictEqual(fs.readdirSync(ib).sort(), ['.1-000004-dd.json.tmp', 'notes.txt']);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'secret.txt'), 'utf8'), 'do not read');
});

test('labels and sources are tidied', () => {
  const v = inbox.validate({ text: 'a', label: ` two\nlines ${'x'.repeat(200)}`, source: '' });
  assert.strictEqual(v.ok, true);
  assert.strictEqual(v.clip.label.length, inbox.MAX_LABEL);
  assert.match(v.clip.label, /^two lines x+$/);
  assert.strictEqual(v.clip.source, 'Another app');
});

test('a label is kept, searchable, and dropped when the same text is copied by hand', () => {
  const s = new Store(tmp());
  s.addText({ text: 'npm run build', label: 'Build command', app: { name: 'Claude' } });
  assert.deepStrictEqual(s.list({ query: 'build command' }).items.map((x) => [x.preview, x.label, x.app]), [['npm run build', 'Build command', 'Claude']]);
  s.addText({ text: 'npm run build', app: { name: 'Terminal' } });
  const [item] = s.list().items;
  assert.strictEqual(item.label, '');
  assert.strictEqual(item.app, 'Terminal');
  assert.strictEqual(item.count, 2);
});

// ---- the MCP server ---------------------------------------------------------

function startServer(dataDir) {
  const proc = spawn(process.execPath, [path.join(__dirname, '..', 'mcp', 'server.js')], {
    env: { ...process.env, CLIPSTACK_DATA_DIR: dataDir },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let buf = '';
  const waiting = new Map();
  proc.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      waiting.get(msg.id)?.(msg);
    }
  });
  let next = 1;
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = next++;
      waiting.set(id, resolve);
      proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const notify = (method) => proc.stdin.write(JSON.stringify({ jsonrpc: '2.0', method }) + '\n');
  return { proc, call, notify, close: () => proc.stdin.end() };
}

test('MCP server: handshake, one write-only tool, clips land in the inbox', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ hotkey: 'Alt+Z' }));
  const s = startServer(dir);
  try {
    const init = await s.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    assert.strictEqual(init.result.protocolVersion, '2025-06-18');
    assert.deepStrictEqual(init.result.capabilities, { tools: {} });
    assert.match(init.result.instructions, /without being asked/);
    s.notify('notifications/initialized');

    const { result } = await s.call('tools/list', {});
    assert.deepStrictEqual(result.tools.map((t) => t.name), ['clipboard_add']);

    // Nothing drains the inbox: the clip is queued.
    const queued = await s.call('tools/call', { name: 'clipboard_add', arguments: { text: 'echo hi', label: 'Test' } });
    assert.strictEqual(queued.result.isError, false);
    assert.match(queued.result.content[0].text, /^Queued/);
    const got = [];
    inbox.drain(dir, (c) => got.push(c));
    assert.deepStrictEqual(got, [{ text: 'echo hi', label: 'Test', source: 'Claude' }]);

    // Something drains it, as the running app would: the clip is added.
    const app = setInterval(() => inbox.drain(dir, (c) => got.push(c)), 50);
    const added = await s.call('tools/call', { name: 'clipboard_add', arguments: { text: 'second' } });
    clearInterval(app);
    assert.strictEqual(added.result.content[0].text, 'Added to ClipStack history. The user can paste it with ⌥Z.');
    assert.strictEqual(got[1].text, 'second');

    const empty = await s.call('tools/call', { name: 'clipboard_add', arguments: { text: '' } });
    assert.strictEqual(empty.result.isError, true);
    const unknown = await s.call('tools/call', { name: 'clipboard_read', arguments: {} });
    assert.strictEqual(unknown.error.code, -32602);
    const missing = await s.call('resources/list', {});
    assert.strictEqual(missing.error.code, -32601);
  } finally {
    s.close();
  }
});

test('MCP server: says so when ClipStack is not installed', async () => {
  const s = startServer(path.join(tmp(), 'nope'));
  try {
    await s.call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
    const r = await s.call('tools/call', { name: 'clipboard_add', arguments: { text: 'x' } });
    assert.strictEqual(r.result.isError, true);
    assert.match(r.result.content[0].text, /not seem to be installed/);
  } finally {
    s.close();
  }
});
