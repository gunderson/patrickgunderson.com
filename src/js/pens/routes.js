const FS = require('fs');
const PATH = require('path');
const express = require('express');
const multer = require('multer');
const store = require('./store');
const auth = require('./auth');
const watch = require('./watch');
const screenshot = require('./screenshot');
const gitSync = require('./git-sync');
const { compileStyle } = require('./compile-style');
const { download, downloadLibrary } = require('./fetch-url');
const { clientLanguages } = require('./languages');

const router = express.Router();
const upload = multer({
	storage: multer.memoryStorage(),
	limits: { fileSize: 20 * 1024 * 1024, files: 12 }
});

const compileHits = new Map();
const scratchHits = new Map();

function asyncRoute(fn) {
	return function (req, res, next) {
		Promise.resolve(fn(req, res, next)).catch(next);
	};
}

function jsonScript(value) {
	return JSON.stringify(value)
		.replace(/</g, '\\u003c')
		.replace(/\u2028/g, '\\u2028')
		.replace(/\u2029/g, '\\u2029');
}

function safeNext(value) {
	if (typeof value !== 'string') return '/pens';
	if (!value.startsWith('/pens') || value.startsWith('//') || value.includes('..') || value.includes('\\') || /[\r\n]/.test(value)) {
		return '/pens';
	}
	return value;
}

function publicBase(req) {
	if (process.env.PEN_PUBLIC_URL) return process.env.PEN_PUBLIC_URL.replace(/\/$/, '');
	const proto = req.headers['x-forwarded-proto'] || req.protocol;
	const host = req.headers['x-forwarded-host'] || req.get('host');
	return proto + '://' + host;
}

function missing(res) {
	res.status(404).type('html').send('<!DOCTYPE html><meta charset="utf-8"><title>Pen not found</title><body style="margin:0;background:#111;color:#eee;font-family:sans-serif"><main style="max-width:40rem;padding:3rem"><p>This pen does not exist.</p><p><a style="color:#99aacc" href="/pens">All pens</a></p></main>');
}

function clientError(res, error) {
	const message = error && error.message ? String(error.message).slice(0, 400) : 'Request failed';
	res.status(400).json({ error: message });
}

function hitLimit(bucket, key, limit, windowMs) {
	const now = Date.now();
	const hits = (bucket.get(key) || []).filter((at) => at > now - windowMs);
	if (hits.length >= limit) {
		bucket.set(key, hits);
		return false;
	}
	hits.push(now);
	bucket.set(key, hits);
	return true;
}

function libraryCatalog() {
	return store.libraryList().map((item) => ({
		id: item.id,
		name: item.name,
		type: item.type,
		url: '/pens/lib/' + encodeURIComponent(item.file),
		sourceUrl: item.sourceUrl || null
	}));
}

function resourceLists(meta) {
	const catalog = libraryCatalog();
	const byId = new Map(catalog.map((item) => [item.id, item]));
	const stylesheets = [];
	const scripts = [];
	(meta.libraries || []).forEach((id) => {
		const item = byId.get(id);
		if (!item) return;
		if (item.type === 'css') stylesheets.push(item.url);
		else scripts.push(item.url);
	});
	(meta.externalCss || []).forEach((url) => stylesheets.push(url));
	(meta.externalJs || []).forEach((url) => scripts.push(url));
	return { stylesheets, scripts };
}

function sendAsset(res, file) {
	const name = PATH.basename(file);
	res.set('X-Content-Type-Options', 'nosniff');
	res.set('Cache-Control', 'public, max-age=86400');
	if (name.toLowerCase().endsWith('.svg')) {
		res.set('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
	}
	res.type(store.contentType(name));
	res.sendFile(file);
}

function ensureCompiler() {
	const file = PATH.resolve(__dirname, '../../../built/pen-compile.js');
	if (FS.existsSync(file)) return;
	try {
		require('./build-compiler');
	} catch (error) {
		console.error('[pens] Could not build the markup compiler:', error.message);
	}
}

router.use(express.urlencoded({ extended: false, limit: '32kb' }));
router.use(express.json({ limit: '2mb' }));
router.use((req, res, next) => {
	req.penOwner = auth.isOwner(req);
	next();
});

function requireOwner(req, res, next) {
	if (!req.penOwner) {
		res.status(401).json({ error: 'Sign in required' });
		return;
	}
	next();
}

router.get('/static/pen-compile.js', (req, res) => {
	res.set('Cache-Control', 'public, max-age=3600');
	res.type('application/javascript');
	res.sendFile(PATH.resolve(__dirname, '../../../built/pen-compile.js'));
});

router.get('/login', (req, res) => {
	res.render('pens-login', {
		title: 'Sign in',
		sent: req.query.sent === '1',
		error: req.query.error === '1' ? 'That link has expired or already been used.' : '',
		next: safeNext(req.query.next)
	});
});

router.post('/login/draft', (req, res) => {
	const id = auth.holdDraft(req.body);
	if (!id) {
		res.status(400).json({ error: 'Could not keep that draft' });
		return;
	}
	res.json({ id });
});

router.post('/login', asyncRoute(async (req, res) => {
	const next = safeNext(req.body && req.body.next);
	let draft = null;
	try {
		auth.rateLimit(req.ip || 'unknown');
		const held = auth.takeHeldDraft(req.body && req.body.draft);
		draft = held && next === '/pens/' + held.slug ? held : null;
		const link = auth.createLink(publicBase(req), next, draft);
		try {
			await auth.sendLink(link.url);
			console.log('[pens] Sign-in email sent to ' + auth.recipient());
		} catch (error) {
			console.error('[pens] Could not send sign-in email:', error.message);
			console.log('[pens] Sign-in link:', link.url);
		}
	} catch (error) {
		if (error.code !== 'RATE') throw error;
		console.log('[pens] Sign-in request rate limited');
	}
	const back = next !== '/pens' ? '&next=' + encodeURIComponent(next) : '';
	res.redirect(303, '/pens/login?sent=1' + back);
}));

router.get('/auth/:token', (req, res) => {
	const next = auth.consume(req.params.token, req, res);
	if (!next) {
		res.redirect(303, '/pens/login?error=1');
		return;
	}
	res.set('Referrer-Policy', 'no-referrer');
	res.redirect(303, safeNext(next));
});

router.post('/logout', (req, res) => {
	auth.logout(req, res);
	res.redirect(303, safeNext(req.body && req.body.next));
});

router.post('/compile-style', asyncRoute(async (req, res) => {
	if (!hitLimit(compileHits, req.ip || 'unknown', 60, 60 * 1000)) {
		res.status(429).json({ error: 'Too many compiles. Wait a moment and run again.' });
		return;
	}
	const lang = req.body && req.body.lang;
	const source = req.body && req.body.source;
	if (typeof source !== 'string' || source.length > 200000) {
		res.status(400).json({ error: 'Style is too large' });
		return;
	}
	if (!['css', 'scss', 'sass'].includes(lang)) {
		res.status(400).json({ error: 'Unsupported style language' });
		return;
	}
	const result = await compileStyle(source, lang);
	res.status(result.error ? 422 : 200).json(result);
}));

router.get('/libraries', (req, res) => {
	res.json({ libraries: libraryCatalog() });
});

router.post('/libraries', requireOwner, asyncRoute(async (req, res) => {
	try {
		const type = req.body && (req.body.type === 'css' || req.body.type === 'js') ? req.body.type : null;
		const downloaded = await downloadLibrary(req.body && req.body.url, type);
		const item = store.saveLibrary({
			name: (req.body && req.body.name) || downloaded.name,
			type: downloaded.type,
			buffer: downloaded.buffer,
			sourceUrl: downloaded.sourceUrl
		});
		res.json({
			library: {
				id: item.id,
				name: item.name,
				type: item.type,
				url: '/pens/lib/' + encodeURIComponent(item.file)
			}
		});
	} catch (error) {
		clientError(res, error);
	}
}));

router.delete('/libraries/:id', requireOwner, (req, res) => {
	try {
		store.deleteLibrary(req.params.id);
		res.json({ ok: true });
	} catch (error) {
		clientError(res, error);
	}
});

router.get('/lib/:file', (req, res) => {
	const file = store.libraryFile(req.params.file);
	if (!file || !FS.existsSync(file)) {
		res.status(404).end();
		return;
	}
	sendAsset(res, file);
});

router.post('/scratch', (req, res) => {
	if (!hitLimit(scratchHits, req.ip || 'unknown', 20, 10 * 60 * 1000)) {
		res.status(429).json({ error: 'Too many session files. Wait and try again.' });
		return;
	}
	upload.single('file')(req, res, (error) => {
		if (error) {
			res.status(400).json({ error: error.message });
			return;
		}
		try {
			if (!req.file) {
				res.status(400).json({ error: 'Choose a file' });
				return;
			}
			const saved = store.scratchSave(req.file.originalname, req.file.buffer);
			res.json(saved);
		} catch (err) {
			clientError(res, err);
		}
	});
});

router.get('/scratch/:id/:file', (req, res) => {
	const file = store.scratchFile(req.params.id, req.params.file);
	if (!file || !FS.existsSync(file)) {
		res.status(404).end();
		return;
	}
	sendAsset(res, file);
});

router.get('/asset-index', (req, res) => {
	res.json({ pens: store.listAllAssets() });
});

router.post('/', (req, res) => {
	if (!req.penOwner) {
		res.redirect(303, '/pens/login?next=' + encodeURIComponent('/pens'));
		return;
	}
	try {
		const pen = store.create(req.body && req.body.title);
		screenshot.queue(pen.slug);
		res.redirect(303, '/pens/' + pen.slug);
	} catch (error) {
		res.status(400).type('text/plain').send(error.message || 'Could not create pen');
	}
});

router.get('/', (req, res) => {
	res.render('pens-gallery', {
		title: 'Pens',
		pens: store.list(),
		privileged: req.penOwner
	});
});

router.param('slug', (req, res, next, slug) => {
	if (!store.isSlug(slug) || store.RESERVED.has(slug)) {
		missing(res);
		return;
	}
	next();
});

router.get('/:slug/source', (req, res) => {
	const pen = store.read(req.params.slug);
	if (!pen) {
		res.status(404).json({ error: 'Unknown pen' });
		return;
	}
	res.set('Cache-Control', 'no-store');
	res.json({
		slug: pen.slug,
		title: pen.meta.title,
		created: pen.meta.created,
		updated: pen.meta.updated,
		revision: pen.meta.revision,
		markupLang: pen.meta.markup,
		styleLang: pen.meta.style,
		scriptLang: pen.meta.script,
		markup: pen.markup,
		style: pen.style,
		script: pen.script,
		externalCss: pen.meta.externalCss,
		externalJs: pen.meta.externalJs,
		libraries: pen.meta.libraries,
		assets: pen.assets
	});
});

router.put('/:slug/source', requireOwner, (req, res) => {
	try {
		if (!store.exists(req.params.slug)) {
			res.status(404).json({ error: 'Unknown pen' });
			return;
		}
		const saved = store.saveCode(req.params.slug, req.body || {});
		screenshot.queue(req.params.slug);
		res.json({ ok: true, updated: saved.meta.updated, revision: saved.meta.revision, version: saved.version });
	} catch (error) {
		clientError(res, error);
	}
});

router.patch('/:slug', requireOwner, (req, res) => {
	try {
		if (!store.exists(req.params.slug)) {
			res.status(404).json({ error: 'Unknown pen' });
			return;
		}
		const meta = store.updateMeta(req.params.slug, req.body || {});
		res.json({ ok: true, meta });
	} catch (error) {
		clientError(res, error);
	}
});

router.post('/:slug/fork', requireOwner, (req, res) => {
	try {
		const pen = store.fork(req.params.slug, req.body || {});
		screenshot.queue(pen.slug);
		res.json({ ok: true, slug: pen.slug });
	} catch (error) {
		clientError(res, error);
	}
});

router.get('/:slug/versions', (req, res) => {
	if (!store.exists(req.params.slug)) {
		res.status(404).json({ error: 'Unknown pen' });
		return;
	}
	res.json({ versions: store.listVersions(req.params.slug) });
});

router.get('/:slug/versions/:id', (req, res) => {
	try {
		const version = store.readVersion(req.params.slug, req.params.id);
		if (!version) {
			res.status(404).json({ error: 'Unknown version' });
			return;
		}
		res.json({
			id: version.id,
			title: version.meta.title,
			updated: version.meta.updated,
			markupLang: version.meta.markup,
			styleLang: version.meta.style,
			scriptLang: version.meta.script,
			markup: version.markup,
			style: version.style,
			script: version.script
		});
	} catch (error) {
		clientError(res, error);
	}
});

router.delete('/:slug/versions/:id', requireOwner, (req, res) => {
	try {
		store.deleteVersion(req.params.slug, req.params.id);
		res.json({ ok: true });
	} catch (error) {
		clientError(res, error);
	}
});

router.get('/:slug/events', (req, res) => {
	if (!store.exists(req.params.slug)) {
		res.status(404).end();
		return;
	}
	res.writeHead(200, {
		'Content-Type': 'text/event-stream',
		'Cache-Control': 'no-cache, no-transform',
		Connection: 'keep-alive',
		'X-Accel-Buffering': 'no'
	});
	res.write('\n');
	const unsubscribe = watch.subscribe(req.params.slug, (type) => {
		res.write('event: change\ndata: ' + JSON.stringify({ type }) + '\n\n');
	});
	const ping = setInterval(() => {
		res.write(': ping\n\n');
	}, 25000);
	req.on('close', () => {
		clearInterval(ping);
		unsubscribe();
	});
});

router.get('/:slug/thumb', (req, res) => {
	const pen = store.read(req.params.slug);
	if (!pen) {
		missing(res);
		return;
	}
	const file = store.thumbFile(req.params.slug, pen.meta);
	if (!file) {
		const title = pen.meta.title.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
		res.set('Cache-Control', 'no-store');
		res.type('image/svg+xml');
		res.send('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="750"><rect width="100%" height="100%" fill="#111111"/><text x="50%" y="50%" fill="#99aacc" font-family="sans-serif" font-size="48" text-anchor="middle" dominant-baseline="middle">' + title + '</text></svg>');
		return;
	}
	res.set('Cache-Control', 'public, max-age=300');
	res.type(store.contentType(file));
	res.sendFile(file);
});

router.post('/:slug/thumb', requireOwner, (req, res) => {
	upload.single('file')(req, res, (error) => {
		if (error) {
			res.status(400).json({ error: error.message });
			return;
		}
		try {
			if (!store.exists(req.params.slug)) {
				res.status(404).json({ error: 'Unknown pen' });
				return;
			}
			if (!req.file) {
				res.status(400).json({ error: 'Choose an image' });
				return;
			}
			store.saveCustomThumb(req.params.slug, req.file.originalname, req.file.buffer);
			res.json({ ok: true });
		} catch (err) {
			clientError(res, err);
		}
	});
});

router.delete('/:slug/thumb', requireOwner, (req, res) => {
	try {
		if (!store.exists(req.params.slug)) {
			res.status(404).json({ error: 'Unknown pen' });
			return;
		}
		store.clearCustomThumb(req.params.slug);
		res.json({ ok: true });
	} catch (error) {
		clientError(res, error);
	}
});

router.get('/:slug/assets/:file', (req, res) => {
	try {
		const dir = PATH.join(store.ROOT, req.params.slug, 'assets');
		const name = store.safeFileName(req.params.file);
		if (!name || !store.exists(req.params.slug)) {
			res.status(404).end();
			return;
		}
		const full = PATH.resolve(dir, name);
		if (!full.startsWith(PATH.resolve(dir) + PATH.sep) || !FS.existsSync(full)) {
			res.status(404).end();
			return;
		}
		sendAsset(res, full);
	} catch (error) {
		res.status(404).end();
	}
});

router.post('/:slug/assets', requireOwner, (req, res) => {
	if (!store.exists(req.params.slug)) {
		res.status(404).json({ error: 'Unknown pen' });
		return;
	}
	if (req.is('json')) {
		download(req.body && req.body.url, req.body && req.body.name).then((file) => {
			const name = store.saveAssetBuffer(req.params.slug, file.name, file.buffer);
			res.json({ ok: true, name, url: '/pens/' + req.params.slug + '/assets/' + encodeURIComponent(name) });
		}).catch((error) => clientError(res, error));
		return;
	}
	upload.array('file', 12)(req, res, (error) => {
		if (error) {
			res.status(400).json({ error: error.message });
			return;
		}
		try {
			const saved = (req.files || []).map((file) => {
				const name = store.saveAssetBuffer(req.params.slug, file.originalname, file.buffer);
				return { name, url: '/pens/' + req.params.slug + '/assets/' + encodeURIComponent(name) };
			});
			res.json({ ok: true, files: saved });
		} catch (err) {
			clientError(res, err);
		}
	});
});

router.post('/:slug/assets/import', requireOwner, (req, res) => {
	try {
		const name = store.importAsset(req.params.slug, req.body && req.body.from, req.body && req.body.file);
		res.json({ ok: true, name, url: '/pens/' + req.params.slug + '/assets/' + encodeURIComponent(name) });
	} catch (error) {
		clientError(res, error);
	}
});

router.delete('/:slug/assets/:file', requireOwner, (req, res) => {
	try {
		store.deleteAsset(req.params.slug, req.params.file);
		res.json({ ok: true });
	} catch (error) {
		clientError(res, error);
	}
});

router.get('/:slug/display', asyncRoute(async (req, res) => {
	const pen = store.read(req.params.slug);
	if (!pen) {
		missing(res);
		return;
	}
	const compiled = await compileStyle(pen.style, pen.meta.style);
	const resources = resourceLists(pen.meta);
	res.set('Cache-Control', 'no-store');
	res.set('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-popups allow-modals allow-pointer-lock');
	res.set('Referrer-Policy', 'no-referrer');
	res.render('pens-display', {
		title: pen.meta.title,
		boot: jsonScript({
			title: pen.meta.title,
			markup: pen.markup,
			markupLang: pen.meta.markup,
			css: compiled.css || '',
			cssError: compiled.error || '',
			js: pen.script,
			base: '/pens/' + pen.slug + '/assets/',
			stylesheets: resources.stylesheets,
			scripts: resources.scripts
		})
	});
}));

router.get('/:slug', (req, res) => {
	const pen = store.read(req.params.slug);
	if (!pen) {
		missing(res);
		return;
	}
	res.set('Cache-Control', 'no-store');
	res.render('pens-editor', {
		title: pen.meta.title,
		privileged: req.penOwner,
		slug: pen.slug,
		boot: jsonScript({
			slug: pen.slug,
			privileged: req.penOwner,
			draft: req.penOwner ? auth.pullSessionDraft(req, pen.slug) : null,
			languages: clientLanguages(),
			libraries: libraryCatalog(),
			pen: {
				title: pen.meta.title,
				created: pen.meta.created,
				updated: pen.meta.updated,
				revision: pen.meta.revision,
				markupLang: pen.meta.markup,
				styleLang: pen.meta.style,
				scriptLang: pen.meta.script,
				markup: pen.markup,
				style: pen.style,
				script: pen.script,
				externalCss: pen.meta.externalCss,
				externalJs: pen.meta.externalJs,
				libraries: pen.meta.libraries
			}
		})
	});
});

router.use((error, req, res, next) => {
	console.error('[pens]', error);
	if (res.headersSent) {
		next(error);
		return;
	}
	res.status(500).json({ error: 'Something went wrong' });
});

function mount(app) {
	ensureCompiler();
	store.ensure();
	watch.start();
	gitSync.start();
	const timer = setInterval(() => store.cleanScratch(), 60 * 60 * 1000);
	if (timer.unref) timer.unref();
	app.use('/pens', router);
}

module.exports = { mount };
