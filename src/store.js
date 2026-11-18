'use strict';
// Clipboard history: an ordered list (newest first) kept in one JSON file,
// with images saved as PNG files next to it. No Electron dependencies, so it
// can be tested with plain Node.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_TEXT = 4 * 1024 * 1024; // characters; larger clips are not kept
const MAX_RICH = 1024 * 1024; // characters of HTML / RTF kept alongside the text
const PREVIEW_CHARS = 240;

const FILTERS = ['all', 'pinned', 'text', 'link', 'image', 'file'];

function sha(kind, data) {
  return crypto.createHash('sha256').update(kind).update('\0').update(data).digest('hex');
}

function tagOf(item) {
  if (item.kind !== 'text') return item.kind;
  const t = item.text.trim();
  if (/^https?:\/\/\S+$/i.test(t)) return 'link';
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t)) return 'color';
  return 'text';
}

function isValid(item) {
  if (!item || typeof item.id !== 'string' || typeof item.hash !== 'string') return false;
  if (item.kind === 'text') return typeof item.text === 'string';
  if (item.kind === 'file') return Array.isArray(item.files) && item.files.length > 0;
  if (item.kind === 'image') return typeof item.image === 'string';
  return false;
}

class Store {
  constructor(dir, opts = {}) {
    this.dir = dir;
    this.imagesDir = path.join(dir, 'images');
    this.file = path.join(dir, 'history.json');
    this.maxItems = opts.maxItems ?? 1000;
    this.maxImages = opts.maxImages ?? 150;
    this.onChange = opts.onChange || (() => {});
    this.items = [];
    this._hay = new WeakMap();
    this._timer = null;
    this._dirty = false;
    fs.mkdirSync(this.imagesDir, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(dir, 0o700);
      fs.chmodSync(this.imagesDir, 0o700);
    } catch {}
    this._load();
  }

  // ---- adding -------------------------------------------------------------

  addText({ text, html, rtf, app, label }) {
    if (typeof text !== 'string' || !text.trim() || text.length > MAX_TEXT) return null;
    const rich = {
      html: html && html.length <= MAX_RICH ? html : undefined,
      rtf: rtf && rtf.length <= MAX_RICH ? rtf : undefined,
    };
    return this._upsert(
      sha('text', text),
      () => ({ kind: 'text', text, ...rich, app, ...(label ? { label } : {}) }),
      (it) => {
        Object.assign(it, rich, app ? { app } : {});
        // A clip copied again by hand loses the label another program gave it.
        if (label) it.label = label;
        else delete it.label;
      }
    );
  }

  addFiles({ files, app }) {
    const list = (files || []).filter((f) => typeof f === 'string' && f);
    if (!list.length) return null;
    return this._upsert(
      sha('file', list.join('\n')),
      () => ({ kind: 'file', files: list, app }),
      (it) => Object.assign(it, app ? { app } : {})
    );
  }

  addImage({ png, thumb, width, height, app }) {
    if (!Buffer.isBuffer(png) || !png.length) return null;
    return this._upsert(
      sha('image', png),
      (id) => {
        const image = `${id}.png`;
        const thumbName = `${id}.thumb.png`;
        fs.writeFileSync(path.join(this.imagesDir, image), png, { mode: 0o600 });
        fs.writeFileSync(path.join(this.imagesDir, thumbName), thumb || png, { mode: 0o600 });
        return { kind: 'image', image, thumb: thumbName, width, height, bytes: png.length, app };
      },
      (it) => Object.assign(it, app ? { app } : {})
    );
  }

  _upsert(hash, make, update) {
    const now = Date.now();
    const i = this.items.findIndex((x) => x.hash === hash);
    let item;
    if (i >= 0) {
      item = this.items.splice(i, 1)[0];
      item.ts = now;
      item.count = (item.count || 1) + 1;
      update(item);
      this._hay.delete(item);
    } else {
      const id = crypto.randomBytes(8).toString('hex');
      item = { id, hash, ts: now, firstTs: now, count: 1, pinned: false, ...make(id) };
    }
    this.items.unshift(item);
    this._prune();
    this._changed();
    return item;
  }

  // ---- editing ------------------------------------------------------------

  get(id) {
    return this.items.find((x) => x.id === id) || null;
  }

  // Move an item to the top without counting it as a new copy.
  touch(id) {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return null;
    const item = this.items.splice(i, 1)[0];
    item.ts = Date.now();
    this.items.unshift(item);
    this._changed();
    return item;
  }

  togglePin(id) {
    const item = this.get(id);
    if (!item) return null;
    item.pinned = !item.pinned;
    this._prune();
    this._changed();
    return item;
  }

  remove(id) {
    const i = this.items.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this._deleteFiles(this.items.splice(i, 1)[0]);
    this._changed();
    return true;
  }

  clear({ keepPinned = true } = {}) {
    const keep = [];
    for (const item of this.items) {
      if (keepPinned && item.pinned) keep.push(item);
      else this._deleteFiles(item);
    }
    this.items = keep;
    this._changed();
  }

  // ---- reading ------------------------------------------------------------

  imagePath(item, which = 'image') {
    return path.join(this.imagesDir, path.basename(item[which] || ''));
  }

  list({ query = '', filter = 'all', limit = 500 } = {}) {
    if (!FILTERS.includes(filter)) filter = 'all';
    const terms = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    const out = [];
    let matched = 0;
    for (const item of this.items) {
      const tag = tagOf(item);
      if (filter === 'pinned' ? !item.pinned : filter === 'text' ? tag !== 'text' && tag !== 'color' : filter !== 'all' && tag !== filter) continue;
      if (terms.length) {
        const hay = this._haystack(item);
        if (!terms.every((t) => hay.includes(t))) continue;
      }
      matched++;
      if (out.length < limit) out.push(this._summary(item, tag, terms));
    }
    return { items: out, matched, total: this.items.length, terms };
  }

  _haystack(item) {
    let hay = this._hay.get(item);
    if (hay === undefined) {
      const body = item.kind === 'text' ? item.text : item.kind === 'file' ? item.files.join('\n') : 'image';
      hay = `${body}\n${item.app?.name || ''}\n${item.label || ''}`.toLowerCase();
      this._hay.set(item, hay);
    }
    return hay;
  }

  _summary(item, tag, terms) {
    const s = {
      id: item.id,
      kind: item.kind,
      tag,
      ts: item.ts,
      pinned: !!item.pinned,
      count: item.count || 1,
      app: item.app?.name || '',
      label: item.label || '',
    };
    if (item.kind === 'text') {
      s.preview = previewOf(item.text, terms.length ? this._haystack(item).indexOf(terms[0]) : -1);
      s.chars = item.text.length;
      s.rich = !!(item.html || item.rtf);
    } else if (item.kind === 'file') {
      const names = item.files.map((f) => path.basename(f));
      s.preview = names.length === 1 ? names[0] : `${names.length} files: ${names.slice(0, 4).join(', ')}${names.length > 4 ? '…' : ''}`;
      s.fileCount = names.length;
    } else {
      s.preview = `Image ${item.width || '?'} × ${item.height || '?'}`;
      s.thumb = this.imagePath(item, 'thumb');
      s.width = item.width;
      s.height = item.height;
    }
    return s;
  }

  // ---- housekeeping -------------------------------------------------------

  _prune() {
    const drop = new Set();
    let unpinned = 0;
    let images = 0;
    for (const item of this.items) {
      if (item.pinned) continue;
      unpinned++;
      if (item.kind === 'image') images++;
      if (unpinned > this.maxItems || (item.kind === 'image' && images > this.maxImages)) {
        drop.add(item);
        if (item.kind === 'image') images--;
        unpinned--;
      }
    }
    if (!drop.size) return;
    for (const item of drop) this._deleteFiles(item);
    this.items = this.items.filter((x) => !drop.has(x));
  }

  _deleteFiles(item) {
    if (item.kind !== 'image') return;
    for (const which of ['image', 'thumb']) {
      try {
        fs.unlinkSync(this.imagePath(item, which));
      } catch {}
    }
  }

  _load() {
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch {
      return; // first run
    }
    try {
      const data = JSON.parse(raw);
      this.items = (Array.isArray(data.items) ? data.items : []).filter(isValid);
    } catch {
      // Keep the unreadable file for inspection rather than overwriting it.
      try {
        fs.renameSync(this.file, `${this.file}.corrupt-${Date.now()}`);
      } catch {}
      this.items = [];
    }
  }

  _changed() {
    this._dirty = true;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush(), 300);
    this.onChange();
  }

  flush() {
    clearTimeout(this._timer);
    this._timer = null;
    if (!this._dirty) return;
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items: this.items }), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this._dirty = false;
  }
}

// One-line preview of a text clip. When a search term sits far into the text,
// the preview starts shortly before the match so the match is visible.
function previewOf(text, matchIndex) {
  let start = Math.max(0, text.search(/\S/));
  let lead = '';
  if (matchIndex > start + 120) {
    start = matchIndex - 40;
    lead = '…';
  }
  return lead + text.slice(start, start + PREVIEW_CHARS * 2).replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS);
}

module.exports = { Store, tagOf, FILTERS };
