/*
 * CROSS SPACE — browser shell
 * Owns the state machine (title / playing / paused / clear / fail / help),
 * keyboard + on-screen input, HUD, overlays, audio triggers and localStorage.
 */
(function () {
  'use strict';

  const CS = window.CS;
  const Engine = CS.Engine;

  const STORAGE_KEY = 'cross-space-progress-v1';
  const FAIL_RESET_SEC = 3.0;
  const CLEAR_DELAY = 0.95;
  const FAIL_DELAY = 0.8;
  const INTRO_LOCK = 0.42;
  const HINT_SECONDS = 8.5;

  const CLEAR_LINES = [
    '第一步总是最轻的。接下来，空间会开始转动。',
    '避开荆棘，或者踩着它走过去——只要还剩一口气。',
    '会吃果实的人，才走得远。',
    '门与门之间没有距离。两块纸面，一次呼吸。',
    '纸面折成直角，镜头也跟着抬起了头。',
    '三块纸面在十字路口相认。看清字母，再踏进去。',
    '四块纸面折成一条路。走到这里，你已经会读空间了。',
    '起点与终点之间，只隔着几个正确的转弯。你穿越了 CROSS SPACE。'
  ];

  const KEY_DIRS = {
    arrowup: 'up', w: 'up',
    arrowdown: 'down', s: 'down',
    arrowleft: 'left', a: 'left',
    arrowright: 'right', d: 'right'
  };

  const $ = (id) => document.getElementById(id);
  const pad2 = (n) => String(n).padStart(2, '0');
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /* ---------------------------------------------------------------- */
  /* Boot                                                             */
  /* ---------------------------------------------------------------- */

  const app = $('app');
  const stage = $('stage');
  const canvas = $('game');
  const sfx = new CS.Sfx(false);
  const renderer = new CS.Renderer(canvas);
  const levels = CS.LEVELS.map(raw => Engine.compileLevel(raw));

  let progress = loadProgress();
  let mode = 'boot';
  let currentIndex = 0;
  let L = null;
  let state = null;
  let time = 0;
  let lastFrame = 0;
  let bufferedDir = null;
  let introLockUntil = 0;
  let hintUntil = 0;
  let pendingResult = null;     // { type: 'clear' | 'fail', at: seconds }
  let pendingClearInfo = null;  // { prevBest, isNewBest, line }
  let clearNextMode = 'next';   // 'next' | 'title'
  let failDeadline = 0;
  let helpReturn = 'title';     // 'title' | 'pause'
  let toastUntil = 0;
  let startTarget = 0;

  /* ---------------------------------------------------------------- */
  /* Progress + settings                                              */
  /* ---------------------------------------------------------------- */

  function loadProgress() {
    const base = { best: {}, cleared: {}, lastLevel: 0, muted: false, theme: 'light' };
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return base;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return base;
      if (parsed.best && typeof parsed.best === 'object') {
        Object.keys(parsed.best).forEach(k => {
          const v = parsed.best[k];
          if (Number.isFinite(v) && v > 0) base.best[k] = Math.floor(v);
        });
      }
      if (parsed.cleared && typeof parsed.cleared === 'object') {
        Object.keys(parsed.cleared).forEach(k => { if (parsed.cleared[k]) base.cleared[k] = true; });
      }
      if (Number.isInteger(parsed.lastLevel) && parsed.lastLevel >= 0 && parsed.lastLevel < levels.length) {
        base.lastLevel = parsed.lastLevel;
      }
      base.muted = !!parsed.muted;
      base.theme = parsed.theme === 'dark' ? 'dark' : 'light';
    } catch (err) { /* private mode / file:// restrictions: play without saving */ }
    return base;
  }

  function saveProgress() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(progress)); } catch (err) { /* ignore */ }
  }

  function applyTheme(theme, persist) {
    progress.theme = theme === 'dark' ? 'dark' : 'light';
    app.dataset.theme = progress.theme;
    renderer.setTheme(progress.theme);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', progress.theme === 'dark' ? '#0f0f0e' : '#111110');
    const btn = $('btn-pause-theme');
    if (btn) btn.textContent = progress.theme === 'light' ? '反色主题' : '标准主题';
    if (persist) saveProgress();
  }

  function toggleTheme() {
    const next = progress.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next, true);
    sfx.toggle();
    showToast(next === 'dark' ? '反色主题：墨纸反转' : '标准主题：纸白墨黑');
  }

  function updateSoundUI() {
    const btn = $('btn-pause-sound');
    if (btn) btn.textContent = progress.muted ? '音效：关' : '音效：开';
  }

  function toggleMute() {
    progress.muted = !progress.muted;
    if (progress.muted) {
      sfx.toggle();          // one last click before the mute lands
      sfx.setMuted(true);
    } else {
      sfx.setMuted(false);
      sfx.toggle();
    }
    updateSoundUI();
    saveProgress();
    showToast(progress.muted ? '音效已关闭' : '音效已开启');
  }

  /* ---------------------------------------------------------------- */
  /* Layout helpers                                                   */
  /* ---------------------------------------------------------------- */

  function fitStage() {
    const rect = stage.getBoundingClientRect();
    const w = rect.width || 640;
    app.style.setProperty('--scale', (w / 640).toFixed(5));
  }

  function blurActive() {
    const el = document.activeElement;
    if (el && typeof el.blur === 'function') el.blur();
  }

  /* ---------------------------------------------------------------- */
  /* Hearts (9 x 7 pixel grid rendered as DOM cells)                  */
  /* ---------------------------------------------------------------- */

  const HEART_ROWS = [
    '011000110',
    '111111111',
    '111111111',
    '011111110',
    '001111100',
    '000111000',
    '000010000'
  ];

  function buildHeart(filled) {
    let cells = '';
    for (let r = 0; r < 7; r++) {
      for (let c = 0; c < 9; c++) {
        let cls = '';
        if (HEART_ROWS[r][c] === '1') {
          if (filled) {
            cls = 'on';
          } else {
            let edge = false;
            for (let dr = -1; dr <= 1 && !edge; dr++) {
              for (let dc = -1; dc <= 1; dc++) {
                const rr = r + dr, cc = c + dc;
                if (rr < 0 || rr >= 7 || cc < 0 || cc >= 9 || HEART_ROWS[rr][cc] !== '1') edge = true;
              }
            }
            if (edge) cls = 'edge';
          }
        }
        cells += '<i class="' + cls + '"></i>';
      }
    }
    return '<span class="heart ' + (filled ? 'full' : 'empty') + '" aria-hidden="true">' + cells + '</span>';
  }

  const HEART_FULL = buildHeart(true);
  const HEART_EMPTY = buildHeart(false);

  function renderHearts(el, hp, maxHp) {
    if (!el) return;
    let html = '';
    for (let i = 0; i < maxHp; i++) html += i < hp ? HEART_FULL : HEART_EMPTY;
    el.innerHTML = html;
    el.setAttribute('aria-label', '生命 ' + hp + ' / ' + maxHp);
  }

  /* ---------------------------------------------------------------- */
  /* Chrome cache + overlays                                          */
  /* ---------------------------------------------------------------- */

  const CHROME_IDS = { hud: 'hud', hint: 'hint-bar', corners: 'corner-hints', pad: 'pad' };
  const chrome = { hud: false, hint: false, corners: false, pad: false };

  function setChrome(next) {
    for (const key of Object.keys(CHROME_IDS)) {
      const want = !!next[key];
      if (chrome[key] === want) continue;
      chrome[key] = want;
      $(CHROME_IDS[key]).classList.toggle('is-hidden', !want);
    }
  }

  const CHROME_OFF = { hud: false, hint: false, corners: false, pad: false };

  const OVERLAY_IDS = ['title-screen', 'clear-screen', 'fail-screen', 'pause-screen', 'help-screen'];

  function hideOverlays() {
    OVERLAY_IDS.forEach(id => $(id).classList.add('is-hidden'));
  }

  function showOverlay(id) {
    hideOverlays();
    $(id).classList.remove('is-hidden');
  }

  function showToast(text, dur) {
    const el = $('toast');
    el.textContent = text;
    el.classList.add('is-visible');
    toastUntil = time + (dur || 1.6);
  }

  function syncHint() {
    const showHint = time < hintUntil && !!state && state.status === 'playing' && !pendingResult;
    setChrome({ hud: true, hint: showHint, corners: true, pad: true });
  }

  /* ---------------------------------------------------------------- */
  /* HUD + title                                                      */
  /* ---------------------------------------------------------------- */

  function updateHud() {
    if (!L || !state) return;
    $('hud-level-no').textContent = pad2(currentIndex + 1);
    $('hud-level-total').textContent = pad2(levels.length);
    $('hud-level-title').textContent = L.title;
    renderHearts($('hud-hearts'), state.hp, state.maxHp);
    $('hud-turns').textContent = pad2(state.turnsUsed);
    $('hud-limit').textContent = pad2(L.limit);
    const left = Math.max(0, L.limit - state.turnsUsed);
    $('hud-left').textContent = pad2(left);
    const live = state.status === 'playing';
    $('turn-chip').classList.toggle('is-danger', live && left <= 2);
    $('hearts-chip').classList.toggle('is-danger', live && state.hp <= 1);
  }

  function refreshTitleUI() {
    const clearedCount = levels.filter(lvl => progress.cleared[lvl.id]).length;
    $('progress-label').textContent = clearedCount + ' / ' + levels.length;

    const chips = $('level-chips');
    chips.innerHTML = '';
    levels.forEach((lvl, i) => {
      const cleared = !!progress.cleared[lvl.id];
      const best = progress.best[lvl.id];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'level-chip' + (cleared ? ' is-cleared' : '');
      btn.dataset.index = String(i);
      btn.setAttribute('aria-label', '第 ' + (i + 1) + ' 关 ' + lvl.title + (cleared ? '，已通关' : '，未通关'));
      const sub = cleared ? ('✓ ' + (Number.isFinite(best) ? best + '步' : '已通')) : '未通关';
      btn.innerHTML = '<b>' + pad2(i + 1) + '</b><span>' + lvl.title + '</span><i>' + sub + '</i>';
      btn.addEventListener('click', () => {
        sfx.click();
        startLevel(i);
      });
      chips.appendChild(btn);
    });

    startTarget = clamp(progress.lastLevel | 0, 0, levels.length - 1);
    $('btn-start-label').textContent = clearedCount > 0 ? ('继续 · 第 ' + pad2(startTarget + 1) + ' 关') : '开始游戏';
  }

  /* ---------------------------------------------------------------- */
  /* Screen transitions                                               */
  /* ---------------------------------------------------------------- */

  function showTitle() {
    mode = 'title';
    pendingResult = null;
    pendingClearInfo = null;
    failDeadline = 0;
    bufferedDir = null;
    setChrome(CHROME_OFF);
    showOverlay('title-screen');
    $('toast').classList.remove('is-visible');
    toastUntil = 0;
    refreshTitleUI();
    blurActive();
  }

  function startLevel(index) {
    if (!Number.isInteger(index) || index < 0 || index >= levels.length) return;
    pendingResult = null;
    pendingClearInfo = null;
    failDeadline = 0;
    bufferedDir = null;

    currentIndex = index;
    L = levels[index];
    state = Engine.initialState(L);
    renderer.setTheme(progress.theme);
    renderer.resetForLevel(L, state);

    introLockUntil = time + INTRO_LOCK;
    hintUntil = time + HINT_SECONDS;

    hideOverlays();
    $('hint-text').textContent = L.hint || '';
    $('toast').classList.remove('is-visible');
    toastUntil = 0;
    setChrome({ hud: true, hint: true, corners: true, pad: true });
    updateHud();
    mode = 'playing';

    if (progress.lastLevel !== index) {
      progress.lastLevel = index;
      saveProgress();
    }
    blurActive();
  }

  function startFromTitle() {
    sfx.click();
    startLevel(clamp(startTarget | 0, 0, levels.length - 1));
  }

  function pauseGame() {
    if (mode !== 'playing' || !state || state.status !== 'playing') return;
    mode = 'paused';
    bufferedDir = null;
    setChrome(CHROME_OFF);
    showOverlay('pause-screen');
    updateSoundUI();
    const themeBtn = $('btn-pause-theme');
    if (themeBtn) themeBtn.textContent = progress.theme === 'light' ? '反色主题' : '标准主题';
    sfx.click();
    blurActive();
  }

  function resumeGame() {
    if (mode !== 'paused') return;
    hideOverlays();
    mode = 'playing';
    bufferedDir = null;
    introLockUntil = Math.max(introLockUntil, time + 0.12);
    syncHint();
    sfx.click();
    blurActive();
  }

  function openHelp(from) {
    helpReturn = from === 'pause' ? 'pause' : 'title';
    setChrome(CHROME_OFF);
    showOverlay('help-screen');
    mode = 'help';
    sfx.click();
    blurActive();
  }

  function closeHelp() {
    if (mode !== 'help') return;
    sfx.click();
    if (helpReturn === 'pause') {
      mode = 'paused';
      showOverlay('pause-screen');
    } else {
      mode = 'title';
      showOverlay('title-screen');
      refreshTitleUI();
    }
    blurActive();
  }

  function restartCurrent() {
    if (!L) return;
    sfx.click();
    startLevel(currentIndex);
  }

  function backToTitle() {
    sfx.click();
    showTitle();
  }

  /* ---------------------------------------------------------------- */
  /* Win / fail flow                                                  */
  /* ---------------------------------------------------------------- */

  function recordWin() {
    const lvl = L;
    const turns = state.turnsUsed;
    const prev = Number.isFinite(progress.best[lvl.id]) ? progress.best[lvl.id] : null;
    const isNewBest = prev === null || turns < prev;
    if (isNewBest) progress.best[lvl.id] = turns;
    progress.cleared[lvl.id] = true;
    progress.lastLevel = currentIndex;
    saveProgress();
    pendingClearInfo = {
      prevBest: prev,
      isNewBest,
      line: CLEAR_LINES[currentIndex] || '纸面已跨越。'
    };
  }

  function openClear() {
    pendingResult = null;
    mode = 'clear';
    const idx = currentIndex;
    const info = pendingClearInfo || { prevBest: null, isNewBest: false, line: CLEAR_LINES[idx] || '' };
    const isLast = idx >= levels.length - 1;
    const clearedCount = levels.filter(lvl => progress.cleared[lvl.id]).length;

    $('clear-eyebrow').textContent = '关卡 ' + pad2(idx + 1) + ' / ' + pad2(levels.length) + ' · ' + L.title;
    $('clear-title').textContent = isLast ? '你已穿越整个空间' : (clearedCount === levels.length ? '全部纸面已跨越' : '纸面已跨越');
    let sub = info.line || '';
    if (info.isNewBest) sub += (sub ? ' ' : '') + '新纪录！';
    $('clear-sub').textContent = sub;
    $('clear-turns').textContent = pad2(state.turnsUsed);
    $('clear-turns-of').textContent = '/ ' + pad2(L.limit);
    const best = Number.isFinite(progress.best[L.id]) ? progress.best[L.id] : state.turnsUsed;
    $('clear-best').textContent = pad2(best);
    renderHearts($('clear-hearts'), state.hp, state.maxHp);

    clearNextMode = isLast ? 'title' : 'next';
    $('btn-next-label').textContent = isLast ? '回到标题' : '下一关';
    setChrome(CHROME_OFF);
    showOverlay('clear-screen');
    mode = 'clear';
    blurActive();
  }

  function activateClearNext() {
    sfx.click();
    if (clearNextMode === 'title') showTitle();
    else startLevel(currentIndex + 1);
  }

  function openFail() {
    pendingResult = null;
    mode = 'fail';
    const reason = state.failReason === 'turns' ? 'turns' : 'hp';
    $('fail-eyebrow').textContent = '关卡 ' + pad2(currentIndex + 1) + ' · ' + L.title;
    $('fail-title').textContent = reason === 'turns' ? '回合耗尽' : '生命耗尽';
    $('fail-detail').textContent = reason === 'turns'
      ? '你在 ' + L.limit + ' 回合内没有走到大门。空间即将重置，再试一次。'
      : '最后一点生命留在了陷阱上。空间即将重置，再试一次。';
    $('fail-reset-label').textContent = '正在重置本关';
    $('fail-hp-note').textContent = pad2(state.turnsUsed) + '/' + pad2(L.limit) + ' 回合 · 生命恢复至 ' + state.maxHp;
    $('fail-bar').style.width = '0%';
    failDeadline = time + FAIL_RESET_SEC;
    setChrome(CHROME_OFF);
    showOverlay('fail-screen');
    mode = 'fail';
    blurActive();
  }

  /* ---------------------------------------------------------------- */
  /* Input -> rules engine                                            */
  /* ---------------------------------------------------------------- */

  function attemptMove(dir) {
    if (mode !== 'playing' || !state || state.status !== 'playing') return;
    // While the camera is folding over to another plane, ignore input so the
    // arrival reads clearly. Plain steps and the intro settle can buffer one move.
    if (renderer.cam.transition || renderer.anim.portal) return;
    sfx.ensure();
    bufferedDir = dir;
  }

  function executeMove(dir) {
    const prev = state;
    const res = Engine.applyMove(L, state, dir);
    if (!res.moved) {
      if (res.events.some(e => e.type === 'bump')) {
        renderer.onResult(prev, res, L);
        sfx.bump();
      }
      return;
    }

    state = res.state;
    renderer.onResult(prev, res, L);
    updateHud();

    const portalEv = res.events.find(e => e.type === 'portal');
    if (!portalEv) sfx.step();

    let won = false, failed = false;
    res.events.forEach(ev => {
      if (ev.type === 'portal') sfx.portal();
      else if (ev.type === 'trap') sfx.trap();
      else if (ev.type === 'fruit') sfx.fruit();
      else if (ev.type === 'win') won = true;
      else if (ev.type === 'fail') failed = true;
    });

    if (won) {
      sfx.win();
      recordWin();
      pendingResult = { type: 'clear', at: time + CLEAR_DELAY };
    } else if (failed) {
      sfx.fail();
      pendingResult = { type: 'fail', at: time + FAIL_DELAY };
    }
  }

  function processBufferedMove() {
    if (mode !== 'playing' || !state || state.status !== 'playing' || !bufferedDir) return;
    if (time < introLockUntil || renderer.isBusy()) return;
    const dir = bufferedDir;
    bufferedDir = null;
    executeMove(dir);
  }

  /* ---------------------------------------------------------------- */
  /* Keyboard                                                         */
  /* ---------------------------------------------------------------- */

  function onKeyDown(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const key = e.key;
    const lower = key.toLowerCase();
    const isEnter = key === 'Enter' || key === 'NumpadEnter';
    const isEsc = key === 'Escape' || key === 'Esc';

    if (lower === 'm') { e.preventDefault(); if (!e.repeat) toggleMute(); return; }
    if (lower === 't') { e.preventDefault(); if (!e.repeat) toggleTheme(); return; }

    if (mode === 'help') {
      if (isEnter || isEsc) { e.preventDefault(); if (!e.repeat) closeHelp(); }
      return;
    }

    if (mode === 'title') {
      if (isEnter) { e.preventDefault(); if (!e.repeat) startFromTitle(); }
      return;
    }

    if (mode === 'playing') {
      if (isEsc) { e.preventDefault(); if (!e.repeat) pauseGame(); return; }
      if (lower === 'r') { e.preventDefault(); if (!e.repeat) restartCurrent(); return; }
      const dir = KEY_DIRS[lower];
      if (dir) {
        e.preventDefault();
        if (!e.repeat) attemptMove(dir);
      }
      return;
    }

    if (mode === 'paused') {
      if (isEsc || isEnter) { e.preventDefault(); if (!e.repeat) resumeGame(); return; }
      if (lower === 'r') { e.preventDefault(); if (!e.repeat) restartCurrent(); }
      return;
    }

    if (mode === 'clear') {
      if (isEnter) { e.preventDefault(); if (!e.repeat) activateClearNext(); return; }
      if (lower === 'r') { e.preventDefault(); if (!e.repeat) restartCurrent(); }
      return;
    }

    if (mode === 'fail') {
      if (isEnter || lower === 'r') { e.preventDefault(); if (!e.repeat) restartCurrent(); }
    }
  }

  /* ---------------------------------------------------------------- */
  /* Button + D-pad wiring                                            */
  /* ---------------------------------------------------------------- */

  function on(id, fn) {
    const el = $(id);
    if (el) el.addEventListener('click', fn);
  }

  function bindEvents() {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('resize', fitStage);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(fitStage).observe(stage);
    }

    on('btn-start', startFromTitle);
    on('btn-howto', () => openHelp('title'));
    on('btn-next', activateClearNext);
    on('btn-clear-retry', restartCurrent);
    on('btn-clear-title', backToTitle);
    on('btn-retry', restartCurrent);
    on('btn-fail-title', backToTitle);
    on('btn-resume', resumeGame);
    on('btn-pause-restart', restartCurrent);
    on('btn-pause-help', () => openHelp('pause'));
    on('btn-pause-sound', toggleMute);
    on('btn-pause-theme', toggleTheme);
    on('btn-pause-title', backToTitle);
    on('btn-help-close', closeHelp);

    document.querySelectorAll('.pad-btn').forEach(btn => {
      const dir = btn.dataset.dir;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        attemptMove(dir);
      });
      // Keyboard / assistive activation (pointer clicks are handled above).
      btn.addEventListener('click', (e) => {
        if (e.detail === 0) attemptMove(dir);
      });
      btn.addEventListener('contextmenu', (e) => e.preventDefault());
    });
  }

  /* ---------------------------------------------------------------- */
  /* Main loop                                                        */
  /* ---------------------------------------------------------------- */

  function frame(now) {
    let dt = (now - lastFrame) / 1000;
    lastFrame = now;
    if (!(dt > 0)) dt = 0;
    if (dt > 0.05) dt = 0.05;
    time += dt;

    if (mode === 'playing') {
      processBufferedMove();
      if (pendingResult && time >= pendingResult.at) {
        const p = pendingResult;
        pendingResult = null;
        if (p.type === 'clear') openClear();
        else openFail();
      }
      if (mode === 'playing') syncHint();
    } else if (mode === 'fail') {
      const left = Math.max(0, failDeadline - time);
      const pct = clamp(1 - left / FAIL_RESET_SEC, 0, 1);
      $('fail-bar').style.width = (pct * 100).toFixed(1) + '%';
      if (left <= 0) startLevel(currentIndex);
    }

    if (toastUntil > 0 && time > toastUntil) {
      toastUntil = 0;
      $('toast').classList.remove('is-visible');
    }

    const frozen = mode === 'paused' || (mode === 'help' && helpReturn === 'pause');
    const drawDt = frozen ? 0 : dt;
    const showingCover = mode === 'title' || (mode === 'help' && helpReturn === 'title');

    if (showingCover) {
      renderer.drawCover(time, drawDt);
    } else if (L && state) {
      renderer.drawGame(L, state, drawDt, time);
    }

    requestAnimationFrame(frame);
  }

  /* ---------------------------------------------------------------- */
  /* Init                                                             */
  /* ---------------------------------------------------------------- */

  function init() {
    renderer.setCover(levels[5], 'ground');
    sfx.setMuted(progress.muted);
    applyTheme(progress.theme, false);
    updateSoundUI();
    fitStage();
    bindEvents();
    showTitle();
    lastFrame = performance.now();
    requestAnimationFrame(frame);
  }

  init();
})();
