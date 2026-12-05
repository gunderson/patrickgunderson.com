const FS = require('fs');
const store = require('./store');

const listeners = new Map();
const pending = new Map();
let started = false;

function subscribe(slug, fn) {
	if (!listeners.has(slug)) listeners.set(slug, new Set());
	listeners.get(slug).add(fn);
	return function unsubscribe() {
		const set = listeners.get(slug);
		if (!set) return;
		set.delete(fn);
		if (set.size === 0) listeners.delete(slug);
	};
}

function note(slug, type) {
	const key = slug + ':' + type;
	clearTimeout(pending.get(key));
	pending.set(key, setTimeout(() => {
		pending.delete(key);
		const set = listeners.get(slug);
		if (!set) return;
		set.forEach((fn) => {
			try { fn(type); } catch (error) { /* listener gone */ }
		});
	}, 180));
}

function start() {
	if (started) return;
	started = true;
	store.ensure();
	try {
		const watcher = FS.watch(store.ROOT, { recursive: true }, (eventType, filename) => {
			if (!filename) return;
			const parts = String(filename).split(/[\\/]/).filter(Boolean);
			if (!parts.length) return;
			const joined = parts.join('/');
			if (joined.includes('.tmp-')) return;
			if (parts[0] === '.scratch' || parts[0] === '.auth.json') return;
			if (parts[0] === '_libraries') {
				listeners.forEach((set, slug) => note(slug, 'libraries'));
				return;
			}
			const slug = parts[0];
			if (!store.isSlug(slug) || store.RESERVED.has(slug)) return;
			if (parts.indexOf('versions') !== -1) return;
			if (parts.indexOf('assets') !== -1) {
				note(slug, 'assets');
				return;
			}
			const base = parts[parts.length - 1];
			if (/^(markup|style|script)\.[a-z]+$/.test(base) || base === 'meta.json') note(slug, 'source');
		});
		watcher.on('error', (error) => console.error('[pens] watch error:', error.message));
	} catch (error) {
		console.error('[pens] file watch unavailable:', error.message);
	}
}

module.exports = { start, subscribe };
