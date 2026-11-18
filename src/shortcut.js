'use strict';
// Checking and displaying the keyboard shortcut that opens the panel.
// Shortcuts are written the way Electron expects them, e.g. "Command+Shift+V".

const MOD_ORDER = ['Control', 'Alt', 'Shift', 'Command'];
const MOD_SYMBOL = { Control: '⌃', Alt: '⌥', Shift: '⇧', Command: '⌘' };
const KEY_SYMBOL = { Tab: '⇥', Return: '↩', Backspace: '⌫', Delete: '⌦', Up: '↑', Down: '↓', Left: '←', Right: '→' };
const KEY = /^(?:[A-Z0-9]|F(?:[1-9]|1\d|2[0-4])|Tab|Space|Return|Backspace|Delete|Up|Down|Left|Right|[,./;'[\]\\\-=`])$/;
// Keys that are safe to combine with ⇧ alone, because ⇧ + them types nothing.
const NOT_TYPED = /^(?:F\d+|Tab|Space|Return|Backspace|Delete|Up|Down|Left|Right)$/;

function parse(accel) {
  const parts = String(accel || '').split('+');
  const key = parts.pop();
  if (!KEY.test(key)) return null;
  if (parts.some((m) => !MOD_ORDER.includes(m)) || new Set(parts).size !== parts.length) return null;
  return { mods: MOD_ORDER.filter((m) => parts.includes(m)), key };
}

function label(accel) {
  const p = parse(accel);
  if (!p) return String(accel || '');
  return p.mods.map((m) => MOD_SYMBOL[m]).join('') + (KEY_SYMBOL[p.key] || p.key);
}

// The same shortcut spelled out, e.g. "Shift + Tab".
function words(accel) {
  const p = parse(accel);
  if (!p) return String(accel || '');
  const names = { Control: 'Control', Alt: 'Option', Shift: 'Shift', Command: 'Command', Return: 'Return', Up: 'Up Arrow', Down: 'Down Arrow', Left: 'Left Arrow', Right: 'Right Arrow' };
  return [...p.mods, p.key].map((k) => names[k] || k).join(' + ');
}

// Returns { ok: true, accel, label, words, warning } or { ok: false, reason }.
function check(accel) {
  const p = parse(accel);
  if (!p) return { ok: false, reason: 'That key cannot be used in a shortcut.' };
  const isFunctionKey = /^F\d+$/.test(p.key);
  const strong = p.mods.some((m) => m !== 'Shift'); // has ⌘, ⌃ or ⌥
  if (!p.mods.length && !isFunctionKey) return { ok: false, reason: 'Hold ⌘, ⌃, ⌥ or ⇧ together with the key.' };
  if (!strong && !NOT_TYPED.test(p.key)) return { ok: false, reason: 'That combination is needed for typing. Add ⌘, ⌃ or ⌥.' };
  const normal = [...p.mods, p.key].join('+');
  return {
    ok: true,
    accel: normal,
    label: label(normal),
    words: words(normal),
    warning: strong ? null : `${words(normal)} will no longer do its usual job in other apps while ClipStack is running.`,
  };
}

module.exports = { parse, label, words, check };
