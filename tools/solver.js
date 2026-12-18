#!/usr/bin/env node
/*
 * CROSS SPACE — level solver / validator
 * BFS for the shortest solution + DP analysis of all winning routes.
 * Usage: node tools/solver.js [--path] [--all]
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../src/engine.js'));
  else { root.CS = root.CS || {}; root.CS.Solver = factory(root.CS.Engine); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  /** Shortest winning path (BFS over full game state). */
  function solve(level) {
    const L = Engine.compileLevel(level);
    const start = Engine.initialState(level);
    const startKey = Engine.stateKey(start);
    const queue = [{ state: start, path: [], key: startKey }];
    const seen = new Set([startKey]);
    let head = 0;
    let explored = 0;

    while (head < queue.length) {
      const node = queue[head++];
      explored++;
      if (node.state.status === 'won') {
        return { solvable: true, par: node.path.length, path: node.path, finalState: node.state, explored };
      }
      if (node.state.status !== 'playing') continue;
      for (const dir of Engine.DIR_LIST) {
        const res = Engine.applyMove(L, node.state, dir);
        if (!res.moved) continue;
        const key = Engine.stateKey(res.state);
        if (seen.has(key)) continue;
        seen.add(key);
        queue.push({ state: res.state, path: node.path.concat(dir), key });
      }
    }
    return { solvable: false, par: null, path: null, finalState: null, explored };
  }

  /**
   * Enumerate every path (including failures) with DP over turns.
   * Returns winning paths grouped by turns and final HP, plus failure totals.
   */
  function analyze(level) {
    const L = Engine.compileLevel(level);
    let layer = new Map();
    const start = Engine.initialState(level);
    layer.set(Engine.stateKey(start), { state: start, count: 1 });
    const wins = [];
    let failHp = 0, failTurns = 0, loops = 0;

    for (let turn = 0; turn <= L.limit; turn++) {
      if (turn === L.limit) break;
      const next = new Map();
      for (const { state, count } of layer.values()) {
        for (const dir of Engine.DIR_LIST) {
          const res = Engine.applyMove(L, state, dir);
          if (!res.moved) continue;
          const ns = res.state;
          if (ns.status === 'won') {
            wins.push({ turns: ns.turnsUsed, hp: ns.hp, fruit: countFruitUse(L, ns.removedMask), count });
          } else if (ns.status === 'lost') {
            if (ns.failReason === 'hp') failHp += count; else failTurns += count;
          } else {
            const key = Engine.stateKey(ns);
            const prev = next.get(key);
            if (prev) prev.count += count;
            else next.set(key, { state: ns, count });
          }
        }
      }
      layer = next;
      if (layer.size === 0) break;
    }
    // note: winning paths that land on gate at/after limit are counted inside the loop for turn < limit;
    // a win on exactly L.limit moves is produced when processing states at turn L.limit-1.
    const byTurns = new Map();
    wins.forEach(w => {
      const cur = byTurns.get(w.turns) || { turns: w.turns, count: 0, hpMin: 99, hpMax: 0, withFruit: 0 };
      cur.count += w.count;
      cur.hpMin = Math.min(cur.hpMin, w.hp);
      cur.hpMax = Math.max(cur.hpMax, w.hp);
      if (w.fruit > 0) cur.withFruit += w.count;
      byTurns.set(w.turns, cur);
    });
    const list = [...byTurns.values()].sort((a, b) => a.turns - b.turns);
    return {
      solvable: list.length > 0,
      par: list.length ? list[0].turns : null,
      wins: list,
      totalWins: wins.reduce((a, w) => a + w.count, 0),
      failHp, failTurns,
      fruitOf: (mask) => countFruitUse(L, mask)
    };
  }

  // How many fruits have been eaten given a removedMask (item indices are shared by traps and fruits).
  function countFruitUse(L, mask) {
    let n = 0;
    L.items.forEach(it => { if (it.type === 'fruit' && (mask & (1 << it.index))) n++; });
    return n;
  }

  function describe(level, analysis) {
    const L = Engine.compileLevel(level);
    const fmt = (n) => n.toLocaleString('en-US');
    const rows = analysis.wins.map(w =>
      `    ${String(w.turns).padStart(2)} 回合: ${fmt(w.count).padStart(8)} 条解  (结算生命 ${w.hpMin === w.hpMax ? w.hpMin : w.hpMin + '-' + w.hpMax}, 用过果实 ${fmt(w.withFruit)})`
    );
    return [
      `${level.id} ${level.title} [${level.en}]  limit=${L.limit}  par=${analysis.par}  ` +
        `可解=${analysis.solvable ? 'YES' : 'NO'}  ` +
        `解总数=${fmt(analysis.totalWins)}  超时失败=${fmt(analysis.failTurns)}  生命耗尽=${fmt(analysis.failHp)}`,
      ...rows
    ].join('\n');
  }

  function validateAll(levels) {
    let ok = true;
    const reports = [];
    levels.forEach(level => {
      let a;
      try {
        Engine.compileLevel(level);
        a = analyze(level);
      } catch (err) {
        ok = false;
        reports.push(`${level.id || '?'} ${level.title || ''}: ERROR ${err.message}`);
        return;
      }
      if (!a.solvable) ok = false;
      reports.push(describe(level, a));
    });
    return { ok, reports, analyses: levels.map(l => { try { return analyze(l); } catch (e) { return null; } }) };
  }

  return { solve, analyze, describe, validateAll, countFruitUse };
});

/* ---------- CLI ---------- */
if (typeof require !== 'undefined' && require.main === module) {
  const path = require('path');
  const levels = require(path.join(__dirname, '..', 'src', 'levels.js'));
  const Engine = require(path.join(__dirname, '..', 'src', 'engine.js'));
  const { solve, analyze, describe } = module.exports;
  const args = process.argv.slice(2);
  const showAll = args.includes('--all');
  const showPath = args.includes('--path');
  let ok = true;
  levels.forEach(level => {
    let a;
    try { Engine.compileLevel(level); a = analyze(level); }
    catch (err) { ok = false; console.log(`${level.id} ${level.title}: ERROR ${err.message}`); return; }
    console.log(describe(level, a));
    if (!a.solvable) ok = false;
    if (a.solvable && a.par > level.limit) ok = false;
    if (showPath) {
      const s = solve(level);
      console.log('    最短解: ' + (s.path ? s.path.join(' → ') : '无'));
    }
    if (!showAll) console.log('');
  });
  process.exit(ok ? 0 : 1);
}
