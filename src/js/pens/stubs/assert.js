function assert(cond, msg) {
	if (!cond) throw new Error(msg || 'Assertion failed');
}

assert.ok = assert;
assert.equal = function (a, b, msg) {
	if (a != b) throw new Error(msg || 'not equal');
};
assert.strictEqual = function (a, b, msg) {
	if (a !== b) throw new Error(msg || 'not strictly equal');
};
assert.notEqual = function (a, b, msg) {
	if (a == b) throw new Error(msg || 'equal');
};
assert.deepEqual = assert.equal;
assert.deepStrictEqual = assert.strictEqual;
assert.fail = function (msg) { throw new Error(msg || 'fail'); };

module.exports = assert;
