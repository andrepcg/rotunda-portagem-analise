import assert from 'node:assert'; import { parseRange as p } from './range.mjs';
assert.deepStrictEqual(p('bytes=0-1', 10), [0, 1]); assert.deepStrictEqual(p('bytes=0-', 10), [0, 9]);
assert.deepStrictEqual(p('bytes=5-99', 10), [5, 9]); assert.deepStrictEqual(p('bytes=-3', 10), [7, 9]);
assert.strictEqual(p('bytes=10-', 10), null); assert.strictEqual(p('bytes=-', 10), null); assert.strictEqual(p('items=0-1', 10), null);
console.log('range ok');
