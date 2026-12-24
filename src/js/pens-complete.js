(function () {
	var JS_SKIP = {
		if: 1, for: 1, while: 1, return: 1, function: 1, const: 1, let: 1, var: 1,
		class: 1, new: 1, this: 1, true: 1, false: 1, null: 1, undefined: 1,
		else: 1, switch: 1, case: 1, break: 1, catch: 1, try: 1, throw: 1
	};

	var SNIPPETS = {
		javascript: [
			['log', 'console.log(|)'],
			['function', 'function name(|) {\n  \n}'],
			['arrow', '(|) => {\n  \n}'],
			['const', 'const name = |'],
			['let', 'let name = |'],
			['if', 'if (|) {\n  \n}'],
			['for', 'for (let i = 0; i < list.length; i++) {\n  |\n}'],
			['forEach', 'list.forEach((item) => {\n  |\n})'],
			['map', 'list.map((item) => |)'],
			['filter', 'list.filter((item) => |)'],
			['class', 'class Name {\n  constructor(|) {\n  }\n}'],
			['fetch', "fetch('|')\n  .then((res) => res.json())\n  .then((data) => {\n  })"],
			['listen', "element.addEventListener('|', (event) => {\n  \n})"],
			['query', "document.querySelector('|')"],
			['try', 'try {\n  |\n} catch (error) {\n  \n}'],
			['timeout', 'setTimeout(() => {\n  |\n}, 0)']
		],
		html: [
			['div', '<div>\n  |\n</div>'],
			['section', '<section>\n  |\n</section>'],
			['button', '<button type="button">|</button>'],
			['a', '<a href="|">link</a>'],
			['img', '<img src="|" alt="">'],
			['form', '<form action="|">\n  \n</form>'],
			['input', '<input type="text" name="|">'],
			['ul', '<ul>\n  <li>|</li>\n</ul>'],
			['video', '<video src="|" controls></video>'],
			['canvas', '<canvas id="|"></canvas>']
		],
		pug: [
			['div', 'div\n  |'],
			['each', 'each item in |\n  '],
			['if', 'if |\n  '],
			['mixin', 'mixin name(|)\n  '],
			['form', 'form(action="|")'],
			['img', 'img(src="|" alt="")'],
			['button', 'button |'],
			['ul', 'ul\n  li |']
		],
		css: [
			['flex', 'display: flex;\nalign-items: center;\njustify-content: center;'],
			['grid', 'display: grid;\ngrid-template-columns: |;'],
			['media', '@media (max-width: |) {\n  \n}'],
			['keyframes', '@keyframes name {\n  from { | }\n  to { }\n}'],
			['transition', 'transition: | 0.2s ease;'],
			['absolute', 'position: absolute;\ninset: |;'],
			['font', 'font-family: |;']
		],
		scss: [
			['flex', 'display: flex;\nalign-items: center;\njustify-content: center;'],
			['grid', 'display: grid;\ngrid-template-columns: |;'],
			['media', '@media (max-width: |) {\n  |\n}'],
			['mixin', '@mixin name {\n  |\n}'],
			['include', '@include |;'],
			['var', '$name: |;'],
			['hover', '&:hover {\n  |\n}'],
			['keyframes', '@keyframes name {\n  from { | }\n  to { }\n}']
		],
		sass: [
			['flex', 'display: flex\nalign-items: center\njustify-content: center'],
			['grid', 'display: grid\ngrid-template-columns: |'],
			['media', '@media (max-width: |)\n  '],
			['mixin', '=name\n  |'],
			['include', '+|'],
			['var', '$name: |'],
			['hover', '&:hover\n  |']
		]
	};

	function summary(template) {
		return template.replace(/\|/g, '…').replace(/\s+/g, ' ').trim().slice(0, 64);
	}

	function snippetItems(lang, prefix) {
		var rows = SNIPPETS[lang] || [];
		var needle = prefix.toLowerCase();
		return rows.filter(function (row) {
			return !needle || row[0].toLowerCase().indexOf(needle) === 0;
		}).map(function (row) {
			return {
				text: row[0],
				displayText: row[0] + '    ' + summary(row[1]),
				template: row[1],
				hint: insertTemplate
			};
		});
	}

	function insertTemplate(cm, data, completion) {
		var raw = completion.template || completion.text;
		var at = raw.indexOf('|');
		var insert = raw.replace('|', '');
		cm.replaceRange(insert, data.from, data.to, 'complete');
		var cursor = cm.posFromIndex(cm.indexFromPos(data.from) + (at >= 0 ? at : insert.length));
		cm.setCursor(cursor);
	}

	function unique(list) {
		var seen = {};
		var out = [];
		list.forEach(function (name) {
			if (!name || seen[name] || JS_SKIP[name]) return;
			seen[name] = 1;
			out.push(name);
		});
		return out;
	}

	function scanJs(source) {
		var names = [];
		var match;
		var declared = /\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g;
		while ((match = declared.exec(source))) names.push(match[1]);
		var assigned = /\b([A-Za-z_$][\w$]*)\s*=/g;
		while ((match = assigned.exec(source))) names.push(match[1]);
		var props = /(?:^|[{,])\s*([A-Za-z_$][\w$]*)\s*:/gm;
		while ((match = props.exec(source))) names.push(match[1]);
		return unique(names);
	}

	function scanStyle(source) {
		var names = [];
		var match;
		var custom = /(--[\w-]+)/g;
		while ((match = custom.exec(source))) names.push(match[1]);
		var sassVar = /(\$[\w-]+)/g;
		while ((match = sassVar.exec(source))) names.push(match[1]);
		return unique(names);
	}

	function definedItems(kind, sources, prefix) {
		var names = [];
		if (kind === 'script' || kind === 'markup') names = names.concat(scanJs(sources.script || ''));
		if (kind === 'style') names = names.concat(scanStyle(sources.style || ''));
		var needle = prefix.toLowerCase();
		return unique(names).filter(function (name) {
			return !needle || name.toLowerCase().indexOf(needle) === 0;
		}).slice(0, 20).map(function (name) {
			return { text: name, displayText: name + '    in this pen' };
		});
	}

	function hint(cm, options) {
		var cursor = cm.getCursor();
		var line = cm.getLine(cursor.line).slice(0, cursor.ch);
		var match = /[A-Za-z_$\-][\w$-]*$/.exec(line);
		var prefix = match ? match[0] : '';
		if (!prefix && !options.explicit) return null;
		var from = { line: cursor.line, ch: cursor.ch - prefix.length };
		var list = snippetItems(options.lang, prefix).concat(definedItems(options.kind, options.sources || {}, prefix));
		if (!list.length) return null;
		return { list: list.slice(0, 30), from: from, to: cursor };
	}

	window.PenComplete = { hint: hint };
})();
