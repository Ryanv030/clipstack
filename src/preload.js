'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('clip', {
  list: (query, filter) => ipcRenderer.invoke('clip:list', query, filter),
  get: (id) => ipcRenderer.invoke('clip:get', id),
  use: (id, opts) => ipcRenderer.invoke('clip:use', id, opts),
  pin: (id) => ipcRenderer.invoke('clip:pin', id),
  remove: (id) => ipcRenderer.invoke('clip:remove', id),
  hide: () => ipcRenderer.invoke('clip:hide'),
  status: () => ipcRenderer.invoke('clip:status'),
  openAccessibility: () => ipcRenderer.invoke('clip:openAccessibility'),
  settings: () => ipcRenderer.invoke('clip:settings'),
  set: (key, value) => ipcRenderer.invoke('clip:set', key, value),
  recordShortcut: () => ipcRenderer.invoke('clip:recordShortcut'),
  clear: () => ipcRenderer.invoke('clip:clear'),
  quit: () => ipcRenderer.invoke('clip:quit'),
  openDataFolder: () => ipcRenderer.invoke('clip:openDataFolder'),
  setHotkey: (accel) => ipcRenderer.invoke('clip:setHotkey', accel),
  cancelHotkey: () => ipcRenderer.invoke('clip:cancelHotkey'),
  onRecordShortcut: (cb) => ipcRenderer.on('record-shortcut', (_e, current) => cb(current)),
  onShown: (cb) => ipcRenderer.on('shown', () => cb()),
  onChanged: (cb) => ipcRenderer.on('changed', () => cb()),
});
