#!/usr/bin/env node
/*
 * CROSS SPACE — automated rules + level tests (Node, no browser needed)
 * Usage: node tools/test.js
 *
 * Board conventions used below:
 *   plane('a', rows)  ->  rows are top (r=0) to bottom (r=3), each 4 chars.
 *   'S' start, 'G' gate, 'P' portal endpoint, 'T' trap, 'F' fruit, '.' plain.
 */
'use strict';

const assert = require('assert');
const path = require('path');
const Engine = require(path.join(__dirname, '..', 'src', 'engine.js'));
const LEVELS = require(path.join(__dirname, '..', 'src', 'levels.js'));
const Solver = require(path.join(__dirname, 'solver.js'));

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; }
  catch (err) { failed++; console.log('FAIL  ' + name + '\n      ' + (err && err.message ? err.message : err)); }
}
function section(label) { console.log('\n' + label); }
function ok(cond, msg) { if (!cond) throw new Error(msg || 'expected truthy'); }
function eq(a, b, msg) { assert.deepStrictEqual(a, b, msg || 'values differ'); }

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function plane(id, cells, center) {
  return { id, center: center || [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], view: [0.6, 0.8, 0.4], cells };
}
function lvl(def) {
  return Object.assign({ id: 'T', title: 'test', en: 'TEST', limit: 20, portals: [], env: [], items: [], enemies: [] }, def);
}
function k(L, planeId, r, c) {
  const p = L.planeById.get(planeId);
  return p.idx * 16 + r * 4 + c;
}
function hasEvent(events, type, pred) { return events.some(e => e.type === type && (!pred || pred(e))); }
function findRandomSeed(level, pred, max) {
  const L = Engine.compileLevel(level);
  const lim = max || 8000;
  for (let seed = 1; seed <= lim; seed++) {
    const s0 = Engine.initialState(level, { seed });
    s0.item = 'random';
    const res = Engine.useItem(L, s0);
    const ev = res.events.find(e => e.type === 'random');
    if (pred(ev, res, s0, seed)) return { seed, res };
  }
  throw new Error('no random seed matched within ' + lim);
}
/** Play actions with a fixed clock. ['wait', seconds] advances time; 'use'/'discard' use items. */
function play(L, state, script, dt) {
  dt = dt || 1 / 60;
  const events = [];
  const finish = () => ({ state, events });
  for (const step of script) {
    if (Array.isArray(step)) {
      let left = step[1];
      while (left > 1e-9) {
        const d = Math.min(dt, left);
        const res = Engine.advanceTime(L, state, d);
        state = res.state;
        events.push(...res.events);
        left -= d;
        if (state.status !== 'playing') return finish();
      }
    } else if (step === 'use') {
      const res = Engine.useItem(L, state);
      if (res.used) { state = res.state; events.push(...res.events); }
      if (state.status !== 'playing') return finish();
    } else if (step === 'discard') {
      const res = Engine.discardItem(L, state);
      if (res.discarded) { state = res.state; events.push(...res.events); }
    } else {
      const res = Engine.applyMove(L, state, step);
      if (!res.moved) throw new Error('script move failed: ' + step);
      state = res.state;
      events.push(...res.events);
      if (state.status !== 'playing') return finish();
    }
  }
  return finish();
}

/* ------------------------------------------------------------------ */
/* Compile + pickups                                                   */
/* ------------------------------------------------------------------ */

section('Compile + item pickups');

const PICK = lvl({
  planes: [plane('a', ['S...', '....', '....', '...G'])],
  items: [
    { plane: 'a', r: 0, c: 1, type: 'reverse' },
    { plane: 'a', r: 0, c: 2, type: 'bomb' }
  ]
});

test('legacy T/F become env layer; declarative env/items/enemies compile', () => {
  const L1 = Engine.compileLevel(LEVELS[0]);
  eq(L1.initialEnv.filter(e => e === Engine.ENV.TRAP).length, 0);
  const L2 = Engine.compileLevel(LEVELS[1]);
  ok(L2.initialEnv.includes(Engine.ENV.TRAP), 'trap env from T');
  const L9 = Engine.compileLevel(LEVELS[8]);
  ok(L9.initialItems.includes('reverse'), 'reverse item layer');
  const L10 = Engine.compileLevel(LEVELS[9]);
  ok(L10.initialItems.includes('bomb'), 'bomb item layer');
  const L11 = Engine.compileLevel(LEVELS[10]);
  eq(L11.enemies0.length, 4);
  eq(L11.enemies0.every(e => e.type === 'static'), true);
  const L12 = Engine.compileLevel(LEVELS[11]);
  eq(L12.enemies0[0].type, 'patrol');
  const L13 = Engine.compileLevel(LEVELS[12]);
  eq(L13.enemies0[0].type, 'tracker');
  const L14 = Engine.compileLevel(LEVELS[13]);
  eq(L14.initialItems.filter(t => t === 'random').length, 1);
});

test('invalid level declarations are rejected', () => {
  assert.throws(() => Engine.compileLevel(lvl({ planes: [plane('a', ['S..G', '....', '....', '....'])], items: [{ plane: 'a', r: 0, c: 0, type: 'bomb' }] })), /start/);
  assert.throws(() => Engine.compileLevel(lvl({ planes: [plane('a', ['S..G', '....', '....', '....'])], env: [{ plane: 'a', r: 0, c: 3, type: 'trap' }] })), /gate/);
  assert.throws(() => Engine.compileLevel(lvl({ planes: [plane('a', ['S..G', '....', '....', '....'])], enemies: [{ type: 'static', plane: 'a', r: 0, c: 3 }] })), /gate/);
  assert.throws(() => Engine.compileLevel(lvl({ planes: [plane('a', ['SP.G', '....', '....', '....'])], portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['a', 0, 2] }] })), /portal B cell must be P|P count|unpaired/);
  assert.throws(() => Engine.compileLevel(lvl({ planes: [plane('a', ['S..G', '....', '....', '....'])], enemies: [{ type: 'patrol', path: [[1, 0], [1, 1]] }] })), /plane/);
  assert.throws(() => Engine.compileLevel(lvl({ planes: [plane('a', ['S..G', '....', '....', '....'])], enemies: [{ type: 'tracker', plane: 'nope', r: 1, c: 1 }] })), /unknown plane/);
});

test('stepping on an item auto-picks it up once and clears the cell', () => {
  const L = Engine.compileLevel(PICK);
  const res = Engine.applyMove(L, Engine.initialState(PICK, { seed: 1 }), 'right');
  const s = res.state;
  eq(s.item, 'reverse');
  eq(s.items[k(L, 'a', 0, 1)], null);
  ok(hasEvent(res.events, 'pickup', e => e.item === 'reverse'));
  // leaving and returning does not pick it up a second time
  const back = Engine.applyMove(L, Engine.applyMove(L, s, 'left').state, 'right');
  eq(back.state.item, 'reverse');
  eq(back.state.items[k(L, 'a', 0, 1)], null);
  ok(!hasEvent(back.events, 'pickup'));
});

test('a full slot leaves the item on the ground; discarding frees the slot without dropping anything', () => {
  const L = Engine.compileLevel(PICK);
  let s = Engine.applyMove(L, Engine.initialState(PICK, { seed: 1 }), 'right').state;   // picks reverse at (0,1)
  let res = Engine.applyMove(L, s, 'right');                                             // steps on bomb while full
  s = res.state;
  eq(s.item, 'reverse', 'slot keeps the first item');
  eq(s.items[k(L, 'a', 0, 2)], 'bomb', 'second item stays on the floor');
  ok(!hasEvent(res.events, 'pickup'), 'no pickup event when full');
  eq(s.turnsUsed, 2);

  const turnsBefore = s.turnsUsed;
  const envBefore = s.env.join('');
  const itemsBefore = s.items.join(',');
  const d = Engine.discardItem(L, s);
  ok(d.discarded);
  s = d.state;
  eq(s.item, null);
  eq(s.turnsUsed, turnsBefore, 'discard costs no turn');
  eq(s.env.join(''), envBefore, 'discard never writes to the board');
  eq(s.items.join(','), itemsBefore, 'discard never drops an item on the board');
  ok(hasEvent(d.events, 'discard', e => e.item === 'reverse'));
  eq(Engine.discardItem(L, s).discarded, false, 'discarding with an empty slot does nothing');

  s = Engine.applyMove(L, s, 'left').state;              // off the cell
  res = Engine.applyMove(L, s, 'right');                 // back onto it with empty slot
  s = res.state;
  eq(s.item, 'bomb', 'ground item can be picked up later');
  eq(s.items[k(L, 'a', 0, 2)], null);
});

test('using an item with an empty slot does nothing', () => {
  const L = Engine.compileLevel(PICK);
  const s = Engine.initialState(PICK, { seed: 1 });
  const res = Engine.useItem(L, s);
  eq(res.used, false);
  eq(res.state, s);
});

test('a burnt item stays gone: using reverse does not re-trigger pickup on a cell that held an item', () => {
  const def = lvl({
    planes: [plane('a', ['S...', '....', '....', '...G'])],
    items: [{ plane: 'a', r: 0, c: 1, type: 'reverse' }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state;  // picks reverse on (0,1)
  s = Engine.useItem(L, s).state;
  eq(s.item, null);
  eq(s.items[k(L, 'a', 0, 1)], null);
});

/* ------------------------------------------------------------------ */
/* Item use timing + trackers                                          */
/* ------------------------------------------------------------------ */

section('Item use: no turn, no tracker trigger');

test('use, discard, bump and wall-clock time do not consume turns or move a tracker', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    items: [{ plane: 'a', r: 3, c: 1, type: 'reverse' }],
    enemies: [{ type: 'tracker', plane: 'a', r: 3, c: 3 }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });

  // bump into the left wall: no move, no turn, no tracker reaction
  let res = Engine.applyMove(L, s, 'left');
  eq(res.moved, false);
  eq(res.state.turnsUsed, 0);
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [3, 3]);

  // step onto (3,1): picks reverse; tracker (3,3) closes in to (3,2)
  s = Engine.applyMove(L, s, 'right').state;
  eq(s.turnsUsed, 1);
  eq(s.item, 'reverse');
  eq([s.enemies[0].r, s.enemies[0].c], [3, 2], 'tracker reacted to the move');

  // use reverse: costs no turn, tracker stays put, (3,2) plain -> ruin
  res = Engine.useItem(L, s);
  ok(res.used);
  s = res.state;
  eq(s.turnsUsed, 1, 'item use costs no turn');
  eq(s.item, null);
  eq([s.enemies[0].r, s.enemies[0].c], [3, 2], 'tracker did not react to item use');
  eq(s.env[k(L, 'a', 3, 2)], Engine.ENV.RUIN);

  eq(Engine.discardItem(L, s).discarded, false, 'slot is empty after use');

  // time passing alone never moves a tracker
  const before = s.enemies[0];
  res = Engine.advanceTime(L, s, 1.5);
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [before.r, before.c]);
  eq(res.state.enemies[0].hopT, res.state.enemies[0].hopDur, 'tracker hop animation settles');
  eq(res.state.turnsUsed, 1);
});

test('discard is free and never triggers the tracker or rewrites the board', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    items: [{ plane: 'a', r: 3, c: 1, type: 'bomb' }],
    enemies: [{ type: 'tracker', plane: 'a', r: 0, c: 0 }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state; // player (3,1); tracker (0,0)->(1,0)
  eq(s.item, 'bomb');
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0]);
  const envBefore = s.env.join('');
  const res = Engine.discardItem(L, s);
  ok(res.discarded);
  eq(res.state.item, null);
  eq(res.state.turnsUsed, 1);
  eq(res.state.env.join(''), envBefore);
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [1, 0], 'discard did not trigger the tracker');
});

test('blindness lasts exactly 3 successful moves; bumps, item use and time do not count', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    items: [{ plane: 'a', r: 3, c: 1, type: 'reverse' }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s.blindMoves = 3;
  eq(Engine.applyMove(L, s, 'left').state.blindMoves, 3, 'bump does not decrement');
  s = Engine.applyMove(L, s, 'right').state;             // move 1: picks reverse
  eq(s.blindMoves, 2);
  eq(s.item, 'reverse');
  s = Engine.discardItem(L, s).state;
  eq(s.blindMoves, 2, 'discard does not decrement');
  s = Engine.advanceTime(L, s, 2).state;
  eq(s.blindMoves, 2, 'time does not decrement');
  s = Engine.applyMove(L, s, 'right').state;             // move 2
  eq(s.blindMoves, 1);
  s = Engine.applyMove(L, s, 'right').state;             // move 3
  eq(s.blindMoves, 0, 'third successful move clears blindness');
});

/* ------------------------------------------------------------------ */
/* Reverse                                                             */
/* ------------------------------------------------------------------ */

section('Reverse item');

test('reverse flips only the four orthogonal neighbours: trap<->fruit and plain<->ruin; items untouched; gate excluded', () => {
  const def = lvl({
    planes: [plane('a', ['....', '.SG.', '....', '....'])],
    env: [
      { plane: 'a', r: 0, c: 1, type: 'trap' },
      { plane: 'a', r: 2, c: 1, type: 'fruit' }
    ],
    items: [{ plane: 'a', r: 0, c: 1, type: 'bomb' }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s.item = 'reverse';
  const res = Engine.useItem(L, s);
  ok(res.used);
  s = res.state;
  eq(s.env[k(L, 'a', 0, 1)], Engine.ENV.FRUIT, 'trap -> fruit');
  eq(s.env[k(L, 'a', 1, 0)], Engine.ENV.RUIN, 'plain -> ruin');
  eq(s.env[k(L, 'a', 2, 1)], Engine.ENV.TRAP, 'fruit -> trap');
  eq(s.env[k(L, 'a', 1, 2)], Engine.ENV.NONE, 'gate is never modified');
  eq(s.env[k(L, 'a', 1, 1)], Engine.ENV.NONE, 'player cell (centre) is never modified');
  eq(s.items[k(L, 'a', 0, 1)], 'bomb', 'items on affected cells are not touched by reverse');
  eq(s.items[k(L, 'a', 3, 3)], null);
  eq(s.env[k(L, 'a', 3, 3)], Engine.ENV.NONE, 'diagonal cells are never modified');
  const rev = res.events.find(e => e.type === 'reverse');
  eq(rev.cells.length, 3, 'three neighbours actually changed');
  eq(rev.cells.map(x => x.to).sort(), ['fruit', 'ruin', 'trap']);
  eq(s.turnsUsed, 0);
});

test('reverse leaves gate and portal cells untouched and handles board edges', () => {
  const def = lvl({
    planes: [plane('a', ['SP..', '....', '....', '.P.G'])],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['a', 3, 1] }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s.item = 'reverse';
  s = Engine.useItem(L, s).state;
  eq(s.env[k(L, 'a', 0, 1)], Engine.ENV.NONE, 'portal neighbour excluded');
  eq(s.env[k(L, 'a', 1, 0)], Engine.ENV.RUIN, 'plain neighbour becomes ruin');
  eq(s.env[k(L, 'a', 0, 2)], Engine.ENV.NONE, 'non-neighbour untouched');
  eq(s.portals.length, 1);
});

test('reverse ignores out-of-bounds directions at a corner', () => {
  const def = lvl({
    planes: [plane('a', ['S...', '....', '....', '...G'])],
    env: [{ plane: 'a', r: 0, c: 1, type: 'trap' }, { plane: 'a', r: 1, c: 0, type: 'fruit' }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s.item = 'reverse';
  const res = Engine.useItem(L, s);
  s = res.state;
  eq(s.env[k(L, 'a', 0, 1)], Engine.ENV.FRUIT);
  eq(s.env[k(L, 'a', 1, 0)], Engine.ENV.TRAP);
  eq(res.events.find(e => e.type === 'reverse').cells.length, 2);
});

/* ------------------------------------------------------------------ */
/* Bomb                                                                */
/* ------------------------------------------------------------------ */

section('Bomb item');

test('bomb turns all four neighbours into ruin, destroys their items, spares player cell, gate, portals and enemies', () => {
  const def = lvl({
    planes: [plane('a', ['G...', '.S..', '....', '....'])],
    env: [{ plane: 'a', r: 0, c: 1, type: 'trap' }, { plane: 'a', r: 1, c: 2, type: 'fruit' }],
    items: [
      { plane: 'a', r: 0, c: 1, type: 'reverse' },  // neighbour of (1,1), destroyed
      { plane: 'a', r: 2, c: 2, type: 'bomb' }      // diagonal, untouched
    ],
    enemies: [{ type: 'static', plane: 'a', r: 1, c: 0 }, { type: 'static', plane: 'a', r: 2, c: 1 }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s.item = 'bomb';
  const res = Engine.useItem(L, s);
  ok(res.used);
  s = res.state;
  eq(s.env[k(L, 'a', 0, 1)], Engine.ENV.RUIN, 'north ruin');
  eq(s.env[k(L, 'a', 1, 0)], Engine.ENV.RUIN, 'west ruin (enemy stays)');
  eq(s.env[k(L, 'a', 1, 2)], Engine.ENV.RUIN, 'east ruin (fruit overwritten)');
  eq(s.env[k(L, 'a', 2, 1)], Engine.ENV.RUIN, 'south ruin (enemy stays)');
  eq(s.items[k(L, 'a', 0, 1)], null, 'item on a neighbour is destroyed');
  eq(s.items[k(L, 'a', 2, 2)], 'bomb', 'diagonal item survives');
  eq(s.env[k(L, 'a', 1, 1)], Engine.ENV.NONE, 'player cell is not changed');
  eq(s.env[k(L, 'a', 0, 0)], Engine.ENV.NONE, 'gate is not changed');
  eq(s.enemies[0].alive, true); eq(s.enemies[1].alive, true);
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0], 'enemy standing on a neighbour stays');
  eq([s.enemies[1].r, s.enemies[1].c], [2, 1], 'enemy standing on a neighbour stays');
  const bombEv = res.events.find(e => e.type === 'bomb');
  eq(bombEv.cells.length, 4);
  eq(bombEv.destroyed.length, 1);
  eq(bombEv.destroyed[0].item, 'reverse');
  eq(s.turnsUsed, 0);
  eq(s.item, null);
});

test('bomb skips gate and portal neighbours', () => {
  const def = lvl({
    planes: [plane('a', ['SP..', '....', '....', '.P.G'])],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['a', 3, 1] }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s.item = 'bomb';
  const res = Engine.useItem(L, s);
  s = res.state;
  eq(s.env[k(L, 'a', 0, 1)], Engine.ENV.NONE, 'portal excluded');
  eq(s.env[k(L, 'a', 1, 0)], Engine.ENV.RUIN, 'plain neighbour');
  eq(res.events.find(e => e.type === 'bomb').cells.length, 1, 'only the plain neighbour was converted');
});

/* ------------------------------------------------------------------ */
/* Random item                                                         */
/* ------------------------------------------------------------------ */

section('Random item');

const baseTwo = lvl({
  planes: [
    plane('a', ['S...', '....', '....', '...G']),
    plane('b', ['....', '....', '....', '....'], [5.8, 1.7, 0])
  ]
});

test('random weights: ~13.3% gate, ~13.3% portal, ~13.3% blind, ~60.1% hp (1 or 2 equally likely)', () => {
  const L = Engine.compileLevel(baseTwo);
  const N = 30000;
  const count = { gate: 0, portal: 0, blind: 0, hp1: 0, hp2: 0, other: 0 };
  for (let seed = 1; seed <= N; seed++) {
    let s = Engine.initialState(baseTwo, { seed });
    s.item = 'random';
    const res = Engine.useItem(L, s);
    const ev = res.events.find(e => e.type === 'random');
    if (!ev) { count.other++; continue; }
    if (ev.outcome === 'gate') count.gate++;
    else if (ev.outcome === 'portal') count.portal++;
    else if (ev.outcome === 'blind') count.blind++;
    else if (ev.outcome === 'hp') (ev.amount === 1 ? count.hp1++ : count.hp2++);
    else count.other++;
  }
  const near = (actual, expected, tol, label) => {
    const diff = Math.abs(actual / N - expected);
    ok(diff <= tol, label + ': got ' + (actual / N * 100).toFixed(2) + '%, expected ' + (expected * 100).toFixed(1) + '%');
  };
  near(count.gate, 0.133, 0.008, 'gate');
  near(count.portal, 0.133, 0.008, 'portal');
  near(count.blind, 0.133, 0.008, 'blind');
  near(count.hp1 + count.hp2, 0.601, 0.012, 'hp total');
  ok(Math.abs(count.hp1 - count.hp2) / (count.hp1 + count.hp2) < 0.04, '1 vs 2 hp should be even: ' + count.hp1 + ' / ' + count.hp2);
  eq(count.other, 0);
});

test('random rolls are reproducible from the state seed and advance the rng', () => {
  const L = Engine.compileLevel(baseTwo);
  const mk = () => { const s = Engine.initialState(baseTwo, { seed: 12345 }); s.item = 'random'; return s; };
  const a = Engine.useItem(L, mk());
  const b = Engine.useItem(L, mk());
  eq(JSON.stringify(a.state), JSON.stringify(b.state), 'same seed -> same outcome');
  ok(a.state.rng !== 12345, 'the rng advanced');
  const s1 = mk();
  Engine.useItem(L, s1);
  eq(s1.item, 'random', 'useItem does not mutate the input state');
  eq(s1.rng, 12345, 'useItem does not mutate the input rng');
  // a stream of two random items is also deterministic for a given seed
  const twice = (seed) => {
    let s = Engine.initialState(baseTwo, { seed }); s.item = 'random';
    s = Engine.useItem(L, s).state; s.item = 'random';
    return Engine.useItem(L, s).state;
  };
  eq(JSON.stringify(twice(777)), JSON.stringify(twice(777)), 'two rolls on the same seed match');
  eq(JSON.stringify(twice(777).rng) === JSON.stringify(twice(778).rng), false, 'neighbouring seeds diverge');
});

test('random use never consumes a turn or triggers a tracker; gate teleport lands next to the gate', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 0, c: 0 }]
  });
  const L = Engine.compileLevel(def);
  const found = findRandomSeed(def, ev => ev && ev.outcome === 'gate');
  eq(found.res.state.turnsUsed, 0);
  eq([found.res.state.enemies[0].r, found.res.state.enemies[0].c], [0, 0], 'gate teleport does not trigger tracker');
  const gate = { r: 0, c: 3 };
  eq(Math.abs(found.res.state.r - gate.r) + Math.abs(found.res.state.c - gate.c), 1, 'gate teleport lands orthogonally adjacent to gate');
  ok(hasEvent(found.res.events, 'teleport', e => e.kind === 'gate'));
  // every seed leaves the tracker where it was
  for (let seed = 1; seed <= 60; seed++) {
    const s = Engine.initialState(def, { seed }); s.item = 'random';
    const res = Engine.useItem(L, s);
    eq(res.state.turnsUsed, 0);
    eq([res.state.enemies[0].r, res.state.enemies[0].c], [0, 0], 'tracker untouched by random item (seed ' + seed + ')');
  }
});

test('gate outcome lands next to the gate, skips hazards, and resolves fruit / item pickup', () => {
  const def = lvl({
    planes: [plane('a', ['G...', '....', '....', '...S'])],
    env: [{ plane: 'a', r: 1, c: 0, type: 'trap' }],
    items: [{ plane: 'a', r: 0, c: 1, type: 'bomb' }]
  });
  const L = Engine.compileLevel(def);
  const found = findRandomSeed(def, ev => ev && ev.outcome === 'gate');
  const res = found.res;
  eq([res.state.r, res.state.c], [0, 1], 'only safe gate neighbour is (0,1), (1,0) is a trap');
  eq(res.state.item, 'bomb', 'item on landing cell is auto-picked after teleport');
  eq(res.state.items[k(L, 'a', 0, 1)], null);
  eq(res.state.status, 'playing');
  eq(res.state.turnsUsed, 0);
});

test('gate outcome excludes portals, ruins and enemies from the landing cell', () => {
  // gate (0,0): (1,0) enemy, (0,1) ruin -> no safe neighbour -> fallback -1 HP
  const def = lvl({
    planes: [plane('a', ['G...', '....', '....', '...S'])],
    env: [{ plane: 'a', r: 0, c: 1, type: 'ruin' }],
    enemies: [{ type: 'static', plane: 'a', r: 1, c: 0 }]
  });
  const L = Engine.compileLevel(def);
  const gateSeed = findRandomSeed(baseTwo, ev => ev && ev.outcome === 'gate');
  const s = Engine.initialState(def, { seed: gateSeed.seed }); s.item = 'random';
  const res = Engine.useItem(L, s);
  const ev = res.events.find(e => e.type === 'random');
  eq(ev.outcome, 'hp'); eq(ev.amount, 1); eq(ev.fallback, true);
  eq(res.state.hp, 2);
  eq([res.state.r, res.state.c], [3, 3]);
});

test('gate outcome eats a fruit it lands on', () => {
  const def = lvl({
    planes: [plane('a', ['G...', '....', '....', '...S'])],
    env: [
      { plane: 'a', r: 1, c: 0, type: 'trap' },
      { plane: 'a', r: 0, c: 1, type: 'fruit' }
    ]
  });
  const L = Engine.compileLevel(def);
  const found = findRandomSeed(def, ev => ev && ev.outcome === 'gate');
  let s = Engine.initialState(def, { seed: found.seed });
  s.hp = 2; s.item = 'random';
  const res = Engine.useItem(L, s);
  eq([res.state.r, res.state.c], [0, 1]);
  eq(res.state.hp, 3, 'fruit healed from 2 to 3');
  eq(res.state.env[k(L, 'a', 0, 1)], Engine.ENV.NONE, 'fruit consumed');
});

test('gate outcome falls back to -1 HP when no safe neighbour exists', () => {
  const safe = lvl({ planes: [plane('a', ['G...', '....', '....', '...S'])] });
  const blocked = lvl({
    planes: [plane('a', ['G...', '....', '....', '...S'])],
    env: [{ plane: 'a', r: 0, c: 1, type: 'trap' }, { plane: 'a', r: 1, c: 0, type: 'trap' }]
  });
  const found = findRandomSeed(safe, ev => ev && ev.outcome === 'gate');
  const L = Engine.compileLevel(blocked);
  const s = Engine.initialState(blocked, { seed: found.seed });
  s.item = 'random';
  const res = Engine.useItem(L, s);
  const ev = res.events.find(e => e.type === 'random');
  eq(ev.outcome, 'hp');
  eq(ev.amount, 1);
  eq(ev.fallback, true);
  eq(res.state.hp, 2);
  eq([res.state.r, res.state.c], [3, 3], 'player did not move');
  eq(res.state.status, 'playing');
});

test('portal outcome: new pair replaces both old pairs touching A or B; old partners elsewhere go dark', () => {
  // a: start (0,0), X.a at (0,1), gate (1,0), X.b at (2,3), Y.a at (3,3)
  // b: Y.b at (0,0); every other b cell is a trap, so B is forced to b(0,0).
  const def = lvl({
    planes: [
      plane('a', ['SP..', 'G...', '...P', '...P']),
      plane('b', ['PTTT', 'TTTT', 'TTTT', 'TTTT'], [5.8, 1.7, 0])
    ],
    portals: [
      { glyph: 'A', a: ['a', 0, 1], b: ['a', 2, 3] },   // X: partner on the same plane
      { glyph: 'B', a: ['a', 3, 3], b: ['b', 0, 0] }    // Y: B-side endpoint on the other plane
    ]
  });
  const L = Engine.compileLevel(def);
  const found = findRandomSeed(def, ev => ev && ev.outcome === 'portal');
  const s = found.res.state;
  const ev = found.res.events.find(e => e.type === 'random');
  eq(s.portals.length, 1, 'both old pairs replaced by one new pair');
  const pr = s.portals[0];
  eq(pr.a, { planeId: 'a', r: 0, c: 1 });
  eq(pr.b, { planeId: 'b', r: 0, c: 0 });
  eq(pr.glyph, 'A', 'freed glyph is reused (old A and B were both removed)');
  eq(Engine.portalAt(L, s, 'a', 2, 3), null, 'old partner of A lost its portal');
  eq(Engine.portalAt(L, s, 'a', 3, 3), null, 'old partner of B lost its portal');
  eq(ev.replaced.map(r => r.glyph).sort(), ['A', 'B']);
  eq(s.turnsUsed, 0);
  eq(s.status, 'playing');
  eq(s.env[k(L, 'b', 1, 1)], Engine.ENV.TRAP, 'terrain untouched');
  ok(hasEvent(found.res.events, 'portalCreated'));
  // the new portal works in both directions
  const step = Engine.applyMove(L, s, 'right');
  eq(step.state.planeId, 'b'); eq(step.state.r, 0); eq(step.state.c, 0);
  ok(hasEvent(step.events, 'portal', e => e.glyph === 'A'));
  // walking off b(0,0) onto the trapped b(0,1) resolves terrain normally (no hidden second portal)
  const step2 = Engine.applyMove(L, step.state, 'right');
  eq(step2.state.planeId, 'b'); eq(step2.state.hp, 2);
  ok(!hasEvent(step2.events, 'portal'));
});

test('portal outcome keeps unrelated portals intact and only removes the pair whose endpoint was overwritten', () => {
  // a: start (1,1), W on row 0 ((0,2)-(0,3)), X: (0,0)-(1,2), Z: b(1,0)-a(3,3), gate (2,0)
  const def = lvl({
    planes: [
      plane('a', ['PTPP', 'TSPT', 'GTTT', 'TTTP']),
      plane('b', ['TTTT', 'PTTT', 'TTTT', 'TTTT'], [5.8, 1.7, 0])
    ],
    portals: [
      { glyph: 'W', a: ['a', 0, 2], b: ['a', 0, 3] },
      { glyph: 'X', a: ['a', 0, 0], b: ['a', 1, 2] },
      { glyph: 'Z', a: ['a', 3, 3], b: ['b', 1, 0] }
    ]
  });
  const L = Engine.compileLevel(def);
  // A candidates around (1,1): (0,1) trap, (1,0) trap, (2,1) trap -> only (1,2) = X.a.
  // B candidates on b: only b(1,0) = Z.b (all other b cells are traps).
  const found = findRandomSeed(def, ev => ev && ev.outcome === 'portal');
  const s = found.res.state;
  eq(s.portals.length, 2, 'W survives, X and Z are replaced by one new pair');
  const fresh = s.portals.find(pr => pr.glyph === 'A');
  ok(fresh, 'new pair got the first free glyph');
  eq(fresh.a, { planeId: 'a', r: 1, c: 2 });
  eq(fresh.b, { planeId: 'b', r: 1, c: 0 });
  eq(Engine.portalAt(L, s, 'a', 0, 0), null, 'X partner lost its portal');
  eq(Engine.portalAt(L, s, 'a', 3, 3), null, 'Z partner lost its portal');
  eq(Engine.portalAt(L, s, 'a', 0, 2).glyph, 'W', 'unrelated portal untouched');
  eq(Engine.portalAt(L, s, 'a', 0, 3).glyph, 'W');
  eq(Engine.portalAt(L, s, 'b', 1, 0).glyph, 'A');
});

test('portal outcome falls back to -1 HP without a second plane', () => {
  const one = lvl({
    planes: [plane('a', ['S...', '....', '....', '...G'])]
  });
  const found = findRandomSeed(baseTwo, ev => ev && ev.outcome === 'portal');
  const L = Engine.compileLevel(one);
  const s = Engine.initialState(one, { seed: found.seed });
  s.item = 'random';
  const res = Engine.useItem(L, s);
  const ev = res.events.find(e => e.type === 'random');
  eq(ev.outcome, 'hp'); eq(ev.amount, 1); eq(ev.fallback, true);
  eq(res.state.hp, 2);
  eq(res.state.portals.length, 0);
  ok(!hasEvent(res.events, 'portalCreated'));
});

test('portal outcome falls back to -1 HP when no legal A or B cell exists (all candidates trapped)', () => {
  const def = lvl({
    planes: [
      plane('a', ['STTT', 'TTTT', 'TTTT', 'TTTG']),
      plane('b', ['TTTT', 'TTTT', 'TTTT', 'TTTT'], [5.8, 1.7, 0])
    ]
  });
  const L = Engine.compileLevel(def);
  const found = findRandomSeed(baseTwo, ev => ev && ev.outcome === 'portal');
  const s = Engine.initialState(def, { seed: found.seed });
  s.item = 'random';
  const res = Engine.useItem(L, s);
  const ev = res.events.find(e => e.type === 'random');
  eq(ev.outcome, 'hp'); eq(ev.amount, 1); eq(ev.fallback, true);
  eq(res.state.hp, 2);
  eq(res.state.portals.length, 0);
});

test('blind outcome: 3 moves of blindness, no turn spent, no tracker move', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 0, c: 0 }]
  });
  const L = Engine.compileLevel(def);
  const found = findRandomSeed(def, ev => ev && ev.outcome === 'blind');
  const res = found.res;
  eq(res.state.blindMoves, 3);
  ok(hasEvent(res.events, 'blind', e => e.moves === 3));
  eq(res.state.turnsUsed, 0);
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [0, 0]);
  eq([res.state.r, res.state.c], [3, 0]);
});

test('hp outcome: loses 1-2 HP, killing blow sets failReason hp; tracker is not triggered', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 0, c: 0 }]
  });
  const L = Engine.compileLevel(def);
  const one = findRandomSeed(def, ev => ev && ev.outcome === 'hp' && ev.amount === 1);
  let res = Engine.useItem(L, one.res.state);
  eq(res.state.hp, 2);
  eq(res.state.status, 'playing');
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [0, 0], 'tracker untouched after hp loss');
  eq(res.state.turnsUsed, 0);

  const two = findRandomSeed(def, ev => ev && ev.outcome === 'hp' && ev.amount === 2);
  let s = Engine.initialState(def, { seed: two.seed }); s.item = 'random'; s.hp = 1;
  res = Engine.useItem(L, s);
  eq(res.state.hp, 0);
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'hp');
  ok(hasEvent(res.events, 'fail', e => e.reason === 'hp'));
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [0, 0]);
  eq(res.state.turnsUsed, 0);
});

/* ------------------------------------------------------------------ */
/* Ruin                                                                */
/* ------------------------------------------------------------------ */

section('Ruin countdown');

const RUIN = lvl({
  planes: [plane('a', ['....', '....', '....', 'S..G'])],
  env: [{ plane: 'a', r: 3, c: 1, type: 'ruin' }]
});

test('standing on ruin counts up; 2.5s drains all HP with failReason ruin', () => {
  const L = Engine.compileLevel(RUIN);
  let s = Engine.initialState(RUIN, { seed: 1 });
  let res = Engine.applyMove(L, s, 'right');
  s = res.state;
  ok(hasEvent(res.events, 'ruinEnter'));
  eq(s.ruinElapsed, 0);
  ok(Engine.playerOnRuin(L, s));
  ok(!hasEvent(res.events, 'fail'), 'arriving on ruin never fails immediately');

  res = Engine.advanceTime(L, s, 1.0);
  s = res.state;
  eq(s.ruinElapsed, 1.0);
  eq(s.status, 'playing');
  eq(s.hp, 3);

  res = Engine.advanceTime(L, s, 1.49);
  s = res.state;
  eq(s.status, 'playing');
  eq(s.hp, 3);
  ok(s.ruinElapsed < Engine.RUIN_SECONDS);

  res = Engine.advanceTime(L, s, 0.02);
  s = res.state;
  eq(s.ruinElapsed, Engine.RUIN_SECONDS);
  eq(s.status, 'lost');
  eq(s.failReason, 'ruin');
  eq(s.hp, 0, 'all HP is lost, not just one');
  ok(hasEvent(res.events, 'ruinTimeout'));
  ok(hasEvent(res.events, 'fail', e => e.reason === 'ruin'));
  eq(s.turnsUsed, 1, 'failing by ruin adds no turns');
  // once lost, further time does nothing
  eq(Engine.advanceTime(L, s, 5).state, s);
});

test('leaving ruin resets the countdown; returning starts again from zero', () => {
  const L = Engine.compileLevel(RUIN);
  let s = Engine.applyMove(L, Engine.initialState(RUIN, { seed: 1 }), 'right').state;
  s = Engine.advanceTime(L, s, 2.3).state;
  eq(s.status, 'playing');
  s = Engine.applyMove(L, s, 'up').state;                 // step off the ruin to (2,1)
  eq(s.ruinElapsed, 0);
  ok(!Engine.playerOnRuin(L, s));
  const res = Engine.advanceTime(L, s, 10);
  eq(res.state, s, 'nothing to advance off ruin without patrols');
  eq(res.state.status, 'playing');
  s = Engine.applyMove(L, s, 'down').state;               // back onto the ruin
  eq(s.ruinElapsed, 0, 'stepping back on resets elapsed');
  eq(s.hp, 3);
  s = Engine.advanceTime(L, s, 2.49).state;
  eq(s.status, 'playing');
  s = Engine.advanceTime(L, s, 0.02).state;
  eq(s.status, 'lost');
  eq(s.failReason, 'ruin');
});

test('dt <= 0 is ignored; a ruin on another plane does not tick', () => {
  const L = Engine.compileLevel(RUIN);
  const s = Engine.applyMove(L, Engine.initialState(RUIN, { seed: 1 }), 'right').state;
  eq(Engine.advanceTime(L, s, 0).state, s);
  eq(Engine.advanceTime(L, s, -1).state, s);
  ok(Engine.advanceTime(L, s, 0.5).state.ruinElapsed > 0);

  const two = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    env: [{ plane: 'a', r: 0, c: 0, type: 'ruin' }]
  });
  const L2 = Engine.compileLevel(two);
  let t = Engine.initialState(two, { seed: 1 });
  ok(Engine.playerOnRuin(L2, t));
  t = Engine.advanceTime(L2, t, 1.0).state;
  eq(t.ruinElapsed, 1.0);
  t = Engine.applyMove(L2, t, 'right').state;   // portal to plane b
  eq(t.planeId, 'b'); eq(t.ruinElapsed, 0);
  const res = Engine.advanceTime(L2, t, 5);
  eq(res.state.status, 'playing');
  eq(res.state.ruinElapsed, 0);
});

test('leaving a ruin cell through a portal resets the timer', () => {
  const def = lvl({
    planes: [
      plane('a', ['S.P.', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 2], b: ['b', 0, 0] }],
    env: [{ plane: 'a', r: 0, c: 1, type: 'ruin' }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state;
  ok(Engine.playerOnRuin(L, s));
  s = Engine.advanceTime(L, s, 2.0).state;
  s = Engine.applyMove(L, s, 'right').state;
  eq(s.planeId, 'b');
  eq(s.ruinElapsed, 0);
  eq(Engine.advanceTime(L, s, 5).state.status, 'playing');
});

test('item use never pauses the ruin timer: reverse leaves the ruin under the player alone', () => {
  const def = lvl({
    planes: [plane('a', ['....', '....', '....', 'S..G'])],
    env: [{ plane: 'a', r: 3, c: 1, type: 'ruin' }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state;
  s = Engine.advanceTime(L, s, 2.0).state;
  eq(s.ruinElapsed, 2.0);
  s.item = 'reverse';
  s = Engine.useItem(L, s).state;
  eq(Engine.playerOnRuin(L, s), true, 'reverse never touches the cell under the player');
  eq(Engine.advanceTime(L, s, 0.6).state.failReason, 'ruin', 'timer kept running to 2.5s');
});

/* ------------------------------------------------------------------ */
/* Enemies                                                             */
/* ------------------------------------------------------------------ */

section('Enemies: static, tracker, patrol');

test('static enemy contact fails immediately even at full HP', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    enemies: [{ type: 'static', plane: 'a', r: 3, c: 1 }]
  });
  const L = Engine.compileLevel(def);
  const res = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right');
  ok(res.moved);
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'enemy');
  eq(res.state.hp, 3, 'enemy contact does not just subtract HP');
  eq(res.state.turnsUsed, 1);
  ok(hasEvent(res.events, 'enemyContact', e => e.enemyType === 'static'));
  ok(hasEvent(res.events, 'fail', e => e.reason === 'enemy'));
});

test('tracker is greedy on the longer axis and dies on a trap, consuming it', () => {
  // Same geometry as level 13: tracker (0,1), trap (2,2), start (3,0), gate (0,3).
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    env: [{ plane: 'a', r: 2, c: 2, type: 'trap' }],
    enemies: [{ type: 'tracker', plane: 'a', r: 0, c: 1 }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s = Engine.applyMove(L, s, 'right').state;   // player (3,1); tracker (0,1) -> (1,1)
  eq([s.enemies[0].r, s.enemies[0].c], [1, 1]);
  eq(s.enemies[0].alive, true);
  s = Engine.applyMove(L, s, 'right').state;   // player (3,2); tracker (1,1) -> (2,1)
  eq([s.enemies[0].r, s.enemies[0].c], [2, 1]);
  let res = Engine.applyMove(L, s, 'right');   // player (3,3); tracker (2,1) -> (2,2) trap, dies
  s = res.state;
  eq(s.enemies[0].alive, false);
  eq(s.env[k(L, 'a', 2, 2)], Engine.ENV.NONE, 'trap consumed by tracker');
  ok(hasEvent(res.events, 'enemyKilled', e => e.enemyType === 'tracker'));
  eq(s.status, 'playing');
  eq(s.turnsUsed, 3);
  ok(!hasEvent(res.events, 'enemyContact'));
  // no tracker left to interfere
  s = Engine.applyMove(L, s, 'up').state;
  s = Engine.applyMove(L, s, 'up').state;
  res = Engine.applyMove(L, s, 'up');
  eq(res.state.status, 'won');
});

test('tracker steps onto the player: failure with failReason enemy at full HP', () => {
  const def = lvl({
    planes: [plane('a', ['...G', '....', '....', 'S...'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 2, c: 1 }]
  });
  const L = Engine.compileLevel(def);
  const res = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right');
  eq(res.state.r, 3); eq(res.state.c, 1);
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'enemy');
  eq(res.state.hp, 3);
  ok(hasEvent(res.events, 'enemyContact', e => e.enemyType === 'tracker'));
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [3, 1]);
});

test('tracker prefers the longer axis, falls back to the other axis, and stays put when both are blocked', () => {
  // Player (3,1) after moving right from (3,0) in every case below.
  // (a) longer axis blocked -> uses the shorter axis.
  //     Tracker (1,0), static at (2,0) blocks the vertical step. dr=2 (down, longer), dc=1 (right, shorter)
  //     -> steps right to (1,1).
  const defA = lvl({
    planes: [plane('a', ['....', '....', '....', 'S..G'])],
    enemies: [
      { type: 'tracker', plane: 'a', r: 1, c: 0 },
      { type: 'static', plane: 'a', r: 2, c: 0 }
    ]
  });
  const LA = Engine.compileLevel(defA);
  let s = Engine.applyMove(LA, Engine.initialState(defA, { seed: 1 }), 'right').state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 1], 'longer axis blocked -> shorter axis');

  // (b) both reducing axes blocked -> stays put
  const defB = lvl({
    planes: [plane('a', ['....', '....', '....', 'S..G'])],
    enemies: [
      { type: 'tracker', plane: 'a', r: 2, c: 2 },
      { type: 'static', plane: 'a', r: 3, c: 2 },
      { type: 'static', plane: 'a', r: 2, c: 1 }
    ]
  });
  const LB = Engine.compileLevel(defB);
  s = Engine.applyMove(LB, Engine.initialState(defB, { seed: 1 }), 'right').state;
  eq(s.status, 'playing');
  eq([s.enemies[0].r, s.enemies[0].c], [2, 2], 'tracker had no free reducing step');

  // (c) larger axis is horizontal -> horizontal first even when vertical would also reduce
  const defC = lvl({
    planes: [plane('a', ['....', '....', '....', 'S..G'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 2, c: 3 }]
  });
  const LC = Engine.compileLevel(defC);
  s = Engine.applyMove(LC, Engine.initialState(defC, { seed: 1 }), 'right').state;  // player (3,1): dr=1, dc=-2
  eq([s.enemies[0].r, s.enemies[0].c], [2, 2], 'horizontal axis is longer -> left');
});

test('trackers only react on the plane the player just moved on', () => {
  const two = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    enemies: [{ type: 'tracker', plane: 'a', r: 2, c: 3 }]
  });
  const L = Engine.compileLevel(two);
  const t = Engine.applyMove(L, Engine.initialState(two, { seed: 1 }), 'right').state; // portal -> plane b
  eq(t.planeId, 'b');
  eq([t.enemies[0].r, t.enemies[0].c], [2, 3], 'tracker on the abandoned plane did not move');

  // and a tracker on the arrival plane does react to the portal step
  const two3 = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    env: [{ plane: 'b', r: 2, c: 2, type: 'trap' }],
    enemies: [{ type: 'tracker', plane: 'b', r: 2, c: 3 }]
  });
  const L3 = Engine.compileLevel(two3);
  // player lands on b(0,0); tracker at b(2,3): dr=-2, dc=-3 -> horizontal first -> left to (2,2) trap -> dies
  const t3 = Engine.applyMove(L3, Engine.initialState(two3, { seed: 1 }), 'right').state;
  eq(t3.planeId, 'b');
  eq(t3.enemies[0].alive, false);
  eq(t3.env[k(L3, 'b', 2, 2)], Engine.ENV.NONE, 'trap eaten');
});

test('reaching the gate wins before the tracker phase runs', () => {
  const def = lvl({
    planes: [plane('a', ['....', '....', '....', 'SG..'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 2, c: 0 }]
  });
  const L = Engine.compileLevel(def);
  const res = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right');
  eq(res.state.status, 'won');
  ok(hasEvent(res.events, 'win'));
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [2, 0], 'tracker did not get a move after the win');
  eq(res.state.enemies[0].hopT, res.state.enemies[0].hopDur, 'tracker never hopped');
});

test('patrol moves every interval in real time (pingpong and loop) and ignores traps', () => {
  const def = lvl({
    planes: [plane('a', ['....', '....', 'S...', '...G'])],
    env: [{ plane: 'a', r: 1, c: 1, type: 'trap' }],
    enemies: [{ type: 'patrol', plane: 'a', interval: 1.0, mode: 'pingpong', path: [[1, 0], [1, 1], [1, 2]] }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0]);
  let res = Engine.advanceTime(L, s, 0.99);
  s = res.state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0]);
  eq(res.events.length, 0);
  res = Engine.advanceTime(L, s, 0.02);
  s = res.state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 1]);
  ok(hasEvent(res.events, 'enemyMove', e => e.enemyType === 'patrol'));
  ok(hasEvent(res.events, 'enemyMove', e => e.r === 1 && e.c === 1), 'move event carries the new cell');
  eq(s.env[k(L, 'a', 1, 1)], Engine.ENV.TRAP, 'patrol does not consume the trap it walks over');
  s = Engine.advanceTime(L, s, 1.0).state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 2]);
  s = Engine.advanceTime(L, s, 1.0).state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 1], 'pingpong bounces at the end');
  s = Engine.advanceTime(L, s, 1.0).state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0]);
  s = Engine.advanceTime(L, s, 1.0).state;
  eq([s.enemies[0].r, s.enemies[0].c], [1, 1]);

  const loopDef = lvl({
    planes: [plane('a', ['....', '....', 'S...', '...G'])],
    enemies: [{ type: 'patrol', plane: 'a', interval: 0.5, mode: 'loop', path: [[1, 0], [1, 1], [1, 2], [1, 3]] }]
  });
  const LL = Engine.compileLevel(loopDef);
  let t = Engine.initialState(loopDef, { seed: 1 });
  const seq = [];
  for (let i = 0; i < 5; i++) { t = Engine.advanceTime(LL, t, 0.5).state; seq.push(t.enemies[0].c); }
  eq(seq, [1, 2, 3, 0, 1], 'loop wraps around');

  // large dt that spans several intervals advances by the correct number of steps
  t = Engine.initialState(loopDef, { seed: 1 });
  t = Engine.advanceTime(LL, t, 1.26).state;
  eq(t.enemies[0].c, 2, 'two full hops in 1.26s at 0.5s interval');
  ok(Math.abs(t.enemies[0].timer - 0.26) < 1e-9, 'leftover timer kept');
});

test('items and turns do not move patrols, but patrols keep marching while the player stands still', () => {
  const def = lvl({
    planes: [plane('a', ['....', '....', 'S...', '...G'])],
    items: [{ plane: 'a', r: 2, c: 1, type: 'bomb' }],
    enemies: [{ type: 'patrol', plane: 'a', interval: 0.9, mode: 'loop', path: [[1, 0], [1, 1], [1, 2]] }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.initialState(def, { seed: 1 });
  s = Engine.applyMove(L, s, 'right').state;   // pick bomb at (2,1)
  eq(s.item, 'bomb');
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0], 'player moves do not tick the patrol clock');
  s = Engine.useItem(L, s).state;              // bomb turns (1,1),(2,0),(2,2),(3,1) into ruin
  eq([s.enemies[0].r, s.enemies[0].c], [1, 0], 'item use does not tick the patrol clock');
  s = Engine.advanceTime(L, s, 0.9).state;     // patrol (1,0) -> (1,1), which is now ruin: it ignores terrain
  eq([s.enemies[0].r, s.enemies[0].c], [1, 1]);
  eq(s.status, 'playing');
});

test('patrol contact fails: walking into it, and it walking onto the player', () => {
  const def = lvl({
    planes: [plane('a', ['....', '....', 'S...', '...G'])],
    enemies: [{ type: 'patrol', plane: 'a', interval: 1.0, mode: 'pingpong', path: [[1, 0], [1, 1]] }]
  });
  const L = Engine.compileLevel(def);
  // walk into it: start (2,0) -> up to (1,0) where the patrol starts
  let res = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'up');
  eq(res.state.status, 'lost'); eq(res.state.failReason, 'enemy'); eq(res.state.hp, 3);
  ok(hasEvent(res.events, 'enemyContact', e => e.enemyType === 'patrol'));

  // get walked into: player steps to (2,1) while the patrol is still at (1,1), then time passes
  const def2 = lvl({
    planes: [plane('a', ['....', '....', '....', 'S..G'])],
    enemies: [{ type: 'patrol', plane: 'a', interval: 1.0, mode: 'pingpong', path: [[1, 1], [2, 1]] }]
  });
  const L2 = Engine.compileLevel(def2);
  let v = Engine.applyMove(L2, Engine.initialState(def2, { seed: 1 }), 'up').state;     // (2,0)
  v = Engine.applyMove(L2, v, 'right').state;                                            // (2,1) empty (patrol at (1,1))
  eq(v.status, 'playing');
  const r = Engine.advanceTime(L2, v, 1.0);             // patrol (1,1) -> (2,1) = player cell
  eq(r.state.status, 'lost');
  eq(r.state.failReason, 'enemy');
  eq(r.state.hp, 3);
  ok(hasEvent(r.events, 'enemyContact', e => e.enemyType === 'patrol'));
  eq(r.state.turnsUsed, 2, 'real-time contact adds no turns');
  ok(hasEvent(r.events, 'fail', e => e.reason === 'enemy'));
});

test('patrol keeps moving while the player is on another plane', () => {
  const def = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    enemies: [{ type: 'patrol', plane: 'a', interval: 1.0, mode: 'loop', path: [[2, 0], [2, 1]] }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state;
  eq(s.planeId, 'b');
  s = Engine.advanceTime(L, s, 1.0).state;
  eq(s.enemies[0].c, 1, 'patrol on plane a still moved');
  eq(s.enemies[0].planeId, 'a');
});

test('patrol passing over the same (r,c) on another plane never touches the player', () => {
  const def = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    // Player walks a(0,0) -> a(0,1) portal -> b(0,0) -> b(0,1). Patrol on plane a marches a(0,2) and a(0,3).
    enemies: [{ type: 'patrol', plane: 'a', interval: 0.5, mode: 'pingpong', path: [[0, 2], [0, 3]] }]
  });
  const L = Engine.compileLevel(def);
  let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state; // -> b(0,0)
  eq(s.planeId, 'b');
  s = Engine.applyMove(L, s, 'right').state;                                          // -> b(0,1)
  eq([s.planeId, s.r, s.c], ['b', 0, 1]);
  for (let i = 0; i < 8; i++) {
    s = Engine.advanceTime(L, s, 0.25).state;
    eq(s.status, 'playing', 'patrol on plane a never touches the player on plane b');
  }
  eq([s.enemies[0].r, s.enemies[0].c], [0, 2], 'patrol really did cycle on plane a');
  ok(s.enemies[0].planeId === 'a');
});

/* ------------------------------------------------------------------ */
/* Turn limits, fail reasons, portal moves                             */
/* ------------------------------------------------------------------ */

section('Turns, priorities, fail reasons, portals');

test('reaching the gate on the last allowed turn wins; otherwise running out of turns fails with failReason turns', () => {
  const winDef = lvl({ limit: 2, planes: [plane('a', ['....', '....', '....', 'S.G.'])] });
  const Lw = Engine.compileLevel(winDef);
  let s = Engine.initialState(winDef, { seed: 1 });
  s = Engine.applyMove(Lw, s, 'right').state;
  let res = Engine.applyMove(Lw, s, 'right');
  eq(res.state.status, 'won');
  eq(res.state.turnsUsed, 2);
  ok(hasEvent(res.events, 'win'));
  ok(!hasEvent(res.events, 'fail'));

  const loseDef = lvl({ limit: 1, planes: [plane('a', ['....', '....', '....', 'S.G.'])] });
  const Ll = Engine.compileLevel(loseDef);
  res = Engine.applyMove(Ll, Engine.initialState(loseDef, { seed: 1 }), 'right');
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'turns');
  eq(res.state.hp, 3);
  eq(res.state.turnsUsed, 1);
  ok(hasEvent(res.events, 'fail', e => e.reason === 'turns'));
  // no moves accepted after the game ended
  eq(Engine.applyMove(Ll, res.state, 'right').moved, false);
});

test('turn-limit failure happens before the tracker phase', () => {
  const def = lvl({
    limit: 1,
    planes: [plane('a', ['....', '....', '....', 'S..G'])],
    enemies: [{ type: 'tracker', plane: 'a', r: 2, c: 1 }]
  });
  const L = Engine.compileLevel(def);
  const res = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right');
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'turns');
  eq([res.state.enemies[0].r, res.state.enemies[0].c], [2, 1], 'tracker did not move on the turn-limit failure');
});

test('trap damage of the last HP fails with failReason hp; trap is consumed', () => {
  const def = lvl({
    limit: 9,
    planes: [plane('a', ['....', '....', '....', 'ST.G'])]
  });
  const L = Engine.compileLevel(def);
  const s = Engine.initialState(def, { seed: 1 });
  s.hp = 1;
  const res = Engine.applyMove(L, s, 'right');
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'hp');
  eq(res.state.hp, 0);
  eq(res.state.env[k(L, 'a', 3, 1)], Engine.ENV.NONE);
  ok(hasEvent(res.events, 'trap'));
  ok(hasEvent(res.events, 'fail', e => e.reason === 'hp'));
});

test('the four fail reasons are distinct and stable', () => {
  const reasons = new Set();
  // hp
  {
    const def = lvl({ planes: [plane('a', ['....', '....', '....', 'ST.G'])] });
    const L = Engine.compileLevel(def); const s = Engine.initialState(def, { seed: 1 }); s.hp = 1;
    reasons.add(Engine.applyMove(L, s, 'right').state.failReason);
  }
  // turns
  {
    const def = lvl({ limit: 1, planes: [plane('a', ['....', '....', '....', 'S.G.'])] });
    reasons.add(Engine.applyMove(Engine.compileLevel(def), Engine.initialState(def, { seed: 1 }), 'right').state.failReason);
  }
  // enemy
  {
    const def = lvl({ planes: [plane('a', ['...G', '....', '....', 'S...'])], enemies: [{ type: 'static', plane: 'a', r: 3, c: 1 }] });
    reasons.add(Engine.applyMove(Engine.compileLevel(def), Engine.initialState(def, { seed: 1 }), 'right').state.failReason);
  }
  // ruin
  {
    const def = lvl({ planes: [plane('a', ['....', '....', '....', 'S..G'])], env: [{ plane: 'a', r: 3, c: 1, type: 'ruin' }] });
    const L = Engine.compileLevel(def);
    let s = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right').state;
    reasons.add(Engine.advanceTime(L, s, 2.5).state.failReason);
  }
  eq([...reasons].sort(), ['enemy', 'hp', 'ruin', 'turns']);
});

test('portal steps cost exactly 1 turn, carry you to the paired cell, resolve the landing cell, and do not chain', () => {
  const def = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '...F'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    env: [{ plane: 'b', r: 3, c: 3, type: 'fruit' }]
  });
  const L = Engine.compileLevel(def);
  const res = Engine.applyMove(L, Engine.initialState(def, { seed: 1 }), 'right');
  eq(res.state.planeId, 'b'); eq(res.state.r, 0); eq(res.state.c, 0);
  eq(res.state.turnsUsed, 1);
  ok(hasEvent(res.events, 'portal', e => e.glyph === 'A'));
  eq(res.state.status, 'playing');

  // a portal whose exit is adjacent to a second portal does not chain: stepping back onto b(0,0) returns to a(0,1)
  const back = Engine.applyMove(L, res.state, 'up');
  eq(back.moved, false, 'bumping off the board is not a move');
  const s2 = Engine.applyMove(L, res.state, 'down').state; // b(1,0)
  const s3 = Engine.applyMove(L, s2, 'up').state;            // onto portal b(0,0) -> a(0,1) only
  eq(s3.planeId, 'a'); eq(s3.r, 0); eq(s3.c, 1);
  eq(s3.turnsUsed, 3);
});

test('terrain cannot be declared on a portal cell, and walking off an exit onto a trap hurts normally', () => {
  const bad = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', '....', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }],
    env: [{ plane: 'b', r: 0, c: 0, type: 'trap' }]
  });
  assert.throws(() => Engine.compileLevel(bad), /portal/);
  const okDef = lvl({
    planes: [
      plane('a', ['SP..', '....', '....', '...G']),
      plane('b', ['P...', 'T...', '....', '....'], [5.8, 1.7, 0])
    ],
    portals: [{ glyph: 'A', a: ['a', 0, 1], b: ['b', 0, 0] }]
  });
  const L = Engine.compileLevel(okDef);
  let s = Engine.applyMove(L, Engine.initialState(okDef, { seed: 1 }), 'right').state; // -> b(0,0)
  eq(s.hp, 3);
  s = Engine.applyMove(L, s, 'down').state; // b(1,0) trap
  eq(s.hp, 2);
});

/* ------------------------------------------------------------------ */
/* Levels + solver regression                                          */
/* ------------------------------------------------------------------ */

section('Levels and solver');

test('all 15 levels are valid and solvable within their turn limits', () => {
  eq(LEVELS.length, 15);
  for (const raw of LEVELS) {
    Engine.compileLevel(raw);
    const s = Solver.solve(raw);
    ok(s.solvable, raw.id + ' should be solvable');
    ok(s.par <= raw.limit, raw.id + ' par ' + s.par + ' exceeds limit ' + raw.limit);
  }
});

test('original 8 levels keep their shortest solutions and data', () => {
  const expected = [6, 6, 6, 6, 5, 10, 15, 19];
  for (let i = 0; i < 8; i++) {
    const s = Solver.solve(LEVELS[i], { allowItems: false });
    ok(s.solvable, 'L' + (i + 1) + ' solvable');
    eq(s.par, expected[i], 'L' + (i + 1) + ' par');
    ok(!LEVELS[i].env && !LEVELS[i].items && !LEVELS[i].enemies, 'L' + (i + 1) + ' keeps legacy data shape');
  }
});

test('new levels require their taught mechanics (move-only vs item solutions)', () => {
  const l9 = Solver.solve(LEVELS[8], { allowItems: false });
  eq(l9.solvable, false, 'L9 must need reverse');
  eq(Solver.solve(LEVELS[8]).par, 6);
  ok(Solver.solve(LEVELS[8]).path.includes('use:reverse'));
  const l10 = Solver.solve(LEVELS[9], { allowItems: false });
  eq(l10.solvable, false, 'L10 must need bomb');
  eq(Solver.solve(LEVELS[9]).par, 6);
  ok(Solver.solve(LEVELS[9]).path.includes('use:bomb'));
  const l11 = Solver.solve(LEVELS[10]);
  eq(l11.par, 6, 'L11 par');
  const l13 = Solver.solve(LEVELS[12]);
  eq(l13.par, 6, 'L13 par');
  eq(l13.finalState.enemies[0].alive, false, 'L13 tracker must die on the trap');
  const l14 = Solver.solve(LEVELS[13], { allowItems: false });
  eq(l14.solvable, true, 'L14 must be winnable without gambling on the random item');
  eq(l14.par, 6);
  const l15 = Solver.solve(LEVELS[14], { allowItems: false });
  eq(l15.solvable, false, 'L15 must need items');
  eq(Solver.solve(LEVELS[14]).par, 12);
});

/* ------------------------------------------------------------------ */
/* Real-time playthroughs                                              */
/* ------------------------------------------------------------------ */

section('Real-time playthroughs');

test('L12 can be cleared by crossing the patrol row during a gap', () => {
  const raw = LEVELS[11];
  const L = Engine.compileLevel(raw);
  let s = Engine.initialState(raw, { seed: 1 });
  // Patrol cycle: (1,0) -> (1,1) -> (1,2) -> (1,3) -> (1,2) -> (1,1) ... every 0.9s.
  let res = play(L, s, ['up']); s = res.state;                       // (2,1)
  res = play(L, s, [['wait', 1.0]]); s = res.state;
  ok(s.status === 'playing', 'waiting at (2,1) is safe');
  let guard = 0;
  while (!(s.enemies[0].c === 2 && s.enemies[0].dir === 1) && guard++ < 1000) {
    res = play(L, s, [['wait', 1 / 60]]);
    s = res.state;
    if (s.status !== 'playing') throw new Error('unexpected fail while waiting');
  }
  ok(guard < 1000, 'patrol reached (1,2) going right');
  res = play(L, s, ['up', 'up', 'right']); // (2,1)->(1,1)->(0,1)->(0,2) gate
  eq(res.state.status, 'won');
  eq(res.state.turnsUsed, 4);
});

test('L12 patrol catches a player who lingers on the patrol row', () => {
  const raw = LEVELS[11];
  const L = Engine.compileLevel(raw);
  let s = Engine.initialState(raw, { seed: 1 });
  let res = play(L, s, ['up', 'up']);     // (2,1) -> (1,1) on the patrol row
  s = res.state;
  eq(s.status, 'playing');
  res = play(L, s, [['wait', 3.0]]);      // patrol sweeps into (1,1) eventually
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'enemy');
  eq(res.state.hp, 3);
});

test('L13 full playthrough: three steps right kill the tracker, three steps up win', () => {
  const raw = LEVELS[12];
  const L = Engine.compileLevel(raw);
  let s = Engine.initialState(raw, { seed: 1 });
  let res = play(L, s, ['right', 'right', 'right']);
  eq(res.state.enemies[0].alive, false);
  eq(res.state.status, 'playing');
  const fin = play(L, res.state, ['up', 'up', 'up']);
  eq(fin.state.status, 'won');
  eq(fin.state.turnsUsed, 6);
});

test('L13 without the trap the tracker catches the player (trap is what makes the level work)', () => {
  const stripped = Object.assign({}, LEVELS[12], { env: [] });
  // drop the memoised compile result by cloning the raw object with fresh identity
  const raw = JSON.parse(JSON.stringify(stripped));
  const L = Engine.compileLevel(raw);
  const s = Engine.initialState(raw, { seed: 1 });
  const res = play(L, s, ['right', 'right', 'right', 'up', 'up', 'up']);
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'enemy');
});

test('L9 reverse run: pick up reverse, flip traps to fruit, heal, reach the gate', () => {
  const raw = LEVELS[8];
  const L = Engine.compileLevel(raw);
  let s = Engine.initialState(raw, { seed: 1 });
  // Start (3,0). up -> (2,0) trap (hp 2); right -> (2,1) picks reverse; up -> (1,1) trap (hp 1);
  // use reverse at (1,1): (0,1) trap->fruit, (2,1) plain->ruin, (1,0) plain->ruin, (1,2) trap->fruit
  let res = play(L, s, ['up', 'right', 'up']);
  s = res.state;
  eq(s.hp, 1); eq(s.item, 'reverse'); eq(s.turnsUsed, 3);
  res = play(L, s, ['use']);
  s = res.state;
  eq(s.env[k(L, 'paper', 0, 1)], Engine.ENV.FRUIT, 'trap above -> fruit');
  eq(s.env[k(L, 'paper', 1, 2)], Engine.ENV.FRUIT, 'trap right -> fruit');
  eq(s.env[k(L, 'paper', 1, 0)], Engine.ENV.FRUIT, 'trap left -> fruit');
  eq(s.env[k(L, 'paper', 2, 1)], Engine.ENV.RUIN, 'plain below (former item cell) -> ruin');
  // up onto fruit (0,1) heals to 2; right onto the remaining trap (0,2) costs 1; right to gate (0,3)
  res = play(L, s, ['up', 'right', 'right']);
  eq(res.state.status, 'won');
  eq(res.state.hp, 1);
  eq(res.state.turnsUsed, 6);
  eq(Solver.analyze(LEVELS[8]).solvable, true);
});

test('L10 bomb run: bomb at (1,1) opens the way to the gate and the ruin is crossed without stopping', () => {
  const raw = LEVELS[9];
  const L = Engine.compileLevel(raw);
  let s = Engine.initialState(raw, { seed: 1 });
  // Start (3,3). left -> (3,2) trap (hp 2); left -> (3,1) picks bomb; up -> (2,1) trap (hp 1); up -> (1,1)
  let res = play(L, s, ['left', 'left', 'up', 'up']);
  s = res.state;
  eq(s.hp, 1); eq(s.item, 'bomb'); eq(s.turnsUsed, 4);
  res = play(L, s, ['use']);
  s = res.state;
  eq(s.item, null);
  eq(s.env[k(L, 'paper', 0, 1)], Engine.ENV.RUIN, 'bomb turned the last trap into ruin');
  eq(s.env[k(L, 'paper', 1, 0)], Engine.ENV.RUIN);
  // up onto ruin (0,1), then left to gate (0,0): quick enough
  res = play(L, s, [['wait', 1.0], 'up', ['wait', 0.5], 'left']);
  eq(res.state.status, 'won');
  eq(res.state.turnsUsed, 6);
  eq(res.state.hp, 1);
});

test('L10 lingering on the bomb-made ruin fails by ruin timeout', () => {
  const raw = LEVELS[9];
  const L = Engine.compileLevel(raw);
  let res = play(L, Engine.initialState(raw, { seed: 1 }), ['left', 'left', 'up', 'up', 'use', 'up']);
  let s = res.state;                       // standing on ruin (0,1)
  eq(s.status, 'playing');
  res = play(L, s, [['wait', 2.4]]);
  eq(res.state.status, 'playing', 'still alive at 2.4s');
  res = play(L, res.state, [['wait', 0.2]]);
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'ruin');
  eq(res.state.hp, 0);
  eq(res.state.turnsUsed, 5, 'ruin death adds no turns');
});

test('L15 full real-time route: bomb, portal, reverse, tracker eaten by the trap, patrol gap, gate', () => {
  const raw = LEVELS[14];
  const L = Engine.compileLevel(raw);
  let s = Engine.initialState(raw, { seed: 1 });
  // Ground: S(3,3) -> left (3,2 trap) -> left (3,1 bomb) -> up (2,1 trap) -> up (1,1)
  let res = play(L, s, ['left', 'left', 'up', 'up']);
  s = res.state;
  eq(s.hp, 1); eq(s.item, 'bomb'); eq(s.turnsUsed, 4);
  ok(s.enemies.some(e => e.type === 'patrol' && e.planeId === 'upper'));
  res = play(L, s, ['use']); s = res.state;            // bomb at (1,1)
  eq(s.item, null);
  eq(s.env[k(L, 'ground', 0, 1)], Engine.ENV.RUIN);
  res = play(L, s, ['up', 'left']); s = res.state;      // (0,1) ruin -> (0,0) portal -> upper (3,0)
  eq(s.status, 'playing');
  eq(s.planeId, 'upper'); eq(s.r, 3); eq(s.c, 0);
  eq(s.turnsUsed, 6);
  eq(s.ruinElapsed, 0);
  // arriving on the upper plane is a successful move: the tracker at (3,3) closes in to (3,2), a trap, and dies
  const tracker = s.enemies.find(e => e.type === 'tracker');
  eq(tracker.alive, false, 'tracker died on (3,2)');
  eq(s.env[k(L, 'upper', 3, 2)], Engine.ENV.NONE, 'trap consumed');
  // Upper: up to (2,0), pick reverse
  res = play(L, s, ['up']); s = res.state;
  eq(s.item, 'reverse'); eq(s.turnsUsed, 7);
  res = play(L, s, ['use']); s = res.state;
  eq(s.env[k(L, 'upper', 2, 1)], Engine.ENV.FRUIT, 'reverse turned the trap into a fruit');
  eq(s.env[k(L, 'upper', 1, 0)], Engine.ENV.RUIN, 'reverse turned plain under the statue row into ruin (statue stays)');
  eq(s.enemies.find(e => e.type === 'static' && e.r === 1 && e.c === 0).alive, true, 'reverse never hurts enemies');
  // Wait on (2,0) (off the patrol path) for a safe window.
  let guard = 0;
  while (!(s.enemies.find(e => e.type === 'patrol').c >= 2 && s.enemies.find(e => e.type === 'patrol').dir === 1) && guard++ < 2000) {
    res = play(L, s, [['wait', 1 / 60]]);
    s = res.state;
    if (s.status !== 'playing') throw new Error('player on (2,0) should be safe while waiting');
  }
  ok(guard < 2000, 'found a patrol window');
  // right onto (2,1) fruit (heal to 2), then up off the patrol row, up, right, right to gate
  res = play(L, s, ['right', 'up', 'up', 'right', 'right']);
  s = res.state;
  eq(s.status, 'won');
  eq(s.hp, 2, 'fruit healed 1 -> 2');
  eq(s.turnsUsed, 12);
  ok(s.turnsUsed <= raw.limit);
});

test('L15 wrong order: dashing into the patrol row without a gap gets caught', () => {
  const raw = LEVELS[14];
  const L = Engine.compileLevel(raw);
  let res = play(L, Engine.initialState(raw, { seed: 1 }), ['left', 'left', 'up', 'up', 'use', 'up', 'left', 'up', 'use']);
  let s = res.state;
  eq(s.planeId, 'upper');
  eq(s.status, 'playing');
  eq(s.enemies.find(e => e.type === 'tracker').alive, false);
  let guard = 0;
  while (s.enemies.find(e => e.type === 'patrol').c !== 1 && guard++ < 5000) {
    res = play(L, s, [['wait', 1 / 60]]);
    s = res.state;
  }
  ok(guard < 5000, 'patrol reached (2,1)');
  eq(s.status, 'playing', 'player on (2,0) is not touched by the patrol leg (2,2)->(2,1)');
  // stepping into the cell the patrol occupies is immediate contact
  res = Engine.applyMove(L, s, 'right');
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'enemy');
  eq(res.state.hp, 1);
});

test('L15 cannot be solved without items, and its patrol is lethal if you enter the row on its beat', () => {
  const raw = LEVELS[14];
  eq(Solver.solve(raw, { allowItems: false }).solvable, false);
  const L = Engine.compileLevel(raw);
  let res = play(L, Engine.initialState(raw, { seed: 1 }), ['left', 'left', 'up', 'up', 'use', 'up', 'left', 'up', 'use']);
  let s = res.state;
  // walk right into (2,1) immediately; at t=0 the patrol sits on (2,3) moving left towards (2,2), NOT yet on (2,1)
  // so instead wait until the patrol has reached (2,1), then walk into it...
  let guard = 0;
  while (s.enemies.find(e => e.type === 'patrol').c !== 2 && guard++ < 5000) {
    res = play(L, s, [['wait', 1 / 60]]); s = res.state;   // player at (2,0), patrol goes (2,3)->(2,2)
  }
  eq(s.status, 'playing');
  // next hop the patrol arrives at (2,1); stepping onto (2,1) in the same instant is contact
  res = Engine.applyMove(L, s, 'right');   // player at (2,1); patrol at (2,2) -> not occupied yet, so this move is legal
  eq(res.state.status, 'playing');
  eq(res.state.hp, 2, 'the fruit at (2,1) healed before the patrol arrived');
  // next hop the patrol arrives on the player -> death
  res = play(L, res.state, [['wait', 1.0]]);
  eq(res.state.status, 'lost');
  eq(res.state.failReason, 'enemy');
  eq(res.state.hp, 2, 'enemy contact fails regardless of remaining HP');
});

/* ------------------------------------------------------------------ */
/* Summary                                                             */
/* ------------------------------------------------------------------ */

console.log('\n' + (failed ? 'FAILED' : 'OK') + ': ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
