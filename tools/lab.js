#!/usr/bin/env node
/*
 * Authoring helper: quickly analyse a single-floor 4x4 layout.
 * Usage: node tools/lab.js "S.../..../.T../...G" [limit] [--path]
 */
const Engine = require('../src/engine.js');
const Solver = require('./solver.js');

const args = process.argv.slice(2);
const rows = (args[0] || 'S.../..../..../...G').split('/');
const limit = Number(args[1] || 12);
const level = {
  id: 'LAB', title: 'lab', en: 'lab', limit,
  planes: [{
    id: 'floor', center: [0, 0, 0], u: [1, 0, 0], v: [0, 0, 1], view: [0, 1.12, 1],
    cells: rows
  }],
  portals: []
};
try {
  const a = Solver.analyze(level);
  console.log(Solver.describe(level, a));
  if (args.includes('--path')) console.log('最短解: ' + Solver.solve(level).path.join(' → '));
} catch (e) {
  console.log('ERROR', e.message);
  process.exit(1);
}
