const FS = require('fs');
const store = require('./store');

let chain = Promise.resolve();

function queue(slug) {
	chain = chain.then(() => capture(slug)).catch((error) => {
		console.error('[pens] thumbnail failed for ' + slug + ':', error.message);
	});
	return chain;
}

async function capture(slug) {
	if (!store.exists(slug)) return;
	let puppeteer;
	try {
		puppeteer = require('puppeteer');
	} catch (error) {
		throw new Error('puppeteer is not installed');
	}
	const port = process.env.PORT || 3000;
	const url = 'http://127.0.0.1:' + port + '/pens/' + slug + '/display';
	let browser;
	try {
		browser = await launch(puppeteer);
		const page = await browser.newPage();
		await page.setViewport({ width: 1200, height: 750, deviceScaleFactor: 1 });
		await page.goto(url, { waitUntil: 'load', timeout: 20000 });
		await page.waitForSelector('html[data-ready="1"]', { timeout: 10000 });
		await new Promise((resolve) => setTimeout(resolve, 400));
		const dest = store.generatedThumbPath(slug);
		const tmp = dest + '.tmp-' + process.pid + '.png';
		await page.screenshot({ path: tmp, type: 'png' });
		FS.renameSync(tmp, dest);
	} finally {
		if (browser) await browser.close().catch(() => {});
	}
}

async function launch(puppeteer) {
	try {
		return await puppeteer.launch({ headless: true });
	} catch (error) {
		return puppeteer.launch({
			headless: true,
			args: ['--no-sandbox', '--disable-setuid-sandbox']
		});
	}
}

module.exports = { queue };
