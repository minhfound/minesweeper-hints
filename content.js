/*
 * Minesweeper hint — content script for https://minesweeper.online/
 * Reads the board DOM, solves it with MshSolver (solver.js), and overlays dots:
 *   magenta = safe to open, orange = flag a mine.
 * Colors are deliberately outside the board's number palette (blue/green/red/
 * teal/black/gray) so they read at a glance on the gray cells.
 * Settings and live status live in the extension popup.
 */
(function () {
  'use strict';

  if (globalThis.__mshSolverLoaded) return;
  globalThis.__mshSolverLoaded = true;

  const HOST_ID = 'msh-solver-root';
  const DEFAULTS = {
    mshEnabled: true,
    mshShowSafe: true,
    mshShowMine: true,
    mshKeyToggle: 'Alt+Shift+S',
  };

  let enabled = true;
  let showSafe = true;
  let showMine = true;
  let keyToggle = DEFAULTS.mshKeyToggle;

  let host = null;
  let shadow = null;
  let overlayEl = null;

  let dots = [];
  let hintCells = [];
  let lastSig = null;
  let tickTimer = null;
  let rafPending = false;
  let observer = null;

  let boardPresent = false;
  let lastResult = null;

  function hasStorage() {
    return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  }

  function ensureUI() {
    if (host && host.isConnected) return true;
    const root = document.documentElement || document.body;
    if (!root) return false;

    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = 'all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483000;';

    shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = [
      '<style>',
      '.overlay { position: fixed; inset: 0; pointer-events: none; overflow: hidden; }',
      '.dot { position: absolute; border-radius: 50%; pointer-events: none; transform: translate(-50%, -50%); }',
      '.dot.safe { background: #e01bff; }',
      '.dot.mine { background: #ff7a00; }',
      '</style>',
      '<div class="overlay" id="overlay"></div>',
    ].join('\n');

    root.appendChild(host);
    overlayEl = shadow.getElementById('overlay');
    return true;
  }

  function hasCls(el, name) {
    return el.classList.contains('hdd_' + name) || el.classList.contains('hd_' + name);
  }

  function readType(el) {
    let type = -1;
    for (const cls of el.classList) {
      const m = /^hd{1,2}_type(\d+)$/.exec(cls);
      if (m) {
        type = parseInt(m[1], 10);
        break;
      }
    }
    return type;
  }

  function readBoard() {
    const nodes = document.querySelectorAll('#CellsBlock .cell');
    const list = nodes.length ? nodes : document.querySelectorAll('#AreaBlock .cell');
    if (!list.length) return null;
    const cells = [];
    for (const el of list) {
      let x = Number(el.dataset.x);
      let y = Number(el.dataset.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        const m = /^cell_(\d+)_(\d+)$/.exec(el.id || '');
        if (!m) continue;
        x = parseInt(m[1], 10);
        y = parseInt(m[2], 10);
      }
      const opened = hasCls(el, 'opened');
      const flagged = !opened && hasCls(el, 'flag');
      const type = readType(el);
      let number = null;
      if (opened && type >= 0 && type <= 8) number = type;
      if (opened && number === null) {
        const txt = (el.textContent || '').trim();
        if (/^[0-8]$/.test(txt)) number = parseInt(txt, 10);
      }
      cells.push({ el, x, y, opened, flagged, type, number });
    }
    if (!cells.length) return null;
    return { cells };
  }

  function signature(board) {
    let sig = '';
    for (const c of board.cells) {
      if (c.opened) sig += c.number === null ? 'M' : String(c.number);
      else if (c.flagged) sig += 'F';
      else sig += '.';
    }
    return sig;
  }

  function renderDots() {
    if (!overlayEl) return;
    overlayEl.textContent = '';
    dots = [];
    if (!enabled) return;
    for (const hint of hintCells) {
      if (hint.kind === 'safe' && !showSafe) continue;
      if (hint.kind === 'mine' && !showMine) continue;
      const dot = document.createElement('div');
      dot.className = 'dot ' + hint.kind;
      overlayEl.appendChild(dot);
      dots.push({ dot, cellEl: hint.el });
    }
    positionDots();
  }

  function positionDots() {
    if (!dots.length) return;
    for (const entry of dots) {
      const el = entry.cellEl;
      if (!el || !el.isConnected) {
        entry.dot.style.display = 'none';
        continue;
      }
      const r = el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) {
        entry.dot.style.display = 'none';
        continue;
      }
      const size = Math.max(7, Math.min(16, Math.min(r.width, r.height) * 0.42));
      entry.dot.style.display = 'block';
      entry.dot.style.width = size + 'px';
      entry.dot.style.height = size + 'px';
      entry.dot.style.left = (r.left + r.width / 2) + 'px';
      entry.dot.style.top = (r.top + r.height / 2) + 'px';
    }
  }

  function readAndSolve(force) {
    if (!ensureUI()) return;
    const board = readBoard();
    boardPresent = !!board;

    if (!board || !enabled) {
      lastSig = null;
      lastResult = null;
      if (hintCells.length) {
        hintCells = [];
        renderDots();
      }
      return;
    }

    const sig = signature(board);
    if (!force && sig === lastSig) {
      let stale = false;
      for (const h of hintCells) {
        if (!h.el || !h.el.isConnected) { stale = true; break; }
      }
      if (!stale) {
        positionDots();
        return;
      }
    }
    lastSig = sig;

    let res;
    try {
      res = globalThis.MshSolver.solve(board);
    } catch (err) {
      console.error('[minesweeper hint]', err);
      return;
    }
    lastResult = res;

    const elByKey = new Map();
    for (const c of board.cells) elByKey.set(c.x + ',' + c.y, c.el);
    hintCells = [];
    for (const hint of res.hints) {
      const el = elByKey.get(hint.x + ',' + hint.y);
      if (el) hintCells.push({ el, kind: hint.kind });
    }
    renderDots();
  }

  function persist(key, value) {
    if (!hasStorage()) return;
    try {
      const patch = {};
      patch[key] = value;
      chrome.storage.local.set(patch);
    } catch (err) { /* ignore */ }
  }

  function setEnabled(next) {
    const value = !!next;
    if (enabled === value) return;
    enabled = value;
    lastSig = null;
    if (!enabled) {
      hintCells = [];
      lastResult = null;
      renderDots();
    }
    readAndSolve(true);
    persist('mshEnabled', value);
  }

  function setShowSafe(next) {
    showSafe = !!next;
    renderDots();
    persist('mshShowSafe', showSafe);
  }

  function setShowMine(next) {
    showMine = !!next;
    renderDots();
    persist('mshShowMine', showMine);
  }

  function currentState() {
    const r = lastResult;
    return {
      ok: true,
      enabled: enabled,
      showSafe: showSafe,
      showMine: showMine,
      keyToggle: keyToggle,
      board: boardPresent,
      safeCount: r ? r.safeCount : 0,
      mineCount: r ? r.mineCount : 0,
      inconsistent: r ? r.inconsistent : false,
      gameOver: r ? r.gameOver : false,
      empty: r ? r.empty : false,
      fresh: r ? r.fresh : false,
    };
  }

  function scheduleTick(delay) {
    if (tickTimer) return;
    tickTimer = setTimeout(function () {
      tickTimer = null;
      readAndSolve(false);
    }, delay == null ? 70 : delay);
  }

  function onViewportChange() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(function () {
      rafPending = false;
      positionDots();
    });
  }

  function startWatching() {
    observer = new MutationObserver(function (muts) {
      for (const m of muts) {
        if (m.target === host || (host && host.contains(m.target))) continue;
        scheduleTick(60);
        return;
      }
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['class'],
    });
    window.setInterval(function () { readAndSolve(false); }, 400);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
  }

  // --- keybinding -------------------------------------------------------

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

  function onKeydown(e) {
    if (!keyToggle) return;
    if (comboFromEvent(e) !== keyToggle) return;
    const target = e.target;
    if (target && target.closest && target.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    e.stopPropagation();
    setEnabled(!enabled);
  }

  // --- boot -------------------------------------------------------------

  function start() {
    if (!document.documentElement) return false;
    if (!ensureUI()) return false;
    startWatching();
    scheduleTick(0);
    window.addEventListener('keydown', onKeydown, true);
    return true;
  }

  function applySettings(data) {
    if (!data) return;
    if (typeof data.mshEnabled === 'boolean') enabled = data.mshEnabled;
    if (typeof data.mshShowSafe === 'boolean') showSafe = data.mshShowSafe;
    if (typeof data.mshShowMine === 'boolean') showMine = data.mshShowMine;
    if (typeof data.mshKeyToggle === 'string' && data.mshKeyToggle) keyToggle = data.mshKeyToggle;
  }

  function init() {
    const ready = function () {
      if (!start()) {
        document.addEventListener('DOMContentLoaded', function () { start(); }, { once: true });
      }
    };

    if (hasStorage()) {
      try {
        chrome.storage.local.get(DEFAULTS, function (data) {
          applySettings(data);
          ready();
        });
        return;
      } catch (err) { /* fall through */ }
    }
    ready();
  }

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, area) {
      if (area !== 'local') return;
      let touched = false;
      let enabledChanged = false;

      if (changes.mshEnabled) {
        const next = changes.mshEnabled.newValue !== false;
        if (next !== enabled) { enabled = next; enabledChanged = true; }
      }
      if (changes.mshShowSafe) {
        const next = changes.mshShowSafe.newValue !== false;
        if (next !== showSafe) { showSafe = next; touched = true; }
      }
      if (changes.mshShowMine) {
        const next = changes.mshShowMine.newValue !== false;
        if (next !== showMine) { showMine = next; touched = true; }
      }
      if (changes.mshKeyToggle && typeof changes.mshKeyToggle.newValue === 'string') {
        keyToggle = changes.mshKeyToggle.newValue;
      }

      if (enabledChanged) {
        lastSig = null;
        if (!enabled) {
          hintCells = [];
          lastResult = null;
        }
        readAndSolve(true);
      } else if (touched) {
        renderDots();
      }
    });
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (!msg) return;
      if (msg.type === 'MSH_GET_STATE') {
        sendResponse(currentState());
      } else if (msg.type === 'MSH_SET_ENABLED') {
        setEnabled(!!msg.enabled);
        sendResponse(currentState());
      } else if (msg.type === 'MSH_TOGGLE') {
        setEnabled(!enabled);
        sendResponse(currentState());
      } else if (msg.type === 'MSH_SET_SHOW_SAFE') {
        setShowSafe(!!msg.value);
        sendResponse(currentState());
      } else if (msg.type === 'MSH_SET_SHOW_MINE') {
        setShowMine(!!msg.value);
        sendResponse(currentState());
      } else if (msg.type === 'MSH_SET_KEY') {
        if (typeof msg.key === 'string' && msg.key) {
          keyToggle = msg.key;
          persist('mshKeyToggle', keyToggle);
        }
        sendResponse(currentState());
      }
    });
  }

  init();
})();
