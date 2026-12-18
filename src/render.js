/*
 * CROSS SPACE — Canvas 2D renderer
 * A tiny hand-written 3D pipeline drawn in ink on paper, then hard-thresholded
 * to exactly two colours so every frame is genuinely 1-bit.
 */
(function (root) {
  'use strict';
  const CS = root.CS = root.CS || {};
  const M = CS.M;
  const Engine = CS.Engine;

  const W = 640, H = 360;
  const NEAR = 0.22;
  const FOV = 42 * Math.PI / 180;
  const FOCAL = (H / 2) / Math.tan(FOV / 2);
  const GROUND_Y = 176;
  const BASE_DIST = 8.2;
  const PORTAL_DUR = 0.68;
  const PORTAL_APPEAR = 0.36;
  const STEP_DUR = 0.11;

  const PALETTE = {
    light: { paper: [244, 241, 232], ink: [17, 17, 16] },
    dark: { paper: [15, 15, 14], ink: [244, 241, 232] }
  };

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function damp(cur, target, lambda, dt) { return target + (cur - target) * Math.exp(-lambda * dt); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function easeOutCubic(t) { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3); }
  function easeInOutCubic(t) { t = clamp(t, 0, 1); return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }
  function easeOutBack(t) { t = clamp(t, 0, 1); const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); }

  // 11 x 17 pixel explorer. 1 = ink, 2 = paper, . = transparent.
  const SPRITE_ROWS = [
    '.....1.....',
    '....111....',
    '...11111...',
    '..1111111..',
    '..1222221..',
    '..1212121..',
    '..1222221..',
    '..1111111..',
    '.111111111.',
    '.112222211.',
    '.112212211.',
    '.112222211.',
    '..1111111..',
    '..11...11..',
    '..11...11..',
    '..11...11..',
    '.111...111.'
  ];

  function buildSprite() {
    const rows = SPRITE_ROWS.length, cols = SPRITE_ROWS[0].length;
    const grid = SPRITE_ROWS.map(row => row.split(''));
    const halo = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (grid[r][c] !== '.') continue;
        let near = false;
        for (let dr = -1; dr <= 1 && !near; dr++) for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && grid[rr][cc] !== '.') { near = true; break; }
        }
        if (near) halo.push([c, r]);
      }
    }
    return { rows, cols, grid, halo };
  }

  function cellIndex(plane, r, c) { return plane.idx * 16 + r * 4 + c; }
  function cellCenter(plane, r, c, lift) {
    const k = (lift || 0);
    return [
      plane.origin[0] + (c + 0.5) * plane.u[0] + (r + 0.5) * plane.v[0] + plane.normal[0] * k,
      plane.origin[1] + (c + 0.5) * plane.u[1] + (r + 0.5) * plane.v[1] + plane.normal[1] * k,
      plane.origin[2] + (c + 0.5) * plane.u[2] + (r + 0.5) * plane.v[2] + plane.normal[2] * k
    ];
  }

  class Renderer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      this.ctx.imageSmoothingEnabled = false;
      this.work = document.createElement('canvas');
      this.work.width = W; this.work.height = H;
      this.wctx = this.work.getContext('2d', { alpha: false, willReadFrequently: true });
      this.wctx.imageSmoothingEnabled = false;
      this.theme = 'light';
      this.pattern = this._makePattern();
      this.sprite = buildSprite();
      this.level = null;
      this.coverLevel = null;
      this.coverHero = 'ground';
      this.stars = [];
      this.coverStars = [];
      this.cam = {
        q: M.quatFromBasis([1, 0, 0], [0, 1, 0], [0, 0, 1]),
        target: [0, 0, 0], dist: BASE_DIST, transition: null
      };
      this.anim = {
        step: null, portal: null, bump: null,
        flashT: 0, flashDur: 0.26, shakeT: 0, shakeDur: 0.24, shakeAmp: 0,
        winT: 0, pulses: []
      };
      this.view = null;
    }

    /* ------------------------------------------------------------ */
    /* 1-bit output                                                 */
    /* ------------------------------------------------------------ */

    _makePattern() {
      const c = document.createElement('canvas');
      c.width = 4; c.height = 4;
      const x = c.getContext('2d');
      x.fillStyle = '#000';
      // 25% ordered dither with transparent gaps, so planes in front let the paper show through.
      [[0, 0], [2, 1], [1, 2], [3, 3]].forEach(([px, py]) => x.fillRect(px, py, 1, 1));
      return c;
    }

    setTheme(theme) { this.theme = theme === 'dark' ? 'dark' : 'light'; }

    _threshold(invert) {
      const img = this.wctx.getImageData(0, 0, W, H);
      const data = img.data;
      const u32 = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4);
      const pal = PALETTE[this.theme];
      const paper = invert ? pal.ink : pal.paper;
      const ink = invert ? pal.paper : pal.ink;
      const inkU = (255 << 24) | (ink[2] << 16) | (ink[1] << 8) | ink[0];
      const paperU = (255 << 24) | (paper[2] << 16) | (paper[1] << 8) | paper[0];
      for (let i = 0, n = u32.length; i < n; i++) {
        const v = u32[i];
        const lum = ((v & 255) * 77 + ((v >> 8) & 255) * 150 + ((v >> 16) & 255) * 29) >> 8;
        u32[i] = lum < 128 ? inkU : paperU;
      }
      this.ctx.putImageData(img, 0, 0);
    }

    _beginWork() {
      const c = this.wctx;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      c.setLineDash([]);
      c.lineCap = 'round'; c.lineJoin = 'round';
      c.fillStyle = '#fff'; c.fillRect(0, 0, W, H);
    }

    _flash(dur) { this.anim.flashT = dur || 0.26; this.anim.flashDur = dur || 0.26; }
    _shake(amp, dur) { this.anim.shakeAmp = amp; this.anim.shakeT = dur || 0.24; this.anim.shakeDur = dur || 0.24; }

    _updateAnim(dt) {
      const a = this.anim;
      if (a.flashT > 0) a.flashT = Math.max(0, a.flashT - dt);
      if (a.shakeT > 0) a.shakeT = Math.max(0, a.shakeT - dt);
      if (a.winT > 0) a.winT = Math.max(0, a.winT - dt);
      if (a.step) { a.step.t += dt; if (a.step.t >= a.step.dur) a.step = null; }
      if (a.bump) { a.bump.t += dt; if (a.bump.t >= a.bump.dur) a.bump = null; }
      if (a.portal) {
        a.portal.t += dt;
        if (a.portal.t >= a.portal.dur) a.portal = null;
      }
      for (let i = a.pulses.length - 1; i >= 0; i--) {
        a.pulses[i].t += dt;
        if (a.pulses[i].t >= a.pulses[i].dur) a.pulses.splice(i, 1);
      }
    }

    _pulse(planeId, r, c, kind, dur) {
      const p = this.level && this.level.planeById.get(planeId);
      if (!p) return;
      this.anim.pulses.push({ plane: p, r, c, kind, t: 0, dur: dur || 0.5 });
    }

    /* ------------------------------------------------------------ */
    /* Camera                                                       */
    /* ------------------------------------------------------------ */

    _basisForPlane(plane) {
      const b = M.basisFromView(plane.view);
      b.q = M.quatFromBasis(b.right, b.up, b.back);
      return b;
    }

    _planeDist(plane) { return plane.dist || BASE_DIST; }

    _desiredTarget(plane, playerWorld) {
      return M.lerp(playerWorld, plane.center, 0.38);
    }

    resetForLevel(L, state) {
      this.level = L;
      this._buildStars(L);
      this._updateAnim(0);
      this.anim.step = null; this.anim.portal = null; this.anim.bump = null;
      this.anim.pulses.length = 0;
      this.anim.flashT = 0; this.anim.shakeT = 0; this.anim.winT = 0;
      const plane = L.planeById.get(state.planeId);
      const b = this._basisForPlane(plane);
      const world = cellCenter(plane, state.r, state.c);
      this.cam.q = b.q.slice();
      this.cam.target = this._desiredTarget(plane, world);
      this.cam.dist = this._planeDist(plane) + 0.55; // a tiny settle-in
      this.cam.transition = null;
    }

    isBusy() {
      if (this.cam.transition) return true;
      if (this.anim.portal) return true;
      if (this.anim.step) return true;
      return false;
    }

    _startCameraTransition(L, state) {
      const plane = L.planeById.get(state.planeId);
      const b = this._basisForPlane(plane);
      const world = cellCenter(plane, state.r, state.c);
      const toTarget = this._desiredTarget(plane, world);
      this.cam.transition = {
        fromQ: this.cam.q.slice(), toQ: b.q.slice(),
        fromTarget: this.cam.target.slice(), toTarget,
        fromDist: this.cam.dist, toDist: this._planeDist(plane),
        t: 0, dur: PORTAL_DUR
      };
    }

    _updateCamera(dt, plane, playerWorld) {
      const cam = this.cam;
      const wantedQ = this._basisForPlane(plane).q;
      const wantedTarget = this._desiredTarget(plane, playerWorld);
      const wantedDist = this._planeDist(plane);
      const k = 1 - Math.exp(-8.5 * Math.min(dt, 0.05));
      cam.target = M.lerp(cam.target, wantedTarget, k);
      cam.q = M.slerp(cam.q, wantedQ, k);
      cam.dist = damp(cam.dist, wantedDist, 7, Math.min(dt, 0.05));
    }

    _advanceTransition(dt) {
      const tr = this.cam.transition;
      if (!tr) return;
      tr.t += dt;
      const e = easeInOutCubic(Math.min(tr.t / tr.dur, 1));
      this.cam.q = M.slerp(tr.fromQ, tr.toQ, e);
      this.cam.target = M.lerp(tr.fromTarget, tr.toTarget, e);
      this.cam.dist = tr.fromDist + (tr.toDist - tr.fromDist) * e;
      if (tr.t >= tr.dur) {
        this.cam.q = tr.toQ.slice();
        this.cam.target = tr.toTarget.slice();
        this.cam.dist = tr.toDist;
        this.cam.transition = null;
      }
    }

    _setViewport(cx, cy, camTarget, camDist, q) {
      const basis = M.basisFromQuat(q);
      const back = basis.back;
      const forward = M.scale(back, -1);
      const pos = M.add(camTarget, M.scale(back, camDist));
      this.view = { cx, cy, focus: FOCAL, pos, right: basis.right, up: basis.up, fwd: forward };
    }

    _project(p) {
      const v = this.view;
      if (!v) return null;
      const dx = p[0] - v.pos[0], dy = p[1] - v.pos[1], dz = p[2] - v.pos[2];
      const x = dx * v.right[0] + dy * v.right[1] + dz * v.right[2];
      const y = dx * v.up[0] + dy * v.up[1] + dz * v.up[2];
      const z = dx * v.fwd[0] + dy * v.fwd[1] + dz * v.fwd[2];
      if (z <= NEAR) return null;
      const s = v.focus / z;
      return { x: v.cx + x * s, y: v.cy - y * s, z, s };
    }

    _depth(p) {
      const v = this.view;
      return (p[0] - v.pos[0]) * v.fwd[0] + (p[1] - v.pos[1]) * v.fwd[1] + (p[2] - v.pos[2]) * v.fwd[2];
    }

    _buildStars(L) {
      const rnd = M.rng(hashStr(L.id || 'stars'));
      const c = [0, 0, 0];
      L.planes.forEach(p => { c[0] += p.center[0]; c[1] += p.center[1]; c[2] += p.center[2]; });
      c[0] /= L.planes.length; c[1] /= L.planes.length; c[2] /= L.planes.length;
      c[1] += 1.0;
      const stars = [];
      for (let i = 0; i < 74; i++) {
        // Random direction, radius 7.5..17. Farther points shrink toward the corners.
        const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u), rad = 7.5 + Math.pow(rnd(), 1.4) * 10.5;
        stars.push({
          p: [c[0] + Math.cos(a) * s * rad, c[1] + u * rad * 0.85, c[2] + Math.sin(a) * s * rad],
          big: rnd() < 0.16,
          phase: rnd() * Math.PI * 2,
          blink: rnd() < 0.25
        });
      }
      this.stars = stars;
    }

    setCover(rawLevel, heroId) {
      const L = Engine.compileLevel(rawLevel);
      this.coverLevel = L;
      this.coverHero = heroId || 'ground';
      const rnd = M.rng(hashStr('cover-' + L.id));
      const stars = [];
      for (let i = 0; i < 80; i++) {
        const u = rnd() * 2 - 1, a = rnd() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u), rad = 7.5 + Math.pow(rnd(), 1.3) * 12;
        stars.push({ p: [Math.cos(a) * s * rad, 1.6 + u * rad * 0.8, Math.sin(a) * s * rad], big: rnd() < 0.18 });
      }
      this.coverStars = stars;
    }

    /* ------------------------------------------------------------ */
    /* Event hooks                                                  */
    /* ------------------------------------------------------------ */

    onResult(prev, res, L) {
      if (!res.moved) {
        if (res.events.some(e => e.type === 'bump')) {
          const dir = res.events.find(e => e.type === 'bump').dir;
          const plane = L.planeById.get(prev.planeId);
          const a = this._project(cellCenter(plane, prev.r, prev.c));
          const d = { up: [-plane.v[0], -plane.v[1], -plane.v[2]], down: plane.v, left: [-plane.u[0], -plane.u[1], -plane.u[2]], right: plane.u }[dir];
          const b = this._project(M.add(cellCenter(plane, prev.r, prev.c), M.scale(d, 0.4)));
          const vx = a && b ? b.x - a.x : 0, vy = a && b ? b.y - a.y : 0;
          const len = Math.hypot(vx, vy) || 1;
          this.anim.bump = { t: 0, dur: 0.14, dx: (vx / len) * 4.5, dy: (vy / len) * 4.5 };
        }
        return;
      }
      const s = res.state;
      this.level = L;
      let planeChanged = prev.planeId !== s.planeId;
      const pPrev = L.planeById.get(prev.planeId);
      const pNow = L.planeById.get(s.planeId);
      const fromW = cellCenter(pPrev, prev.r, prev.c);
      const toW = cellCenter(pNow, s.r, s.c);

      if (planeChanged) {
        this.anim.portal = {
          fromW, toW, fromPlane: pPrev, toPlane: pNow,
          t: 0, dur: PORTAL_DUR, appearAt: PORTAL_APPEAR,
          glyph: (res.events.find(e => e.type === 'portal') || {}).glyph || ''
        };
        this.anim.step = null;
        this._startCameraTransition(L, s);
        this._pulse(prev.planeId, prev.r, prev.c, 'portal', 0.62);
      } else {
        this.anim.step = { from: fromW, to: toW, plane: pNow, t: 0, dur: STEP_DUR };
      }

      res.events.forEach(ev => {
        if (ev.type === 'trap') {
          this._flash(0.24); this._shake(4.5, 0.24);
          this._pulse(s.planeId, s.r, s.c, 'trap', 0.5);
        } else if (ev.type === 'fruit') {
          this._pulse(s.planeId, s.r, s.c, 'fruit', 0.55);
        } else if (ev.type === 'win') {
          this.anim.winT = 0.7;
          this._pulse(s.planeId, s.r, s.c, 'win', 0.7);
        } else if (ev.type === 'fail') {
          this._flash(0.34); this._shake(6, 0.32);
        }
      });
    }

    /* ------------------------------------------------------------ */
    /* Public frames                                                */
    /* ------------------------------------------------------------ */

    drawGame(L, state, dt, time) {
      this._beginWork();
      this._updateAnim(dt);
      this._advanceTransition(dt);
      const plane = L.planeById.get(state.planeId);
      const playerWorld = cellCenter(plane, state.r, state.c);
      this._updateCamera(dt, plane, playerWorld);

      let cx = 320, cy = GROUND_Y;
      const a = this.anim;
      if (a.shakeT > 0 && a.shakeDur > 0) {
        const k = a.shakeT / a.shakeDur;
        cx += Math.sin(a.shakeT * 96) * a.shakeAmp * k;
        cy += Math.cos(a.shakeT * 73) * a.shakeAmp * 0.7 * k;
      }
      this._setViewport(cx, cy, this.cam.target, this.cam.dist, this.cam.q);
      this._drawStars(this.stars, time);
      this._drawScene(L, state, plane.id, { state, mode: 'game', time });

      const invert = a.flashT > 0 && Math.floor(a.flashT / 0.06) % 2 === 0;
      this._threshold(invert);
    }

    drawCover(time, dt) {
      const L = this.coverLevel;
      if (!L) return;
      this._beginWork();
      const center = [0, 1.55, 0];
      // A slow swing around the cross so the cover immediately reads as 3D.
      const ang = Math.sin(time * 0.17) * 0.6 - 0.42;
      const base = [0, 0.8, 1.0];
      const vx = base[2] * Math.sin(ang), vz = base[2] * Math.cos(ang);
      const viewDir = [vx, base[1], vz];
      const b = M.basisFromView(viewDir);
      const q = M.quatFromBasis(b.right, b.up, b.back);
      this._setViewport(512, 186, center, 10.5, q);
      this._drawStars(this.coverStars, time);
      this._drawScene(L, null, this.coverHero, { state: null, mode: 'cover', time });
      this._threshold(false);
    }

    /* ------------------------------------------------------------ */
    /* Scene: stars, sorted cells, player, tethers, pulses          */
    /* ------------------------------------------------------------ */

    _drawStars(stars, time) {
      const ctx = this.wctx;
      ctx.fillStyle = '#000';
      for (const s of stars) {
        const p = this._project(s.p);
        if (!p || p.z < 0.9) continue;
        const x = Math.round(p.x), y = Math.round(p.y);
        if (x < 4 || x > W - 5 || y < 4 || y > H - 5) continue;
        if (s.blink && Math.sin(time * 1.6 + s.phase) < -0.72) continue;
        if (s.big) {
          ctx.fillRect(x - 1, y, 3, 1);
          ctx.fillRect(x, y - 1, 1, 3);
        } else {
          ctx.fillRect(x, y, 1, 1);
        }
      }
    }

    _drawScene(L, state, activeId, opts) {
      const ctx = this.wctx;
      const isCover = opts.mode === 'cover';
      opts = Object.assign({}, opts, { activeId });
      const drawables = [];

      L.planes.forEach(plane => {
        for (let r = 0; r < 4; r++) {
          for (let c = 0; c < 4; c++) {
            const O = plane.origin, U = plane.u, V = plane.v;
            const p00 = [O[0] + c * U[0] + r * V[0], O[1] + c * U[1] + r * V[1], O[2] + c * U[2] + r * V[2]];
            const p10 = M.add(p00, U), p01 = M.add(p00, V), p11 = M.add(p10, V);
            const a = this._project(p00), b = this._project(p10), cc = this._project(p11), d = this._project(p01);
            if (!a || !b || !cc || !d) continue;
            const centerW = cellCenter(plane, r, c);
            const centerP = this._project(centerW);
            if (!centerP) continue;
            const depth = this._depth(centerW);
            if (depth < NEAR) continue;
            drawables.push({ kind: 'cell', plane, r, c, pts: [a, b, cc, d], centerP, centerW, depth });
          }
        }
      });

      // Player anchor / animation state
      const playerD = this._playerDrawable(L, state, activeId, opts);
      if (playerD) drawables.push(playerD);

      // Painter's algorithm: far cells first. Planes meet on grid lines only, so cells never interpenetrate.
      drawables.sort((a, b) => b.depth - a.depth);
      for (const d of drawables) {
        if (d.kind === 'cell') this._drawCell(ctx, d, state, opts);
        else this._drawPlayer(ctx, d, opts);
      }

      this._drawTethers(ctx, L, activeId, opts);
      if (!isCover) this._drawPulses(ctx, opts);
    }

    _playerDrawable(L, state, activeId, opts) {
      const a = this.anim;
      if (opts.mode === 'cover') {
        const hero = L.planeById.get(this.coverHero);
        const ground = cellCenter(hero, 2, 1);
        const world = M.add(ground, M.scale(hero.normal, 0.05));
        return { kind: 'player', depth: this._depth(world) - 0.12, world, shadowWorld: ground, plane: hero, scale: 1, showShadow: true, bump: null };
      }
      if (!state) return null;
      const plane = L.planeById.get(state.planeId);
      if (a.portal) {
        const pp = a.portal;
        const t = pp.t;
        if (t < pp.appearAt) return null;
        const k = clamp((t - pp.appearAt) / Math.max(0.01, pp.dur - pp.appearAt - 0.06), 0, 1);
        const scale = 0.35 + 0.65 * easeOutBack(k);
        const ground = pp.toW;
        const world = M.add(ground, M.scale(plane.normal, 0.05));
        return { kind: 'player', depth: this._depth(world) - 0.12, world, shadowWorld: ground, plane, scale, showShadow: t > pp.appearAt + 0.08, bump: null };
      }
      if (a.step) {
        const k = clamp(a.step.t / a.step.dur, 0, 1);
        const e = easeOutCubic(k);
        const ground = M.lerp(a.step.from, a.step.to, e);
        const hop = Math.sin(Math.PI * k);
        const world = M.add(ground, M.scale(plane.normal, 0.05 + 0.17 * hop));
        return { kind: 'player', depth: this._depth(world) - 0.12, world, shadowWorld: ground, plane, scale: 1, showShadow: true, bump: null };
      }
      const ground = cellCenter(plane, state.r, state.c);
      const world = M.add(ground, M.scale(plane.normal, 0.05));
      return { kind: 'player', depth: this._depth(world) - 0.12, world, shadowWorld: ground, plane, scale: 1, showShadow: true, bump: a.bump };
    }

    _drawCell(ctx, d, state, opts) {
      const plane = d.plane, r = d.r, c = d.c;
      const active = plane.id === opts.activeId;
      const pts = d.pts;
      if (!this.ghost) this.ghost = ctx.createPattern(this.pattern, 'repeat');

      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < 4; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      if (active) {
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.setLineDash([]);
        ctx.lineWidth = 1.05;
        ctx.strokeStyle = '#000';
        ctx.stroke();
      } else {
        ctx.fillStyle = this.ghost;
        ctx.fill();
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = '#000';
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Bold outer rim for the plane we are standing on.
      if (active) {
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = '#000';
        ctx.setLineDash([]);
        const edge = (a, b) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
        if (r === 0) edge(pts[0], pts[1]);
        if (c === 3) edge(pts[1], pts[2]);
        if (r === 3) edge(pts[2], pts[3]);
        if (c === 0) edge(pts[3], pts[0]);
      }

      this._drawCellContents(ctx, d, state, opts, active);

      // Corner brackets around the occupied cell.
      if (active && state && opts.mode === 'game' && r === state.r && c === state.c) {
        this._drawBrackets(ctx, d);
      }
    }

    _drawCellContents(ctx, d, state, opts, active) {
      const L = opts.mode === 'game' ? this.level : this.coverLevel;
      const plane = d.plane, r = d.r, c = d.c;
      const ch = plane.cells[r][c];
      const local = this._localizer(d);

      // Portals live in a lookup table, not in the cell character.
      const portal = plane.portalCells.get(r * 4 + c);
      if (portal) {
        this._drawPortal(ctx, d, portal, local, opts);
      } else if (ch === 'G') {
        this._drawGate(ctx, d, local, active, opts, state);
      }

      if (ch === 'T' || ch === 'F') {
        const key = cellIndex(plane, r, c);
        const item = L && L.itemByCell.get(key);
        const removed = state ? (state.removedMask & (1 << item.index)) !== 0 : false;
        if (item && !removed) {
          if (item.type === 'trap') this._drawTrap(ctx, d, local);
          else this._drawFruit(ctx, d, local);
        }
      }
    }

    // Local 2D (x right, y down, in cells) -> projected screen point, lifted a hair toward the camera side.
    _localizer(d) {
      const plane = d.plane;
      const cx = d.centerW[0], cy = d.centerW[1], cz = d.centerW[2];
      return (x, y, lift) => {
        const k = lift === undefined ? 0.022 : lift;
        return this._project([
          cx + plane.u[0] * x + plane.v[0] * y + plane.normal[0] * k,
          cy + plane.u[1] * x + plane.v[1] * y + plane.normal[1] * k,
          cz + plane.u[2] * x + plane.v[2] * y + plane.normal[2] * k
        ]);
      };
    }

    /* ------------------------------------------------------------ */
    /* Cell decals (all drawn as flat geometry lying on the sheet)  */
    /* ------------------------------------------------------------ */

    _poly(ctx, local, pts, fill, stroke, lineWidth) {
      const p = pts.map(([x, y]) => local(x, y));
      if (p.some(q => !q)) return;
      ctx.beginPath();
      ctx.moveTo(p[0].x, p[0].y);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lineWidth || 1.5; ctx.stroke(); }
    }

    _line(ctx, local, a, b, width) {
      const p = local(a[0], a[1]), q = local(b[0], b[1]);
      if (!p || !q) return;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y);
      ctx.strokeStyle = '#000'; ctx.lineWidth = width || 2; ctx.stroke();
    }

    _ring(ctx, local, cx, cy, rx, ry, width, fill, segments) {
      const n = segments || 18;
      const pts = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        pts.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
      }
      const p = pts.map(([x, y]) => local(x, y));
      if (p.some(q => !q)) return;
      ctx.beginPath();
      ctx.moveTo(p[0].x, p[0].y);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
      ctx.closePath();
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (width > 0) { ctx.strokeStyle = '#000'; ctx.lineWidth = width; ctx.stroke(); }
    }

    _dot(ctx, p, size) {
      if (!p) return;
      ctx.fillRect(Math.round(p.x - size / 2), Math.round(p.y - size / 2), size, size);
    }

    _drawTrap(ctx, d, local) {
      ctx.fillStyle = '#000';
      const spikes = [
        [[-0.34, 0.21], [-0.24, 0.0], [-0.14, 0.21]],
        [[-0.13, 0.25], [0.0, -0.27], [0.13, 0.25]],
        [[0.14, 0.21], [0.24, 0.0], [0.34, 0.21]]
      ];
      for (const tri of spikes) this._poly(ctx, local, tri, '#000');
      this._line(ctx, local, [-0.38, 0.25], [0.38, 0.25], 2.4);
    }

    _drawFruit(ctx, d, local) {
      this._ring(ctx, local, 0, 0.06, 0.23, 0.23, 2.4, '#fff', 16);
      // leaf + stem
      this._poly(ctx, local, [[-0.02, -0.17], [0.03, -0.35], [0.25, -0.31], [0.15, -0.17]], '#000');
      this._line(ctx, local, [-0.03, -0.12], [0.01, -0.29], 2.1);
      // three ink seeds
      ctx.fillStyle = '#000';
      [[-0.09, 0.02], [0.07, 0.0], [-0.01, 0.15]].forEach(([x, y]) => this._dot(ctx, local(x, y), Math.max(2, Math.round((d.centerP.s || 70) * 0.04))));
    }

    _drawGate(ctx, d, local, active, opts, state) {
      const open = !!(state && state.status === 'won');
      const arch = (w) => [
        [-w, 0.36], [-w, -0.02], [-w * 0.78, -0.16], [-w * 0.46, -0.235],
        [0, -0.265], [w * 0.46, -0.235], [w * 0.78, -0.16], [w, -0.02], [w, 0.36]
      ];
      this._poly(ctx, local, arch(0.36), '#000');
      this._poly(ctx, local, arch(open ? 0.25 : 0.19), '#fff');
      if (open) {
        // the door swings open: a paper-white opening with a tiny ink star inside
        this._poly(ctx, local, [[0, 0.20], [0.05, 0.12], [0, 0.04], [-0.05, 0.12]], '#000');
      } else {
        this._poly(ctx, local, [[0, 0.10], [0.05, 0.02], [0, -0.06], [-0.05, 0.02]], '#000');
      }
      if (active) {
        // little sparkle ticks around the goal
        this._line(ctx, local, [-0.43, -0.37], [-0.48, -0.45], 1.8);
        this._line(ctx, local, [0.43, -0.37], [0.48, -0.45], 1.8);
        this._line(ctx, local, [-0.46, 0.10], [-0.43, 0.10], 1.8);
        this._line(ctx, local, [0.43, 0.10], [0.46, 0.10], 1.8);
      }
    }

    _drawPortal(ctx, d, portal, local, opts) {
      this._ring(ctx, local, 0, 0, 0.37, 0.37, 3.8, '#fff', 20);
      // orbit ticks at the four diagonals
      ctx.fillStyle = '#000';
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([sx, sy]) => {
        this._dot(ctx, local(sx * 0.44, sy * 0.44), 3);
      });
      this._ring(ctx, local, 0, 0, 0.235, 0.235, 0, '#000', 18);
      // paper letter on the ink disc
      const cp = d.centerP;
      const fs = clamp(cp.s * 0.34, 10, 46);
      ctx.save();
      ctx.fillStyle = '#fff';
      ctx.font = '900 ' + fs.toFixed(1) + 'px "Arial Black", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(portal.glyph, cp.x, cp.y + fs * 0.045);
      ctx.restore();
      // thin paper keyline inside the outer ring gives it a portal "lip"
      this._ring(ctx, local, 0, 0, 0.295, 0.295, 1.2, null, 20);
    }

    _drawBrackets(ctx, d) {
      const local = this._localizer(d);
      const a = 0.35, b = 0.46;
      const paths = [
        [[-b, -a], [-b, -b], [-a, -b]],
        [[a, -b], [b, -b], [b, -a]],
        [[b, a], [b, b], [a, b]],
        [[-a, b], [-b, b], [-b, a]]
      ];
      ctx.strokeStyle = '#000';
      ctx.lineWidth = 2.3;
      ctx.lineCap = 'butt';
      for (const path of paths) {
        const p = path.map(([x, y]) => local(x, y));
        if (p.some(q => !q)) continue;
        ctx.beginPath();
        ctx.moveTo(p[0].x, p[0].y);
        ctx.lineTo(p[1].x, p[1].y);
        ctx.lineTo(p[2].x, p[2].y);
        ctx.stroke();
      }
      ctx.lineCap = 'round';
    }

    /* ------------------------------------------------------------ */
    /* Player, portal tethers, transient pulses                     */
    /* ------------------------------------------------------------ */

    _drawPlayer(ctx, d, opts) {
      const p = this._project(d.world);
      if (!p) return;
      let ax = p.x, ay = p.y;
      if (d.bump) {
        const k = Math.sin(Math.PI * clamp(d.bump.t / d.bump.dur, 0, 1));
        ax += d.bump.dx * k; ay += d.bump.dy * k;
      }
      const scale = clamp(d.scale || 1, 0.05, 1.4);

      // Dotted contact ring on the sheet.
      if (d.showShadow) {
        const pl = d.plane;
        ctx.fillStyle = '#000';
        for (let i = 0; i < 12; i += 2) {
          const a = (i / 12) * Math.PI * 2;
          const x = 0.30 * scale * Math.cos(a), y = 0.17 * scale * Math.sin(a);
          const q = this._project([
            d.shadowWorld[0] + pl.u[0] * x + pl.v[0] * y + pl.normal[0] * 0.02,
            d.shadowWorld[1] + pl.u[1] * x + pl.v[1] * y + pl.normal[1] * 0.02,
            d.shadowWorld[2] + pl.u[2] * x + pl.v[2] * y + pl.normal[2] * 0.02
          ]);
          if (q) this._dot(ctx, q, 2);
        }
      }

      const crisp = Math.abs(scale - 1) < 0.02;
      const px = crisp ? 2 : 2 * scale;
      const cols = this.sprite.cols, rows = this.sprite.rows;
      let ox = ax - (cols * px) / 2;
      let oy = ay - rows * px + px * 0.9;
      if (crisp) { ox = Math.round(ox); oy = Math.round(oy); }

      // Paper halo: turns the explorer into a sticker that stays readable over dither.
      ctx.fillStyle = '#fff';
      for (const [c, r] of this.sprite.halo) ctx.fillRect(ox + c * px, oy + r * px, px, px);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const ch = this.sprite.grid[r][c];
          if (ch === '.') continue;
          ctx.fillStyle = ch === '1' ? '#000' : '#fff';
          ctx.fillRect(ox + c * px, oy + r * px, px, px);
        }
      }
    }

    _drawTethers(ctx, L, activeId, opts) {
      if (!L || !L.portals.length) return;
      const isCover = opts.mode === 'cover';
      ctx.fillStyle = '#000';
      for (const pr of L.portals) {
        const touches = pr.a.planeId === activeId || pr.b.planeId === activeId;
        if (!isCover && !touches) continue;
        const pa = L.planeById.get(pr.a.planeId), pb = L.planeById.get(pr.b.planeId);
        const A = cellCenter(pa, pr.a.r, pr.a.c, 0.08);
        const B = cellCenter(pb, pr.b.r, pr.b.c, 0.08);
        const nAvg = M.norm(M.add(pa.normal, pb.normal));
        const dist = M.len(M.sub(B, A));
        const lift = clamp(dist * 0.26, 0.55, 1.7);
        const ctrl = M.add(M.add(M.lerp(A, B, 0.5), M.scale(nAvg, lift)), [0, 0.22, 0]);
        const N = 30;
        for (let i = 2; i <= N - 2; i += 2) {
          const t = i / (N - 1), u = 1 - t;
          const P = [
            u * u * A[0] + 2 * u * t * ctrl[0] + t * t * B[0],
            u * u * A[1] + 2 * u * t * ctrl[1] + t * t * B[1],
            u * u * A[2] + 2 * u * t * ctrl[2] + t * t * B[2]
          ];
          const q = this._project(P);
          if (q && q.z > 0.3) this._dot(ctx, q, 2);
        }
      }
    }

    _drawPulses(ctx, opts) {
      const a = this.anim;
      for (const pu of a.pulses) {
        const k = clamp(pu.t / pu.dur, 0, 1);
        const inv = 1 - k;
        const centerW = cellCenter(pu.plane, pu.r, pu.c);
        const cp = this._project(centerW);
        if (!cp) continue;
        const d = { plane: pu.plane, centerW, centerP: cp };
        const local = this._localizer(d);
        const ring = (rx, ry, w) => this._ring(ctx, local, 0, 0, rx, ry, w, null, 22);
        ctx.fillStyle = '#000';
        if (pu.kind === 'portal') {
          ring(0.26 + k * 0.34, 0.26 + k * 0.34, 2.6 * inv + 0.7);
          ring(0.10 + k * 0.52, 0.10 + k * 0.52, 1.8 * inv + 0.5);
          for (let i = 0; i < 6; i++) {
            const ang = i * Math.PI / 3 + k * 1.6;
            this._dot(ctx, local(Math.cos(ang) * (0.22 + k * 0.42), Math.sin(ang) * (0.22 + k * 0.42)), 3);
          }
        } else if (pu.kind === 'trap') {
          for (let i = 0; i < 8; i++) {
            const ang = i * Math.PI / 4 + Math.PI / 8;
            const r1 = 0.16 + k * 0.34, r2 = r1 + 0.12 * inv + 0.03;
            this._line(ctx, local, [Math.cos(ang) * r1, Math.sin(ang) * r1], [Math.cos(ang) * r2, Math.sin(ang) * r2], 2.2 * inv + 0.7);
          }
          ring(0.2 + k * 0.28, 0.2 + k * 0.28, 1.6 * inv + 0.4);
        } else if (pu.kind === 'fruit') {
          ring(0.18 + k * 0.3, 0.18 + k * 0.3, 1.8 * inv + 0.5);
          for (let i = 0; i < 4; i++) {
            const ang = i * Math.PI / 2 + Math.PI / 4;
            const bx = Math.cos(ang) * (0.24 + k * 0.14), by = Math.sin(ang) * (0.24 + k * 0.14);
            this._line(ctx, local, [bx - 0.05, by], [bx + 0.05, by], 2.2 * inv + 0.7);
            this._line(ctx, local, [bx, by - 0.05], [bx, by + 0.05], 2.2 * inv + 0.7);
          }
        } else if (pu.kind === 'win') {
          ring(0.26 + k * 0.62, 0.26 + k * 0.62, 3.2 * inv + 0.6);
          ring(0.14 + k * 0.95, 0.14 + k * 0.95, 2.0 * inv + 0.4);
          for (let i = 0; i < 10; i++) {
            const ang = i * Math.PI / 5 + 0.3;
            const r1 = 0.42 + k * 0.35, r2 = r1 + 0.16;
            this._line(ctx, local, [Math.cos(ang) * r1, Math.sin(ang) * r1], [Math.cos(ang) * r2, Math.sin(ang) * r2], 2.4 * inv + 0.6);
          }
        }
      }
    }
  }

  root.CS.Renderer = Renderer;
})(typeof globalThis !== 'undefined' ? globalThis : this);
