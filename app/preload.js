const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('studio', {
  catalog: () => ipcRenderer.invoke('catalog:get'),
  attach: (id, file, note) => ipcRenderer.invoke('asset:attach', id, webUtils.getPathForFile(file), note || ''),
  pick: (id) => ipcRenderer.invoke('asset:pick', id),
  detach: (id, name) => ipcRenderer.invoke('asset:detach', id, name),
  note: (id, text) => ipcRenderer.invoke('note:add', id, text),
  drop: (rid) => ipcRenderer.invoke('request:drop', rid),
  decide: (id, status, note) => ipcRenderer.invoke('proposal:decide', id, status, note || ''),
  hasPath: (file) => !!webUtils.getPathForFile(file),
  boards: () => ipcRenderer.invoke('boards:list'),
  board: (id) => ipcRenderer.invoke('board:get', id),
  newBoard: (name) => ipcRenderer.invoke('board:create', name),
  saveBoard: (id, b) => ipcRenderer.invoke('board:save', id, b),
  boardFile: (id, file) => ipcRenderer.invoke('board:file', id, webUtils.getPathForFile(file)),
  boardBytes: (id, name, bytes) => ipcRenderer.invoke('board:bytes', id, name, bytes),
  text: (file) => ipcRenderer.invoke('file:text', file),
  link: (url) => ipcRenderer.invoke('link:open', url),
  open: (file) => ipcRenderer.invoke('file:open', file),
  reveal: (file) => ipcRenderer.invoke('file:reveal', file),
  source: (repo, file) => ipcRenderer.invoke('source:open', repo, file),
  onChange: (fn) => ipcRenderer.on('catalog:changed', fn),
});
