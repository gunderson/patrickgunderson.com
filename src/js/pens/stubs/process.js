export var process = {
	env: { NODE_ENV: 'production' },
	browser: true,
	version: 'v20.6.0',
	versions: { node: '20.6.0' },
	platform: 'browser',
	cwd: function () { return '/'; },
	nextTick: function (callback) { setTimeout(callback, 0); }
};
