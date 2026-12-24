const pug = require('pug');

function renderMarkup(source, lang) {
	const text = source == null ? '' : String(source);
	if (lang === 'html') return text;
	if (lang === 'pug') {
		return pug.render(text, {
			compileDebug: true,
			pretty: true
		});
	}
	throw new Error('Unsupported markup language: ' + lang);
}

window.PenCompile = { renderMarkup };
