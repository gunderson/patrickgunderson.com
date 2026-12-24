const FS = require('fs');
const PATH = require('path');
const CRYPTO = require('crypto');
const { LANGUAGES, DEFAULTS, fileFor } = require('./languages');

const ROOT = PATH.resolve(__dirname, '../../../pens');
const LIBRARIES = PATH.join(ROOT, '_libraries');
const LIBRARY_FILES = PATH.join(LIBRARIES, 'files');
const LIBRARY_MANIFEST = PATH.join(LIBRARIES, 'manifest.json');
const SCRATCH = PATH.join(ROOT, '.scratch');

const RESERVED = new Set([
	'login', 'auth', 'logout', 'session', 'static', 'lib', 'libraries',
	'scratch', 'compile-style', 'asset-index', 'new'
]);

const ASSET_EXTENSIONS = new Set([
	'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'ico',
	'mp3', 'wav', 'ogg', 'm4a', 'aac',
	'mp4', 'webm', 'ogv', 'mov',
	'woff', 'woff2', 'ttf', 'otf', 'eot'
]);

const THUMB_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp']);

const DEFAULT_MARKUP = 'h1 Untitled\n\np Start writing.\n';
const DEFAULT_STYLE = [
	'body {',
	'  margin: 0;',
	'  min-height: 100vh;',
	'  display: flex;',
	'  flex-direction: column;',
	'  align-items: center;',
	'  justify-content: center;',
	'  background: #111111;',
	'  color: #eeeeee;',
	'  font-family: sans-serif;',
	'}',
	''
].join('\n');
const DEFAULT_SCRIPT = '';

function ensure() {
	FS.mkdirSync(ROOT, { recursive: true });
	FS.mkdirSync(LIBRARY_FILES, { recursive: true });
	FS.mkdirSync(SCRATCH, { recursive: true });
	if (!FS.existsSync(LIBRARY_MANIFEST)) {
		writeJson(LIBRARY_MANIFEST, []);
	}
}

function isSlug(slug) {
	return typeof slug === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 60;
}

function penDir(slug) {
	if (!isSlug(slug) || RESERVED.has(slug)) {
		throw new Error('Unknown pen');
	}
	const dir = PATH.resolve(ROOT, slug);
	if (dir !== PATH.join(ROOT, slug)) throw new Error('Unknown pen');
	return dir;
}

function inside(parent, target) {
	const resolved = PATH.resolve(target);
	const base = PATH.resolve(parent);
	return resolved === base || resolved.startsWith(base + PATH.sep);
}

function writeJson(file, value) {
	writeText(file, JSON.stringify(value, null, 2) + '\n');
}

function writeText(file, text) {
	FS.mkdirSync(PATH.dirname(file), { recursive: true });
	const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(16).slice(2);
	FS.writeFileSync(tmp, text);
	FS.renameSync(tmp, file);
}

function writeBuffer(file, buffer) {
	FS.mkdirSync(PATH.dirname(file), { recursive: true });
	const tmp = file + '.tmp-' + process.pid + '-' + Math.random().toString(16).slice(2);
	FS.writeFileSync(tmp, buffer);
	FS.renameSync(tmp, file);
}

function readJson(file, fallback) {
	try {
		return JSON.parse(FS.readFileSync(file, 'utf8'));
	} catch (error) {
		if (fallback !== undefined) return fallback;
		throw error;
	}
}

function slugify(title) {
	const slug = String(title || '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 48);
	return slug || 'pen';
}

function uniqueSlug(title) {
	const base = slugify(title);
	let slug = base;
	let n = 2;
	while (RESERVED.has(slug) || FS.existsSync(PATH.join(ROOT, slug))) {
		slug = (base + '-' + n).slice(0, 60);
		n += 1;
	}
	return slug;
}

function normalizeMeta(meta, slug) {
	const source = meta || {};
	return {
		title: String(source.title || slug).slice(0, 120),
		created: source.created || new Date().toISOString(),
		updated: source.updated || source.created || new Date().toISOString(),
		markup: LANGUAGES.markup[source.markup] ? source.markup : DEFAULTS.markup,
		style: LANGUAGES.style[source.style] ? source.style : DEFAULTS.style,
		script: LANGUAGES.script[source.script] ? source.script : DEFAULTS.script,
		externalCss: cleanUrlList(source.externalCss),
		externalJs: cleanUrlList(source.externalJs),
		libraries: cleanIdList(source.libraries),
		customThumb: typeof source.customThumb === 'string' ? source.customThumb : null,
		revision: Number.isFinite(source.revision) ? source.revision : 0
	};
}

function cleanUrlList(value) {
	if (!Array.isArray(value)) return [];
	return value.filter(isPublicHttpUrl).slice(0, 40);
}

function cleanIdList(value) {
	if (!Array.isArray(value)) return [];
	return value.filter((id) => typeof id === 'string' && /^[a-z0-9]+$/.test(id)).slice(0, 40);
}

function isPublicHttpUrl(value) {
	if (typeof value !== 'string' || value.length > 2000) return false;
	try {
		const url = new URL(value);
		return url.protocol === 'https:' || url.protocol === 'http:';
	} catch (error) {
		return false;
	}
}

function readMeta(slug) {
	return normalizeMeta(readJson(PATH.join(penDir(slug), 'meta.json'), {}), slug);
}

function codeFile(slug, kind, lang) {
	const name = fileFor(kind, lang);
	if (!name) throw new Error('Unsupported language');
	return PATH.join(penDir(slug), name);
}

function readCodeFile(slug, kind, lang) {
	const file = codeFile(slug, kind, lang);
	if (FS.existsSync(file)) return FS.readFileSync(file, 'utf8');
	const group = LANGUAGES[kind];
	const names = Object.keys(group);
	for (let i = 0; i < names.length; i += 1) {
		const other = PATH.join(penDir(slug), group[names[i]].file);
		if (FS.existsSync(other)) return FS.readFileSync(other, 'utf8');
	}
	return '';
}

function removeSiblingCode(slug, kind, keepLang) {
	const group = LANGUAGES[kind];
	Object.keys(group).forEach((lang) => {
		if (lang === keepLang) return;
		const file = PATH.join(penDir(slug), group[lang].file);
		if (FS.existsSync(file)) FS.unlinkSync(file);
	});
}

function list() {
	ensure();
	return FS.readdirSync(ROOT, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && isSlug(entry.name) && !RESERVED.has(entry.name))
		.map((entry) => {
			const slug = entry.name;
			let meta;
			try {
				meta = readMeta(slug);
			} catch (error) {
				return null;
			}
			const thumb = thumbFile(slug, meta);
			return {
				slug,
				title: meta.title,
				created: meta.created,
				updated: meta.updated,
				thumbAt: thumb ? FS.statSync(thumb).mtimeMs : 0
			};
		})
		.filter(Boolean)
		.sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
}

function exists(slug) {
	if (!isSlug(slug) || RESERVED.has(slug)) return false;
	return FS.existsSync(PATH.join(penDir(slug), 'meta.json'));
}

function read(slug) {
	if (!exists(slug)) return null;
	const meta = readMeta(slug);
	return {
		slug,
		meta,
		markup: readCodeFile(slug, 'markup', meta.markup),
		style: readCodeFile(slug, 'style', meta.style),
		script: readCodeFile(slug, 'script', meta.script),
		assets: listAssets(slug)
	};
}

function create(title) {
	ensure();
	const name = String(title || '').trim().slice(0, 120) || 'Untitled pen';
	const slug = uniqueSlug(name);
	const dir = penDir(slug);
	FS.mkdirSync(PATH.join(dir, 'assets'), { recursive: true });
	FS.mkdirSync(PATH.join(dir, 'versions'), { recursive: true });
	const now = new Date().toISOString();
	const meta = normalizeMeta({
		title: name,
		created: now,
		updated: now,
		markup: DEFAULTS.markup,
		style: DEFAULTS.style,
		script: DEFAULTS.script,
		revision: 0
	}, slug);
	writeJson(PATH.join(dir, 'meta.json'), meta);
	writeText(codeFile(slug, 'markup', meta.markup), DEFAULT_MARKUP);
	writeText(codeFile(slug, 'style', meta.style), DEFAULT_STYLE);
	writeText(codeFile(slug, 'script', meta.script), DEFAULT_SCRIPT);
	return read(slug);
}

function stamp() {
	return new Date().toISOString().replace(/[:.]/g, '-');
}

function archive(slug) {
	const current = read(slug);
	if (!current) throw new Error('Unknown pen');
	const id = stamp();
	const dir = PATH.join(penDir(slug), 'versions', id);
	FS.mkdirSync(dir, { recursive: true });
	writeJson(PATH.join(dir, 'meta.json'), current.meta);
	writeText(PATH.join(dir, fileFor('markup', current.meta.markup)), current.markup);
	writeText(PATH.join(dir, fileFor('style', current.meta.style)), current.style);
	writeText(PATH.join(dir, fileFor('script', current.meta.script)), current.script);
	return id;
}

function sameCode(current, incoming) {
	return current.markup === incoming.markup
		&& current.style === incoming.style
		&& current.script === incoming.script
		&& current.meta.markup === incoming.markupLang
		&& current.meta.style === incoming.styleLang
		&& current.meta.script === incoming.scriptLang;
}

function saveCode(slug, incoming) {
	const current = read(slug);
	if (!current) throw new Error('Unknown pen');
	const markupLang = LANGUAGES.markup[incoming.markupLang] ? incoming.markupLang : current.meta.markup;
	const styleLang = LANGUAGES.style[incoming.styleLang] ? incoming.styleLang : current.meta.style;
	const scriptLang = LANGUAGES.script[incoming.scriptLang] ? incoming.scriptLang : current.meta.script;
	const next = {
		markup: String(incoming.markup || ''),
		style: String(incoming.style || ''),
		script: String(incoming.script || ''),
		markupLang,
		styleLang,
		scriptLang
	};
	if ([next.markup, next.style, next.script].some((part) => part.length > 500000)) {
		throw new Error('That pen is too large to save');
	}
	let version = null;
	if (!sameCode(current, next)) {
		version = archive(slug);
	}
	const meta = normalizeMeta(Object.assign({}, current.meta, {
		markup: markupLang,
		style: styleLang,
		script: scriptLang,
		updated: new Date().toISOString(),
		revision: (current.meta.revision || 0) + (version ? 1 : 0)
	}), slug);
	writeText(codeFile(slug, 'markup', markupLang), next.markup);
	writeText(codeFile(slug, 'style', styleLang), next.style);
	writeText(codeFile(slug, 'script', scriptLang), next.script);
	removeSiblingCode(slug, 'markup', markupLang);
	removeSiblingCode(slug, 'style', styleLang);
	removeSiblingCode(slug, 'script', scriptLang);
	writeJson(PATH.join(penDir(slug), 'meta.json'), meta);
	return { meta, version };
}

function updateMeta(slug, patch) {
	const current = read(slug);
	if (!current) throw new Error('Unknown pen');
	const meta = normalizeMeta(current.meta, slug);
	if (typeof patch.title === 'string' && patch.title.trim()) {
		meta.title = patch.title.trim().slice(0, 120);
	}
	const markupLang = LANGUAGES.markup[patch.markup] ? patch.markup : meta.markup;
	const styleLang = LANGUAGES.style[patch.style] ? patch.style : meta.style;
	const scriptLang = LANGUAGES.script[patch.script] ? patch.script : meta.script;
	if (markupLang !== meta.markup) {
		writeText(codeFile(slug, 'markup', markupLang), current.markup);
		removeSiblingCode(slug, 'markup', markupLang);
		meta.markup = markupLang;
	}
	if (styleLang !== meta.style) {
		writeText(codeFile(slug, 'style', styleLang), current.style);
		removeSiblingCode(slug, 'style', styleLang);
		meta.style = styleLang;
	}
	if (scriptLang !== meta.script) {
		writeText(codeFile(slug, 'script', scriptLang), current.script);
		removeSiblingCode(slug, 'script', scriptLang);
		meta.script = scriptLang;
	}
	if (patch.externalCss) meta.externalCss = cleanUrlList(patch.externalCss);
	if (patch.externalJs) meta.externalJs = cleanUrlList(patch.externalJs);
	if (patch.libraries) {
		const known = new Set(libraryList().map((item) => item.id));
		meta.libraries = cleanIdList(patch.libraries).filter((id) => known.has(id));
	}
	meta.updated = new Date().toISOString();
	writeJson(PATH.join(penDir(slug), 'meta.json'), meta);
	return meta;
}

function copyTree(from, to) {
	if (!FS.existsSync(from)) return;
	FS.mkdirSync(to, { recursive: true });
	FS.readdirSync(from, { withFileTypes: true }).forEach((entry) => {
		const src = PATH.join(from, entry.name);
		const dest = PATH.join(to, entry.name);
		if (entry.isDirectory()) copyTree(src, dest);
		else if (entry.isFile()) FS.copyFileSync(src, dest);
	});
}

function fork(slug, incoming) {
	const current = read(slug);
	if (!current) throw new Error('Unknown pen');
	const title = (incoming && typeof incoming.title === 'string' && incoming.title.trim())
		? incoming.title.trim().slice(0, 120)
		: current.meta.title + ' fork';
	const created = create(title);
	const markupLang = incoming && LANGUAGES.markup[incoming.markupLang] ? incoming.markupLang : current.meta.markup;
	const styleLang = incoming && LANGUAGES.style[incoming.styleLang] ? incoming.styleLang : current.meta.style;
	const scriptLang = incoming && LANGUAGES.script[incoming.scriptLang] ? incoming.scriptLang : current.meta.script;
	const meta = normalizeMeta({
		title,
		created: created.meta.created,
		updated: new Date().toISOString(),
		markup: markupLang,
		style: styleLang,
		script: scriptLang,
		externalCss: incoming && incoming.externalCss ? incoming.externalCss : current.meta.externalCss,
		externalJs: incoming && incoming.externalJs ? incoming.externalJs : current.meta.externalJs,
		libraries: incoming && incoming.libraries ? incoming.libraries : current.meta.libraries,
		customThumb: null,
		revision: 1
	}, created.slug);
	writeText(codeFile(created.slug, 'markup', markupLang), incoming && incoming.markup != null ? String(incoming.markup) : current.markup);
	writeText(codeFile(created.slug, 'style', styleLang), incoming && incoming.style != null ? String(incoming.style) : current.style);
	writeText(codeFile(created.slug, 'script', scriptLang), incoming && incoming.script != null ? String(incoming.script) : current.script);
	removeSiblingCode(created.slug, 'markup', markupLang);
	removeSiblingCode(created.slug, 'style', styleLang);
	removeSiblingCode(created.slug, 'script', scriptLang);
	copyTree(PATH.join(penDir(slug), 'assets'), PATH.join(penDir(created.slug), 'assets'));
	if (current.meta.customThumb) {
		const from = PATH.join(penDir(slug), current.meta.customThumb);
		if (FS.existsSync(from) && inside(penDir(slug), from)) {
			const name = PATH.basename(current.meta.customThumb);
			FS.copyFileSync(from, PATH.join(penDir(created.slug), name));
			meta.customThumb = name;
		}
	}
	writeJson(PATH.join(penDir(created.slug), 'meta.json'), meta);
	return read(created.slug);
}

function versionDir(slug, id) {
	if (typeof id !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d-]+Z$/.test(id)) {
		throw new Error('Unknown version');
	}
	const dir = PATH.resolve(penDir(slug), 'versions', id);
	const parent = PATH.resolve(penDir(slug), 'versions');
	if (!inside(parent, dir)) throw new Error('Unknown version');
	return dir;
}

function listVersions(slug) {
	if (!exists(slug)) return [];
	const dir = PATH.join(penDir(slug), 'versions');
	if (!FS.existsSync(dir)) return [];
	return FS.readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => {
			const metaPath = PATH.join(dir, entry.name, 'meta.json');
			const meta = readJson(metaPath, {});
			return {
				id: entry.name,
				title: meta.title || '',
				updated: meta.updated || null,
				markup: meta.markup || DEFAULTS.markup,
				style: meta.style || DEFAULTS.style,
				script: meta.script || DEFAULTS.script
			};
		})
		.sort((a, b) => b.id.localeCompare(a.id));
}

function readVersion(slug, id) {
	const dir = versionDir(slug, id);
	if (!FS.existsSync(dir)) return null;
	const meta = normalizeMeta(readJson(PATH.join(dir, 'meta.json'), {}), slug);
	function readKind(kind, lang) {
		const file = PATH.join(dir, fileFor(kind, lang));
		if (FS.existsSync(file)) return FS.readFileSync(file, 'utf8');
		return '';
	}
	return {
		id,
		meta,
		markup: readKind('markup', meta.markup),
		style: readKind('style', meta.style),
		script: readKind('script', meta.script)
	};
}

function deleteVersion(slug, id) {
	const dir = versionDir(slug, id);
	if (!FS.existsSync(dir)) return false;
	FS.rmSync(dir, { recursive: true, force: true });
	return true;
}

function safeFileName(name) {
	const base = PATH.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '');
	if (!base || base === '.' || base === '..' || base.length > 120) return null;
	const ext = base.includes('.') ? base.split('.').pop().toLowerCase() : '';
	if (!ASSET_EXTENSIONS.has(ext)) return null;
	return base;
}

function assetPath(slug, name) {
	const safe = safeFileName(name);
	if (!safe) throw new Error('That file type is not supported');
	const file = PATH.resolve(penDir(slug), 'assets', safe);
	if (!inside(PATH.join(penDir(slug), 'assets'), file)) throw new Error('That file type is not supported');
	return file;
}

function listAssets(slug) {
	const dir = PATH.join(penDir(slug), 'assets');
	if (!FS.existsSync(dir)) return [];
	return FS.readdirSync(dir, { withFileTypes: true })
		.filter((entry) => entry.isFile() && safeFileName(entry.name))
		.map((entry) => {
			const stat = FS.statSync(PATH.join(dir, entry.name));
			return { name: entry.name, size: stat.size, updated: stat.mtime.toISOString() };
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

function saveAssetBuffer(slug, name, buffer) {
	if (!exists(slug)) throw new Error('Unknown pen');
	if (!Buffer.isBuffer(buffer) || buffer.length === 0) throw new Error('Empty file');
	if (buffer.length > 20 * 1024 * 1024) throw new Error('File is too large');
	const file = assetPath(slug, name);
	const assets = listAssets(slug);
	if (assets.length >= 100 && !FS.existsSync(file)) throw new Error('This pen has too many files');
	writeBuffer(file, buffer);
	return PATH.basename(file);
}

function deleteAsset(slug, name) {
	const file = assetPath(slug, name);
	if (!FS.existsSync(file)) return false;
	FS.unlinkSync(file);
	return true;
}

function importAsset(slug, fromSlug, name) {
	if (!exists(slug) || !exists(fromSlug)) throw new Error('Unknown pen');
	const from = assetPath(fromSlug, name);
	if (!FS.existsSync(from)) throw new Error('Unknown file');
	let targetName = PATH.basename(from);
	let n = 2;
	while (FS.existsSync(PATH.join(penDir(slug), 'assets', targetName))) {
		const ext = PATH.extname(targetName);
		const stem = PATH.basename(targetName, ext).replace(/-\d+$/, '');
		targetName = stem + '-' + n + ext;
		n += 1;
	}
	return saveAssetBuffer(slug, targetName, FS.readFileSync(from));
}

function listAllAssets() {
	return list().map((pen) => ({
		slug: pen.slug,
		title: pen.title,
		assets: listAssets(pen.slug).map((asset) => ({
			name: asset.name,
			size: asset.size,
			url: '/pens/' + pen.slug + '/assets/' + encodeURIComponent(asset.name)
		}))
	})).filter((pen) => pen.assets.length > 0);
}

function thumbFile(slug, meta) {
	if (meta && meta.customThumb) {
		const custom = PATH.resolve(penDir(slug), meta.customThumb);
		if (inside(penDir(slug), custom) && FS.existsSync(custom) && !custom.includes(PATH.sep + 'assets' + PATH.sep)) {
			return custom;
		}
	}
	const generated = PATH.join(penDir(slug), 'thumb.png');
	if (FS.existsSync(generated)) return generated;
	return null;
}

function generatedThumbPath(slug) {
	return PATH.join(penDir(slug), 'thumb.png');
}

function saveCustomThumb(slug, name, buffer) {
	const meta = readMeta(slug);
	const safe = PATH.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '');
	const ext = safe.includes('.') ? safe.split('.').pop().toLowerCase() : '';
	if (!THUMB_EXTENSIONS.has(ext)) throw new Error('Use a PNG, JPG, GIF, or WebP image');
	if (!buffer || buffer.length > 8 * 1024 * 1024) throw new Error('Image is too large');
	if (meta.customThumb) {
		const previous = PATH.resolve(penDir(slug), meta.customThumb);
		if (inside(penDir(slug), previous) && FS.existsSync(previous)) FS.unlinkSync(previous);
	}
	const filename = 'thumb-custom.' + ext;
	writeBuffer(PATH.join(penDir(slug), filename), buffer);
	meta.customThumb = filename;
	meta.updated = new Date().toISOString();
	writeJson(PATH.join(penDir(slug), 'meta.json'), meta);
	return meta;
}

function clearCustomThumb(slug) {
	const meta = readMeta(slug);
	if (meta.customThumb) {
		const previous = PATH.resolve(penDir(slug), meta.customThumb);
		if (inside(penDir(slug), previous) && FS.existsSync(previous)) FS.unlinkSync(previous);
	}
	meta.customThumb = null;
	meta.updated = new Date().toISOString();
	writeJson(PATH.join(penDir(slug), 'meta.json'), meta);
	return meta;
}

function libraryList() {
	ensure();
	const items = readJson(LIBRARY_MANIFEST, []);
	if (!Array.isArray(items)) return [];
	return items.filter((item) => item && typeof item.id === 'string' && typeof item.file === 'string');
}

function saveLibrary(info) {
	ensure();
	const ext = info.type === 'css' ? 'css' : info.type === 'js' ? 'js' : null;
	if (!ext) throw new Error('Libraries are CSS or JavaScript files');
	if (!info.buffer || info.buffer.length > 5 * 1024 * 1024) throw new Error('That library is too large');
	const items = libraryList();
	if (items.length >= 100) throw new Error('The library shelf is full');
	const id = CRYPTO.randomBytes(6).toString('hex');
	const base = safeLibraryName(info.name) || ('library.' + ext);
	const filename = id + '-' + base.replace(/\.(css|js)$/i, '') + '.' + ext;
	writeBuffer(PATH.join(LIBRARY_FILES, filename), info.buffer);
	const item = {
		id,
		name: String(info.name || base).slice(0, 120),
		type: ext === 'css' ? 'css' : 'js',
		file: filename,
		sourceUrl: isPublicHttpUrl(info.sourceUrl) ? info.sourceUrl : null
	};
	items.push(item);
	writeJson(LIBRARY_MANIFEST, items);
	return item;
}

function safeLibraryName(name) {
	const base = PATH.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '-').replace(/^\.+/, '');
	if (!base) return null;
	return base.slice(0, 80);
}

function libraryFile(file) {
	const base = PATH.basename(String(file || ''));
	if (!/^[a-z0-9]+-[a-zA-Z0-9._-]+\.(css|js)$/.test(base)) return null;
	const full = PATH.resolve(LIBRARY_FILES, base);
	if (!inside(LIBRARY_FILES, full)) return null;
	return full;
}

function deleteLibrary(id) {
	if (typeof id !== 'string' || !/^[a-z0-9]+$/.test(id)) throw new Error('Unknown library');
	const items = libraryList();
	const item = items.find((entry) => entry.id === id);
	if (!item) return false;
	const file = libraryFile(item.file);
	if (file && FS.existsSync(file)) FS.unlinkSync(file);
	writeJson(LIBRARY_MANIFEST, items.filter((entry) => entry.id !== id));
	list().forEach((pen) => {
		const meta = readMeta(pen.slug);
		if (meta.libraries.includes(id)) {
			meta.libraries = meta.libraries.filter((entry) => entry !== id);
			writeJson(PATH.join(penDir(pen.slug), 'meta.json'), meta);
		}
	});
	return true;
}

function scratchSave(name, buffer) {
	ensure();
	const safe = safeFileName(name);
	if (!safe) throw new Error('That file type is not supported');
	if (!buffer || buffer.length > 8 * 1024 * 1024) throw new Error('File is too large');
	const id = CRYPTO.randomBytes(12).toString('hex');
	const dir = PATH.join(SCRATCH, id);
	FS.mkdirSync(dir, { recursive: true });
	writeBuffer(PATH.join(dir, safe), buffer);
	return { id, name: safe, url: '/pens/scratch/' + id + '/' + encodeURIComponent(safe) };
}

function scratchFile(id, name) {
	if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return null;
	const safe = safeFileName(name);
	if (!safe) return null;
	const file = PATH.resolve(SCRATCH, id, safe);
	if (!inside(PATH.join(SCRATCH, id), file)) return null;
	return file;
}

function cleanScratch() {
	ensure();
	const cutoff = Date.now() - (2 * 60 * 60 * 1000);
	FS.readdirSync(SCRATCH, { withFileTypes: true }).forEach((entry) => {
		if (!entry.isDirectory()) return;
		const dir = PATH.join(SCRATCH, entry.name);
		const stat = FS.statSync(dir);
		if (stat.mtimeMs < cutoff) FS.rmSync(dir, { recursive: true, force: true });
	});
}

function contentType(name) {
	const ext = String(name || '').split('.').pop().toLowerCase();
	const types = {
		png: 'image/png',
		jpg: 'image/jpeg',
		jpeg: 'image/jpeg',
		gif: 'image/gif',
		webp: 'image/webp',
		svg: 'image/svg+xml',
		ico: 'image/x-icon',
		mp3: 'audio/mpeg',
		wav: 'audio/wav',
		ogg: 'audio/ogg',
		m4a: 'audio/mp4',
		aac: 'audio/aac',
		mp4: 'video/mp4',
		webm: 'video/webm',
		ogv: 'video/ogg',
		mov: 'video/quicktime',
		woff: 'font/woff',
		woff2: 'font/woff2',
		ttf: 'font/ttf',
		otf: 'font/otf',
		eot: 'application/vnd.ms-fontobject',
		css: 'text/css; charset=utf-8',
		js: 'text/javascript; charset=utf-8'
	};
	return types[ext] || 'application/octet-stream';
}

module.exports = {
	ROOT,
	RESERVED,
	ensure,
	isSlug,
	exists,
	list,
	read,
	create,
	saveCode,
	updateMeta,
	fork,
	listVersions,
	readVersion,
	deleteVersion,
	listAssets,
	saveAssetBuffer,
	deleteAsset,
	importAsset,
	listAllAssets,
	thumbFile,
	generatedThumbPath,
	saveCustomThumb,
	clearCustomThumb,
	libraryList,
	saveLibrary,
	libraryFile,
	deleteLibrary,
	scratchSave,
	scratchFile,
	cleanScratch,
	contentType,
	isPublicHttpUrl,
	safeFileName
};
