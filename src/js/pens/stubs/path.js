function join() {
	const parts = Array.prototype.slice.call(arguments).filter(function (part) {
		return part !== undefined && part !== null && String(part) !== '';
	}).map(String);
	return parts.join('/').replace(/\/+/g, '/');
}

function dirname(p) {
	const parts = String(p).split('/');
	parts.pop();
	return parts.join('/') || '.';
}

function basename(p, ext) {
	let base = String(p).split('/').pop();
	if (ext && base.slice(-ext.length) === ext) base = base.slice(0, -ext.length);
	return base;
}

function extname(p) {
	const base = basename(p);
	const i = base.lastIndexOf('.');
	if (i <= 0) return '';
	return base.slice(i);
}

exports.join = join;
exports.dirname = dirname;
exports.basename = basename;
exports.extname = extname;
exports.resolve = join;
exports.relative = function (from, to) { return String(to); };
exports.normalize = function (p) { return String(p).replace(/\/+/g, '/'); };
exports.isAbsolute = function (p) { return String(p).charAt(0) === '/'; };
exports.sep = '/';
exports.delimiter = ':';
exports.parse = function (p) {
	return {
		root: '',
		dir: dirname(p),
		base: basename(p),
		ext: extname(p),
		name: basename(p, extname(p))
	};
};
exports.format = function (obj) { return join(obj.dir || '', obj.base || ''); };
exports.posix = exports;
exports.win32 = exports;
