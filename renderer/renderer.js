'use strict';
// The panel. Clip contents are untrusted text: they only ever reach the page
// through textContent, never as HTML.

const api = window.clip;
const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
};

const FILTERS = [
  ['all', 'All'],
  ['pinned', 'Pinned'],
  ['text', 'Text'],
  ['link', 'Links'],
  ['image', 'Images'],
  ['file', 'Files'],
];

// Fixed markup written here, not clip content.
const ICONS = {
  text: '<svg viewBox="0 0 16 16"><path d="M3 4h10M3 8h10M3 12h6"/></svg>',
  link: '<svg viewBox="0 0 16 16"><path d="M6.5 9.5a3 3 0 0 0 4.2 0l2-2a3 3 0 0 0-4.2-4.2l-.8.8"/><path d="M9.5 6.5a3 3 0 0 0-4.2 0l-2 2a3 3 0 0 0 4.2 4.2l.8-.8"/></svg>',
  file: '<svg viewBox="0 0 16 16"><path d="M4 2h5l3 3v9H4z"/><path d="M9 2v3h3"/></svg>',
  image: '<svg viewBox="0 0 16 16"><rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2.5 11l3.5-3.5 3 3 2-2 2.5 2.5"/></svg>',
  pin: '<svg viewBox="0 0 16 16"><path d="M10 2l4 4-2.5 1-2 2 .5 3.5L6.5 9 3 12.5 6.5 9 3.5 5.5 7 6l2-2z"/></svg>',
  trash: '<svg viewBox="0 0 16 16"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 8.5h6l.5-8.5"/></svg>',
};

const state = { items: [], sel: 0, query: '', filter: 'all', terms: [], total: 0, matched: 0, status: null, recording: null };
let listSeq = 0;
let detailSeq = 0;
let lastMouse = '';

const q = $('#q');
const list = $('#list');

// ---- data -----------------------------------------------------------------

async function refresh({ keep = false } = {}) {
  const seq = ++listSeq;
  const prevId = keep ? state.items[state.sel]?.id : null;
  const prevSel = state.sel;
  const res = await api.list(state.query, state.filter);
  if (seq !== listSeq) return; // a newer search has started
  state.items = res.items;
  state.terms = res.terms;
  state.total = res.total;
  state.matched = res.matched;
  let sel = 0;
  if (keep) {
    const i = state.items.findIndex((x) => x.id === prevId);
    sel = i >= 0 ? i : Math.min(prevSel, state.items.length - 1);
  }
  state.sel = Math.max(0, sel);
  renderList();
  renderPreview();
  renderCount();
}

async function refreshStatus() {
  state.status = await api.status();
  renderHints();
}

// ---- list -----------------------------------------------------------------

function renderList() {
  list.replaceChildren();
  const empty = $('#empty');
  if (!state.items.length) {
    empty.hidden = false;
    $('#preview').hidden = true;
    list.hidden = true;
    if (state.query) empty.textContent = `No clips match “${state.query}”.`;
    else if (state.filter !== 'all') empty.textContent = 'Nothing of this type yet.';
    else if (state.status?.paused) empty.textContent = 'Recording is paused. Turn it back on from the menu bar icon.';
    else empty.textContent = 'Nothing copied yet. Copy something in any app and it shows up here.';
    return;
  }
  empty.hidden = true;
  $('#preview').hidden = false;
  list.hidden = false;

  const frag = document.createDocumentFragment();
  state.items.forEach((item, i) => {
    const row = el('li', 'row');
    row.dataset.i = i;
    row.setAttribute('role', 'option');

    if (item.kind === 'image') {
      row.classList.add('tall');
      const img = el('img', 'thumb');
      img.src = item.thumb;
      img.alt = '';
      row.append(img);
    } else if (item.tag === 'color') {
      const sw = el('span', 'swatch');
      sw.style.background = item.preview.trim();
      row.append(sw);
    } else {
      const ico = el('span', 'ico');
      ico.innerHTML = ICONS[item.tag] || ICONS.text;
      row.append(ico);
    }

    const txt = el('span', item.kind === 'image' ? 'txt dim' : 'txt');
    highlight(txt, item.preview, item.kind === 'image' ? [] : state.terms);
    row.append(txt);

    const meta = el('span', 'meta');
    if (item.pinned) {
      const pin = el('span');
      pin.innerHTML = ICONS.pin.replace('<svg', '<svg class="pin"');
      meta.append(pin.firstChild);
    }
    if (item.label) meta.append(el('span', 'label', item.label));
    meta.append(el('span', '', ago(item.ts)));
    if (i < 9) meta.append(el('span', 'key', `⌘${i + 1}`));
    row.append(meta);

    const acts = el('span', 'acts');
    const pinBtn = el('button', item.pinned ? 'on' : '');
    pinBtn.title = item.pinned ? 'Unpin (⌘P)' : 'Pin so it is never cleared (⌘P)';
    pinBtn.dataset.act = 'pin';
    pinBtn.innerHTML = ICONS.pin;
    const delBtn = el('button');
    delBtn.title = 'Delete (⌘D)';
    delBtn.dataset.act = 'remove';
    delBtn.innerHTML = ICONS.trash;
    acts.append(pinBtn, delBtn);
    row.append(acts);

    frag.append(row);
  });
  list.append(frag);
  markSelected(true);
}

function markSelected(scroll) {
  list.querySelector('.row.sel')?.classList.remove('sel');
  const row = list.children[state.sel];
  if (!row) return;
  row.classList.add('sel');
  if (scroll) row.scrollIntoView({ block: 'nearest' });
}

function select(i, { scroll = true } = {}) {
  if (!state.items.length) return;
  const next = Math.max(0, Math.min(state.items.length - 1, i));
  if (next === state.sel) return;
  state.sel = next;
  markSelected(scroll);
  renderPreview();
}

function highlight(node, text, terms) {
  if (!terms.length) {
    node.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  let pos = 0;
  while (pos < text.length) {
    let at = -1;
    let len = 0;
    for (const t of terms) {
      const i = lower.indexOf(t, pos);
      if (i >= 0 && (at < 0 || i < at)) {
        at = i;
        len = t.length;
      }
    }
    if (at < 0) break;
    if (at > pos) node.append(text.slice(pos, at));
    node.append(el('mark', '', text.slice(at, at + len)));
    pos = at + len;
  }
  if (pos < text.length) node.append(text.slice(pos));
}

function renderCount() {
  const n = (x) => x.toLocaleString();
  const filtered = state.query || state.filter !== 'all';
  $('#count').textContent = filtered ? `${n(state.matched)} of ${n(state.total)}` : state.total ? `${n(state.total)} clip${state.total === 1 ? '' : 's'}` : '';
}

// ---- preview --------------------------------------------------------------

async function renderPreview() {
  const item = state.items[state.sel];
  const body = $('#pv-body');
  const meta = $('#pv-meta');
  if (!item) return;
  const seq = ++detailSeq;
  const d = await api.get(item.id);
  if (seq !== detailSeq) return;
  body.className = '';
  body.replaceChildren();
  body.scrollTop = 0;
  if (!d) {
    meta.textContent = '';
    return;
  }

  const facts = [];
  if (d.kind === 'text') {
    if (item.tag === 'color') {
      const sw = el('div', 'big-swatch');
      sw.style.background = d.text.trim();
      body.append(sw);
    }
    const pre = el('pre');
    highlight(pre, d.text, d.text.length < 20000 ? state.terms : []);
    body.append(pre);
    if (d.truncated) body.append(el('div', 'note', `Showing the first ${d.text.length.toLocaleString()} characters. Pasting uses the whole clip.`));
    facts.push(`${d.chars.toLocaleString()} character${d.chars === 1 ? '' : 's'}`);
    if (d.lines > 1) facts.push(`${d.lines.toLocaleString()} lines`);
    if (d.rich) facts.push('keeps formatting');
  } else if (d.kind === 'image') {
    body.className = 'image';
    const img = el('img');
    img.src = d.src;
    img.alt = 'Copied image';
    body.append(img);
    facts.push(`${d.width} × ${d.height}`);
    if (d.bytes) facts.push(size(d.bytes));
  } else {
    const ul = el('ul', 'files');
    for (const f of d.files) {
      const li = el('li');
      const cut = f.path.lastIndexOf('/');
      li.append(el('div', 'name', f.path.slice(cut + 1)), el('div', 'dir', f.path.slice(0, cut) || '/'));
      if (!f.exists) li.append(el('div', 'gone', 'No longer at this location'));
      ul.append(li);
    }
    body.append(ul);
    facts.push(`${d.files.length} file${d.files.length === 1 ? '' : 's'}`);
  }

  const when = new Date(d.ts);
  const sameDay = when.toDateString() === new Date().toDateString();
  const time = when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const stamp = sameDay ? `Today ${time}` : `${when.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${time}`;
  const parts = [d.app ? `From ${d.app}` : null, d.label || null, stamp, ...facts, d.count > 1 ? `copied ${d.count}×` : null, d.pinned ? 'pinned' : null];
  meta.textContent = parts.filter(Boolean).join('  ·  ');
}

// ---- chrome ---------------------------------------------------------------

function renderFilters() {
  const nav = $('#filters');
  nav.replaceChildren();
  for (const [id, label] of FILTERS) {
    const b = el('button', id === state.filter ? 'on' : '', label);
    b.dataset.filter = id;
    b.tabIndex = -1;
    nav.append(b);
  }
}

function renderHints() {
  const box = $('#hints');
  box.replaceChildren();
  const s = state.status || {};
  const pastes = s.autoPaste && s.canAutoPaste;
  const hint = (keys, label) => {
    const span = el('span');
    span.append(el('kbd', '', keys), label);
    return span;
  };
  box.append(hint('↵', pastes ? 'Paste' : 'Copy'), hint('⇧↵', pastes ? 'Paste as plain text' : 'Copy as plain text'));
  if (pastes) box.append(hint('⌥↵', 'Copy only'));
  box.append(hint('⌘P', 'Pin'), hint('⌘D', 'Delete'), hint('⇥', 'Filter'));
  box.append(el('span', 'spacer'));
  if (s.paused) {
    box.append(el('span', '', 'Recording is paused'));
  } else if (s.autoPaste && !s.canAutoPaste) {
    const b = el('button', '', 'Turn on automatic paste…');
    b.title = 'Clips are copied; press ⌘V to paste. To have them pasted for you, allow ClipStack under Privacy & Security → Accessibility.';
    b.tabIndex = -1;
    b.addEventListener('click', () => api.openAccessibility());
    box.append(b);
  }
}

function ago(ts) {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 45) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  const d = new Date(ts);
  if (s < 6 * 86400) return d.toLocaleDateString([], { weekday: 'short' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function size(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// ---- actions --------------------------------------------------------------

function use(i, opts) {
  const item = state.items[i];
  if (item) api.use(item.id, opts);
}

async function act(name, i = state.sel) {
  const item = state.items[i];
  if (!item) return;
  await api[name](item.id);
  // The list refreshes through the "changed" message from the main process.
}

function setFilter(id) {
  state.filter = id;
  renderFilters();
  refresh();
}

function cycleFilter(step) {
  const i = FILTERS.findIndex(([id]) => id === state.filter);
  setFilter(FILTERS[(i + step + FILTERS.length) % FILTERS.length][0]);
}

// ---- settings -------------------------------------------------------------

let settingsOpen = false;

function openSettings() {
  if (state.recording) return;
  settingsOpen = true;
  $('#settings').hidden = false;
  q.disabled = true;
  return renderSettings();
}

function closeSettings() {
  if (!settingsOpen) return;
  settingsOpen = false;
  $('#settings').hidden = true;
  q.disabled = false;
  q.focus();
  refreshStatus();
  refresh({ keep: true });
}

async function renderSettings({ confirmClear = false, focus = null } = {}) {
  const s = await api.settings();
  if (!settingsOpen) return;
  const rows = $('#settings-rows');
  rows.replaceChildren();

  const button = (label, onClick, cls = '') => {
    const b = el('button', `btn ${cls}`.trim(), label);
    b.addEventListener('click', onClick);
    return b;
  };
  const toggle = (name, on, key) => {
    const b = el('button', on ? 'switch on' : 'switch');
    b.setAttribute('role', 'switch');
    b.setAttribute('aria-checked', String(on));
    b.setAttribute('aria-label', name);
    b.dataset.key = key;
    b.addEventListener('click', async () => {
      await api.set(key, !on);
      renderSettings({ focus: key });
    });
    return b;
  };
  const row = (title, detail, controls, warn = false) => {
    const r = el('div', 'set-row');
    const text = el('div', 'set-text');
    text.append(el('div', 'set-title', title));
    if (detail) text.append(el('div', warn ? 'set-detail warn' : 'set-detail', detail));
    const box = el('div', 'set-controls');
    box.append(...controls);
    r.append(text, box);
    rows.append(r);
  };

  row('Shortcut that opens ClipStack', `${s.hotkeyWords}  (${s.hotkey})`, [button('Change…', () => api.recordShortcut())]);

  const needsPermission = s.autoPaste && !s.canAutoPaste;
  row(
    'Paste into the app automatically',
    needsPermission ? 'Not working yet: macOS has to allow ClipStack under Accessibility. Until then, choosing a clip only copies it.' : 'Choosing a clip pastes it where you were typing. When off, it is only copied.',
    [...(needsPermission ? [button('Open System Settings…', () => api.openAccessibility())] : []), toggle('Paste into the app automatically', s.autoPaste, 'autoPaste')],
    needsPermission
  );
  row('Pause recording', s.paused ? 'Paused: nothing you copy is being saved.' : 'Turn on to stop saving what you copy.', [toggle('Pause recording', s.paused, 'paused')], s.paused);
  if (s.canOpenAtLogin) row('Open at login', 'Start ClipStack when you log in to this Mac.', [toggle('Open at login', s.openAtLogin, 'openAtLogin')]);

  const unpinned = s.total - s.pinned;
  if (confirmClear) {
    row(`Delete ${unpinned.toLocaleString()} clip${unpinned === 1 ? '' : 's'}?`, 'This cannot be undone.', [
      button('Delete', async () => {
        await api.clear();
        renderSettings();
      }, 'danger'),
      button('Cancel', () => renderSettings()),
    ], true);
  } else {
    row('Clear history', `${s.total.toLocaleString()} clip${s.total === 1 ? '' : 's'} saved${s.pinned ? `, ${s.pinned} pinned. Pinned clips are kept.` : '.'}`, [
      button('Clear…', () => renderSettings({ confirmClear: true }), unpinned ? '' : 'plain'),
    ]);
  }
  row('Quit ClipStack', 'Stops recording until you open it again.', [button('Quit', () => api.quit())]);

  const foot = $('#settings-foot');
  foot.replaceChildren(el('span', '', `ClipStack ${s.version}. Your history stays on this Mac.`), button('Show data folder', () => api.openDataFolder(), 'plain'));
  if (focus) rows.querySelector(`[data-key="${focus}"]`)?.focus();
}

$('#gear').addEventListener('click', () => (settingsOpen ? closeSettings() : openSettings()));
$('#settings-done').addEventListener('click', closeSettings);

// ---- recording a new shortcut ---------------------------------------------

const MOD_SYMBOLS = [
  ['ctrlKey', '⌃', 'Control'],
  ['altKey', '⌥', 'Alt'],
  ['shiftKey', '⇧', 'Shift'],
  ['metaKey', '⌘', 'Command'],
];
const KEY_NAMES = {
  Tab: 'Tab', Space: 'Space', Enter: 'Return', Backspace: 'Backspace', Delete: 'Delete',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Comma: ',', Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']',
  Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`',
};

function startRecording(current) {
  state.recording = { current, done: false };
  $('#recorder').hidden = false;
  q.disabled = true;
  showRecording(current, `Now: ${current}. Hold the keys together, for example ⌥ Space or ⇧ Tab.`, false);
  $('#rec-foot').textContent = 'esc to keep the current shortcut';
}

function stopRecording() {
  if (!state.recording) return;
  if (!state.recording.done) api.cancelHotkey();
  state.recording = null;
  $('#recorder').hidden = true;
  q.disabled = false;
  q.focus();
  refreshStatus();
}

function showRecording(keys, message, bad, done) {
  const box = $('#rec-keys');
  box.textContent = keys;
  box.classList.toggle('done', !!done);
  const msg = $('#rec-msg');
  msg.textContent = message;
  msg.classList.toggle('bad', !!bad);
}

async function recordKey(e) {
  e.preventDefault();
  e.stopPropagation();
  const rec = state.recording;
  const held = MOD_SYMBOLS.filter(([prop]) => e[prop]);
  const plain = held.length === 0;
  if (plain && e.key === 'Escape') return stopRecording();
  if (rec.done) {
    if (plain && e.key === 'Enter') stopRecording();
    return;
  }
  if (['Shift', 'Meta', 'Control', 'Alt', 'CapsLock'].includes(e.key)) {
    return showRecording(`${held.map(([, sym]) => sym).join('')}…`, 'Keep holding, and press one more key.', false);
  }
  let key = KEY_NAMES[e.code];
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
  if (!key) return showRecording('?', 'That key cannot be used in a shortcut. Try another.', true);
  const res = await api.setHotkey([...held.map(([, , name]) => name), key].join('+'));
  if (state.recording !== rec) return;
  if (!res.ok) return showRecording(rec.current, res.reason, true);
  rec.done = true;
  showRecording(res.label, `ClipStack now opens with ${res.words}.${res.warning ? ` ${res.warning}` : ''}`, false, true);
  $('#rec-foot').textContent = 'esc or ↵ to finish';
}

window.addEventListener('keyup', (e) => {
  const rec = state.recording;
  if (!rec || rec.done) return;
  if (!MOD_SYMBOLS.some(([prop]) => e[prop]) && $('#rec-keys').textContent.endsWith('…')) showRecording(rec.current, `Now: ${rec.current}. Hold the keys together, for example ⌥ Space or ⇧ Tab.`, false);
});

window.addEventListener('keydown', (e) => {
  if (state.recording) return recordKey(e);
  const cmd = e.metaKey && !e.ctrlKey && !e.altKey;
  if (cmd && e.key === ',') {
    e.preventDefault();
    return settingsOpen ? closeSettings() : openSettings();
  }
  if (settingsOpen) {
    // Tab, Space and Return work the controls; only esc is handled here.
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSettings();
    }
    return;
  }
  if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
    e.preventDefault();
    select(cmd ? state.items.length - 1 : state.sel + 1);
  } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
    e.preventDefault();
    select(cmd ? 0 : state.sel - 1);
  } else if (e.key === 'PageDown') {
    e.preventDefault();
    select(state.sel + 8);
  } else if (e.key === 'PageUp') {
    e.preventDefault();
    select(state.sel - 8);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    use(state.sel, { plain: e.shiftKey, copyOnly: e.altKey });
  } else if (cmd && /^[1-9]$/.test(e.key)) {
    e.preventDefault();
    use(Number(e.key) - 1, { plain: e.shiftKey });
  } else if (cmd && e.key === 'p') {
    e.preventDefault();
    act('pin');
  } else if (cmd && e.key === 'd') {
    e.preventDefault();
    act('remove');
  } else if (e.key === 'Tab') {
    e.preventDefault();
    cycleFilter(e.shiftKey ? -1 : 1);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    if (q.value) {
      q.value = '';
      state.query = '';
      refresh();
    } else {
      api.hide();
    }
  }
});

q.addEventListener('input', () => {
  state.query = q.value;
  refresh();
});

// Typing always goes to the search box, unless text in the preview is being selected.
window.addEventListener('mouseup', () => {
  if (!String(window.getSelection())) q.focus();
});

list.addEventListener('mousemove', (e) => {
  // Ignore the "moves" a list makes under a still pointer while it scrolls.
  const here = `${e.screenX},${e.screenY}`;
  if (here === lastMouse) return;
  lastMouse = here;
  const row = e.target.closest('.row');
  if (row) select(Number(row.dataset.i), { scroll: false });
});

list.addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const i = Number(row.dataset.i);
  const btn = e.target.closest('button[data-act]');
  if (btn) act(btn.dataset.act, i);
  else use(i, { plain: e.shiftKey, copyOnly: e.altKey });
});

$('#filters').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-filter]');
  if (b) setFilter(b.dataset.filter);
});

api.onRecordShortcut((current) => startRecording(current));

api.onShown(() => {
  if (state.recording) stopRecording();
  if (settingsOpen) closeSettings();
  q.value = '';
  state.query = '';
  state.filter = 'all';
  renderFilters();
  refreshStatus();
  refresh().then(() => (list.scrollTop = 0));
  q.focus();
});

api.onChanged(() => {
  if (settingsOpen) renderSettings();
  else refresh({ keep: true });
});

renderFilters();
refreshStatus();
refresh();
q.focus();
