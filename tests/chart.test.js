const test = require('node:test');
const assert = require('node:assert');
const { labelIndexes } = require('../src/chart.js');

test('date labels keep their distance and include the last day', () => {
  for (const count of [1, 2, 7, 28, 91, 198, 487]) {
    for (const width of [200, 800, 1300, 2300]) {
      const indexes = labelIndexes(count, width);
      assert.strictEqual(indexes.at(-1), count - 1);
      const gaps = indexes.slice(1).map((v, n) => ((v - indexes[n]) / (count - 1)) * width);
      assert.ok(gaps.every((g) => g >= 100 - 1e-9), `${count} days at ${width}px: ${gaps}`);
      assert.strictEqual(new Set(gaps.map((g) => g.toFixed(6))).size <= 1, true);
    }
  }
});
