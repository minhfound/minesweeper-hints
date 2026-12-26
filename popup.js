'use strict';

const DEFAULTS = {
  mshEnabled: true,
  mshShowSafe: true,
  mshShowMine: true,
  mshKeyToggle: 'Alt+Shift+S',
};

const toggleEl = document.getElementById('toggle');
const safeEl = document.getElementById('safeToggle');
const mineEl = document.getElementById('mineToggle');
const keyEl = document.getElementById('keybind');
const statusEl = document.getElementById('status');
const subEl = document.getElementById('sub');
const badgeEl = document.getElementById('badge');
const toggleLabelEl = document.getElementById('toggleLabel');

const settings = Object.assign({}, DEFAULTS);
let recording = false;
let pollTimer = null;

function hasStorage() {
  return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
}

function readStorage() {
  if (!hasStorage()) return Promise.resolve(Object.assign({}, settings));
  try {
    return chrome.storage.local.get(DEFAULTS);
  } catch (err) {
    return Promise.resolve(Object.assign({}, settings));
  }
}

function writeStorage(patch) {
  if (!hasStorage()) return Promise.resolve();
  try {
    return chrome.storage.local.set(patch);
  } catch (err) {
    return Promise.resolve();
  }
}

function syncSwitch(el, value) {
  el.classList.toggle('on', !!value);
  el.setAttribute('aria-checked', value ? 'true' : 'false');
}

function syncToggle(value) {
  syncSwitch(toggleEl, value);
  if (toggleLabelEl) toggleLabelEl.textContent = value ? 'Enabled' : 'Disabled';
}

function setBadge(text) {
  if (badgeEl) badgeEl.textContent = text;
}

function applySettings(next) {
  Object.assign(settings, next || {});
  syncToggle(settings.mshEnabled);
  syncSwitch(safeEl, settings.mshShowSafe);
  syncSwitch(mineEl, settings.mshShowMine);
  if (!recording) keyEl.textContent = settings.mshKeyToggle || DEFAULTS.mshKeyToggle;
}

function comboFromEvent(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');

  const code = e.code || '';
  let key = '';
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5);
  else if (/^F([1-9]|1[0-2])$/.test(code)) key = code;
  else if (code === 'Space') key = 'Space';
  else if (e.key && e.key.length === 1) key = e.key.toUpperCase();
  if (!key) return '';

  parts.push(key);
  return parts.join('+');
}

function comboIsUsable(combo) {
  if (!combo) return false;
  const parts = combo.split('+');
  const key = parts[parts.length - 1];
  if (/^F([1-9]|1[0-2])$/.test(key)) return true;
  return parts.length > 1;
}

function renderNoGame() {
  setBadge('Offline');
  statusEl.textContent = 'not on a minesweeper game';
  subEl.textContent = 'open minesweeper.online to start';
}

function renderState(state) {
  if (!state.enabled) {
    setBadge('Off');
    statusEl.textContent = 'hints off';
    subEl.textContent = 'turn hints on to show dots';
    return;
  }
  if (!state.board) {
    setBadge('Idle');
    statusEl.textContent = 'waiting for a board';
    subEl.textContent = 'open a game on minesweeper.online';
    return;
  }
  if (state.gameOver) {
    setBadge('Over');
    statusEl.textContent = 'board finished';
    subEl.textContent = 'start a new game to resume';
    return;
  }
  if (state.empty) {
    setBadge('Done');
    statusEl.textContent = 'board cleared';
    subEl.textContent = '';
    return;
  }

  const showSafe = state.showSafe !== false;
  const showMine = state.showMine !== false;
  const safeCount = state.safeCount || 0;
  const mineCount = state.mineCount || 0;

  if (!showSafe && !showMine) {
    setBadge('Hidden');
    statusEl.textContent = 'dots hidden';
    subEl.textContent = 'turn on show safe or show mine';
    return;
  }

  if (safeCount || mineCount) {
    setBadge('Live');
    const bits = [];
    if (showMine && mineCount) bits.push(mineCount + ' mine' + (mineCount === 1 ? '' : 's'));
    if (showSafe && safeCount) bits.push(safeCount + ' safe');
    statusEl.textContent = bits.length ? bits.join(' · ') : 'dots hidden for these moves';
    subEl.textContent = state.inconsistent ? 'flag mismatch — check your flags' : '';
    return;
  }

  setBadge('Live');
  statusEl.textContent = state.inconsistent ? 'flag mismatch' : 'nothing forced';
  subEl.textContent = state.inconsistent ? 'check your flags' : 'no safe cell or mine is forced yet';
}

async function refresh() {
  const stored = await readStorage();
  applySettings(stored);

  let tab = null;
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = tabs && tabs[0];
  } catch (err) {
    tab = null;
  }

  if (!tab || tab.id == null) {
    renderNoGame();
    return;
  }

  let state = null;
  try {
    state = await chrome.tabs.sendMessage(tab.id, { type: 'MSH_GET_STATE' });
  } catch (err) {
    state = null;
  }

  if (!state || !state.ok) {
    renderNoGame();
    return;
  }

  renderState(state);
}

toggleEl.addEventListener('click', async function () {
  const next = !settings.mshEnabled;
  settings.mshEnabled = next;
  syncToggle(next);
  await writeStorage({ mshEnabled: next });
  window.setTimeout(refresh, 120);
});

safeEl.addEventListener('click', async function () {
  const next = !settings.mshShowSafe;
  settings.mshShowSafe = next;
  syncSwitch(safeEl, next);
  await writeStorage({ mshShowSafe: next });
  window.setTimeout(refresh, 120);
});

mineEl.addEventListener('click', async function () {
  const next = !settings.mshShowMine;
  settings.mshShowMine = next;
  syncSwitch(mineEl, next);
  await writeStorage({ mshShowMine: next });
  window.setTimeout(refresh, 120);
});

function startRecording() {
  recording = true;
  keyEl.classList.add('recording');
  keyEl.classList.remove('invalid');
  keyEl.textContent = 'press keys…';
  keyEl.focus();
}

function stopRecording(commit, combo) {
  recording = false;
  keyEl.classList.remove('recording', 'invalid');
  if (commit && combo) {
    settings.mshKeyToggle = combo;
    keyEl.textContent = combo;
    writeStorage({ mshKeyToggle: combo });
  } else {
    keyEl.textContent = settings.mshKeyToggle || DEFAULTS.mshKeyToggle;
  }
}

keyEl.addEventListener('click', function (e) {
  e.stopPropagation();
  if (recording) {
    stopRecording(false);
    return;
  }
  startRecording();
});

window.addEventListener('keydown', function (e) {
  if (!recording) return;
  e.preventDefault();
  e.stopPropagation();

  if (e.key === 'Escape') {
    stopRecording(false);
    return;
  }

  const combo = comboFromEvent(e);
  if (!combo) return;

  if (!comboIsUsable(combo)) {
    keyEl.classList.add('invalid');
    keyEl.textContent = 'needs a modifier';
    window.setTimeout(function () {
      if (!recording) return;
      keyEl.classList.remove('invalid');
      keyEl.textContent = 'press keys…';
    }, 900);
    return;
  }

  stopRecording(true, combo);
}, true);

document.addEventListener('click', function () {
  if (recording) stopRecording(false);
});

if (hasStorage() && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener(function (changes, area) {
    if (area !== 'local') return;
    const patch = {};
    let touched = false;
    for (const key of Object.keys(DEFAULTS)) {
      if (changes[key]) {
        patch[key] = changes[key].newValue;
        touched = true;
      }
    }
    if (touched) applySettings(patch);
  });
}

refresh();
pollTimer = window.setInterval(refresh, 700);
window.addEventListener('unload', function () {
  if (pollTimer) clearInterval(pollTimer);
});
