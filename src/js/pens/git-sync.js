const { execFile } = require('child_process');
const PATH = require('path');

const REPO = PATH.resolve(__dirname, '../../..');
let running = false;
let started = false;

function git(args) {
	return new Promise((resolve, reject) => {
		execFile('git', args, {
			cwd: REPO,
			timeout: 60000,
			env: Object.assign({}, process.env, {
				GIT_AUTHOR_NAME: 'Patrick Gunderson',
				GIT_AUTHOR_EMAIL: process.env.PEN_EMAIL_TO || 'pat@theorigin.net',
				GIT_COMMITTER_NAME: 'Patrick Gunderson',
				GIT_COMMITTER_EMAIL: process.env.PEN_EMAIL_TO || 'pat@theorigin.net'
			})
		}, (error, stdout, stderr) => {
			if (error) {
				error.stdout = stdout;
				error.stderr = stderr;
				reject(error);
				return;
			}
			resolve({ stdout: stdout || '', stderr: stderr || '' });
		});
	});
}

async function push() {
	try {
		await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']);
		await git(['push']);
	} catch (error) {
		await git(['push', 'origin', 'HEAD']);
	}
}

async function sync() {
	if (process.env.PEN_GIT_SYNC !== '1' || running) return;
	running = true;
	try {
		const status = await git(['status', '--porcelain', '--', 'pens']);
		const dirty = status.stdout.trim().length > 0;
		if (dirty) {
			await git(['add', '-A', '--', 'pens']);
			await git(['commit', '-m', 'Save pen changes', '--', 'pens']);
		}
		let ahead = false;
		try {
			const count = await git(['rev-list', '--count', '@{u}..HEAD']);
			ahead = count.stdout.trim() !== '0';
		} catch (error) {
			ahead = dirty;
		}
		if (dirty || ahead) await push();
	} catch (error) {
		const detail = (error.stderr || error.stdout || error.message || '').trim();
		console.error('[pens] git sync failed:', detail.split('\n')[0]);
	} finally {
		running = false;
	}
}

function start() {
	if (started || process.env.PEN_GIT_SYNC !== '1') return;
	started = true;
	setTimeout(sync, 60 * 1000).unref();
	setInterval(sync, 60 * 60 * 1000).unref();
}

module.exports = { start, sync };
