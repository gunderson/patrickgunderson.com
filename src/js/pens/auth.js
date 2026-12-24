const CRYPTO = require('crypto');
const FS = require('fs');
const PATH = require('path');
const { ROOT, ensure, isSlug } = require('./store');

const AUTH_FILE = PATH.join(ROOT, '.auth.json');
const SESSION_MS = 30 * 24 * 60 * 60 * 1000;
const TOKEN_MS = 20 * 60 * 1000;
const attempts = [];

function load() {
	ensure();
	try {
		const data = JSON.parse(FS.readFileSync(AUTH_FILE, 'utf8'));
		data.sessions = data.sessions || {};
		data.tokens = data.tokens || {};
		return data;
	} catch (error) {
		return { sessions: {}, tokens: {} };
	}
}

function save(data) {
	const now = Date.now();
	Object.keys(data.sessions).forEach((id) => {
		if (data.sessions[id].expires <= now) delete data.sessions[id];
	});
	Object.keys(data.tokens).forEach((hash) => {
		if (data.tokens[hash].expires <= now) delete data.tokens[hash];
	});
	const tmp = AUTH_FILE + '.tmp-' + process.pid;
	FS.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
	FS.renameSync(tmp, AUTH_FILE);
	try { FS.chmodSync(AUTH_FILE, 0o600); } catch (error) { /* ignore */ }
}

function hashToken(token) {
	return CRYPTO.createHash('sha256').update(token).digest('hex');
}

function cookies(req) {
	const out = {};
	String(req.headers.cookie || '').split(';').forEach((part) => {
		const index = part.indexOf('=');
		if (index === -1) return;
		out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim());
	});
	return out;
}

function secureCookie(req) {
	return Boolean(req.secure || req.headers['x-forwarded-proto'] === 'https');
}

function setSessionCookie(req, res, id) {
	const parts = [
		'pen_session=' + encodeURIComponent(id),
		'HttpOnly',
		'SameSite=Lax',
		'Path=/',
		'Max-Age=' + Math.floor(SESSION_MS / 1000)
	];
	if (secureCookie(req)) parts.push('Secure');
	res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req, res) {
	const parts = ['pen_session=', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
	if (secureCookie(req)) parts.push('Secure');
	res.setHeader('Set-Cookie', parts.join('; '));
}

function mailConfig() {
	const file = PATH.join(ROOT, '.mail.json');
	let stored = {};
	if (FS.existsSync(file)) {
		try { stored = JSON.parse(FS.readFileSync(file, 'utf8')); } catch (error) { stored = {}; }
	}
	return {
		host: process.env.PEN_SMTP_HOST || stored.host || '',
		port: Number(process.env.PEN_SMTP_PORT || stored.port || 587),
		secure: process.env.PEN_SMTP_SECURE === '1' || stored.secure === true,
		user: process.env.PEN_SMTP_USER || stored.user || '',
		pass: process.env.PEN_SMTP_PASS || stored.pass || '',
		from: process.env.PEN_EMAIL_FROM || stored.from || 'pens@patrickgunderson.com',
		to: process.env.PEN_EMAIL_TO || stored.to || 'pat@theorigin.net'
	};
}

function rateLimit(ip) {
	const now = Date.now();
	while (attempts.length && attempts[0].at < now - (60 * 60 * 1000)) attempts.shift();
	const recent = attempts.filter((entry) => entry.ip === ip);
	if (attempts.length >= 8 || recent.length >= 5) {
		const error = new Error('rate');
		error.code = 'RATE';
		throw error;
	}
	attempts.push({ ip, at: now });
}

const DRAFT_LANGS = {
	markupLang: ['pug', 'html'],
	styleLang: ['scss', 'sass', 'css'],
	scriptLang: ['javascript']
};
const heldDrafts = new Map();

function sanitizeDraft(input) {
	if (!input || typeof input !== 'object') return null;
	if (!isSlug(input.slug)) return null;
	const draft = { slug: input.slug, at: Date.now() };
	const parts = ['markup', 'style', 'script'];
	for (let i = 0; i < parts.length; i += 1) {
		const value = input[parts[i]];
		if (typeof value !== 'string' || value.length > 500000) return null;
		draft[parts[i]] = value;
	}
	const langs = Object.keys(DRAFT_LANGS);
	for (let i = 0; i < langs.length; i += 1) {
		const value = input[langs[i]];
		if (DRAFT_LANGS[langs[i]].indexOf(value) === -1) return null;
		draft[langs[i]] = value;
	}
	draft.title = typeof input.title === 'string' ? input.title.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
	if (typeof input.at === 'number' && input.at > 0 && input.at < Date.now() + 60 * 1000) draft.at = input.at;
	return draft;
}

function holdDraft(input) {
	const draft = sanitizeDraft(input);
	if (!draft) return null;
	const now = Date.now();
	heldDrafts.forEach((row, id) => {
		if (row.expires <= now) heldDrafts.delete(id);
	});
	if (heldDrafts.size > 30) return null;
	const id = CRYPTO.randomBytes(16).toString('hex');
	heldDrafts.set(id, { draft, expires: now + TOKEN_MS });
	return id;
}

function takeHeldDraft(id) {
	if (typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)) return null;
	const row = heldDrafts.get(id);
	heldDrafts.delete(id);
	if (!row || row.expires <= Date.now()) return null;
	return row.draft;
}

function createLink(base, next, draft) {
	const data = load();
	const token = CRYPTO.randomBytes(32).toString('hex');
	data.tokens[hashToken(token)] = {
		expires: Date.now() + TOKEN_MS,
		next: next || '/pens',
		draft: sanitizeDraft(draft)
	};
	save(data);
	return { url: base.replace(/\/$/, '') + '/pens/auth/' + token };
}

async function sendLink(url) {
	const nodemailer = require('nodemailer');
	const config = mailConfig();
	const transporter = config.host
		? nodemailer.createTransport({
			host: config.host,
			port: config.port,
			secure: config.secure,
			auth: config.user ? { user: config.user, pass: config.pass } : undefined
		})
		: nodemailer.createTransport({ sendmail: true, newline: 'unix', path: '/usr/sbin/sendmail' });
	await transporter.sendMail({
		from: config.from,
		to: config.to,
		subject: 'Sign in to pens',
		text: 'Use this link to open the pen editor. It expires in 20 minutes and works once.\n\n' + url + '\n'
	});
}

function consume(token, req, res) {
	if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
	const data = load();
	const key = hashToken(token);
	const record = data.tokens[key];
	if (!record || record.expires <= Date.now()) return null;
	delete data.tokens[key];
	const id = CRYPTO.randomBytes(32).toString('hex');
	data.sessions[id] = { expires: Date.now() + SESSION_MS, draft: sanitizeDraft(record.draft) };
	save(data);
	setSessionCookie(req, res, id);
	return record.next || '/pens';
}

function pullSessionDraft(req, slug) {
	const id = cookies(req).pen_session;
	if (!id || !/^[a-f0-9]{64}$/.test(id)) return null;
	const data = load();
	const session = data.sessions[id];
	if (!session || session.expires <= Date.now() || !session.draft || session.draft.slug !== slug) return null;
	const draft = session.draft;
	delete session.draft;
	save(data);
	return draft;
}

function isOwner(req) {
	const id = cookies(req).pen_session;
	if (!id || !/^[a-f0-9]{64}$/.test(id)) return false;
	const data = load();
	const session = data.sessions[id];
	return Boolean(session && session.expires > Date.now());
}

function logout(req, res) {
	const id = cookies(req).pen_session;
	if (id) {
		const data = load();
		delete data.sessions[id];
		save(data);
	}
	clearSessionCookie(req, res);
}

function recipient() {
	return mailConfig().to;
}

module.exports = {
	rateLimit,
	createLink,
	sendLink,
	consume,
	holdDraft,
	takeHeldDraft,
	pullSessionDraft,
	isOwner,
	logout,
	recipient
};
