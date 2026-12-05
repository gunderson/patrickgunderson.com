(function () {
	var node = document.getElementById('pen-source');
	if (!node || !window.PenCompile) {
		document.documentElement.dataset.ready = '1';
		return;
	}
	var source = JSON.parse(node.textContent);

	function notify(type, message) {
		try {
			parent.postMessage({ source: 'pen-preview', type: type, message: message || '' }, '*');
		} catch (error) { /* not framed */ }
	}

	function escAttr(value) {
		return String(value || '').replace(/[&<>"']/g, function (ch) {
			return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
		});
	}

	function escStyle(css) {
		return String(css || '').replace(/<\/(style)/gi, '<\\/$1');
	}

	function escScript(js) {
		return String(js || '').replace(/<\/(script)/gi, '<\\/$1');
	}

	function fail(message) {
		notify('error', message);
		document.documentElement.dataset.ready = '1';
		document.body.innerHTML = '<pre style="white-space:pre-wrap;font:13px/1.45 ui-monospace,monospace;margin:0;padding:16px;color:#ffb4b4;background:#1b1b1b"></pre>';
		document.querySelector('pre').textContent = message;
	}

	if (source.cssError) notify('error', source.cssError);

	var html;
	try {
		html = window.PenCompile.renderMarkup(source.markup || '', source.markupLang || 'html');
	} catch (error) {
		fail(error && error.message ? error.message : 'Could not render markup');
		return;
	}

	var links = (source.stylesheets || []).map(function (url) {
		return '<link rel="stylesheet" href="' + escAttr(url) + '">';
	}).join('');
	var scripts = (source.scripts || []).map(function (url) {
		return '<script src="' + escAttr(url) + '"><\/script>';
	}).join('');

	var page = '<!DOCTYPE html><html data-ready="1"><head><meta charset="utf-8">'
		+ '<title>' + escAttr(source.title || 'Pen') + '</title>'
		+ '<base href="' + escAttr(source.base || '/') + '">'
		+ '<style>html,body{margin:0;padding:0;min-height:100%;font-family:sans-serif}*,*::before,*::after{box-sizing:border-box}</style>'
		+ links
		+ '<style>' + escStyle(source.css || '') + '</style></head><body>'
		+ html
		+ scripts
		+ '<script>' + escScript(source.js || '') + '<\/script>'
		+ '<script>try{parent.postMessage({source:"pen-preview",type:"ready"},"*")}catch(e){}<\/script>'
		+ '</body></html>';

	document.open();
	document.write(page);
	document.close();
})();
