#!/usr/bin/env node
/*
 * CROSS SPACE — level solver / validator
 * 0-1 BFS for the minimum-turn solution (item use is free and does not consume
 * a turn) plus DP analysis of all winning routes.
 * Usage: node tools/solver.js [--path] [--all]
 *
 * Notes:
 *  - Ruin timers are treated as "move on promptly": the solver never waits on a
 *    ruin cell. Whether a timed route is comfortable is checked by the browser
 *    tests and tools/test.js.
 *  - Patrol enemies are real-time hazards; the level solver ignores their clock
 *    (the move graph still treats their cells as dangerous for static logic).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../src/engine.js'));
  else { root.CS = root.CS || {}; root.CS.Solver = factory(root.CS.Engine); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Engine) {
  'use strict';

  const MAX_STATES = 600000;

  function pushUseClosure(L, map, opts) {
    // map: key -> { state, count, sent }. Item use does not consume a turn, so
    // every state is expanded to all states reachable by any number of free
    // item uses. Each use permanently consumes one item, so this is a DAG.
    if (opts && opts.allowItems === false) return map;
    let changed = true;
    while (changed) {
      changed = false;
      for (const node of [...map.values()]) {
        if (!node.state.item) continue;
        const pending = node.count - (node.sent || 0);
        if (pending <= 0) continue;
        node.sent = node.count;
        changed = true;
        const res = Engine.useItem(L, node.state);
        if (!res.used || res.state.status !== 'playing') continue;
        const nk = Engine.stateKey(res.state);
        let target = map.get(nk);
        if (!target) {
          target = { state: res.state, count: 0, sent: 0 };
          map.set(nk, target);
        }
        target.count += pending;
      }
    }
    return map;
  }

  /** Shortest winning action list (moves + free item uses). */
  function solve(level, opts) {
    opts = opts || {};
    const L = Engine.compileLevel(level);
    const start = Engine.initialState(level, { seed: opts.seed });
    const startKey = Engine.stateKey(start);
    const nodes = new Map();
    const makeNode = (state, cost, parent, action) => ({
      state, cost, parent, action, key: Engine.stateKey(state), done: false
    });
    const first = makeNode(start, 0, null, null);
    nodes.set(startKey, first);
    // 0-1 BFS: item uses cost 0, moves cost 1.
    const deque = [first];
    let head = 0;
    let explored = 0;
    let bestWin = null;
    while (head < deque.length) {
      const node = deque[head++];
      if (node.done) continue;
      node.done = true;
      explored++;
      if (node.state.status === 'won') { bestWin = node; break; }
      if (node.state.status !== 'playing') continue;

      const relax = (state, addCost, action, front) => {
        const key = Engine.stateKey(state);
        const cost = node.cost + addCost;
        let next = nodes.get(key);
        if (!next) {
          next = makeNode(state, cost, node, action);
          nodes.set(key, next);
        } else {
          if (next.done || next.cost <= cost) return;
          next.cost = cost;
          next.parent = node;
          next.action = action;
        }
        if (front) deque.splice(head, 0, next);
        else deque.push(next);
      };

      if (opts.allowItems !== false && node.state.item) {
        const res = Engine.useItem(L, node.state);
        if (res.used) relax(res.state, 0, 'use:' + node.state.item, true);
      }
      for (const dir of Engine.DIR_LIST) {
        const res = Engine.applyMove(L, node.state, dir);
        if (!res.moved) continue;
        relax(res.state, 1, dir, false);
      }
      if (nodes.size > MAX_STATES) break;
    }
    if (!bestWin) return { solvable: false, par: null, path: null, moves: null, finalState: null, explored };
    const path = [];
    for (let n = bestWin; n && n.action; n = n.parent) path.push(n.action);
    path.reverse();
    return {
      solvable: true,
      par: bestWin.cost,
      path,
      moves: path.filter(a => !a.startsWith('use:')).length,
      finalState: bestWin.state,
      explored
    };
  }

  /**
   * Enumerate every action sequence (moves + optional free item uses) with DP
   * over turns. Returns winning routes grouped by turns and final HP, plus
   * failure totals.
   */
  function analyze(level, opts) {
    opts = opts || {};
    const L = Engine.compileLevel(level);
    const start = Engine.initialState(level, { seed: opts.seed });
    let layer = new Map();
    layer.set(Engine.stateKey(start), { state: start, count: 1, sent: 0 });
    pushUseClosure(L, layer, opts);
    const wins = [];
    const fail = { hp: 0, turns: 0, enemy: 0, ruin: 0, other: 0 };
    const fruitLeftAt = (state) => {
      let n = 0;
      L.initialEnv.forEach((env, k) => {
        if (env === Engine.ENV.FRUIT && state.env[k] === Engine.ENV.FRUIT) n++;
      });
      return n;
    };
    for (let turn = 0; turn < L.limit; turn++) {
      if (!layer.size) break;
      const next = new Map();
      for (const node of layer.values()) {
        for (const dir of Engine.DIR_LIST) {
          const res = Engine.applyMove(L, node.state, dir);
          if (!res.moved) continue;
          const ns = res.state;
          if (ns.status === 'won') {
            wins.push({ turns: ns.turnsUsed, hp: ns.hp, fruitLeft: fruitLeftAt(ns), count: node.count });
          } else if (ns.status === 'lost') {
            const r = ns.failReason || 'other';
            fail[r] = (fail[r] || 0) + node.count;
          } else {
            const key = Engine.stateKey(ns);
            const prev = next.get(key);
            if (prev) prev.count += node.count;
            else next.set(key, { state: ns, count: node.count, sent: 0 });
          }
        }
      }
      layer = next;
      pushUseClosure(L, layer, opts);
    }
    const byTurns = new Map();
    wins.forEach(w => {
      const cur = byTurns.get(w.turns) || { turns: w.turns, count: 0, hpMin: 99, hpMax: 0, withFruit: 0 };
      cur.count += w.count;
      cur.hpMin = Math.min(cur.hpMin, w.hp);
      cur.hpMax = Math.max(cur.hpMax, w.hp);
      if (w.fruitLeft < L.initialEnv.filter(e => e === Engine.ENV.FRUIT).length) cur.withFruit += w.count;
      byTurns.set(w.turns, cur);
    });
    const list = [...byTurns.values()].sort((a, b) => a.turns - b.turns);
    return {
      solvable: list.length > 0,
      par: list.length ? list[0].turns : null,
      wins: list,
      totalWins: wins.reduce((a, w) => a + w.count, 0),
      failHp: fail.hp + (fail.other || 0),
      failTurns: fail.turns,
      failEnemy: fail.enemy || 0,
      failRuin: fail.ruin || 0
    };
  }

  function describe(level, analysis, extra) {
    const L = Engine.compileLevel(level);
    const fmt = (n) => n.toLocaleString('en-US');
    const rows = analysis.wins.map(w =>
      `    ${String(w.turns).padStart(2)} 回合: ${fmt(w.count).padStart(8)} 条解  (结算生命 ${w.hpMin === w.hpMax ? w.hpMin : w.hpMin + '-' + w.hpMax}, 用过果实 ${fmt(w.withFruit)})`
    );
    const moveOnly = extra && extra.moveOnly
      ? `  仅移动=${extra.moveOnly.solvable ? '可解(' + extra.moveOnly.par + '回合)' : '不可解'}`
      : '';
    return [
      `${level.id} ${level.title} [${level.en}]  limit=${L.limit}  par=${analysis.par}  ` +
        `可解=${analysis.solvable ? 'YES' : 'NO'}${moveOnly}  ` +
        `解总数=${fmt(analysis.totalWins)}  超时失败=${fmt(analysis.failTurns)}  生命耗尽=${fmt(analysis.failHp)}` +
        (analysis.failEnemy ? `  敌人接触=${fmt(analysis.failEnemy)}` : ''),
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
    return { ok, reports };
  }

  return { solve, analyze, describe, validateAll };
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
    const moveOnly = solve(level, { allowItems: false });
    console.log(describe(level, a, { moveOnly }));
    if (!a.solvable) ok = false;
    if (a.solvable && a.par > level.limit) ok = false;
    if (showPath) {
      const s = solve(level);
      console.log('    最短解: ' + (s.path ? s.path.join(' → ') : '无') + `  (${s.moves} 次移动)`);
    }
    if (!showAll) console.log('');
  });
  process.exit(ok ? 0 : 1);
}
