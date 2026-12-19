/*
 * Minesweeper constraint solver (pure, DOM-free).
 * Loaded before content.js in the content-script world; also exports for Node tests.
 *
 * Input board: { cells: [{ x, y, opened, flagged, type, number }] }
 *   - opened:  cell is revealed
 *   - flagged: cell carries a flag
 *   - type:    revealed cell type (0..8 numbers, >8 revealed mine)
 *   - number:  mine count shown on an opened cell (0..8) or null
 *
 * Output: { hints, safeCount, mineCount, guessCount, bestP, ... }
 *   hints: [{ x, y, kind: 'safe' | 'mine' | 'guess', p? }]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MshSolver = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SOL_CAP = 120000;
  const STEP_CAP = 4000000;
  const COMPONENT_CELL_CAP = 60;

  function enumerateComponent(keys, cons) {
    const n = keys.length;
    const idx = new Map();
    for (let i = 0; i < n; i++) idx.set(keys[i], i);

    const seen = new Map();
    const cIdx = [];
    const rem = [];
    for (const con of cons) {
      const list = [];
      for (const cell of con.unknown) list.push(idx.get(cell.key));
      list.sort((a, b) => a - b);
      const sig = list.join(',');
      if (seen.has(sig)) {
        if (seen.get(sig) !== con.rem) return null;
        continue;
      }
      seen.set(sig, con.rem);
      if (con.rem < 0 || con.rem > list.length) return null;
      cIdx.push(list);
      rem.push(con.rem);
    }
    const m = cIdx.length;
    if (!m) return null;

    const cellCons = [];
    for (let i = 0; i < n; i++) cellCons.push([]);
    for (let ci = 0; ci < m; ci++) {
      for (const i of cIdx[ci]) cellCons[i].push(ci);
    }

    const assign = new Uint8Array(n);
    const consMines = new Int32Array(m);
    const consUn = new Int32Array(m);
    for (let ci = 0; ci < m; ci++) consUn[ci] = cIdx[ci].length;

    let solutions = 0;
    let steps = 0;
    let aborted = false;
    const mineCounts = new Int32Array(n);

    function dfs() {
      steps++;
      if (steps > STEP_CAP) { aborted = true; return; }

      let bestCi = -1, bestUn = Infinity, bestSlack = Infinity;
      for (let ci = 0; ci < m; ci++) {
        const un = consUn[ci];
        if (un === 0) continue;
        const need = rem[ci] - consMines[ci];
        const slack = need < un - need ? need : un - need;
        if (un < bestUn || (un === bestUn && slack < bestSlack)) {
          bestUn = un;
          bestSlack = slack;
          bestCi = ci;
        }
      }

      if (bestCi < 0) {
        solutions++;
        if (solutions > SOL_CAP) { aborted = true; return; }
        for (let i = 0; i < n; i++) if (assign[i] === 1) mineCounts[i]++;
        return;
      }

      let v = -1, bestDeg = -1;
      for (const i of cIdx[bestCi]) {
        if (assign[i] !== 0) continue;
        const d = cellCons[i].length;
        if (d > bestDeg) { bestDeg = d; v = i; }
      }
      if (v < 0) return;

      for (let val = 1; val <= 2; val++) {
        assign[v] = val;
        const list = cellCons[v];
        let updated = 0;
        let ok = true;
        for (; updated < list.length; updated++) {
          const ci = list[updated];
          consUn[ci]--;
          if (val === 1) consMines[ci]++;
          const mines = consMines[ci];
          const un = consUn[ci];
          const need = rem[ci];
          if (mines > need || mines + un < need) {
            updated++;
            ok = false;
            break;
          }
        }
        if (ok) dfs();
        for (let t = 0; t < updated; t++) {
          const ci = list[t];
          consUn[ci]++;
          if (val === 1) consMines[ci]--;
        }
        assign[v] = 0;
        if (aborted) return;
      }
    }

    dfs();
    if (aborted || solutions === 0) return null;
    return { solutions, mineCounts };
  }

  function enumerateAll(cons) {
    const out = { forcedMines: [], forcedSafes: [], probs: new Map(), complete: true };
    if (!cons || !cons.length) return out;

    const parent = new Map();
    function find(k) {
      let r = k;
      while (parent.get(r) !== r) r = parent.get(r);
      while (parent.get(k) !== r) {
        const next = parent.get(k);
        parent.set(k, r);
        k = next;
      }
      return r;
    }
    function union(a, b) {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent.set(ra, rb);
    }

    for (const con of cons) {
      const first = con.unknown[0].key;
      if (!parent.has(first)) parent.set(first, first);
      for (const cell of con.unknown) {
        if (!parent.has(cell.key)) parent.set(cell.key, cell.key);
        union(first, cell.key);
      }
    }

    const comps = new Map();
    for (const con of cons) {
      const rootKey = find(con.unknown[0].key);
      let comp = comps.get(rootKey);
      if (!comp) {
        comp = { keys: new Set(), cons: [] };
        comps.set(rootKey, comp);
      }
      for (const cell of con.unknown) comp.keys.add(cell.key);
      comp.cons.push(con);
    }

    for (const comp of comps.values()) {
      const keys = Array.from(comp.keys);
      if (keys.length > COMPONENT_CELL_CAP) { out.complete = false; continue; }
      const res = enumerateComponent(keys, comp.cons);
      if (!res) { out.complete = false; continue; }
      const total = res.solutions;
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const p = res.mineCounts[i] / total;
        out.probs.set(k, p);
        if (p >= 1) out.forcedMines.push(k);
        else if (p <= 0) out.forcedSafes.push(k);
      }
    }
    return out;
  }

  function solve(board) {
    const cells = board.cells;
    const result = {
      hints: [],
      safeCount: 0,
      mineCount: 0,
      gameOver: false,
      inconsistent: false,
      empty: false,
      fresh: false,
    };

    const byKey = new Map();
    let openedCount = 0;
    let closedCount = 0;
    let unflaggedClosed = 0;
    for (const c of cells) {
      c.key = c.x + ',' + c.y;
      byKey.set(c.key, c);
      if (c.opened) openedCount++;
      else {
        closedCount++;
        if (!c.flagged) unflaggedClosed++;
      }
    }

    for (const c of cells) {
      const nbrs = [];
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (!dx && !dy) continue;
          const n = byKey.get((c.x + dx) + ',' + (c.y + dy));
          if (n) nbrs.push(n);
        }
      }
      c.nbrs = nbrs;
    }

    for (const c of cells) {
      if (c.opened && c.type > 8) {
        result.gameOver = true;
        return result;
      }
    }
    if (closedCount === 0 || unflaggedClosed === 0) {
      result.empty = true;
      return result;
    }
    result.fresh = openedCount === 0;

    // flags holds real flags plus logically deduced mines.
    // safe holds logically deduced safe cells (closed, unflagged).
    const flags = new Set();
    const safe = new Set();
    for (const c of cells) if (c.flagged && !c.opened) flags.add(c.key);

    function buildConstraints() {
      const list = [];
      let invalid = 0;
      for (const c of cells) {
        if (!c.opened || c.number === null) continue;
        let flaggedN = 0;
        const unknown = [];
        for (const n of c.nbrs) {
          if (n.opened) continue;
          const k = n.key;
          if (flags.has(k)) { flaggedN++; continue; }
          if (safe.has(k)) continue;
          unknown.push(n);
        }
        const rem = c.number - flaggedN;
        if (rem < 0 || rem > unknown.length) { invalid++; continue; }
        if (unknown.length === 0) continue;
        list.push({ unknown, rem });
      }
      return { list, invalid };
    }

    let enumResult = null;
    let progress = true;
    let guard = 0;

    while (progress && guard++ < 500) {
      progress = false;
      const built = buildConstraints();
      const list = built.list;
      if (built.invalid) result.inconsistent = true;

      for (const con of list) {
        if (con.rem === 0) {
          for (const n of con.unknown) {
            if (!safe.has(n.key) && !flags.has(n.key)) {
              safe.add(n.key);
              progress = true;
            }
          }
        } else if (con.rem === con.unknown.length) {
          for (const n of con.unknown) {
            if (!flags.has(n.key) && !safe.has(n.key)) {
              flags.add(n.key);
              progress = true;
            }
          }
        }
      }
      if (progress) continue;

      const tagged = list.map(function (con) {
        const set = new Set();
        for (const n of con.unknown) set.add(n.key);
        return { con, set };
      });

      outer:
      for (let i = 0; i < tagged.length; i++) {
        const A = tagged[i];
        for (let j = 0; j < tagged.length; j++) {
          if (i === j) continue;
          const B = tagged[j];
          if (B.con.unknown.length <= A.con.unknown.length) continue;
          let subset = true;
          for (const k of A.set) {
            if (!B.set.has(k)) { subset = false; break; }
          }
          if (!subset) continue;
          const diff = [];
          for (const n of B.con.unknown) {
            if (!A.set.has(n.key)) diff.push(n);
          }
          if (!diff.length) continue;
          const r = B.con.rem - A.con.rem;
          if (r < 0 || r > diff.length) continue;
          if (r === 0) {
            for (const n of diff) {
              if (!safe.has(n.key) && !flags.has(n.key)) {
                safe.add(n.key);
                progress = true;
              }
            }
          } else if (r === diff.length) {
            for (const n of diff) {
              if (!flags.has(n.key) && !safe.has(n.key)) {
                flags.add(n.key);
                progress = true;
              }
            }
          }
          if (progress) break outer;
        }
      }
      if (progress) continue;

      enumResult = enumerateAll(list);
      for (const k of enumResult.forcedMines) {
        if (!flags.has(k) && !safe.has(k)) {
          flags.add(k);
          progress = true;
        }
      }
      for (const k of enumResult.forcedSafes) {
        if (!safe.has(k) && !flags.has(k)) {
          safe.add(k);
          progress = true;
        }
      }
    }

    for (const c of cells) {
      if (c.opened) continue;
      if (flags.has(c.key) && !c.flagged) {
        result.hints.push({ x: c.x, y: c.y, kind: 'mine' });
        result.mineCount++;
      } else if (safe.has(c.key) && !flags.has(c.key) && !c.flagged) {
        result.hints.push({ x: c.x, y: c.y, kind: 'safe' });
        result.safeCount++;
      }
    }

    return result;
  }

  return { solve };
});
