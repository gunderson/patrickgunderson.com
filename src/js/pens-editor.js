(function () {
	var bootNode = document.getElementById('pen-boot');
	var statusEl = document.getElementById('pen-status');
	if (!bootNode) return;
	if (typeof CodeMirror === 'undefined') {
		statusEl.textContent = 'The code editor failed to load.';
		return;
	}

	var boot = JSON.parse(bootNode.textContent);
	var slug = boot.slug;
	var privileged = !!boot.privileged;
	var libraries = boot.libraries || [];
	var settings = {
		title: boot.pen.title,
		externalCss: (boot.pen.externalCss || []).slice(),
		externalJs: (boot.pen.externalJs || []).slice(),
		libraries: (boot.pen.libraries || []).slice()
	};
	var createdAt = boot.pen.created;
	var assets = [];
	var sessionFiles = [];
	var editors = {};
	var saved = null;
	var applying = false;
	var saving = false;
	var viewingVersion = null;
	var focusedPane = null;
	var flexBeforeFocus = null;
	var titleCancel = false;
	var runToken = 0;
	var styleError = '';
	var markupError = '';
	var frame = document.getElementById('pen-frame');
	var settingsModal = document.getElementById('settings');

	function $(id) { return document.getElementById(id); }

	function setStatus(text) { statusEl.textContent = text; }

	function formatDate(value) {
		if (!value) return '';
		var date = new Date(value);
		if (isNaN(date.getTime())) return String(value);
		return date.toLocaleString();
	}

	function modeFor(kind, lang) {
		var list = boot.languages[kind] || [];
		for (var i = 0; i < list.length; i += 1) {
			if (list[i].id === lang) return list[i].mode;
		}
		return list.length ? list[0].mode : 'javascript';
	}

	function selectFor(kind) {
		return document.querySelector('.pane[data-pane="' + kind + '"] select');
	}

	function currentCode() {
		return {
			markup: editors.markup.getValue(),
			style: editors.style.getValue(),
			script: editors.script.getValue(),
			markupLang: selectFor('markup').value,
			styleLang: selectFor('style').value,
			scriptLang: selectFor('script').value
		};
	}

	function isDirty() {
		if (!saved) return false;
		var code = currentCode();
		return code.markup !== saved.markup || code.style !== saved.style || code.script !== saved.script
			|| code.markupLang !== saved.markupLang || code.styleLang !== saved.styleLang || code.scriptLang !== saved.scriptLang;
	}

	function renderStatus() {
		if (saving) return;
		if (viewingVersion) {
			setStatus('Viewing an older save. Save to restore it, or reload to go back.');
			return;
		}
		if (isDirty()) setStatus(privileged ? 'Unsaved changes' : 'Edited in this session');
		else setStatus(privileged ? 'Saved' : '');
	}

	function syncPrivilege() {
		$('btn-save').hidden = !privileged;
		$('btn-fork').hidden = !privileged;
		$('btn-signin').hidden = privileged;
		$('sign-out').hidden = !privileged;
		$('thumb-file').disabled = !privileged;
		$('thumb-clear').hidden = !privileged;
		$('library-save').hidden = !privileged;
		$('asset-url').placeholder = privileged ? 'https://… image, audio, video, or font' : 'https://… to reference while you are here';
	}

	function losePrivilege() {
		privileged = false;
		syncPrivilege();
	}

	function jsonForScript(value) {
		return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
	}

	function safeResourceUrl(url) {
		if (typeof url !== 'string') return null;
		var trimmed = url.trim();
		if (/^https?:\/\//i.test(trimmed)) return trimmed;
		if (trimmed.indexOf('..') === -1 && /^\/pens\/[a-zA-Z0-9._~%\-\/]+$/.test(trimmed)) return trimmed;
		return null;
	}

	function styleUrls() {
		var urls = [];
		libraries.forEach(function (item) {
			if (item.type === 'css' && settings.libraries.indexOf(item.id) !== -1 && safeResourceUrl(item.url)) urls.push(item.url);
		});
		settings.externalCss.forEach(function (url) {
			var safe = safeResourceUrl(url);
			if (safe && /^https?:/i.test(safe)) urls.push(safe);
		});
		return urls;
	}

	function scriptUrls() {
		var urls = [];
		libraries.forEach(function (item) {
			if (item.type === 'js' && settings.libraries.indexOf(item.id) !== -1 && safeResourceUrl(item.url)) urls.push(item.url);
		});
		settings.externalJs.forEach(function (url) {
			var safe = safeResourceUrl(url);
			if (safe && /^https?:/i.test(safe)) urls.push(safe);
		});
		return urls;
	}

	function showErrors() {
		var text = [styleError, markupError].filter(Boolean).join('\n\n');
		var bar = $('style-error');
		bar.hidden = !text;
		bar.textContent = text;
	}

	async function run() {
		var token = ++runToken;
		var code = currentCode();
		var css = code.style;
		var cssError = '';
		if (code.styleLang !== 'css') {
			try {
				var res = await fetch('/pens/compile-style', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ source: code.style, lang: code.styleLang })
				});
				var data = await res.json();
				if (token !== runToken) return;
				if (!res.ok) cssError = data.error || 'Could not compile the style';
				else css = data.css || '';
			} catch (error) {
				cssError = 'The style compiler is unavailable';
			}
		}
		if (token !== runToken) return;
		styleError = cssError;
		markupError = '';
		showErrors();
		var job = {
			title: settings.title,
			markup: code.markup,
			markupLang: code.markupLang,
			css: css,
			cssError: cssError,
			js: code.script,
			base: '/pens/' + slug + '/assets/',
			stylesheets: styleUrls(),
			scripts: scriptUrls()
		};
		frame.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8"><script src="/pens/static/pen-compile.js"></script></head><body><script type="application/json" id="pen-source">'
			+ jsonForScript(job)
			+ '</script><script src="/js/pens-display.js"></script></body></html>';
	}

	async function patch(body) {
		if (!privileged) return false;
		var res = await fetch('/pens/' + slug, {
			method: 'PATCH',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (res.status === 401) {
			losePrivilege();
			return false;
		}
		if (!res.ok) {
			var data = await res.json().catch(function () { return {}; });
			setStatus(data.error || 'Could not update settings');
			return false;
		}
		return true;
	}

	function displayTitle(text) {
		var titleEl = $('pen-title');
		if (titleEl.getAttribute('contenteditable') !== 'true') titleEl.textContent = text;
		document.title = text + ' — Pens';
		if (document.activeElement !== $('pen-name')) $('pen-name').value = text;
	}

	async function commitTitle(raw) {
		var next = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 120);
		if (!next) {
			displayTitle(settings.title);
			$('pen-name').value = settings.title;
			$('pen-title').textContent = settings.title;
			return;
		}
		var changed = next !== settings.title;
		settings.title = next;
		$('pen-title').textContent = next;
		document.title = next + ' — Pens';
		$('pen-name').value = next;
		if (changed && privileged) await patch({ title: next });
		persistDraft();
	}

	function canPrettify(lang) {
		return lang === 'html' || lang === 'css' || lang === 'scss' || lang === 'javascript';
	}

	async function prettify(kind) {
		var lang = selectFor(kind).value;
		if (!canPrettify(lang) || typeof prettier === 'undefined' || typeof prettierPlugins === 'undefined') {
			setStatus('Prettify is not available for this panel');
			return;
		}
		var parser = lang === 'javascript' ? 'babel' : lang;
		try {
			var next = prettier.format(editors[kind].getValue(), {
				parser: parser,
				plugins: prettierPlugins,
				tabWidth: 2,
				printWidth: 100
			});
			if (next && typeof next.then === 'function') next = await next;
			if (next !== editors[kind].getValue()) replaceEditorValue(editors[kind], next);
		} catch (error) {
			setStatus(error && error.message ? error.message : 'Could not prettify');
		}
	}

	function replaceEditorValue(editor, next) {
		var last = editor.lastLine();
		editor.replaceRange(next, { line: 0, ch: 0 }, { line: last, ch: editor.getLine(last).length });
	}

	function editorPanes() {
		return Array.prototype.slice.call(document.querySelectorAll('.pen-editors .pane'));
	}

	function focusPane(pane) {
		if (focusedPane === pane) {
			showAllPanes();
			return;
		}
		if (!focusedPane) flexBeforeFocus = editorPanes().map(function (item) { return item.style.flex; });
		focusedPane = pane;
		document.querySelector('.pen-editors').classList.add('panes-focused');
		editorPanes().forEach(function (item) {
			var on = item === pane;
			item.classList.toggle('is-expanded', on);
			item.classList.toggle('is-collapsed', !on);
		});
		refreshEditors();
	}

	function showAllPanes() {
		var stored = flexBeforeFocus;
		focusedPane = null;
		flexBeforeFocus = null;
		document.querySelector('.pen-editors').classList.remove('panes-focused');
		editorPanes().forEach(function (item, index) {
			item.classList.remove('is-expanded', 'is-collapsed');
			item.style.flex = stored ? (stored[index] || '') : item.style.flex;
		});
		refreshEditors();
	}

	async function save(opts) {
		if (!privileged || saving) return;
		if (opts && opts.auto && (viewingVersion || !isDirty())) return;
		if (!isDirty()) {
			setStatus('Saved');
			return;
		}
		saving = true;
		setStatus(opts && opts.auto ? 'Autosaving…' : 'Saving…');
		var code = currentCode();
		try {
			var res = await fetch('/pens/' + slug + '/source', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(code)
			});
			var data = await res.json().catch(function () { return {}; });
			if (res.status === 401) {
				losePrivilege();
				setStatus('Sign in to save');
				return;
			}
			if (!res.ok) {
				setStatus(data.error || 'Save failed');
				return;
			}
			saved = code;
			viewingVersion = null;
			clearDraft();
			$('disk-banner').hidden = true;
			setStatus(opts && opts.auto ? 'Autosaved' : 'Saved');
			if (!settingsModal.hidden) loadVersions();
		} finally {
			saving = false;
		}
	}

	async function forkPen() {
		if (!privileged) return;
		var code = currentCode();
		setStatus('Forking…');
		var res = await fetch('/pens/' + slug + '/fork', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				title: settings.title + ' fork',
				markup: code.markup,
				style: code.style,
				script: code.script,
				markupLang: code.markupLang,
				styleLang: code.styleLang,
				scriptLang: code.scriptLang,
				externalCss: settings.externalCss,
				externalJs: settings.externalJs,
				libraries: settings.libraries
			})
		});
		var data = await res.json().catch(function () { return {}; });
		if (res.status === 401) {
			losePrivilege();
			setStatus('Sign in to fork');
			return;
		}
		if (!res.ok || !data.slug) {
			setStatus(data.error || 'Fork failed');
			return;
		}
		location.href = '/pens/' + data.slug;
	}

	function fillSelect(select, kind, selected) {
		select.innerHTML = '';
		(boot.languages[kind] || []).forEach(function (lang) {
			var option = document.createElement('option');
			option.value = lang.id;
			option.textContent = lang.label;
			select.appendChild(option);
		});
		select.value = selected;
	}

	function setLanguage(kind, lang) {
		var select = selectFor(kind);
		if (select.querySelector('option[value="' + lang + '"]')) select.value = lang;
		editors[kind].setOption('mode', modeFor(kind, select.value));
	}

	function makeButton(label, className, onClick) {
		var el = document.createElement('button');
		el.type = 'button';
		el.textContent = label;
		if (className) el.className = className;
		el.addEventListener('click', onClick);
		return el;
	}

	function copyText(text) {
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(function () { setStatus('Copied URL'); }, function () {
				window.prompt('Copy this URL', text);
			});
		} else {
			window.prompt('Copy this URL', text);
		}
	}

	function assetUrl(name) {
		return location.origin + '/pens/' + slug + '/assets/' + encodeURIComponent(name);
	}

	function renderAssets() {
		var list = $('asset-list');
		list.innerHTML = '';
		if (!assets.length) {
			var empty = document.createElement('p');
			empty.className = 'hint';
			empty.textContent = 'No saved files on this pen.';
			list.appendChild(empty);
			return;
		}
		assets.forEach(function (asset) {
			var row = document.createElement('div');
			row.className = 'asset';
			var name = document.createElement('code');
			name.textContent = asset.name;
			var actions = document.createElement('span');
			actions.className = 'row';
			actions.appendChild(makeButton('Copy URL', '', function () { copyText(assetUrl(asset.name)); }));
			if (privileged) {
				actions.appendChild(makeButton('Delete', 'danger', async function () {
					if (!window.confirm('Delete ' + asset.name + '?')) return;
					var res = await fetch('/pens/' + slug + '/assets/' + encodeURIComponent(asset.name), { method: 'DELETE' });
					if (res.status === 401) { losePrivilege(); return; }
					await refreshAssets();
				}));
			}
			row.appendChild(name);
			row.appendChild(actions);
			list.appendChild(row);
		});
	}

	function renderSessionFiles() {
		var list = $('session-list');
		list.innerHTML = '';
		sessionFiles.forEach(function (file) {
			var row = document.createElement('div');
			row.className = 'asset';
			var name = document.createElement('code');
			name.textContent = file.name + ' (this session)';
			row.appendChild(name);
			row.appendChild(makeButton('Copy URL', '', function () { copyText(file.url.indexOf('http') === 0 ? file.url : location.origin + file.url); }));
			list.appendChild(row);
		});
	}

	async function refreshAssets() {
		var res = await fetch('/pens/' + slug + '/source');
		if (!res.ok) return;
		var data = await res.json();
		assets = data.assets || [];
		renderAssets();
	}

	async function addLocalFiles(fileList) {
		var files = Array.prototype.slice.call(fileList || []);
		if (!files.length) return;
		if (privileged) {
			var body = new FormData();
			files.forEach(function (file) { body.append('file', file); });
			var res = await fetch('/pens/' + slug + '/assets', { method: 'POST', body: body });
			var data = await res.json().catch(function () { return {}; });
			if (res.status === 401) { losePrivilege(); return; }
			if (!res.ok) { setStatus(data.error || 'Upload failed'); return; }
			await refreshAssets();
			setStatus('File saved');
			return;
		}
		for (var i = 0; i < files.length; i += 1) {
			var form = new FormData();
			form.append('file', files[i]);
			var response = await fetch('/pens/scratch', { method: 'POST', body: form });
			var payload = await response.json().catch(function () { return {}; });
			if (!response.ok) { setStatus(payload.error || 'Could not use that file'); continue; }
			sessionFiles.push(payload);
		}
		renderSessionFiles();
		setStatus('File is available for this session');
	}

	async function addAssetUrl() {
		var url = $('asset-url').value.trim();
		if (!url) return;
		if (privileged) {
			var res = await fetch('/pens/' + slug + '/assets', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ url: url })
			});
			var data = await res.json().catch(function () { return {}; });
			if (res.status === 401) { losePrivilege(); return; }
			if (!res.ok) { setStatus(data.error || 'Could not save that file'); return; }
			$('asset-url').value = '';
			await refreshAssets();
			setStatus('File saved');
			return;
		}
		sessionFiles.push({ name: url, url: url });
		$('asset-url').value = '';
		renderSessionFiles();
	}

	async function loadImports() {
		var list = $('import-list');
		list.innerHTML = '';
		var res = await fetch('/pens/asset-index');
		var data = await res.json();
		var found = false;
		(data.pens || []).forEach(function (other) {
			if (other.slug === slug) return;
			other.assets.forEach(function (asset) {
				found = true;
				var row = document.createElement('div');
				row.className = 'asset';
				var label = document.createElement('span');
				label.textContent = other.title + ' / ' + asset.name;
				var actions = document.createElement('span');
				actions.className = 'row';
				var absolute = location.origin + asset.url;
				actions.appendChild(makeButton('Copy URL', '', function () { copyText(absolute); }));
				if (privileged) {
					actions.appendChild(makeButton('Import', '', async function () {
						var response = await fetch('/pens/' + slug + '/assets/import', {
							method: 'POST',
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({ from: other.slug, file: asset.name })
						});
						var payload = await response.json().catch(function () { return {}; });
						if (!response.ok) { setStatus(payload.error || 'Import failed'); return; }
						await refreshAssets();
						setStatus('Imported ' + payload.name);
					}));
				}
				row.appendChild(label);
				row.appendChild(actions);
				list.appendChild(row);
			});
		});
		if (!found) {
			var empty = document.createElement('p');
			empty.className = 'hint';
			empty.textContent = 'No files on other pens yet.';
			list.appendChild(empty);
		}
	}

	function renderExternals() {
		var list = $('external-list');
		list.innerHTML = '';
		function addRow(url, type) {
			var row = document.createElement('div');
			row.className = 'external';
			var label = document.createElement('code');
			label.textContent = type.toUpperCase() + '  ' + url;
			var actions = document.createElement('span');
			actions.className = 'row';
			if (privileged) {
				actions.appendChild(makeButton('Save on server', '', function () { saveExternal(url, type); }));
			}
			actions.appendChild(makeButton('Remove', 'danger', async function () {
				var key = type === 'css' ? 'externalCss' : 'externalJs';
				settings[key] = settings[key].filter(function (item) { return item !== url; });
				if (privileged) await patch(key === 'css' ? { externalCss: settings.externalCss } : { externalJs: settings.externalJs });
				renderExternals();
				run();
			}));
			row.appendChild(label);
			row.appendChild(actions);
			list.appendChild(row);
		}
		settings.externalCss.forEach(function (url) { addRow(url, 'css'); });
		settings.externalJs.forEach(function (url) { addRow(url, 'js'); });
		if (!settings.externalCss.length && !settings.externalJs.length) {
			var empty = document.createElement('p');
			empty.className = 'hint';
			empty.textContent = 'No external files.';
			list.appendChild(empty);
		}
	}

	async function saveExternal(url, type) {
		var res = await fetch('/pens/libraries', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ url: url, type: type })
		});
		var data = await res.json().catch(function () { return {}; });
		if (res.status === 401) { losePrivilege(); return; }
		if (!res.ok) { setStatus(data.error || 'Could not save that file'); return; }
		libraries = libraries.filter(function (item) { return item.id !== data.library.id; });
		libraries.push(data.library);
		if (settings.libraries.indexOf(data.library.id) === -1) settings.libraries.push(data.library.id);
		var key = type === 'css' ? 'externalCss' : 'externalJs';
		settings[key] = settings[key].filter(function (item) { return item !== url; });
		await patch({
			libraries: settings.libraries,
			externalCss: settings.externalCss,
			externalJs: settings.externalJs
		});
		renderExternals();
		renderLibraries();
		run();
		setStatus('Saved on the server');
	}

	function renderLibraries() {
		var list = $('library-list');
		list.innerHTML = '';
		if (!libraries.length) {
			var empty = document.createElement('p');
			empty.className = 'hint';
			empty.textContent = 'No libraries stored on the server yet.';
			list.appendChild(empty);
			return;
		}
		libraries.forEach(function (item) {
			var row = document.createElement('div');
			row.className = 'library';
			var label = document.createElement('label');
			var box = document.createElement('input');
			box.type = 'checkbox';
			box.checked = settings.libraries.indexOf(item.id) !== -1;
			box.addEventListener('change', async function () {
				if (box.checked) {
					if (settings.libraries.indexOf(item.id) === -1) settings.libraries.push(item.id);
				} else {
					settings.libraries = settings.libraries.filter(function (id) { return id !== item.id; });
				}
				if (privileged) await patch({ libraries: settings.libraries });
				run();
			});
			label.appendChild(box);
			label.appendChild(document.createTextNode(item.name + ' (' + item.type + ')'));
			row.appendChild(label);
			if (privileged) {
				row.appendChild(makeButton('Delete', 'danger', async function () {
					if (!window.confirm('Delete ' + item.name + ' from the server?')) return;
					var res = await fetch('/pens/libraries/' + encodeURIComponent(item.id), { method: 'DELETE' });
					if (res.status === 401) { losePrivilege(); return; }
					libraries = libraries.filter(function (entry) { return entry.id !== item.id; });
					settings.libraries = settings.libraries.filter(function (id) { return id !== item.id; });
					renderLibraries();
					run();
				}));
			}
			list.appendChild(row);
		});
	}

	async function loadVersions() {
		var list = $('version-list');
		list.innerHTML = '';
		var res = await fetch('/pens/' + slug + '/versions');
		var data = await res.json();
		var versions = data.versions || [];
		if (!versions.length) {
			var empty = document.createElement('p');
			empty.className = 'hint';
			empty.textContent = 'No earlier saves yet.';
			list.appendChild(empty);
			return;
		}
		versions.forEach(function (version) {
			var row = document.createElement('div');
			row.className = 'version';
			var label = document.createElement('span');
			label.textContent = formatDate(version.updated);
			var actions = document.createElement('span');
			actions.className = 'row';
			actions.appendChild(makeButton('View', '', function () { loadVersion(version.id); }));
			if (privileged) {
				actions.appendChild(makeButton('Remove', 'danger', async function () {
					if (!window.confirm('Remove this saved version?')) return;
					var response = await fetch('/pens/' + slug + '/versions/' + encodeURIComponent(version.id), { method: 'DELETE' });
					if (response.status === 401) { losePrivilege(); return; }
					await loadVersions();
				}));
			}
			row.appendChild(label);
			row.appendChild(actions);
			list.appendChild(row);
		});
	}

	async function loadVersion(id) {
		var res = await fetch('/pens/' + slug + '/versions/' + encodeURIComponent(id));
		var data = await res.json();
		if (!res.ok) { setStatus(data.error || 'Could not open that version'); return; }
		applying = true;
		editors.markup.setValue(data.markup || '');
		editors.style.setValue(data.style || '');
		editors.script.setValue(data.script || '');
		setLanguage('markup', data.markupLang);
		setLanguage('style', data.styleLang);
		setLanguage('script', data.scriptLang);
		applying = false;
		viewingVersion = id;
		renderStatus();
		closeSettings();
	}

	function refreshEditors() {
		Object.keys(editors).forEach(function (kind) { editors[kind].refresh(); });
	}

	function saveLayout() {
		var panes = document.querySelectorAll('.pane');
		var stored = {
			preview: document.querySelector('.pen-preview').style.flex,
			panes: [panes[0].style.flex, panes[1].style.flex]
		};
		try { localStorage.setItem('pg-pen-layout', JSON.stringify(stored)); } catch (error) { /* ignore */ }
	}

	function restoreLayout() {
		try {
			var stored = JSON.parse(localStorage.getItem('pg-pen-layout') || 'null');
			if (!stored) return;
			if (stored.preview) document.querySelector('.pen-preview').style.flex = stored.preview;
			var panes = document.querySelectorAll('.pane');
			(stored.panes || []).forEach(function (flex, index) {
				if (flex && panes[index]) panes[index].style.flex = flex;
			});
		} catch (error) { /* ignore */ }
	}

	function bindSplitters() {
		document.querySelectorAll('.splitter').forEach(function (splitter) {
			splitter.addEventListener('pointerdown', function (event) {
				if (event.button !== 0) return;
				event.preventDefault();
				splitter.setPointerCapture(event.pointerId);
				var vertical = splitter.classList.contains('splitter-v');
				var stacked = window.matchMedia('(max-width: 860px)').matches;
				var preview = document.querySelector('.pen-preview');
				var pane = splitter.previousElementSibling;
				var useX = vertical && !stacked;
				var target = vertical ? preview : pane;
				var start = useX ? event.clientX : event.clientY;
				var startSize = useX ? preview.offsetWidth : (vertical ? preview.offsetHeight : pane.offsetHeight);
				function move(ev) {
					var delta = (useX ? ev.clientX : ev.clientY) - start;
					var next = Math.max(vertical ? 140 : 64, startSize + delta);
					target.style.flex = '0 0 ' + next + 'px';
					refreshEditors();
				}
				function up() {
					splitter.removeEventListener('pointermove', move);
					splitter.removeEventListener('pointerup', up);
					saveLayout();
					refreshEditors();
				}
				splitter.addEventListener('pointermove', move);
				splitter.addEventListener('pointerup', up);
			});
			splitter.addEventListener('dblclick', function () {
				showAllPanes();
				document.querySelector('.pen-preview').style.flex = '';
				document.querySelectorAll('.pane').forEach(function (pane) { pane.style.flex = ''; });
				try { localStorage.removeItem('pg-pen-layout'); } catch (error) { /* ignore */ }
				refreshEditors();
			});
		});
	}

	function applyDisk(data) {
		applying = true;
		if (editors.markup.getValue() !== data.markup) editors.markup.setValue(data.markup || '');
		if (editors.style.getValue() !== data.style) editors.style.setValue(data.style || '');
		if (editors.script.getValue() !== data.script) editors.script.setValue(data.script || '');
		setLanguage('markup', data.markupLang);
		setLanguage('style', data.styleLang);
		setLanguage('script', data.scriptLang);
		applying = false;
		saved = currentCode();
		settings.title = data.title;
		settings.externalCss = (data.externalCss || []).slice();
		settings.externalJs = (data.externalJs || []).slice();
		settings.libraries = (data.libraries || []).slice();
		displayTitle(data.title);
		clearDraft();
		viewingVersion = null;
		assets = data.assets || assets;
		renderStatus();
	}

	async function reloadFromDisk() {
		var res = await fetch('/pens/' + slug + '/source');
		if (!res.ok) return;
		applyDisk(await res.json());
		$('disk-banner').hidden = true;
	}

	function codesMatch(disk) {
		return editors.markup.getValue() === (disk.markup || '')
			&& editors.style.getValue() === (disk.style || '')
			&& editors.script.getValue() === (disk.script || '')
			&& selectFor('markup').value === disk.markupLang
			&& selectFor('style').value === disk.styleLang
			&& selectFor('script').value === disk.scriptLang;
	}

	function openSettings() {
		settingsModal.hidden = false;
		$('pen-name').value = settings.title;
		$('pen-created').textContent = ' ' + formatDate(createdAt);
		$('thumb-preview').src = '/pens/' + slug + '/thumb?v=' + Date.now();
		$('settings-note').textContent = privileged
			? 'Autosave runs every 10 minutes while this page is open and the code has changed.'
			: 'You can play with this pen in this browser. Saving it, forking it, and storing files is limited to Patrick.';
		syncPrivilege();
		loadVersions();
		refreshAssets();
		loadImports();
		renderExternals();
		renderLibraries();
		renderSessionFiles();
	}

	function closeSettings() { settingsModal.hidden = true; }

	function indentFold(cm, start) {
		var first = cm.getLine(start.line);
		if (!/\S/.test(first)) return null;
		var tab = cm.getOption('tabSize') || 2;
		function indentOf(text) {
			var width = 0;
			for (var i = 0; i < text.length; i++) {
				var ch = text.charAt(i);
				if (ch === ' ') width++;
				else if (ch === '\t') width += tab;
				else break;
			}
			return width;
		}
		var mine = indentOf(first);
		var last = start.line;
		for (var line = start.line + 1; line < cm.lineCount(); line++) {
			var text = cm.getLine(line);
			if (!/\S/.test(text)) continue;
			if (indentOf(text) <= mine) break;
			last = line;
		}
		if (last === start.line) return null;
		return {
			from: CodeMirror.Pos(start.line, first.length),
			to: CodeMirror.Pos(last, cm.getLine(last).length)
		};
	}
	CodeMirror.registerHelper('fold', 'pug', indentFold);
	CodeMirror.registerHelper('fold', 'sass', indentFold);

	document.querySelectorAll('.pane').forEach(function (pane) {
		var kind = pane.getAttribute('data-pane');
		var langKey = kind + 'Lang';
		var select = pane.querySelector('select');
		fillSelect(select, kind, boot.pen[langKey]);
		editors[kind] = CodeMirror(pane.querySelector('.cm-host'), {
			value: boot.pen[kind] || '',
			mode: modeFor(kind, boot.pen[langKey]),
			theme: 'material-darker',
			lineNumbers: true,
			foldGutter: true,
			gutters: ['CodeMirror-linenumbers', 'CodeMirror-foldgutter'],
			indentUnit: 2,
			tabSize: 2,
			undoDepth: 300,
			matchBrackets: true,
			autoCloseBrackets: true,
			extraKeys: {
				'Ctrl-Space': 'autocomplete',
				'Cmd-Space': 'autocomplete',
				'Ctrl-Z': 'undo',
				'Cmd-Z': 'undo',
				'Ctrl-Y': 'redo',
				'Cmd-Y': 'redo',
				'Shift-Ctrl-Z': 'redo',
				'Shift-Cmd-Z': 'redo'
			},
			hintOptions: { completeSingle: false }
		});
		var undoButton = pane.querySelector('.undo');
		var redoButton = pane.querySelector('.redo');
		function refreshHistory() {
			var size = editors[kind].historySize();
			undoButton.disabled = size.undo === 0;
			redoButton.disabled = size.redo === 0;
		}
		refreshHistory();
		undoButton.addEventListener('click', function () { editors[kind].undo(); editors[kind].focus(); });
		redoButton.addEventListener('click', function () { editors[kind].redo(); editors[kind].focus(); });
		editors[kind].on('change', function () {
			refreshHistory();
			if (applying) return;
			renderStatus();
			persistDraft();
		});
		if (window.PenComplete && typeof editors[kind].showHint === 'function') {
			editors[kind].setOption('hintOptions', {
				completeSingle: false,
				hint: function (cm) {
					return PenComplete.hint(cm, {
						kind: kind,
						lang: select.value,
						explicit: true,
						sources: {
							markup: editors.markup ? editors.markup.getValue() : '',
							style: editors.style ? editors.style.getValue() : '',
							script: editors.script ? editors.script.getValue() : ''
						}
					});
				}
			});
			var keys = editors[kind].getOption('extraKeys') || {};
			keys['Ctrl-Space'] = function (cm) { cm.showHint({ completeSingle: false }); };
			keys['Cmd-Space'] = keys['Ctrl-Space'];
			editors[kind].setOption('extraKeys', keys);
			editors[kind].on('inputRead', function (cm, change) {
				if (cm.state.completionActive || change.origin !== '+input') return;
				var typed = change.text && change.text[0];
				if (!typed || typed.length !== 1 || !/[A-Za-z_$\-]/.test(typed)) return;
				cm.showHint({ completeSingle: false });
			});
		}
		var prettifyButton = pane.querySelector('.prettify');
		function syncPrettify() { prettifyButton.hidden = !canPrettify(select.value); }
		syncPrettify();
		prettifyButton.addEventListener('click', function () { prettify(kind); });
		pane.querySelector('.pane-bar').addEventListener('dblclick', function (event) {
			if (event.target.closest('select, button, option')) return;
			focusPane(pane);
		});
		select.addEventListener('change', async function () {
			editors[kind].setOption('mode', modeFor(kind, select.value));
			syncPrettify();
			if (privileged && !viewingVersion) {
				var body = {};
				body[kind] = select.value;
				var ok = await patch(body);
				if (ok) saved[kind + 'Lang'] = select.value;
			}
			renderStatus();
		});
	});

	document.addEventListener('keydown', function (event) {
		if (!event.ctrlKey || event.metaKey || event.altKey) return;
		if ((event.key || '').toLowerCase() !== 'z') return;
		var active = null;
		Object.keys(editors).forEach(function (kind) {
			if (editors[kind].hasFocus()) active = editors[kind];
		});
		if (!active) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.shiftKey) active.redo();
		else active.undo();
	}, true);

	saved = currentCode();
	displayTitle(settings.title);
	$('pen-title').addEventListener('click', function () {
		var titleEl = $('pen-title');
		if (titleEl.getAttribute('contenteditable') === 'true') return;
		titleEl.setAttribute('contenteditable', 'true');
		titleEl.focus();
		var range = document.createRange();
		range.selectNodeContents(titleEl);
		range.collapse(false);
		var selection = window.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
	});
	$('pen-title').addEventListener('keydown', function (event) {
		if (event.key === 'Enter') {
			event.preventDefault();
			$('pen-title').blur();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			titleCancel = true;
			$('pen-title').textContent = settings.title;
			$('pen-title').blur();
		}
	});
	$('pen-title').addEventListener('paste', function (event) {
		event.preventDefault();
		var text = (event.clipboardData || window.clipboardData).getData('text').replace(/\s+/g, ' ');
		document.execCommand('insertText', false, text);
	});
	$('pen-title').addEventListener('blur', function () {
		var titleEl = $('pen-title');
		titleEl.removeAttribute('contenteditable');
		if (titleCancel) {
			titleCancel = false;
			titleEl.textContent = settings.title;
			return;
		}
		commitTitle(titleEl.textContent);
	});
	$('btn-display').href = '/pens/' + slug + '/display';
	$('btn-signin').href = '/pens/login?next=' + encodeURIComponent('/pens/' + slug);
	syncPrivilege();
	restoreLayout();
	bindSplitters();

	$('btn-run').addEventListener('click', function () { run(); });
	$('btn-save').addEventListener('click', function () { save(); });
	$('btn-fork').addEventListener('click', forkPen);
	$('btn-settings').addEventListener('click', openSettings);
	$('settings-close').addEventListener('click', closeSettings);
	settingsModal.addEventListener('click', function (event) {
		if (event.target === settingsModal) closeSettings();
	});
	$('disk-reload').addEventListener('click', reloadFromDisk);
	$('disk-dismiss').addEventListener('click', function () { $('disk-banner').hidden = true; });
	$('pen-name').addEventListener('change', function () {
		commitTitle($('pen-name').value);
	});
	$('thumb-file').addEventListener('change', async function () {
		var file = $('thumb-file').files && $('thumb-file').files[0];
		$('thumb-file').value = '';
		if (!file || !privileged) return;
		var body = new FormData();
		body.append('file', file);
		var res = await fetch('/pens/' + slug + '/thumb', { method: 'POST', body: body });
		var data = await res.json().catch(function () { return {}; });
		if (!res.ok) { setStatus(data.error || 'Could not save the thumbnail'); return; }
		$('thumb-preview').src = '/pens/' + slug + '/thumb?v=' + Date.now();
	});
	$('thumb-clear').addEventListener('click', async function () {
		var res = await fetch('/pens/' + slug + '/thumb', { method: 'DELETE' });
		if (res.status === 401) { losePrivilege(); return; }
		$('thumb-preview').src = '/pens/' + slug + '/thumb?v=' + Date.now();
	});
	$('asset-file').addEventListener('change', async function () {
		await addLocalFiles($('asset-file').files);
		$('asset-file').value = '';
	});
	$('asset-add').addEventListener('click', addAssetUrl);
	$('external-add').addEventListener('click', async function () {
		var url = $('external-url').value.trim();
		var type = $('external-type').value === 'js' ? 'js' : 'css';
		if (!/^https?:\/\//i.test(url)) {
			setStatus('Use an http or https URL');
			return;
		}
		var key = type === 'css' ? 'externalCss' : 'externalJs';
		if (settings[key].indexOf(url) === -1) settings[key].push(url);
		$('external-url').value = '';
		if (privileged) await patch(type === 'css' ? { externalCss: settings.externalCss } : { externalJs: settings.externalJs });
		renderExternals();
		run();
	});
	$('library-save').addEventListener('click', async function () {
		var url = $('library-url').value.trim();
		if (!/^https?:\/\//i.test(url)) {
			setStatus('Use an http or https URL');
			return;
		}
		var res = await fetch('/pens/libraries', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				url: url,
				type: $('library-type').value,
				name: $('library-name').value.trim()
			})
		});
		var data = await res.json().catch(function () { return {}; });
		if (res.status === 401) { losePrivilege(); return; }
		if (!res.ok) { setStatus(data.error || 'Could not save that library'); return; }
		libraries.push(data.library);
		if (settings.libraries.indexOf(data.library.id) === -1) settings.libraries.push(data.library.id);
		await patch({ libraries: settings.libraries });
		$('library-url').value = '';
		$('library-name').value = '';
		renderLibraries();
		run();
		setStatus('Library saved');
	});

	window.addEventListener('message', function (event) {
		if (event.source !== frame.contentWindow) return;
		var data = event.data || {};
		if (data.source !== 'pen-preview') return;
		if (data.type === 'error') markupError = String(data.message || 'Could not render markup');
		if (data.type === 'ready') markupError = '';
		showErrors();
	});

	window.addEventListener('keydown', function (event) {
		if (event.key === 'Escape' && !settingsModal.hidden) {
			closeSettings();
			return;
		}
		if ((event.metaKey || event.ctrlKey) && event.key === 's') {
			event.preventDefault();
			if (privileged) save();
		}
		if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
			event.preventDefault();
			run();
		}
	});

	function draftKey() { return 'pen-draft:' + slug; }

	function clearDraft() {
		try { localStorage.removeItem(draftKey()); } catch (error) { /* ignore */ }
	}

	function collectDraft() {
		var code = currentCode();
		return {
			slug: slug,
			at: Date.now(),
			title: settings.title,
			markup: code.markup,
			style: code.style,
			script: code.script,
			markupLang: code.markupLang,
			styleLang: code.styleLang,
			scriptLang: code.scriptLang
		};
	}

	function persistDraft() {
		if (!saved) return;
		var code = currentCode();
		var clean = code.markup === saved.markup && code.style === saved.style && code.script === saved.script
			&& code.markupLang === saved.markupLang && code.styleLang === saved.styleLang && code.scriptLang === saved.scriptLang
			&& settings.title === boot.pen.title;
		if (clean) {
			clearDraft();
			return;
		}
		try { localStorage.setItem(draftKey(), JSON.stringify(collectDraft())); } catch (error) { /* ignore */ }
	}

	function readStoredDraft() {
		try {
			var data = JSON.parse(localStorage.getItem(draftKey()) || 'null');
			if (!data || data.slug !== slug) return null;
			return data;
		} catch (error) {
			return null;
		}
	}

	function restoreDraft() {
		var local = readStoredDraft();
		var remote = boot.draft && boot.draft.slug === slug ? boot.draft : null;
		var draft = local && remote ? ((remote.at || 0) > (local.at || 0) ? remote : local) : (remote || local);
		if (!draft) return false;
		var same = draft.markup === saved.markup && draft.style === saved.style && draft.script === saved.script
			&& draft.markupLang === saved.markupLang && draft.styleLang === saved.styleLang && draft.scriptLang === saved.scriptLang
			&& (!draft.title || draft.title === settings.title);
		if (same) {
			clearDraft();
			return false;
		}
		applying = true;
		editors.markup.setValue(draft.markup || '');
		editors.style.setValue(draft.style || '');
		editors.script.setValue(draft.script || '');
		if (draft.markupLang) setLanguage('markup', draft.markupLang);
		if (draft.styleLang) setLanguage('style', draft.styleLang);
		if (draft.scriptLang) setLanguage('script', draft.scriptLang);
		applying = false;
		if (draft.title) {
			settings.title = draft.title;
			displayTitle(draft.title);
		}
		try { localStorage.setItem(draftKey(), JSON.stringify(draft)); } catch (error) { /* ignore */ }
		return true;
	}

	function hasUnsavedEdits() {
		if (!saved) return false;
		var code = currentCode();
		return code.markup !== saved.markup || code.style !== saved.style || code.script !== saved.script
			|| code.markupLang !== saved.markupLang || code.styleLang !== saved.styleLang || code.scriptLang !== saved.scriptLang
			|| settings.title !== boot.pen.title;
	}

	function leaveMessage() {
		return privileged
			? 'You have unsaved changes. Leave this pen anyway?'
			: 'Edits from this session stay in this browser. Leave this pen anyway?';
	}

	function confirmLeave(event) {
		if (!hasUnsavedEdits()) return;
		var message = leaveMessage();
		event.preventDefault();
		event.returnValue = message;
		return message;
	}

	window.addEventListener('pagehide', persistDraft);
	window.addEventListener('beforeunload', confirmLeave);
	document.addEventListener('click', function (event) {
		var link = event.target.closest && event.target.closest('a[href]');
		if (!link || link.target === '_blank' || event.defaultPrevented) return;
		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
		if (!hasUnsavedEdits()) return;
		event.preventDefault();
		if (!window.confirm(leaveMessage())) return;
		persistDraft();
		window.removeEventListener('beforeunload', confirmLeave);
		window.location.href = link.href;
	}, true);

	window.addEventListener('resize', refreshEditors);

	var events = new EventSource('/pens/' + slug + '/events');
	events.addEventListener('change', async function (event) {
		var payload = {};
		try { payload = JSON.parse(event.data); } catch (error) { return; }
		if (payload.type === 'assets') {
			if (!settingsModal.hidden) refreshAssets();
			return;
		}
		if (payload.type === 'libraries') {
			var res = await fetch('/pens/libraries');
			if (res.ok) {
				var data = await res.json();
				libraries = data.libraries || [];
				if (!settingsModal.hidden) renderLibraries();
			}
			return;
		}
		if (payload.type !== 'source') return;
		var diskRes = await fetch('/pens/' + slug + '/source');
		if (!diskRes.ok) return;
		var disk = await diskRes.json();
		if (codesMatch(disk) && disk.title === settings.title) {
			saved = currentCode();
			return;
		}
		if (isDirty() || viewingVersion) {
			$('disk-banner').hidden = false;
			return;
		}
		applyDisk(disk);
	});

	setInterval(function () {
		if (privileged && isDirty() && !viewingVersion && !saving) save({ auto: true });
	}, 10 * 60 * 1000);

	var restored = restoreDraft();
	renderStatus();
	requestAnimationFrame(refreshEditors);
	run();
	if (restored && privileged) {
		if (settings.title !== boot.pen.title) patch({ title: settings.title });
		save();
	}
})();
