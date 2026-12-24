function blocked() {
	throw new Error('File access is not available in the pen compiler');
}

exports.readFileSync = blocked;
exports.readFile = blocked;
exports.writeFileSync = blocked;
exports.existsSync = function () { return false; };
exports.statSync = blocked;
exports.lstatSync = blocked;
exports.readdirSync = blocked;
exports.realpathSync = blocked;
exports.accessSync = blocked;
