(function () {
	var form = document.querySelector('form[action="/pens/login"]');
	if (!form || form.dataset.draftBound) return;
	form.dataset.draftBound = '1';
	var nextField = form.querySelector('input[name="next"]');
	var match = nextField && /^\/pens\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(nextField.value);
	if (!match) return;
	var sending = false;
	form.addEventListener('submit', function (event) {
		if (sending) return;
		var raw = null;
		try { raw = localStorage.getItem('pen-draft:' + match[1]); } catch (error) { return; }
		if (!raw) return;
		event.preventDefault();
		sending = true;
		fetch('/pens/login/draft', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: raw
		}).then(function (res) { return res.ok ? res.json() : null; }).then(function (data) {
			if (data && data.id) {
				var field = document.createElement('input');
				field.type = 'hidden';
				field.name = 'draft';
				field.value = data.id;
				form.appendChild(field);
			}
		}).catch(function () {}).then(function () {
			form.submit();
		});
	});
})();
