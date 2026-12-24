const esbuild = require('esbuild');
const path = require('path');

const stub = (name) => path.join(__dirname, 'stubs', name);

esbuild.buildSync({
	entryPoints: [path.join(__dirname, 'compile-entry.js')],
	bundle: true,
	platform: 'browser',
	format: 'iife',
	minify: true,
	legalComments: 'none',
	outfile: path.join(__dirname, '../../../built/pen-compile.js'),
	define: {
		'process.env.NODE_ENV': '"production"'
	},
	inject: [stub('process.js')],
	alias: {
		fs: stub('fs.js'),
		path: stub('path.js'),
		assert: stub('assert.js'),
		os: stub('os.js'),
		util: stub('util.js'),
		tty: stub('empty.js'),
		module: stub('empty.js'),
		constants: stub('empty.js'),
		stream: stub('empty.js'),
		events: stub('empty.js'),
		crypto: stub('empty.js'),
		url: stub('empty.js'),
		buffer: stub('empty.js'),
		'source-map': stub('empty.js')
	},
	logLevel: 'info'
});
