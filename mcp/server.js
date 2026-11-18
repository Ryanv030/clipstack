#!/usr/bin/env node
'use strict';
// ClipStack MCP server: lets an AI agent (Claude Code, Claude Desktop, any MCP
// client) ADD text to your ClipStack history, so you can paste it later with
// your ClipStack shortcut. It cannot read the history or the clipboard, and it
// does not change what is on your clipboard right now.
//
// It speaks MCP over stdio (one JSON-RPC message per line) with no
// dependencies. Clips go through the drop folder described in src/inbox.js.
//
//   claude mcp add clipstack -s user -- node /path/to/clipstack/mcp/server.js

const fs = require('fs');
const os = require('os');
const path = require('path');
const inbox = require('../src/inbox');
const shortcut = require('../src/shortcut');
const { version } = require('../package.json');

const DATA_DIR = process.env.CLIPSTACK_DATA_DIR || path.join(os.homedir(), 'Library', 'Application Support', 'ClipStack');
const SOURCE = (process.env.CLIPSTACK_SOURCE || 'Claude').slice(0, 40);
const PICKUP_WAIT_MS = 1500;

const INSTRUCTIONS = [
  'ClipStack is the user\'s clipboard history app. The clipboard_add tool puts text into that history so the user can paste it',
  'later with their ClipStack shortcut. Use it without being asked whenever you hand the user text they will paste somewhere',
  'outside this conversation: a command to run in another terminal, a drafted message, email or post, a URL, a config snippet,',
  'a commit message. Keep each separate piece its own clip, with a short label. Do not use it for code you write into files',
  'yourself or for explanations. After adding, tell the user in one short line. You cannot read the history.',
].join(' ');

const TOOLS = [
  {
    name: 'clipboard_add',
    title: 'Add to clipboard history',
    description:
      'Add text to the user\'s ClipStack clipboard history, ready to paste with their ClipStack shortcut. Does not replace ' +
      'what is on their clipboard now, and nothing can be read back. Use it, without being asked, for text the user will ' +
      'paste outside this conversation: commands for another terminal, message or post drafts, URLs, snippets, commit ' +
      'messages. One call per piece; the last one added ends up on top.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'Exactly the text to paste, with nothing added around it.' },
        label: { type: 'string', description: 'A few words saying what it is, shown next to the clip, e.g. "Reddit post draft".' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
];

function hotkeyLabel() {
  try {
    const accel = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'settings.json'), 'utf8')).hotkey;
    if (shortcut.check(accel).ok) return shortcut.label(accel);
  } catch {}
  return shortcut.label('Shift+Command+V');
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function clipboardAdd(args) {
  if (!fs.existsSync(DATA_DIR)) {
    return { isError: true, text: `ClipStack does not seem to be installed (no data folder at ${DATA_DIR}).` };
  }
  const res = inbox.write(DATA_DIR, { text: args?.text, label: args?.label, source: SOURCE });
  if (!res.ok) return { isError: true, text: `Not added: ${res.reason}` };
  // The app picks the file up within a moment if it is running.
  for (let waited = 0; waited < PICKUP_WAIT_MS && fs.existsSync(res.file); waited += 100) await sleep(100);
  if (fs.existsSync(res.file)) {
    return { text: 'Queued. ClipStack does not seem to be running; the clip will appear in the history when it next starts.' };
  }
  return { text: `Added to ClipStack history. The user can paste it with ${hotkeyLabel()}.` };
}

// ---- JSON-RPC over stdio --------------------------------------------------

function send(msg) {
  process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n');
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;
  try {
    let result;
    switch (method) {
      case 'initialize':
        result = {
          protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-06-18',
          capabilities: { tools: {} },
          serverInfo: { name: 'clipstack', title: 'ClipStack', version },
          instructions: INSTRUCTIONS,
        };
        break;
      case 'ping':
        result = {};
        break;
      case 'tools/list':
        result = { tools: TOOLS };
        break;
      case 'tools/call': {
        if (params?.name !== 'clipboard_add') {
          if (isRequest) send({ id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } });
          return;
        }
        const out = await clipboardAdd(params.arguments || {});
        result = { content: [{ type: 'text', text: out.text }], isError: !!out.isError };
        break;
      }
      default:
        if (isRequest) send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
        return; // notifications need no answer
    }
    if (isRequest) send({ id, result });
  } catch (err) {
    if (isRequest) send({ id, error: { code: -32603, message: String(err?.message || err) } });
  }
}

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (!line) continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ id: null, error: { code: -32700, message: 'Parse error' } });
      continue;
    }
    handle(msg);
  }
});
process.stdin.on('end', () => process.exit(0));
