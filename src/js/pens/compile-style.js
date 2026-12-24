const PATH = require('path');
const { Worker } = require('worker_threads');

const WORKER = PATH.join(__dirname, 'sass-worker.js');
let active = 0;
const waiting = [];

function pump() {
	if (active >= 2 || waiting.length === 0) return;
	active += 1;
	const job = waiting.shift();
	run(job.source, job.lang).then(job.resolve, job.reject).finally(() => {
		active -= 1;
		pump();
	});
}

function enqueue(source, lang) {
	return new Promise((resolve, reject) => {
		if (waiting.length > 8) {
			reject(new Error('The style compiler is busy'));
			return;
		}
		waiting.push({ source, lang, resolve, reject });
		pump();
	});
}

function run(source, lang) {
	return new Promise((resolve) => {
		const worker = new Worker(WORKER, { workerData: { source, syntax: lang } });
		let settled = false;
		const finish = (result) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			worker.terminate();
			resolve(result);
		};
		const timer = setTimeout(() => finish({ error: 'Style compile timed out' }), 4000);
		worker.once('message', (message) => {
			if (message && message.error) finish({ error: String(message.error).slice(0, 1200) });
			else finish({ css: message && message.css ? message.css : '' });
		});
		worker.once('error', (error) => finish({ error: error.message || 'Style compile failed' }));
		worker.once('exit', (code) => {
			if (!settled && code !== 0) finish({ error: 'Style compile failed' });
		});
	});
}

function compileStyle(source, lang) {
	const text = source == null ? '' : String(source);
	if (lang === 'css' || text.trim() === '') return Promise.resolve({ css: text });
	return enqueue(text, lang);
}

module.exports = { compileStyle };
