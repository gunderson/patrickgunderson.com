const LANGUAGES = {
	markup: {
		pug: { label: 'Pug', file: 'markup.pug', mode: 'pug' },
		html: { label: 'HTML', file: 'markup.html', mode: 'htmlmixed' }
	},
	style: {
		scss: { label: 'SCSS', file: 'style.scss', mode: 'text/x-scss' },
		sass: { label: 'Sass', file: 'style.sass', mode: 'text/x-sass' },
		css: { label: 'CSS', file: 'style.css', mode: 'css' }
	},
	script: {
		javascript: { label: 'JavaScript', file: 'script.js', mode: 'javascript' }
	}
};

const DEFAULTS = {
	markup: 'pug',
	style: 'scss',
	script: 'javascript'
};

function fileFor(kind, lang) {
	const group = LANGUAGES[kind];
	if (!group || !group[lang]) return null;
	return group[lang].file;
}

function clientLanguages() {
	const out = {};
	Object.keys(LANGUAGES).forEach((kind) => {
		out[kind] = Object.keys(LANGUAGES[kind]).map((id) => ({
			id,
			label: LANGUAGES[kind][id].label,
			mode: LANGUAGES[kind][id].mode
		}));
	});
	return out;
}

module.exports = {
	LANGUAGES,
	DEFAULTS,
	fileFor,
	clientLanguages
};
