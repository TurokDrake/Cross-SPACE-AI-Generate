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

  /* 09 — 反转 ---------------------------------------------------------- */
  // 整张纸面几乎铺满陷阱：硬闯会耗尽 3 点生命。起点右上方 (2,1) 藏着
  // 反转道具，(3,1) 是废墟。在 (1,1) 使用反转后，三面陷阱变成可回血的
  // 果实，炸弹留下的普通格则变成会倒计时的废墟。
  const L9 = level({
    id: 'L9', title: '反转', en: 'REVERSE',
    hint: '踩上道具会自动拾取，道具栏只能放一个，满了就留在地上。按 Space 使用反转：四邻格的陷阱↔果实、普通↔废墟（不含脚下）；按 Shift 丢弃。废墟上停留别超过 2.5 秒。',
    limit: 7,
    planes: [
      plane('paper', [0, 0, 0], 'floor', [
        '.TTG',
        'TTTT',
        'T.TT',
        'S.TT'
      ])
    ],
    portals: [],
    env: [
      { plane: 'paper', r: 0, c: 1, type: 'trap' }, { plane: 'paper', r: 0, c: 2, type: 'trap' },
      { plane: 'paper', r: 1, c: 0, type: 'trap' }, { plane: 'paper', r: 1, c: 1, type: 'trap' },
      { plane: 'paper', r: 1, c: 2, type: 'trap' }, { plane: 'paper', r: 1, c: 3, type: 'trap' },
      { plane: 'paper', r: 2, c: 0, type: 'trap' }, { plane: 'paper', r: 2, c: 2, type: 'trap' },
      { plane: 'paper', r: 2, c: 3, type: 'trap' }, { plane: 'paper', r: 3, c: 1, type: 'ruin' },
      { plane: 'paper', r: 3, c: 2, type: 'trap' }, { plane: 'paper', r: 3, c: 3, type: 'trap' }
    ],
    items: [
      { plane: 'paper', r: 2, c: 1, type: 'reverse' }
    ]
  });

  /* 10 — 炸弹 ---------------------------------------------------------- */
  // 安全格只有起点、炸弹格与爆心 (1,1)。到大门必须穿过至少 3 个陷阱；
  // 只有在 (1,1) 使用炸弹，才能把通往大门的最后一格陷阱变成废墟。
  const L10 = level({
    id: 'L10', title: '炸弹', en: 'BOMB',
    hint: '陷阱太多，硬闯会耗尽生命。按 Space 使用炸弹：四邻格化为废墟，格上的道具也会被销毁。废墟不扣血，但停留超过 2.5 秒会失去全部生命——炸开后别停下。',
    limit: 7,
    planes: [
      plane('paper', [0, 0, 0], 'floor', [
        'GTTT',
        'T.TT',
        'TTTT',
        'T.TS'
      ])
    ],
    portals: [],
    env: [
      { plane: 'paper', r: 0, c: 1, type: 'trap' }, { plane: 'paper', r: 0, c: 2, type: 'trap' }, { plane: 'paper', r: 0, c: 3, type: 'trap' },
      { plane: 'paper', r: 1, c: 0, type: 'trap' }, { plane: 'paper', r: 1, c: 2, type: 'trap' }, { plane: 'paper', r: 1, c: 3, type: 'trap' },
      { plane: 'paper', r: 2, c: 0, type: 'trap' }, { plane: 'paper', r: 2, c: 1, type: 'trap' }, { plane: 'paper', r: 2, c: 2, type: 'trap' }, { plane: 'paper', r: 2, c: 3, type: 'trap' },
      { plane: 'paper', r: 3, c: 0, type: 'trap' }, { plane: 'paper', r: 3, c: 2, type: 'trap' }
    ],
    items: [
      { plane: 'paper', r: 3, c: 1, type: 'bomb' }
    ]
  });

  /* 11 — 石像 ---------------------------------------------------------- */
  const L11 = level({
    id: 'L11', title: '石像', en: 'STONE SENTINELS',
    hint: '石像不会移动，但碰到它就会立刻失败，和剩余生命无关。它们也不会被炸弹或反转影响——只能绕开。',
    limit: 6,
    planes: [
      plane('paper', [0, 0, 0], 'floor', [
        '...G',
        '....',
        '....',
        'S...'
      ])
    ],
    portals: [],
    enemies: [
      { type: 'static', plane: 'paper', r: 0, c: 2 },
      { type: 'static', plane: 'paper', r: 1, c: 1 },
      { type: 'static', plane: 'paper', r: 2, c: 3 },
      { type: 'static', plane: 'paper', r: 3, c: 2 }
    ]
  });

  /* 12 — 钟摆 ---------------------------------------------------------- */
  const L12 = level({
    id: 'L12', title: '钟摆', en: 'PENDULUM',
    hint: '巡逻者每 0.9 秒沿固定路线走一格，即使你站着不动也不会停，碰到它就立刻失败。看准它离开的空隙，穿过巡逻线。',
    limit: 5,
    planes: [
      plane('paper', [0, 0, 0], 'floor', [
        '..G.',
        '....',
        '....',
        '.S..'
      ])
    ],
    portals: [],
    enemies: [
      {
        type: 'patrol', plane: 'paper', interval: 0.9, mode: 'pingpong',
        path: [[1, 0], [1, 1], [1, 2], [1, 3]]
      }
    ]
  });

  /* 13 — 影子 ---------------------------------------------------------- */
  // 影子在右上角，陷阱在 (2,2)。沿最下一行向右走两步，影子会按“先缩短
  // 较长轴”的贪心规则被引到陷阱上；没有陷阱时它会一路追到玩家。
  const L13 = level({
    id: 'L13', title: '影子', en: 'SHADOW',
    hint: '影子只在你成功移动后追一步，贪心地靠近你；它不会避开陷阱。把它引到陷阱上，它就会和陷阱一起消失。使用道具和丢弃不触发它。',
    limit: 7,
    planes: [
      plane('paper', [0, 0, 0], 'floor', [
        '...G',
        '....',
        '....',
        'S...'
      ])
    ],
    portals: [],
    env: [
      { plane: 'paper', r: 2, c: 2, type: 'trap' }
    ],
    enemies: [
      { type: 'tracker', plane: 'paper', r: 0, c: 1 }
    ]
  });

  /* 14 — 随机 ---------------------------------------------------------- */
  const L14 = level({
    id: 'L14', title: '随机', en: 'RANDOM EFFECT',
    hint: '随机道具：13.3% 传送到大门旁、13.3% 在四邻格新建传送门、13.3% 失明 3 步、60.1% 失去 1~2 点生命。它可以不用——别把命全交给骰子。',
    limit: 8,
    planes: [
      plane('main', [0, 0, 0], 'floor', [
        '...G',
        '....',
        'P...',
        'S...'
      ]),
      plane('side', [5.8, 1.7, 0], 'floor', [
        '....',
        '....',
        '...P',
        '....'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['main', 2, 0], b: ['side', 2, 3] }
    ],
    env: [
      { plane: 'main', r: 2, c: 1, type: 'trap' },
      { plane: 'main', r: 2, c: 2, type: 'trap' },
      { plane: 'main', r: 1, c: 1, type: 'trap' },
      { plane: 'main', r: 1, c: 2, type: 'ruin' },
      { plane: 'side', r: 2, c: 2, type: 'fruit' }
    ],
    items: [
      { plane: 'main', r: 3, c: 1, type: 'random' }
    ]
  });

  /* 15 — 终幕 ---------------------------------------------------------- */
  // 地面纸面：用炸弹把 (0,1) 的陷阱变成废墟，才能活着走进传送门 A。
  // 上层纸面：传送落点上方有反转道具；把 (2,1) 的陷阱翻成果实回血，
  // 影子会被 (3,2) 的陷阱消灭；两尊石像封住上行通道，只能从 (1,1) 绕上
  // 顶行；巡逻者在第 2 行来回，等它让出 (2,1) 再快速通过。
  const L15 = level({
    id: 'L15', title: '终幕', en: 'FINALE',
    hint: '炸弹开路，传送门换面；到了另一面，用反转把身边的陷阱变成果实，把影子引上陷阱，避开石像，再看准巡逻者的空隙走向大门。',
    limit: 13,
    planes: [
      plane('ground', [0, 0, 0], 'floor', [
        'PTTT',
        'T.TT',
        'TTTT',
        'T.TS'
      ]),
      plane('upper', [5.8, 1.7, 0], 'floor', [
        '...G',
        '....',
        '....',
        'P...'
      ])
    ],
    portals: [
      { glyph: 'A', a: ['ground', 0, 0], b: ['upper', 3, 0] }
    ],
    env: [
      { plane: 'ground', r: 0, c: 1, type: 'trap' }, { plane: 'ground', r: 0, c: 2, type: 'trap' }, { plane: 'ground', r: 0, c: 3, type: 'trap' },
      { plane: 'ground', r: 1, c: 0, type: 'trap' }, { plane: 'ground', r: 1, c: 2, type: 'trap' }, { plane: 'ground', r: 1, c: 3, type: 'trap' },
      { plane: 'ground', r: 2, c: 0, type: 'trap' }, { plane: 'ground', r: 2, c: 1, type: 'trap' }, { plane: 'ground', r: 2, c: 2, type: 'trap' }, { plane: 'ground', r: 2, c: 3, type: 'trap' },
      { plane: 'ground', r: 3, c: 0, type: 'trap' }, { plane: 'ground', r: 3, c: 2, type: 'trap' },
      { plane: 'upper', r: 2, c: 1, type: 'trap' }, { plane: 'upper', r: 3, c: 2, type: 'trap' },
      { plane: 'upper', r: 1, c: 3, type: 'ruin' }
    ],
    items: [
      { plane: 'ground', r: 3, c: 1, type: 'bomb' },
      { plane: 'upper', r: 2, c: 0, type: 'reverse' }
    ],
    enemies: [
      { type: 'static', plane: 'upper', r: 1, c: 0 },
      { type: 'static', plane: 'upper', r: 1, c: 2 },
      { type: 'tracker', plane: 'upper', r: 3, c: 3 },
      {
        type: 'patrol', plane: 'upper', interval: 1.0, mode: 'pingpong',
        path: [[2, 3], [2, 2], [2, 1]]
      }
    ]
  });

  return [L1, L2, L3, L4, L5, L6, L7, L8, L9, L10, L11, L12, L13, L14, L15];
});
