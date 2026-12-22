const { test } = require('node:test');
const assert = require('node:assert/strict');
const { compare } = require('./crud-scope-rehearse.cjs');
const a = { id: 1, read: true },
  b = { id: 2, read: false },
  changed = { ...b, read: true };
const check = (owned, remaining, final) =>
  compare('fixture', ['id'], owned, [a, b], remaining, final);
test('replay preserves unrelated row and disregards order', () => {
  assert.deepEqual(check([a], [b], [b, a]), {
    reverted: 1,
    preserved: 1,
    restored: 2,
  });
});
test('rejects changes to unrelated grants', () =>
  assert.throws(() => check([a], [changed], [a, b])));
test('rejects stale preimage', () =>
  assert.throws(() => check([{ ...a, read: false }], [b], [a, b])));
test('rejects partial replay', () => assert.throws(() => check([a], [b], [b])));
test('rejects duplicates', () =>
  assert.throws(() => check([a, a], [b], [a, b])));
test('rejects wrong deleted row', () =>
  assert.throws(() => check([a], [a], [a, b])));
