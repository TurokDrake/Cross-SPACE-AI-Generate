const Solver = require('./solver.js');
const cells = [];
for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) cells.push([r, c]);
function make(rows, limit) {
  return { id: 'X', title: 'x', en: 'x', limit, planes: [{ id: 'f', center: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], view: [0, 1.12, 1], cells: rows }], portals: [] };
}
const S = [0, 0];
const gates = [[3, 3], [2, 3], [3, 2]];
let seed = 20261217;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const found = new Map();
const ITER = 150000;
for (let iter = 0; iter < ITER; iter++) {
  const G = gates[Math.floor(rnd() * gates.length)];
  const grid = Array.from({ length: 4 }, () => Array(4).fill('.'));
  grid[S[0]][S[1]] = 'S'; grid[G[0]][G[1]] = 'G';
  const nT = 3 + Math.floor(rnd() * 5); // 3..7 traps, 1 fruit
  const free = cells.filter(([r, c]) => grid[r][c] === '.');
  const F = free[Math.floor(rnd() * free.length)];
  grid[F[0]][F[1]] = 'F';
  const rest = cells.filter(([r, c]) => grid[r][c] === '.');
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  for (let i = 0; i < nT && i < rest.length; i++) grid[rest[i][0]][rest[i][1]] = 'T';
  const rows = grid.map(r => r.join(''));
  const rowsNoF = rows.map(r => r.replace(/F/g, '.'));
  let sol;
  try {
    sol = Solver.solve(make(rows, 20));
    if (!sol.solvable) continue;
  } catch (e) { continue; }
  const par = sol.par;
  for (const slack of [0, 1, 2]) {
    const limit = par + slack;
    let aNo;
    try { aNo = Solver.solve(make(rowsNoF, limit)); } catch (e) { continue; }
    if (aNo.solvable) continue;
    let a;
    try { a = Solver.analyze(make(rows, limit)); } catch (e) { continue; }
    if (!a.solvable) continue;
    // avoid paths whose first winning route eats fruit at full health: check fruit heal requires prior damage
    const key = rows.join('/') + '|' + limit;
    if (!found.has(key)) found.set(key, { rows, par, limit, slack, nT, wins: a.wins.map(w => ({ turns: w.turns, count: w.count, hpMin: w.hpMin, hpMax: w.hpMax, withFruit: w.withFruit })), totalWins: a.totalWins, failHp: a.failHp, failTurns: a.failTurns, path: sol.path });
  }
}
const all = [...found.values()].sort((a, b) => b.slack - a.slack || a.nT - b.nT || a.totalWins - b.totalWins);
console.log('found', all.length, 'of', ITER);
for (const r of all.slice(0, 30)) {
  console.log(r.rows.join('/'), 'par', r.par, 'limit', r.limit, 'wins', r.totalWins, 'wl', JSON.stringify(r.wins), 'path', r.path.join(' '));
}
