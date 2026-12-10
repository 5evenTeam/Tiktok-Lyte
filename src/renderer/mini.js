'use strict';

const api = window.miniApi;
const buttons = {
  compact: document.getElementById('compact'),
  pin: document.getElementById('pin'),
  restore: document.getElementById('restore'),
  close: document.getElementById('close'),
};

let info = { pinned: true, compact: true };

function apply() {
  buttons.pin.classList.toggle('on', Boolean(info.pinned));
  buttons.pin.title = info.pinned ? 'Always on top: on' : 'Always on top: off';
  buttons.compact.classList.toggle('on', Boolean(info.compact));
  buttons.compact.title = info.compact ? 'Compact site chrome: on' : 'Compact site chrome: off';
}

buttons.pin.addEventListener('click', async () => {
  info.pinned = await api.togglePin();
  apply();
});

buttons.compact.addEventListener('click', async () => {
  info.compact = await api.toggleCompact();
  apply();
});

buttons.restore.addEventListener('click', () => api.restore());
buttons.close.addEventListener('click', () => api.close());

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') api.close();
});

document.querySelector('.mini-bar').addEventListener('dblclick', () => api.restore());

api.info().then((next) => {
  if (!next) return;
  info = { ...info, ...next };
  apply();
});
