/*
 * CROSS SPACE — rules engine
 * Pure functions. No DOM, no timers, no rendering. Shared by the browser and Node tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.CS = root.CS || {}; root.CS.Engine = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SIZE = 4;
  const MAX_HP = 3;
  const DIRS = {
    up: { dr: -1, dc: 0 },
    right: { dr: 0, dc: 1 },
    down: { dr: 1, dc: 0 },
    left: { dr: 0, dc: -1 }
  };
  const DIR_LIST = ['up', 'right', 'down', 'left'];

  function assert(cond, msg) {
    if (!cond) throw new Error('[CROSS SPACE] Invalid level: ' + msg);
  }

  function cellKey(planeIdx, r, c) { return planeIdx * 16 + r * 4 + c; }
  function inBounds(r, c) { return r >= 0 && r < SIZE && c >= 0 && c < SIZE; }

  /**
   * Turn raw level data into an indexed, validated, immutable-ish level object.
   * Compilation is cached on the raw object via a non-enumerable property.
   */
  function compileLevel(raw) {
    if (raw.__compiled) return raw.__compiled;
    assert(raw && typeof raw === 'object', 'level must be an object');
    assert(Array.isArray(raw.planes) && raw.planes.length > 0, 'planes missing');
    assert(Number.isInteger(raw.limit) && raw.limit > 0, 'limit must be a positive integer');

    const planes = raw.planes.map((p, idx) => {
      assert(typeof p.id === 'string' && p.id.length > 0, 'plane id missing');
      assert(Array.isArray(p.cells) && p.cells.length === SIZE, 'plane ' + p.id + ' must have 4 rows');
      p.cells.forEach((row, r) => {
        assert(typeof row === 'string' && row.length === SIZE, 'plane ' + p.id + ' row ' + r + ' must have 4 cells');
      });
      return Object.assign({}, p, { idx, cells: p.cells.slice() });
    });

    const planeById = new Map();
    planes.forEach(p => {
      assert(!planeById.has(p.id), 'duplicate plane id ' + p.id);
      planeById.set(p.id, p);
    });

    const cellIndex = (planeId, r, c) => {
      const p = planeById.get(planeId);
      assert(p, 'unknown plane ' + planeId);
      return cellKey(p.idx, r, c);
    };

    let start = null;
    let gate = null;
    const items = [];
    const itemByCell = new Map();

    planes.forEach(p => {
      p.cells.forEach((row, r) => {
        for (let c = 0; c < SIZE; c++) {
          const ch = row[c];
          assert('.TFSPG'.includes(ch), 'unknown cell "' + ch + '" at ' + p.id + ':' + r + ':' + c);
          if (ch === 'S') {
            assert(!start, 'more than one start');
            start = { planeId: p.id, r, c };
          }
          if (ch === 'G') {
            assert(!gate, 'more than one gate');
            gate = { planeId: p.id, r, c };
          }
          if (ch === 'T' || ch === 'F') {
            const item = { index: items.length, planeId: p.id, r, c, type: ch === 'T' ? 'trap' : 'fruit' };
            items.push(item);
            itemByCell.set(cellKey(p.idx, r, c), item);
          }
        }
      });
    });
    assert(start, 'no start cell');
    assert(gate, 'no gate cell');

    const portals = [];
    const portalByCell = new Map();
    const glyphs = new Set();
    (raw.portals || []).forEach((pair, i) => {
      assert(typeof pair.glyph === 'string' && pair.glyph.length > 0, 'portal glyph missing');
      assert(!glyphs.has(pair.glyph), 'duplicate portal glyph ' + pair.glyph);
      glyphs.add(pair.glyph);
      const norm = (ep, name) => {
        assert(Array.isArray(ep) && ep.length === 3, 'portal ' + name + ' malformed');
        const [planeId, r, c] = ep;
        assert(planeById.has(planeId), 'portal on unknown plane ' + planeId);
        assert(inBounds(r, c), 'portal out of bounds');
        return { planeId, r, c };
      };
      const a = norm(pair.a, 'a');
      const b = norm(pair.b, 'b');
      const ka = cellIndex(a.planeId, a.r, a.c);
      const kb = cellIndex(b.planeId, b.r, b.c);
      assert(ka !== kb, 'portal endpoints identical');
      assert(!portalByCell.has(ka), 'two portals share one cell');
      assert(!portalByCell.has(kb), 'two portals share one cell');
      assert(planeById.get(a.planeId).cells[a.r][a.c] === 'P', 'portal A cell must be P');
      assert(planeById.get(b.planeId).cells[b.r][b.c] === 'P', 'portal B cell must be P');
      portalByCell.set(ka, { glyph: pair.glyph, pairIndex: i, dest: b });
      portalByCell.set(kb, { glyph: pair.glyph, pairIndex: i, dest: a });
      portals.push({ index: i, glyph: pair.glyph, a, b, ka, kb });
    });

    // Every P on every plane must be part of a pair.
    let portalCellCount = 0;
    planes.forEach(p => p.cells.forEach((row, r) => {
      for (let c = 0; c < SIZE; c++) {
        if (row[c] === 'P') {
          portalCellCount++;
          assert(portalByCell.has(cellKey(p.idx, r, c)), 'unpaired P at ' + p.id + ':' + r + ':' + c);
        }
      }
    }));
    assert(portalCellCount === portals.length * 2, 'P count does not match portal pairs');

    // Derived geometry (handy for renderer / tests).
    planes.forEach(p => {
      assert(Array.isArray(p.center) && p.center.length === 3, 'plane ' + p.id + ' center missing');
      assert(Array.isArray(p.u) && p.u.length === 3, 'plane ' + p.id + ' u missing');
      assert(Array.isArray(p.v) && p.v.length === 3, 'plane ' + p.id + ' v missing');
      assert(Array.isArray(p.view) && p.view.length === 3, 'plane ' + p.id + ' view missing');
      const dot = p.u[0] * p.v[0] + p.u[1] * p.v[1] + p.u[2] * p.v[2];
      assert(Math.abs(dot) < 1e-6, 'plane ' + p.id + ' u and v must be perpendicular');
      // Top-left corner of the 4x4 sheet: center - 2u - 2v.
      p.origin = [
        p.center[0] - 2 * p.u[0] - 2 * p.v[0],
        p.center[1] - 2 * p.u[1] - 2 * p.v[1],
        p.center[2] - 2 * p.u[2] - 2 * p.v[2]
      ];
      // Camera-side normal: v x u (rows point screen-down, cols point screen-right).
      p.normal = [
        p.v[1] * p.u[2] - p.v[2] * p.u[1],
        p.v[2] * p.u[0] - p.v[0] * p.u[2],
        p.v[0] * p.u[1] - p.v[1] * p.u[0]
      ];
      p.portalCells = new Map();
    });
    portals.forEach(pr => {
      planeById.get(pr.a.planeId).portalCells.set(pr.a.r * 4 + pr.a.c, pr);
      planeById.get(pr.b.planeId).portalCells.set(pr.b.r * 4 + pr.b.c, pr);
    });

    const compiled = Object.assign({}, raw, {
      planes, planeById, portals, portalByCell, itemByCell, items, start, gate,
      cellIndex,
      cellsOf(planeId, r, c) { return planeById.get(planeId).cells[r][c]; }
    });
    Object.defineProperty(compiled, '__compiled', { value: compiled, enumerable: false, configurable: true });
    Object.defineProperty(raw, '__compiled', { value: compiled, enumerable: false, configurable: true });
    return compiled;
  }

  function initialState(level) {
    const L = compileLevel(level);
    return {
      planeId: L.start.planeId,
      r: L.start.r,
      c: L.start.c,
      hp: MAX_HP,
      maxHp: MAX_HP,
      turnsUsed: 0,
      removedMask: 0,
      status: 'playing',
      failReason: null
    };
  }

  /**
   * Apply one direction to the state. Returns a NEW state plus an ordered event list.
   * Events:
   *   bump   { dir }
   *   move   { dir, from:{planeId,r,c}, to:{planeId,r,c} }
   *   portal { glyph, from:{...}, to:{...} }
   *   trap   { hp, planeId, r, c }
   *   fruit  { hp, healed, planeId, r, c }
   *   win    {}
   *   fail   { reason: 'hp' | 'turns' }
   */
  function applyMove(level, state, dir) {
    const L = compileLevel(level);
    const d = DIRS[dir];
    if (!d || state.status !== 'playing') {
      return { state, moved: false, events: [] };
    }
    const nr = state.r + d.dr;
    const nc = state.c + d.dc;
    if (!inBounds(nr, nc)) {
      return { state, moved: false, events: [{ type: 'bump', dir }] };
    }

    const from = { planeId: state.planeId, r: state.r, c: state.c };
    const s = Object.assign({}, state, { r: nr, c: nc, turnsUsed: state.turnsUsed + 1 });
    const events = [{ type: 'move', dir, from, to: { planeId: s.planeId, r: nr, c: nc } }];

    // 1. Portal — triggers when stepping onto a portal cell. Never chains on arrival.
    let plane = L.planeById.get(s.planeId);
    const portal = L.portalByCell.get(cellKey(plane.idx, nr, nc));
    if (portal) {
      const portalFrom = { planeId: s.planeId, r: nr, c: nc };
      s.planeId = portal.dest.planeId;
      s.r = portal.dest.r;
      s.c = portal.dest.c;
      events.push({
        type: 'portal', glyph: portal.glyph,
        from: portalFrom,
        to: { planeId: s.planeId, r: s.r, c: s.c }
      });
      plane = L.planeById.get(s.planeId);
    }

    // 2. Items on the landing cell (also resolves after teleporting).
    const destKey = cellKey(plane.idx, s.r, s.c);
    const item = L.itemByCell.get(destKey);
    if (item && !(s.removedMask & (1 << item.index))) {
      s.removedMask |= (1 << item.index);
      if (item.type === 'trap') {
        s.hp = Math.max(0, s.hp - 1);
        events.push({ type: 'trap', hp: s.hp, planeId: s.planeId, r: s.r, c: s.c });
        if (s.hp <= 0) {
          s.status = 'lost';
          s.failReason = 'hp';
          events.push({ type: 'fail', reason: 'hp' });
          return { state: s, moved: true, events };
        }
      } else {
        const before = s.hp;
        s.hp = Math.min(MAX_HP, s.hp + 1);
        events.push({
          type: 'fruit', hp: s.hp, healed: s.hp - before,
          planeId: s.planeId, r: s.r, c: s.c
        });
      }
    }

    // 3. Gate — winning takes priority over running out of turns on this move.
    if (plane.cells[s.r][s.c] === 'G') {
      s.status = 'won';
      events.push({ type: 'win' });
      return { state: s, moved: true, events };
    }

    // 4. Turn limit.
    if (s.turnsUsed >= L.limit) {
      s.status = 'lost';
      s.failReason = 'turns';
      events.push({ type: 'fail', reason: 'turns' });
    }

    return { state: s, moved: true, events };
  }

  /** State key used by the solver and tests. */
  function stateKey(s) {
    return s.planeId + '|' + s.r + '|' + s.c + '|' + s.hp + '|' + s.removedMask + '|' + s.status + '|' + (s.failReason || '');
  }

  return {
    SIZE, MAX_HP, DIRS, DIR_LIST,
    compileLevel, initialState, applyMove, stateKey, inBounds
  };
});
