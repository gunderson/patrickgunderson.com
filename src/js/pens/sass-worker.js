const { parentPort, workerData } = require('worker_threads');
const sass = require('sass');

const syntax = workerData.syntax === 'sass' ? 'indented' : workerData.syntax === 'css' ? 'css' : 'scss';

try {
	if (typeof workerData.source !== 'string' || workerData.source.length > 200000) {
		throw new Error('Style is too large to compile');
	}
	const result = sass.compileString(workerData.source, { syntax });
	parentPort.postMessage({ css: String(result.css) });
} catch (error) {
	parentPort.postMessage({ error: error && error.message ? String(error.message) : 'Style compile failed' });
}
