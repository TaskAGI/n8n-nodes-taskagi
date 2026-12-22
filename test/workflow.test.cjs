const { test } = require('node:test');
const assert = require('node:assert/strict');
const flow = require('../examples/approved-scripts.json');
const step = (name) => flow.nodes.find((n) => n.name === name);
const settings = { sheetId: 'sheetForTesting', folderId: 'folderForTesting', tabId: '0' };
const script = {
	row_number: 2,
	ID: '101-v1',
	Script: 'Testing audio.',
	Voice: 'af_bella',
	Status: 'Ready',
	'Audio link': '',
	Error: '',
	Checkpoint: '',
};
const plan = (rows, config = settings) => {
	const f = new Function('$', '$workflow', '$input', step('Check approvals').parameters.jsCode);
	return f(
		() => ({ first: () => ({ json: config }) }),
		{ id: 'test' },
		{ all: () => rows.map((json) => ({ json })) },
	).map((i) => i.json);
};
test('only explicit approvals are claimed and duplicate keys cannot update a different row', () => {
	assert.deepEqual(
		plan([
			{ ...script, Status: 'Draft' },
			{ ...script, 'Audio link': 'url' },
		]),
		[{ empty: true }],
	);
	assert.equal(plan([script])[0].canWrite, true);
	assert.equal(plan([script, { ...script, Status: 'Done' }])[0].canWrite, false);
	assert.equal(plan([{ ...script, ID: "bad'ID" }])[0].canWrite, false);
	assert.equal(plan([{ ...script, Script: '' }])[0].issue.length > 0, true);
	assert.throws(
		() => plan([script], { ...settings, folderId: 'YOUR_FOLDER_ID' }),
		/Save this workflow/,
	);
	assert.throws(
		() => plan([{ ...script, Checkpoint: undefined }].map(({ Checkpoint, ...r }) => r)),
		/headers/,
	);
	assert.equal(
		plan(Array.from({ length: 10 }, (_, i) => ({ ...script, ID: 'line-' + i }))).length,
		10,
	);
	assert.throws(
		() => plan(Array.from({ length: 11 }, (_, i) => ({ ...script, ID: 'line-' + i }))),
		/More than 10/,
	);
});
test('the import is manual, credential free and has no unreachable nodes or unknown request destinations', () => {
	const names = new Set(flow.nodes.map((n) => n.name));
	assert.equal(names.size, flow.nodes.length);
	assert.equal(new Set(flow.nodes.map((n) => n.id)).size, flow.nodes.length);
	const visited = new Set();
	const walk = (name) => {
		assert.ok(names.has(name), name);
		if (visited.has(name)) return;
		visited.add(name);
		for (const dest of (flow.connections[name]?.main || []).flat()) walk(dest.node);
	};
	walk('Run by hand');
	for (const n of flow.nodes) {
		assert.ok(!n.credentials && !n.webhookId);
		if (!n.type.endsWith('stickyNote')) assert.ok(visited.has(n.name), n.name);
		if (n.type.endsWith('httpRequest')) {
			assert.match(n.parameters.url, /^=?https:\/\/(www|sheets)\.googleapis\.com\//);
			assert.equal(n.parameters.authentication, 'predefinedCredentialType');
		}
	}
	assert.equal(step('Generate speech').retryOnFail, undefined);
	assert.equal(step('Claim Ready row').retryOnFail, undefined);
	assert.equal(flow.connections['Download MP3'].main[0][0].node, 'Downloaded?');
	assert.equal(flow.connections['Downloaded?'].main[1][0].node, 'Retry download');
	assert.equal(flow.connections['Drive replied?'].main[1][0].node, 'Recover lost reply');
});
test('recovery accepts only one matching Drive object and blocks old or ambiguous retries', () => {
	const fn = new Function('$', '$json', step('Inspect files').parameters.jsCode);
	const id = 'reservedFile123',
		signature = 'a'.repeat(64),
		fileName = 'take-101-v1.mp3';
	const f = {
		id,
		name: fileName,
		mimeType: 'audio/mpeg',
		size: '3000',
		appProperties: { taskagi: signature },
	};
	const run = (files, saved = [id, signature, Date.now()].join('|')) =>
		fn(() => ({ item: { json: { saved, signature, fileName } } }), { files }).json.outcome;
	assert.equal(run([], ''), 'transfer');
	assert.equal(run([f]), 'recovered');
	assert.equal(run([f], ''), 'failed');
	assert.equal(run([f, f]), 'failed');
	assert.equal(run([{ ...f, size: '0' }]), 'failed');
	assert.equal(run([{ ...f, appProperties: {} }]), 'failed');
	const expired = [id, signature, Date.now() - 86400000].join('|');
	assert.equal(run([], expired), 'failed');
	assert.equal(run([f], expired), 'recovered');
});

test('a missing, trashed or read-only destination stops the run before any rows are claimed', () => {
	const run = new Function('$', '$json', step('Require write access').parameters.jsCode);
	const settingsNode = () => ({ first: () => ({ json: settings }) });
	const folder = {
		id: settings.folderId,
		mimeType: 'application/vnd.google-apps.folder',
		trashed: false,
		capabilities: { canAddChildren: true },
	};
	assert.equal(run(settingsNode, folder).json.ok, true);
	for (const change of [
		{ id: 'other' },
		{ mimeType: 'audio/mpeg' },
		{ trashed: true },
		{ capabilities: {} },
		{ capabilities: { canAddChildren: false } },
	]) {
		assert.throws(() => run(settingsNode, { ...folder, ...change }), /writable My Drive folder/);
	}
	assert.equal(flow.connections['Require write access'].main[0][0].node, 'Read scripts');
	assert.equal(flow.active, false);
	assert.deepEqual(
		flow.nodes.filter((n) => n.type.toLowerCase().includes('trigger')).map((n) => n.name),
		['Run by hand'],
	);
});

test('the downloadable CSV matches the seven-column layout and selects only the approved example', () => {
	const { readFileSync } = require('node:fs');
	const csv = readFileSync(require.resolve('../examples/scripts.csv'), 'utf8')
		.trim()
		.split(/\r?\n/)
		.map((line) => line.split(','));
	const [headers, ...rows] = csv;
	assert.deepEqual(headers, [
		'ID',
		'Script',
		'Voice',
		'Status',
		'Audio link',
		'Error',
		'Checkpoint',
	]);
	const input = rows.map((values, i) => {
		assert.equal(values.length, headers.length);
		return { row_number: i + 2, ...Object.fromEntries(headers.map((key, j) => [key, values[j]])) };
	});
	assert.deepEqual(
		plan(input).map((r) => [r.ID, r.Voice, r.row, r.canWrite]),
		[['101-v1', 'af_bella', 2, true]],
	);
	assert.deepEqual(plan([]), [{ empty: true }]);
	assert.deepEqual(plan([{}]), [{ empty: true }]);
	assert.equal(plan([{ ...script, Script: 'a'.repeat(2000) }])[0].issue, '');
	assert.match(plan([{ ...script, Script: 'a'.repeat(2001) }])[0].issue, /2000/);
});
test('the public import has no saved account data, uses placeholders and documents community node setup', () => {
	assert.deepEqual(Object.keys(flow).sort(), [
		'active',
		'connections',
		'name',
		'nodes',
		'settings',
	]);
	const settings = step('Batch settings').parameters.assignments.assignments;
	assert.deepEqual(Object.fromEntries(settings.map(({ name, value }) => [name, value])), {
		sheetId: 'YOUR_SPREADSHEET_ID',
		folderId: 'YOUR_FOLDER_ID',
		tabId: '0',
	});
	const exported = JSON.stringify(flow);
	assert.doesNotMatch(
		exported,
		/authorization\s*[:"]|Bearer\s|ya29\.|client_secret|access_token|api_key|https?:\/\/(?:localhost|127\.0\.0\.1)|[\w.+-]+@[\w.-]+\.[a-z]{2,}/i,
	);
	const notes = flow.nodes.filter((n) => n.type.endsWith('stickyNote'));
	const main = notes.filter((n) => n.parameters.color === 1);
	assert.equal(main.length, 1);
	const content = main[0].parameters.content;
	const words = content.trim().split(/\s+/).length;
	assert.ok(words >= 100 && words <= 300);
	for (const term of [
		'### How it works',
		'### Setup',
		require('../package.json').name,
		'0.2.0',
		'self-hosted',
		'workflow.png',
	])
		assert.ok(content.includes(term), term);
	for (const n of notes.filter((n) => n !== main[0])) {
		assert.equal(n.parameters.color, 7);
		assert.ok(n.parameters.content.trim().split(/\s+/).length < 50, n.name);
	}
	const image = require('node:fs').readFileSync(require.resolve('../.github/assets/workflow.png'));
	assert.equal(image.subarray(1, 4).toString(), 'PNG');
});
