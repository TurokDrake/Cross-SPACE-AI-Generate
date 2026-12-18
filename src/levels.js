/*
 * CROSS SPACE — level data
 *
 * Every plane is a 4x4 sheet of paper living in the same 3D world.
 *   center : world position of the plane's centre
 *   u      : world direction of "one column right"
 *   v      : world direction of "one row down"
 *   view   : world direction from the active plane's target toward the camera
 * Cells are 4 strings of 4 characters:
 *   .  empty      T  trap      F  fruit      G  gate      S  start      P  portal
 * Portals are declared separately as bidirectional pairs; every P must belong
 * to exactly one pair.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else { root.CS = root.CS || {}; root.CS.LEVELS = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const ORIENT = {
    // Horizontal sheet, seen from above and slightly from the south.
    floor: [1, 0, 0,   0, 0, 1,   0, 1.12, 1],
    // Vertical sheet facing +Z.
    wallZ: [1, 0, 0,   0, -1, 0,  0, 0.62, 1],
    // Vertical sheet facing +X.
    wallX: [0, 0, -1,  0, -1, 0,  1, 0.62, 0],
    // Vertical sheet facing -Z.
    wallNZ: [-1, 0, 0,  0, -1, 0,  0, 0.62, -1],
    // Vertical sheet facing -X.
    wallNX: [0, 0, 1,   0, -1, 0,  -1, 0.62, 0]
  };

  function plane(id, center, orient, cells) {
    const o = ORIENT[orient];
    return {
      id,
      center: center.slice(),
      u: o.slice(0, 3),
      v: o.slice(3, 6),
      view: o.slice(6, 9),
      cells: cells.slice()
    };
  }

  function level(def) { return def; }

  /* 01 — 起点 ---------------------------------------------------------- */
  const L1 = level({
    id: 'L1', title: '起点', en: 'FIRST STEP',
    hint: '方向键 / WASD 移动。每一步都算一回合，抵达大门即可过关。',
    limit: 8,
    planes: [
      plane('floor', [0, 0, 0], 'floor', [
        'S...',
        '....',
        '....',
        '...G'
      ])
    ],
    portals: []
  });

  /* 02 — 荆棘 ---------------------------------------------------------- */
  const L2 = level({
    id: 'L2', title: '荆棘', en: 'THORNS',
    hint: '踩到陷阱会失去 1 点生命，陷阱随之消失。生命归零就要重来。',
    limit: 8,
    planes: [
      plane('floor', [0, 0, 0], 'floor', [
        'S...',
        '..T.',
        '...T',
        '..TG'
      ])
    ],
    portals: []
  });

  /* 03 — 苦果 (layout tuned by tools/solver.js) ------------------------ */
  const L3 = level({
    id: 'L3', title: '苦果', en: 'BITTER FRUIT',
    hint: '果实恢复 1 点生命，也会消失。先踩陷阱再吃果实，才不算浪费。',
    limit: 8,
    planes: [
      plane('floor', [0, 0, 0], 'floor', [
        'STF.',
        'T..T',
        '..TT',
        '.TTG'
      ])
    ],
    portals: []
  });

  /* 04 — 门 ------------------------------------------------------------ */
  const L4 = level({
    id: 'L4', title: '门', en: 'DOORWAYS',
    hint: '踩上传送门会立刻到达配对的传送门，只算 1 回合。两块平面靠传送门连接。',
    limit: 8,
    planes: [
      plane('lower', [0, 0, 0], 'floor', [
        '..P.',
        '.F..',
        '..T.',
        '..PS'
      ]),
      plane('upper', [5.8, 1.7, 0], 'floor', [
        '..TG',
        '...T',
        '...P',
        'P...'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['lower', 3, 2], b: ['upper', 3, 0] },
      { glyph: 'B', a: ['lower', 0, 2], b: ['upper', 2, 3] }
    ]
  });

  /* 05 — 直角 ---------------------------------------------------------- */
  const L5 = level({
    id: 'L5', title: '直角', en: 'RIGHT ANGLE',
    hint: '平面不只平行，也会相交。穿过传送门时，注意镜头如何转过去。',
    limit: 7,
    planes: [
      plane('floor', [0, 0, 0], 'floor', [
        'TP..',
        '....',
        '....',
        'SP..'
      ]),
      plane('wall', [0, 2, 0], 'wallZ', [
        '..TG',
        '...P',
        '.F..',
        '.P..'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['floor', 3, 1], b: ['wall', 3, 1] },
      { glyph: 'B', a: ['floor', 0, 1], b: ['wall', 1, 3] }
    ]
  });

  /* 06 — 十字 ---------------------------------------------------------- */
  const L6 = level({
    id: 'L6', title: '十字', en: 'CROSSROADS',
    hint: '三块平面在空间中互相穿过。配对的传送门刻着同一个字母，看清楚再走。',
    limit: 11,
    planes: [
      plane('ground', [0, 0, 0], 'floor', [
        '.T..',
        '....',
        '..T.',
        'S.P.'
      ]),
      plane('front', [0, 2, 0], 'wallZ', [
        '.PF.',
        '.T..',
        '.F..',
        'P.T.'
      ]),
      plane('side', [0, 2, 0], 'wallX', [
        '.T.G',
        '.T..',
        '.P.T',
        '...T'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['ground', 3, 2], b: ['front', 3, 0] },
      { glyph: 'B', a: ['front', 0, 1], b: ['side', 2, 1] }
    ]
  });

  /* 07 — 折页 ---------------------------------------------------------- */
  const L7 = level({
    id: 'L7', title: '折页', en: 'PAPER FOLD',
    hint: '四块纸面两两相交，折成两组。沿着传送门走，也别忘了在途中照顾生命。',
    limit: 16,
    planes: [
      plane('atrium', [0, 0, 0], 'floor', [
        '..T.',
        '....',
        '..T.',
        'S.P.'
      ]),
      plane('blade', [0, 2, 0], 'wallZ', [
        '.P..',
        '.T..',
        '..F.',
        'P.T.'
      ]),
      plane('annex', [-5.8, 1.7, 0], 'floor', [
        '....',
        '..P.',
        '.T..',
        'P.F.'
      ]),
      plane('screen', [-5.8, 3.7, 0], 'wallZ', [
        '..TG',
        '.T..',
        '.F..',
        '.P..'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['atrium', 3, 2], b: ['blade', 3, 0] },
      { glyph: 'B', a: ['blade', 0, 1], b: ['annex', 3, 0] },
      { glyph: 'C', a: ['annex', 1, 2], b: ['screen', 3, 1] }
    ]
  });

  /* 08 — 穿越 ---------------------------------------------------------- */
  const L8 = level({
    id: 'L8', title: '穿越', en: 'CROSS SPACE',
    hint: '最后一道门在另一块平面的尽头。穿过交错的纸面，用最少的回合抵达那里。',
    limit: 21,
    planes: [
      plane('ground', [0, 0, 0], 'floor', [
        '..T.',
        '....',
        '..T.',
        'S.P.'
      ]),
      plane('front', [0, 2, 0], 'wallZ', [
        '.PF.',
        '.T..',
        '..F.',
        'P.T.'
      ]),
      plane('side', [0, 2, 0], 'wallX', [
        '.T.P',
        '.T..',
        '.P.T',
        '..F.'
      ]),
      plane('annex', [-5.8, 1.7, 0], 'floor', [
        '...P',
        '.T..',
        '.P.F',
        '..T.'
      ]),
      plane('screen', [-5.8, 3.7, 0], 'wallZ', [
        '..TG',
        '.T..',
        '.F..',
        '.P..'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['ground', 3, 2], b: ['front', 3, 0] },
      { glyph: 'B', a: ['front', 0, 1], b: ['side', 2, 1] },
      { glyph: 'C', a: ['side', 0, 3], b: ['annex', 0, 3] },
      { glyph: 'D', a: ['annex', 2, 1], b: ['screen', 3, 1] }
    ]
  });

  return [L1, L2, L3, L4, L5, L6, L7, L8];
});
