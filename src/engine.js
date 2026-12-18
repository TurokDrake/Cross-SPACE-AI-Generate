/*
 * CROSS SPACE — rules engine
 * Pure functions. No DOM, no timers, no rendering. Shared by the browser and Node tests.
 *
 * The board is layered:
 *   ground  : ordinary / gate / portal (gate and portal endpoints come from level data)
 *   env     : none | trap | fruit | ruin        (mutable per run)
 *   items   : null | reverse | bomb | random    (mutable per run)
 *   enemies : static | patrol | tracker         (mutable per run)
 * Portals are also mutable because the random item can create and overwrite them.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.CS = root.CS || {}; root.CS.Engine = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SIZE = 4;
  const MAX_HP = 3;
  const RUIN_SECONDS = 2.5;
  const BLIND_MOVES = 3;
  const RANDOM_GATE = 0.133;
  const RANDOM_PORTAL = 0.266;
  const RANDOM_BLIND = 0.399;

  const ENV = { NONE: 0, TRAP: 1, FRUIT: 2, RUIN: 3 };
  const ENV_NAME = ['none', 'trap', 'fruit', 'ruin'];
  const ITEM_TYPES = ['reverse', 'bomb', 'random'];
  const ENEMY_TYPES = ['static', 'patrol', 'tracker'];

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

  function glyphFor(index) {
    let n = index;
    let out = '';
    do {
      out = String.fromCharCode(65 + (n % 26)) + out;
      n = Math.floor(n / 26) - 1;
    } while (n >= 0);
    return out;
  }

  /**
   * Turn raw level data into an indexed, validated level definition plus a
   * fresh-looking initial board (arrays are copied again by initialState).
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
      assert(inBounds(r, c), 'cell out of bounds at ' + planeId + ':' + r + ':' + c);
      return cellKey(p.idx, r, c);
    };
    const cellIndexAny = (planeId, r, c) => {
      const p = planeById.get(planeId);
      assert(p, 'unknown plane ' + planeId);
      assert(Number.isInteger(r) && Number.isInteger(c) && inBounds(r, c), 'cell out of bounds at ' + planeId + ':' + r + ':' + c);
      return cellKey(p.idx, r, c);
    };

    let start = null;
    let gate = null;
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
        }
      });
    });
    assert(start, 'no start cell');
    assert(gate, 'no gate cell');
    const startKey = cellIndexAny(start.planeId, start.r, start.c);
    const gateKey = cellIndexAny(gate.planeId, gate.r, gate.c);

    /* ---- static portals (initial) ---- */
    const portals0 = [];
    const portalByCell0 = new Map();
    const portalCells = new Set();
    const glyphs = new Set();
    (raw.portals || []).forEach((pair, i) => {
      assert(typeof pair.glyph === 'string' && pair.glyph.length > 0, 'portal glyph missing');
      assert(!glyphs.has(pair.glyph), 'duplicate portal glyph ' + pair.glyph);
      glyphs.add(pair.glyph);
      const norm = (ep, name) => {
        assert(Array.isArray(ep) && ep.length === 3, 'portal ' + name + ' malformed');
        return { planeId: ep[0], r: ep[1], c: ep[2] };
      };
      const a = norm(pair.a, 'a');
      const b = norm(pair.b, 'b');
      const ka = cellIndexAny(a.planeId, a.r, a.c);
      const kb = cellIndexAny(b.planeId, b.r, b.c);
      assert(ka !== kb, 'portal endpoints identical');
      assert(!portalByCell0.has(ka), 'two portals share one cell');
      assert(!portalByCell0.has(kb), 'two portals share one cell');
      assert(planeById.get(a.planeId).cells[a.r][a.c] === 'P', 'portal A cell must be P');
      assert(planeById.get(b.planeId).cells[b.r][b.c] === 'P', 'portal B cell must be P');
      const pr = { id: i, glyph: pair.glyph, a, b, ka, kb };
      portals0.push(pr);
      portalByCell0.set(ka, pr);
      portalByCell0.set(kb, pr);
      portalCells.add(ka); portalCells.add(kb);
    });
    let pCharCount = 0;
    planes.forEach(p => {
      assert(Array.isArray(p.cells) && p.cells.length === SIZE, 'plane cells missing');
      p.cells.forEach((row, r) => {
        for (let c = 0; c < SIZE; c++) {
          if (row[c] === 'P') {
            pCharCount++;
            assert(portalByCell0.has(cellKey(p.idx, r, c)), 'unpaired P at ' + p.id + ':' + r + ':' + c);
          }
        }
      });
    });
    assert(pCharCount === portals0.length * 2, 'P count does not match portal pairs');

    /* ---- initial environment + item layers (legacy T/F + explicit declarations) ---- */
    const cellCount = planes.length * 16;
    const env0 = new Array(cellCount).fill(ENV.NONE);
    const items0 = new Array(cellCount).fill(null);
    const itemCells = new Set();

    planes.forEach(p => p.cells.forEach((row, r) => {
      for (let c = 0; c < SIZE; c++) {
        const ch = row[c];
        if (ch === 'T') env0[cellKey(p.idx, r, c)] = ENV.TRAP;
        else if (ch === 'F') env0[cellKey(p.idx, r, c)] = ENV.FRUIT;
      }
    }));

    const setEnv = (spec, where) => {
      const k = cellIndexAny(spec.plane, spec.r, spec.c);
      assert(k !== gateKey, where + ' on gate');
      assert(!portalCells.has(k), where + ' on portal');
      assert(!(env0[k] !== ENV.NONE && env0[k] !== ENV[String(spec.type).toUpperCase()]), where + ' overlaps another environment');
      assert(['trap', 'fruit', 'ruin'].includes(spec.type), where + ' has unknown type ' + spec.type);
      env0[k] = { trap: ENV.TRAP, fruit: ENV.FRUIT, ruin: ENV.RUIN }[spec.type];
    };
    (raw.env || []).forEach((spec, i) => setEnv(spec, 'env[' + i + ']'));

    const itemIndex = (type) => ITEM_TYPES.indexOf(type);
    (raw.items || []).forEach((spec, i) => {
      const where = 'item[' + i + ']';
      const k = cellIndexAny(spec.plane, spec.r, spec.c);
      assert(itemIndex(spec.type) >= 0, where + ' has unknown type ' + spec.type);
      assert(k !== gateKey, where + ' on gate');
      assert(!portalCells.has(k), where + ' on portal');
      assert(!itemCells.has(k), where + ' shares a cell');
      assert(k !== startKey, where + ' on start cell');
      items0[k] = spec.type;
      itemCells.add(k);
    });

    /* ---- enemies ---- */
    const enemies0 = [];
    const initialEnemyCells = new Set();
    (raw.enemies || []).forEach((spec, i) => {
      const where = 'enemy[' + i + ']';
      assert(ENEMY_TYPES.includes(spec.type), where + ' has unknown type ' + spec.type);
      const plane = planeById.get(spec.plane);
      assert(plane, where + ' references unknown plane ' + spec.plane);
      const base = {
        id: i, type: spec.type, planeId: spec.plane, planeIdx: plane.idx,
        alive: true, r: 0, c: 0, path: null, pathIndex: 0, dir: 1,
        mode: spec.mode === 'loop' ? 'loop' : 'pingpong',
        interval: 0.9, hopDur: 0.18, timer: 0, hopT: 0.18, prevR: 0, prevC: 0
      };
      if (spec.type === 'patrol') {
        assert(Array.isArray(spec.path) && spec.path.length >= 2, where + ' patrol path needs at least 2 cells');
        const interval = spec.interval === undefined ? 0.9 : spec.interval;
        assert(Number.isFinite(interval) && interval >= 0.25, where + ' interval must be >= 0.25s');
        base.interval = interval;
        base.hopDur = Math.min(0.34, interval * 0.55);
        base.path = spec.path.map((pt, j) => {
          assert(Array.isArray(pt) && pt.length === 2, where + ' path cell malformed');
          const r = pt[0], c = pt[1];
          assert(inBounds(r, c), where + ' path out of bounds');
          const k = cellKey(plane.idx, r, c);
          assert(k !== gateKey, where + ' path crosses the gate');
          assert(!portalCells.has(k), where + ' path crosses a portal');
          assert(k !== startKey, where + ' path crosses the start cell');
          if (j > 0) {
            const prev = spec.path[j - 1];
            assert(Math.abs(prev[0] - r) + Math.abs(prev[1] - c) === 1, where + ' path cells must be orthogonally adjacent');
          }
          return { r, c };
        });
        base.r = base.path[0].r; base.c = base.path[0].c;
        base.prevR = base.r; base.prevC = base.c;
        base.hopT = base.hopDur;
      } else {
        assert(Number.isInteger(spec.r) && Number.isInteger(spec.c) && inBounds(spec.r, spec.c), where + ' position out of bounds');
        const k = cellKey(plane.idx, spec.r, spec.c);
        assert(k !== gateKey, where + ' on gate');
        assert(!portalCells.has(k), where + ' on portal');
        assert(k !== startKey, where + ' on start cell');
        assert(env0[k] === ENV.NONE, where + ' starts on an environment cell');
        assert(items0[k] === null, where + ' starts on an item cell');
        base.r = spec.r; base.c = spec.c;
        base.prevR = base.r; base.prevC = base.c;
      }
      const startK = cellKey(base.planeIdx, base.r, base.c);
      assert(!initialEnemyCells.has(startK), where + ' shares its starting cell with another enemy');
      initialEnemyCells.add(startK);
      enemies0.push(base);
    });

    /* ---- derived geometry ---- */
    planes.forEach(p => {
      assert(Array.isArray(p.center) && p.center.length === 3, 'plane ' + p.id + ' center missing');
      assert(Array.isArray(p.u) && p.u.length === 3, 'plane ' + p.id + ' u missing');
      assert(Array.isArray(p.v) && p.v.length === 3, 'plane ' + p.id + ' v missing');
      assert(Array.isArray(p.view) && p.view.length === 3, 'plane ' + p.id + ' view missing');
      const dot = p.u[0] * p.v[0] + p.u[1] * p.v[1] + p.u[2] * p.v[2];
      assert(Math.abs(dot) < 1e-6, 'plane ' + p.id + ' u and v must be perpendicular');
      p.origin = [
        p.center[0] - 2 * p.u[0] - 2 * p.v[0],
        p.center[1] - 2 * p.u[1] - 2 * p.v[1],
        p.center[2] - 2 * p.u[2] - 2 * p.v[2]
      ];
      p.normal = [
        p.v[1] * p.u[2] - p.v[2] * p.u[1],
        p.v[2] * p.u[0] - p.v[0] * p.u[2],
        p.v[0] * p.u[1] - p.v[1] * p.u[0]
      ];
      p.portalCells = new Map();
    });
    portals0.forEach(pr => {
      planeById.get(pr.a.planeId).portalCells.set(pr.a.r * 4 + pr.a.c, pr);
      planeById.get(pr.b.planeId).portalCells.set(pr.b.r * 4 + pr.b.c, pr);
    });

    const compiled = Object.assign({}, raw, {
      planes, planeById, portals: portals0, portalByCell: portalByCell0,
      start, gate, startKey, gateKey,
      initialEnv: env0, initialItems: items0, enemies0,
      items: [], // legacy compatibility (empty; real items live on the runtime board)
      cellIndex
    });
    Object.defineProperty(compiled, '__compiled', { value: compiled, enumerable: false, configurable: true });
    Object.defineProperty(raw, '__compiled', { value: compiled, enumerable: false, configurable: true });
    return compiled;
  }

  /* ------------------------------------------------------------------ */
  /* State helpers                                                      */
  /* ------------------------------------------------------------------ */

  function initialState(level, opts) {
    const L = compileLevel(level);
    const seed = opts && Number.isFinite(opts.seed)
      ? (opts.seed >>> 0)
      : (((Date.now() & 0xffffffff) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0);
    return {
      planeId: L.start.planeId,
      r: L.start.r,
      c: L.start.c,
      hp: MAX_HP,
      maxHp: MAX_HP,
      turnsUsed: 0,
      item: null,
      env: L.initialEnv.slice(),
      items: L.initialItems.slice(),
      portals: L.portals.map(pr => ({
        id: pr.id, glyph: pr.glyph,
        a: { planeId: pr.a.planeId, r: pr.a.r, c: pr.a.c },
        b: { planeId: pr.b.planeId, r: pr.b.r, c: pr.b.c },
        ka: pr.ka, kb: pr.kb
      })),
      nextPortalId: L.portals.reduce((m, pr) => Math.max(m, pr.id + 1), 0),
      enemies: L.enemies0.map(e => cloneEnemy(e)),
      blindMoves: 0,
      ruinElapsed: 0,
      rng: seed,
      status: 'playing',
      failReason: null
    };
  }

  function cloneEnemy(e) {
    return Object.assign({}, e, { path: e.path ? e.path.map(p => ({ r: p.r, c: p.c })) : null });
  }

  function cloneState(s) {
    return Object.assign({}, s, {
      env: s.env.slice(),
      items: s.items.slice(),
      portals: s.portals.map(pr => ({
        id: pr.id, glyph: pr.glyph,
        a: { planeId: pr.a.planeId, r: pr.a.r, c: pr.a.c },
        b: { planeId: pr.b.planeId, r: pr.b.r, c: pr.b.c },
        ka: pr.ka, kb: pr.kb
      })),
      enemies: s.enemies.map(cloneEnemy)
    });
  }

  function nextRandom(s) {
    s.rng = (s.rng + 0x6D2B79F5) | 0;
    let t = s.rng;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function randInt(s, n) {
    return Math.min(n - 1, Math.floor(nextRandom(s) * n));
  }

  function keyOf(s) {
    const plane = s.planeIdx !== undefined ? null : null;
    // Plane index is derived through the compiled lookup in callers that have L.
    return plane;
  }

  function stateCellKey(L, s, r, c) {
    const plane = L.planeById.get(s.planeId);
    return cellKey(plane.idx, r === undefined ? s.r : r, c === undefined ? s.c : c);
  }

  function portalAt(L, state, planeId, r, c) {
    const plane = L.planeById.get(planeId);
    if (!plane) return null;
    const k = cellKey(plane.idx, r, c);
    for (const pr of state.portals) {
      if (pr.ka === k || pr.kb === k) return pr;
    }
    return null;
  }

  function portalExit(pr, k) {
    return pr.ka === k ? pr.b : pr.a;
  }

  function enemyAt(L, s, planeId, r, c, ignoreId) {
    for (const e of s.enemies) {
      if (!e.alive || e.planeId !== planeId) continue;
      if (ignoreId !== undefined && e.id === ignoreId) continue;
      if (e.r === r && e.c === c) return e;
    }
    return null;
  }

  function fail(s, events, reason) {
    s.status = 'lost';
    s.failReason = reason;
    events.push({ type: 'fail', reason });
    return false;
  }

  /* ------------------------------------------------------------------ */
  /* Arrival resolution                                                 */
  /* ------------------------------------------------------------------ */

  /**
   * Resolve what happens when the player is standing on (planeId,r,c):
   * enemy contact -> environment -> item pickup. Gate/turn-limit are handled
   * by the caller because they differ between moves and random teleports.
   * Returns true if play continues, false if a failure ended the action.
   */
  function resolveLanding(L, s, events) {
    const plane = L.planeById.get(s.planeId);
    const k = cellKey(plane.idx, s.r, s.c);

    const foe = enemyAt(L, s, s.planeId, s.r, s.c);
    if (foe) {
      events.push({ type: 'enemyContact', enemyId: foe.id, enemyType: foe.type, planeId: s.planeId, r: s.r, c: s.c });
      return fail(s, events, 'enemy');
    }

    const env = s.env[k];
    if (env === ENV.TRAP) {
      s.env[k] = ENV.NONE;
      s.hp = Math.max(0, s.hp - 1);
      events.push({ type: 'trap', hp: s.hp, planeId: s.planeId, r: s.r, c: s.c });
      if (s.hp <= 0) return fail(s, events, 'hp');
    } else if (env === ENV.FRUIT) {
      s.env[k] = ENV.NONE;
      const before = s.hp;
      s.hp = Math.min(MAX_HP, s.hp + 1);
      events.push({ type: 'fruit', hp: s.hp, healed: s.hp - before, planeId: s.planeId, r: s.r, c: s.c });
    } else if (env === ENV.RUIN) {
      s.ruinElapsed = 0;
      events.push({ type: 'ruinEnter', planeId: s.planeId, r: s.r, c: s.c });
    }
    if (env !== ENV.RUIN) s.ruinElapsed = 0;

    if (s.items[k] !== null && s.item === null) {
      s.item = s.items[k];
      s.items[k] = null;
      events.push({ type: 'pickup', item: s.item, planeId: s.planeId, r: s.r, c: s.c });
    }
    return true;
  }

  /* ------------------------------------------------------------------ */
  /* Turn actions                                                       */
  /* ------------------------------------------------------------------ */

  /**
   * Apply one direction to the state. Returns a NEW state plus an ordered event list.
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

    const s = cloneState(state);
    const from = { planeId: state.planeId, r: state.r, c: state.c };
    s.r = nr; s.c = nc; s.turnsUsed = state.turnsUsed + 1;
    if (s.blindMoves > 0) s.blindMoves--;
    const events = [{ type: 'move', dir, from, to: { planeId: s.planeId, r: nr, c: nc } }];

    // Contact with an enemy standing on the destination overrides everything else.
    let foe = enemyAt(L, s, s.planeId, nr, nc);
    if (foe) {
      events.push({ type: 'enemyContact', enemyId: foe.id, enemyType: foe.type, planeId: s.planeId, r: nr, c: nc });
      fail(s, events, 'enemy');
      return { state: s, moved: true, events };
    }

    // Portal — triggers when stepping onto a portal cell. Never chains on arrival.
    const plane0 = L.planeById.get(s.planeId);
    const k0 = cellKey(plane0.idx, nr, nc);
    const pr = portalAt(L, s, s.planeId, nr, nc);
    if (pr) {
      const portalFrom = { planeId: s.planeId, r: nr, c: nc };
      const dest = portalExit(pr, k0);
      s.planeId = dest.planeId; s.r = dest.r; s.c = dest.c;
      s.ruinElapsed = 0;
      events.push({
        type: 'portal', glyph: pr.glyph,
        from: portalFrom,
        to: { planeId: s.planeId, r: s.r, c: s.c }
      });
    }

    if (!resolveLanding(L, s, events)) return { state: s, moved: true, events };

    // Gate — winning takes priority over running out of turns on this move.
    const plane = L.planeById.get(s.planeId);
    if (plane.cells[s.r][s.c] === 'G') {
      s.status = 'won';
      events.push({ type: 'win' });
      return { state: s, moved: true, events };
    }

    // Turn limit.
    if (s.turnsUsed >= L.limit) {
      fail(s, events, 'turns');
      return { state: s, moved: true, events };
    }

    // Trackers react once, only after a successful player move.
    trackerPhase(L, s, events);

    return { state: s, moved: true, events };
  }

  function trackerPhase(L, s, events) {
    if (s.status !== 'playing') return;
    for (const e of s.enemies) {
      if (!e.alive || e.type !== 'tracker' || e.planeId !== s.planeId) continue;
      const dr = s.r - e.r, dc = s.c - e.c;
      // Greedy: only ever take a step that strictly reduces Manhattan distance.
      // Prefer closing the larger axis first; if that step is blocked, try the other.
      const vDir = dr < 0 ? 'up' : dr > 0 ? 'down' : null;
      const hDir = dc < 0 ? 'left' : dc > 0 ? 'right' : null;
      const order = Math.abs(dr) >= Math.abs(dc) ? [vDir, hDir] : [hDir, vDir];
      let best = null;
      for (const dir of order) {
        if (!dir) continue;
        const d = DIRS[dir];
        const tr = e.r + d.dr, tc = e.c + d.dc;
        if (!inBounds(tr, tc)) continue;
        if (enemyAt(L, s, e.planeId, tr, tc, e.id)) continue;
        best = { r: tr, c: tc, dir };
        break;
      }
      if (!best) continue;
      e.prevR = e.r; e.prevC = e.c;
      e.r = best.r; e.c = best.c;
      e.hopT = 0;

      if (s.r === e.r && s.c === e.c) {
        events.push({ type: 'enemyMove', enemyId: e.id, enemyType: 'tracker', planeId: e.planeId, r: e.r, c: e.c });
        events.push({ type: 'enemyContact', enemyId: e.id, enemyType: 'tracker', planeId: e.planeId, r: s.r, c: s.c });
        fail(s, events, 'enemy');
        return;
      }

      const plane = L.planeById.get(e.planeId);
      const k = cellKey(plane.idx, e.r, e.c);
      events.push({ type: 'enemyMove', enemyId: e.id, enemyType: 'tracker', planeId: e.planeId, r: e.r, c: e.c });
      if (s.env[k] === ENV.TRAP) {
        s.env[k] = ENV.NONE;
        e.alive = false;
        events.push({ type: 'enemyKilled', enemyId: e.id, enemyType: 'tracker', planeId: e.planeId, r: e.r, c: e.c });
      }
    }
  }

  /**
   * Use the item currently in the slot. Item use never consumes a turn and
   * never triggers trackers; it can still move the player (random teleport),
   * change the board, blind the player or hurt them.
   */
  function useItem(level, state) {
    const L = compileLevel(level);
    if (state.status !== 'playing' || !state.item) {
      return { state, used: false, events: [] };
    }
    const s = cloneState(state);
    const item = s.item;
    s.item = null;
    const events = [{ type: 'use', item }];
    const plane = L.planeById.get(s.planeId);

    const around = [];
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const r = s.r + d.dr, c = s.c + d.dc;
      if (inBounds(r, c)) around.push({ r, c, key: cellKey(plane.idx, r, c) });
    }
    const isGateCell = (key) => key === L.gateKey;
    const isPortalCell = (key) => s.portals.some(pr => pr.ka === key || pr.kb === key);

    if (item === 'reverse') {
      const changes = [];
      for (const cell of around) {
        if (isGateCell(cell.key) || isPortalCell(cell.key)) continue;
        const before = s.env[cell.key];
        let after = ENV.NONE;
        if (before === ENV.TRAP) after = ENV.FRUIT;
        else if (before === ENV.FRUIT) after = ENV.TRAP;
        else if (before === ENV.RUIN) after = ENV.NONE;
        else after = ENV.RUIN;
        if (after !== before) {
          s.env[cell.key] = after;
          changes.push({ planeId: plane.id, r: cell.r, c: cell.c, from: ENV_NAME[before], to: ENV_NAME[after] });
        }
      }
      events.push({ type: 'reverse', cells: changes, planeId: plane.id, r: s.r, c: s.c });
      return { state: s, used: true, events };
    }

    if (item === 'bomb') {
      const cells = [];
      const destroyed = [];
      for (const cell of around) {
        if (isGateCell(cell.key) || isPortalCell(cell.key)) continue;
        s.env[cell.key] = ENV.RUIN;
        cells.push({ planeId: plane.id, r: cell.r, c: cell.c });
        if (s.items[cell.key] !== null) {
          destroyed.push({ planeId: plane.id, r: cell.r, c: cell.c, item: s.items[cell.key] });
          s.items[cell.key] = null;
        }
      }
      events.push({ type: 'bomb', cells, destroyed, planeId: plane.id, r: s.r, c: s.c });
      return { state: s, used: true, events };
    }

    if (item === 'random') {
      const roll = nextRandom(s);
      if (roll < RANDOM_GATE) {
        randomGateTeleport(L, s, events);
      } else if (roll < RANDOM_PORTAL) {
        randomPortal(L, s, events, isGateCell, isPortalCell);
      } else if (roll < RANDOM_BLIND) {
        s.blindMoves = BLIND_MOVES;
        events.push({ type: 'random', outcome: 'blind', moves: BLIND_MOVES });
        events.push({ type: 'blind', moves: BLIND_MOVES });
      } else {
        randomHpLoss(s, events, 1 + Math.floor(nextRandom(s) * 2));
      }
      return { state: s, used: true, events };
    }

    return { state: s, used: true, events };
  }

  function randomHpLoss(s, events, amount) {
    const loss = Math.min(s.hp, amount);
    s.hp = Math.max(0, s.hp - amount);
    events.push({ type: 'random', outcome: 'hp', amount: loss, hp: s.hp });
    events.push({ type: 'hpLoss', amount: loss, hp: s.hp });
    if (s.hp <= 0) fail(s, events, 'hp');
  }

  function randomGateTeleport(L, s, events) {
    const gate = L.gate;
    const plane = L.planeById.get(gate.planeId);
    const candidates = [];
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const r = gate.r + d.dr, c = gate.c + d.dc;
      if (!inBounds(r, c)) continue;
      const k = cellKey(plane.idx, r, c);
      if (s.env[k] === ENV.TRAP || s.env[k] === ENV.RUIN) continue;
      if (s.portals.some(pr => pr.ka === k || pr.kb === k)) continue;
      if (enemyAt(L, s, gate.planeId, r, c)) continue;
      candidates.push({ r, c });
    }
    if (!candidates.length) {
      // The "good" outcome must never drop the player on a hazard. If every
      // neighbour is blocked, convert it into the mild bad outcome.
      events.push({ type: 'random', outcome: 'hp', amount: 1, hp: Math.max(0, s.hp - 1), fallback: true });
      s.hp = Math.max(0, s.hp - 1);
      events.push({ type: 'hpLoss', amount: 1, hp: s.hp, fallback: true });
      if (s.hp <= 0) fail(s, events, 'hp');
      return;
    }
    const pick = candidates[randInt(s, candidates.length)];
    const from = { planeId: s.planeId, r: s.r, c: s.c };
    s.planeId = gate.planeId; s.r = pick.r; s.c = pick.c;
    s.ruinElapsed = 0;
    events.push({
      type: 'random', outcome: 'gate',
      from, to: { planeId: s.planeId, r: s.r, c: s.c }
    });
    events.push({ type: 'teleport', kind: 'gate', from, to: { planeId: s.planeId, r: s.r, c: s.c } });
    resolveLanding(L, s, events);
  }

  function randomPortal(L, s, events, isGateCell, isPortalCell) {
    const here = L.planeById.get(s.planeId);
    const aCandidates = [];
    for (const dir of DIR_LIST) {
      const d = DIRS[dir];
      const r = s.r + d.dr, c = s.c + d.dc;
      if (!inBounds(r, c)) continue;
      const k = cellKey(here.idx, r, c);
      if (isGateCell(k)) continue;
      if (s.env[k] !== ENV.NONE && !isPortalCell(k)) continue; // never bury live terrain under a new portal
      if (enemyAt(L, s, here.id, r, c)) continue;
      aCandidates.push({ planeId: here.id, r, c });
    }

    const bCandidates = [];
    L.planes.forEach(p => {
      if (p.idx === here.idx) return;
      for (let r = 0; r < SIZE; r++) {
        for (let c = 0; c < SIZE; c++) {
          const k = cellKey(p.idx, r, c);
          if (isGateCell(k)) continue;
          if (s.env[k] !== ENV.NONE && !isPortalCell(k)) continue;
          if (enemyAt(L, s, p.id, r, c)) continue;
          bCandidates.push({ planeId: p.id, r, c });
        }
      }
    });

    if (!aCandidates.length || !bCandidates.length) {
      events.push({ type: 'random', outcome: 'hp', amount: 1, hp: Math.max(0, s.hp - 1), fallback: true });
      s.hp = Math.max(0, s.hp - 1);
      events.push({ type: 'hpLoss', amount: 1, hp: s.hp, fallback: true });
      if (s.hp <= 0) fail(s, events, 'hp');
      return;
    }

    const A = aCandidates[randInt(s, aCandidates.length)];
    const B = bCandidates[randInt(s, bCandidates.length)];
    const pa = L.planeById.get(A.planeId), pb = L.planeById.get(B.planeId);
    const ka = cellKey(pa.idx, A.r, A.c);
    const kb = cellKey(pb.idx, B.r, B.c);

    // Remove every old pair touching either endpoint. Its other endpoint loses
    // its portal and anything layered underneath becomes active again.
    const removed = [];
    const kept = [];
    for (const pr of s.portals) {
      if (pr.ka === ka || pr.kb === ka || pr.ka === kb || pr.kb === kb) removed.push(pr);
      else kept.push(pr);
    }
    s.portals = kept;

    const used = new Set(kept.map(pr => pr.glyph));
    let glyph = '';
    for (let i = 0; ; i++) {
      const g = glyphFor(i);
      if (!used.has(g)) { glyph = g; break; }
    }
    const pr = {
      id: s.nextPortalId++, glyph,
      a: { planeId: A.planeId, r: A.r, c: A.c },
      b: { planeId: B.planeId, r: B.r, c: B.c },
      ka, kb
    };
    s.portals.push(pr);
    events.push({
      type: 'random', outcome: 'portal', portal: pr,
      replaced: removed.map(r => ({ glyph: r.glyph, a: r.a, b: r.b }))
    });
    events.push({ type: 'portalCreated', portal: pr, replaced: removed });
  }

  /** Discard the held item. It leaves the game entirely; it is never dropped on a cell. */
  function discardItem(level, state) {
    if (state.status !== 'playing' || !state.item) {
      return { state, discarded: false, events: [] };
    }
    const s = cloneState(state);
    const item = s.item;
    s.item = null;
    return { state: s, discarded: true, events: [{ type: 'discard', item }] };
  }

  /* ------------------------------------------------------------------ */
  /* Real-time rules: ruin countdown + patrol enemies                   */
  /* ------------------------------------------------------------------ */

  function playerOnRuin(L, s) {
    const plane = L.planeById.get(s.planeId);
    if (!plane) return false;
    return s.env[cellKey(plane.idx, s.r, s.c)] === ENV.RUIN;
  }

  /**
   * Advance wall-clock only hazards. Never called while paused / in menus.
   * Ruin: reaching 2.5s drains all HP. Patrol enemies: one logical cell every
   * `interval` seconds; contact is checked when they arrive on a cell.
   */
  function advanceTime(level, state, dt) {
    const L = compileLevel(level);
    if (state.status !== 'playing' || !(dt > 0)) return { state, events: [] };

    const hasPatrol = state.enemies.some(e => e.alive && e.type === 'patrol');
    const hasHop = state.enemies.some(e => e.alive && e.type !== 'static' && e.hopT < e.hopDur);
    const onRuin = playerOnRuin(L, state);
    if (!hasPatrol && !hasHop && !onRuin) {
      if (state.ruinElapsed === 0) return { state, events: [] };
      const cleared = Object.assign({}, state, { ruinElapsed: 0 });
      return { state: cleared, events: [] };
    }

    const s = cloneState(state);
    const events = [];

    if (onRuin) {
      s.ruinElapsed = state.ruinElapsed + dt;
      if (s.ruinElapsed >= RUIN_SECONDS) {
        s.ruinElapsed = RUIN_SECONDS;
        s.hp = 0;
        events.push({ type: 'ruinTimeout', planeId: s.planeId, r: s.r, c: s.c });
        fail(s, events, 'ruin');
        return { state: s, events };
      }
    } else {
      s.ruinElapsed = 0;
    }

    for (const e of s.enemies) {
      if (!e.alive || e.type !== 'patrol') continue;
      e.timer += dt;
      let moved = false;
      while (e.timer >= e.interval) {
        e.timer -= e.interval;
        const len = e.path.length;
        let next;
        if (e.mode === 'loop') {
          next = (e.pathIndex + 1) % len;
        } else {
          next = e.pathIndex + e.dir;
          if (next < 0 || next >= len) {
            e.dir *= -1;
            next = e.pathIndex + e.dir;
          }
        }
        e.prevR = e.r; e.prevC = e.c;
        e.pathIndex = next;
        e.r = e.path[next].r; e.c = e.path[next].c;
        moved = true;
        events.push({ type: 'enemyMove', enemyId: e.id, enemyType: 'patrol', planeId: e.planeId, r: e.r, c: e.c });
        if (e.planeId === s.planeId && e.r === s.r && e.c === s.c) {
          events.push({ type: 'enemyContact', enemyId: e.id, enemyType: 'patrol', planeId: s.planeId, r: s.r, c: s.c });
          fail(s, events, 'enemy');
          return { state: s, events };
        }
      }
      if (moved) e.hopT = e.timer;
      else e.hopT = Math.min(e.hopDur, e.hopT + dt);
    }
    for (const e of s.enemies) {
      if (!e.alive || e.type === 'static' || e.type === 'patrol') continue;
      e.hopT = Math.min(e.hopDur, e.hopT + dt);
    }

    return { state: s, events };
  }

  /* ------------------------------------------------------------------ */
  /* Keys / diagnostics                                                 */
  /* ------------------------------------------------------------------ */

  /** State key used by the solver and tests. Real-time timer phase is excluded. */
  function stateKey(s) {
    const env = s.env.join('');
    const its = s.items.map(v => v === null ? '.' : v[0]).join('');
    let ps = s.portals.map(pr => pr.glyph + pr.ka + '-' + pr.kb).join(',');
    const es = s.enemies.map(e => (e.alive ? 1 : 0) + e.planeId + ':' + e.r + ':' + e.c + ':' + e.pathIndex + ':' + e.dir).join(',');
    return s.planeId + '|' + s.r + '|' + s.c + '|' + s.hp + '|' + s.turnsUsed + '|' + s.item + '|' +
      env + '|' + its + '|' + ps + '|' + es + '|' + s.blindMoves + '|' + s.status + '|' + (s.failReason || '') +
      '|' + s.rng;
  }

  return {
    SIZE, MAX_HP, DIRS, DIR_LIST, ENV, ENV_NAME, ITEM_TYPES, ENEMY_TYPES,
    RUIN_SECONDS, BLIND_MOVES,
    compileLevel, initialState, applyMove, useItem, discardItem, advanceTime,
    stateKey, inBounds, cellKey, portalAt, playerOnRuin, enemyAt
  };
});
