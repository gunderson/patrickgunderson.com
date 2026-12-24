const DNS = require('dns').promises;
const HTTP = require('http');
const HTTPS = require('https');
const NET = require('net');
const { isPublicHttpUrl, safeFileName } = require('./store');

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_REDIRECTS = 3;

function isPrivate(ip) {
	if (NET.isIP(ip) === 4) {
		const parts = ip.split('.').map(Number);
		if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
		if (parts[0] === 169 && parts[1] === 254) return true;
		if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
		if (parts[0] === 192 && parts[1] === 168) return true;
		if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
		return false;
	}
	if (NET.isIP(ip) === 6) {
		const value = ip.toLowerCase();
		if (value === '::1' || value === '::') return true;
		if (value.startsWith('fc') || value.startsWith('fd') || value.startsWith('fe80')) return true;
		if (value.startsWith('::ffff:')) return isPrivate(value.slice('::ffff:'.length));
		return false;
	}
	return true;
}

async function resolvePublic(hostname) {
	const lowered = hostname.toLowerCase().replace(/\.$/, '');
	if (lowered === 'localhost' || lowered.endsWith('.localhost') || lowered.endsWith('.local') || lowered === 'metadata.google.internal') {
		throw new Error('That address is not allowed');
	}
	const records = await DNS.lookup(hostname, { all: true, verbatim: true });
	if (!records.length || records.some((record) => isPrivate(record.address))) {
		throw new Error('That address is not allowed');
	}
	return records[0];
}

function requestOnce(target, address) {
	return new Promise((resolve, reject) => {
		let settled = false;
		const finish = (error, value) => {
			if (settled) return;
			settled = true;
			if (error) reject(error);
			else resolve(value);
		};
		const lib = target.protocol === 'https:' ? HTTPS : HTTP;
		const req = lib.request({
			protocol: target.protocol,
			hostname: target.hostname,
			port: target.port || (target.protocol === 'https:' ? 443 : 80),
			path: target.pathname + target.search,
			method: 'GET',
			headers: { 'User-Agent': 'patrickgunderson.com-pens', Accept: '*/*' },
			lookup: (hostname, options, callback) => callback(null, address.address, address.family),
			timeout: 15000
		}, (res) => {
			const status = res.statusCode || 0;
			if (status >= 300 && status < 400 && res.headers.location) {
				res.resume();
				finish(null, { redirect: new URL(res.headers.location, target).href });
				return;
			}
			if (status < 200 || status >= 300) {
				res.resume();
				finish(new Error('Download failed (' + status + ')'));
				return;
			}
			const chunks = [];
			let size = 0;
			res.on('data', (chunk) => {
				size += chunk.length;
				if (size > MAX_BYTES) {
					req.destroy();
					finish(new Error('File is too large'));
					return;
				}
				chunks.push(chunk);
			});
			res.on('end', () => finish(null, { buffer: Buffer.concat(chunks) }));
		});
		req.on('timeout', () => req.destroy(new Error('Download timed out')));
		req.on('error', (error) => finish(error));
		req.end();
	});
}

async function download(urlString, nameHint) {
	if (!isPublicHttpUrl(urlString)) throw new Error('Use an http or https URL');
	let current = urlString;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		const target = new URL(current);
		const address = await resolvePublic(target.hostname);
		const result = await requestOnce(target, address);
		if (result.redirect) {
			current = result.redirect;
			continue;
		}
		const fromUrl = decodeURIComponent(target.pathname.split('/').pop() || '');
		const name = safeFileName(nameHint) || safeFileName(fromUrl);
		if (!name) throw new Error('Name the file with an image, audio, video, or font extension');
		return { buffer: result.buffer, name };
	}
	throw new Error('Too many redirects');
}

async function downloadLibrary(urlString, forcedType) {
	if (!isPublicHttpUrl(urlString)) throw new Error('Use an http or https URL');
	let current = urlString;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
		const target = new URL(current);
		const address = await resolvePublic(target.hostname);
		const result = await requestOnce(target, address);
		if (result.redirect) {
			current = result.redirect;
			continue;
		}
		const fromUrl = decodeURIComponent(target.pathname.split('/').pop() || 'library');
		const detected = target.pathname.toLowerCase().endsWith('.css') ? 'css' : 'js';
		const type = forcedType === 'css' || forcedType === 'js' ? forcedType : detected;
		return { buffer: result.buffer, name: fromUrl, type, sourceUrl: urlString };
	}
	throw new Error('Too many redirects');
}

module.exports = {
	download,
	downloadLibrary
};
