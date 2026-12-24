exports.inherits = function (ctor, superCtor) {
	ctor.super_ = superCtor;
	ctor.prototype = Object.create(superCtor.prototype, {
		constructor: { value: ctor, enumerable: false, writable: true, configurable: true }
	});
};
exports.inspect = function (value) { return String(value); };
exports.deprecate = function (fn) { return fn; };
exports.isArray = Array.isArray;
exports.isDate = function (v) { return v instanceof Date; };
exports.isRegExp = function (v) { return v instanceof RegExp; };
exports.isError = function (v) { return v instanceof Error; };
exports.format = function (fmt) {
	const args = Array.prototype.slice.call(arguments, 1);
	let i = 0;
	return String(fmt).replace(/%[sdj%]/g, function (token) {
		if (token === '%%') return '%';
		if (i >= args.length) return token;
		const value = args[i++];
		if (token === '%s') return String(value);
		if (token === '%d') return Number(value);
		return JSON.stringify(value);
	});
};
