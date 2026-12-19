'use strict';

const assert = require('assert');
const { solve } = require('../solver.js');

function boardFromLayout(rows) {
  // rows: strings where '#' = opened blank (0), digits = opened numbers, '.' = closed, 'F' = flagged
  const cells = [];
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length; x++) {
      const ch = rows[y][x];
      if (ch === '.') {
        cells.push({ x, y, opened: false, flagged: false, type: -1, number: null });
      } else if (ch === 'F') {
        cells.push({ x, y, opened: false, flagged: true, type: -1, number: null });
      } else if (ch === '#') {
        cells.push({ x, y, opened: true, flagged: false, type: 0, number: 0 });
      } else {
        const n = Number(ch);
        cells.push({ x, y, opened: true, flagged: false, type: n, number: n });
      }
    }
  }
  return { cells };
}

function kinds(res) {
  const out = {};
  for (const h of res.hints) out[h.x + ',' + h.y] = h.kind;
  return out;
}

// --- basic rule: all safe ---
{
  const res = solve(boardFromLayout([
    '..F',
    '.1#',
    '###',
  ]));
  const k = kinds(res);
  assert.strictEqual(k['0,0'], 'safe');
  assert.strictEqual(k['1,0'], 'safe');
  assert.strictEqual(k['0,1'], 'safe');
  assert.strictEqual(res.safeCount, 3);
  assert.strictEqual(res.mineCount, 0);
}

// --- basic rule: all mines ---
{
  const res = solve(boardFromLayout([
    '..',
    '2#',
  ]));
  const k = kinds(res);
  assert.strictEqual(k['0,0'], 'mine');
  assert.strictEqual(k['1,0'], 'mine');
  assert.strictEqual(res.mineCount, 2);
}

// --- 1-2-1 pattern, chain deductions ---
{
  const res = solve(boardFromLayout([
    '...',
    '121',
  ]));
  const k = kinds(res);
  assert.strictEqual(k['0,0'], 'mine');
  assert.strictEqual(k['1,0'], 'safe');
  assert.strictEqual(k['2,0'], 'mine');
}

// --- ambiguous board: no hints emitted (the solver never guesses) ---
{
  const res = solve(boardFromLayout([
    '1.',
    '..',
  ]));
  assert.strictEqual(res.safeCount, 0);
  assert.strictEqual(res.mineCount, 0);
  assert.strictEqual(res.hints.length, 0);
}

// --- fresh board: no hints on an unopened board ---
{
  const cells = [];
  for (let y = 0; y < 3; y++) for (let x = 0; x < 3; x++) {
    cells.push({ x, y, opened: false, flagged: false, type: -1, number: null });
  }
  const res = solve({ cells });
  assert.strictEqual(res.fresh, true);
  assert.strictEqual(res.hints.length, 0);
}

// --- all remaining cells flagged: nothing left to do ---
{
  const res = solve(boardFromLayout([
    '1F',
    'FF',
  ]));
  assert.strictEqual(res.empty, true);
  assert.strictEqual(res.hints.length, 0);
  assert.strictEqual(res.safeCount, 0);
  assert.strictEqual(res.mineCount, 0);
}

console.log('unit tests ok');

// --- randomized soundness simulation ---
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGame(width, height, mines, rand) {
  const cells = [];
  const grid = new Map();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = { x, y, mine: false, opened: false, flagged: false, number: 0, type: -1 };
      cells.push(c);
      grid.set(x + ',' + y, c);
    }
  }
  const mineSet = new Set();
  while (mineSet.size < mines) {
    mineSet.add(Math.floor(rand() * width) + ',' + Math.floor(rand() * height));
  }
  for (const k of mineSet) grid.get(k).mine = true;
  for (const c of cells) {
    let n = 0;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      const nb = grid.get((c.x + dx) + ',' + (c.y + dy));
      if (nb && nb.mine) n++;
    }
    c.number = n;
  }
  return { width, height, cells, grid, mineSet, mines };
}

function reveal(game, cell) {
  if (cell.opened || cell.flagged || cell.mine) return false;
  const stack = [cell];
  while (stack.length) {
    const c = stack.pop();
    if (c.opened || c.flagged || c.mine) continue;
    c.opened = true;
    c.type = c.number;
    if (c.number === 0) {
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        if (!dx && !dy) continue;
        const nb = game.grid.get((c.x + dx) + ',' + (c.y + dy));
        if (nb && !nb.opened && !nb.flagged && !nb.mine) stack.push(nb);
      }
    }
  }
  return true;
}

function solved(game) {
  for (const c of game.cells) if (!c.mine && !c.opened) return false;
  return true;
}

function toInput(game) {
  return {
    cells: game.cells.map(c => ({
      x: c.x, y: c.y, opened: c.opened, flagged: c.flagged,
      type: c.opened ? c.number : -1,
      number: c.opened ? c.number : null,
    })),
  };
}

const configs = [
  [9, 9, 10, 120],
  [16, 16, 40, 60],
  [30, 16, 99, 30],
];

let gamesPlayed = 0;
let wins = 0;
let guessDeaths = 0;
let maxSolveMs = 0;
let totalSolveMs = 0;
let solves = 0;

for (const [w, h, mines, count] of configs) {
  for (let g = 0; g < count; g++) {
    const rand = mulberry32((g + 1) * 7919 + w * 131 + h);
    const game = makeGame(w, h, mines, rand);

    // guaranteed-safe first click: rebuild mines avoiding center cell
    let start = game.grid.get(Math.floor(w / 2) + ',' + Math.floor(h / 2));
    while (start.mine) {
      const idx = Math.floor(rand() * game.cells.length);
      start = game.cells[idx];
    }

    reveal(game, start);
    gamesPlayed++;

    let lost = false;
    let moves = 0;
    while (!solved(game) && !lost && moves++ < 5000) {
      const t0 = process.hrtime.bigint();
      const res = solve(toInput(game));
      const t1 = process.hrtime.bigint();
      const ms = Number(t1 - t0) / 1e6;
      totalSolveMs += ms;
      solves++;
      if (ms > maxSolveMs) maxSolveMs = ms;

      assert.ok(!res.gameOver, 'solver reported game over on live board');
      assert.strictEqual(res.inconsistent, false, 'unexpected inconsistent board');

      let acted = false;
      for (const hint of res.hints) {
        const c = game.grid.get(hint.x + ',' + hint.y);
        if (hint.kind === 'safe') {
          assert.strictEqual(c.mine, false, 'solver marked a mine as safe at ' + hint.x + ',' + hint.y);
          reveal(game, c);
          acted = true;
        } else if (hint.kind === 'mine') {
          assert.strictEqual(c.mine, true, 'solver marked a safe cell as mine at ' + hint.x + ',' + hint.y);
          c.flagged = true;
          acted = true;
        }
      }
      if (res.safeCount || res.mineCount) {
        assert.ok(acted, 'expected actions from deterministic hints');
        continue;
      }
      assert.strictEqual(res.hints.length, 0, 'expected no hints when nothing is forced');

      const closed = game.cells.filter(c => !c.opened && !c.flagged);
      const c = closed[Math.floor(rand() * closed.length)];
      if (c.mine) {
        lost = true;
        guessDeaths++;
      } else {
        reveal(game, c);
      }
    }

    if (!lost) {
      assert.ok(solved(game), 'game did not finish');
      wins++;
    }
  }
}

console.log('simulation ok:', {
  gamesPlayed,
  wins,
  guessDeaths,
  solves,
  avgSolveMs: +(totalSolveMs / solves).toFixed(2),
  maxSolveMs: +maxSolveMs.toFixed(2),
});
