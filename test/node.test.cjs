const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Workflow, Expression } = require('n8n-workflow');
const { Tournament } = require('@n8n/tournament');
Expression.registerLegacyEvaluator(Tournament);
const manifest = require('../package.json');
const { TaskAgi } = require('../' + manifest.n8n.nodes[0]);
const { TaskAgiApi } = require('../' + manifest.n8n.credentials[0]);
const credential = new TaskAgiApi();
const node = new TaskAgi();
const instance = {
	name: 'TaskAGI',
	type: manifest.name + '.' + node.description.name,
	typeVersion: 1,
	position: [0, 0],
	id: 'test-node',
	parameters: {},
};
const url = 'https://taskagi.net/public/storage/resources/audio/hypervoice_123_abc.mp3';
const script = {
	operation: 'generateSpeech',
	text: 'Hello',
	voice: 'Jason',
	speed: 1,
	output: 'file',
};
const library = {
	success: true,
	voices: [{ id: 50, name: 'Jason', language: 'en', directable: true }],
	standard: [{ id: 'af_bella', name: 'Bella' }],
	clones: [{ name: 'Reader', id: 'clone_Reader', languages: ['de-DE'], sample: 'private' }],
};

function harness(rows, responder = () => ({ success: true, audio_url: url })) {
	const requests = [],
		files = [];
	const ctx = {
		getNode: () => instance,
		getInputData: () => rows.map(() => ({ json: {} })),
		getNodeParameter: (key, i, fallback) => rows[i][key] ?? fallback,
		continueOnFail: () => false,
		helpers: {
			async httpRequestWithAuthentication(name, options) {
				assert.equal(name, credential.name);
				assert.equal(options.disableFollowRedirect, true);
				requests.push(options);
				return { statusCode: 200, body: await responder(options) };
			},
			async httpRequest(options) {
				files.push(options);
				return Buffer.from('ID3-data');
			},
			async prepareBinaryData(buffer, fileName, mimeType) {
				return { fileName, mimeType, data: buffer.toString('base64') };
			},
		},
	};
	return { ctx, requests, files, run: async () => (await node.execute.call(ctx))[0] };
}

test('n8n loads the manifest, resolves credential auth and tests without synthesizing speech', () => {
	assert.equal(node.description.credentials[0].name, credential.name);
	assert.equal(credential.properties[0].typeOptions.password, true);
	assert.equal(credential.test.request.method, 'GET');
	assert.equal(
		credential.test.request.baseURL + credential.test.request.url,
		'https://taskagi.net/api/hypervoice/v5/usage',
	);
	const workflow = new Workflow({
		nodes: [instance],
		connections: {},
		active: false,
		nodeTypes: { getByNameAndVersion: () => node, getByName: () => node },
	});
	const params = workflow.getNode(instance.name).parameters;
	assert.equal(params.operation, 'generateSpeech');
	const auth = (apiKey) =>
		workflow.expression.getSimpleParameterValue(
			instance,
			credential.authenticate.properties.headers.Authorization,
			'manual',
			{ $credentials: { apiKey } },
		);
	assert.equal(auth(' 42|sample-key '), 'Bearer 42|sample-key');
	for (const invalid of ['header.payload.signature', 'Bearer 42|sample-key', '42|', 'wrong', '']) {
		assert.equal(auth(invalid), '');
	}
	assert.equal(credential.test.rules[0].properties.value, 401);
});

test('one catalog lookup per run, selectable voice keys, clone locales and no reference samples', async () => {
	const h = harness([{ operation: 'listVoices' }, { operation: 'listVoices' }], () => library);
	const voices = await h.run();
	assert.equal(h.requests.length, 1);
	assert.equal(h.requests[0].url, 'https://taskagi.net/api/hypervoice/v5/voices');
	const ids = ['Jason', 'af_bella', 'clone_Reader', 'clone_Reader@de-DE'];
	assert.deepEqual(
		voices.map((x) => x.json.voice),
		[...ids, ...ids],
	);
	assert.deepEqual(
		voices.map((x) => x.pairedItem.item),
		[0, 0, 0, 0, 1, 1, 1, 1],
	);
	assert.ok(!JSON.stringify(voices).includes('private'));
	const dropdown = await node.methods.loadOptions.getVoices.call(h.ctx);
	assert.deepEqual(
		dropdown.map((x) => x.value),
		ids,
	);
});

test('speech generation maps inputs, preserves item pairing, and isolates public downloads', async () => {
	const h = harness([
		script,
		{ ...script, output: 'url', voice: 'clone_Reader@de-DE', speed: 0.5 },
	]);
	const results = await h.run();
	assert.equal(h.requests.length, 2);
	assert.equal(h.requests[0].url, 'https://taskagi.net/api/hypervoice/v5/tts');
	assert.equal(h.requests[0].method, 'POST');
	assert.deepEqual(h.requests[0].body, {
		text: 'Hello',
		voice: 'Jason',
		speed: 1,
		format: 'mp3',
	});
	assert.equal(h.requests[1].body.voice, 'clone_Reader@de-DE');
	assert.equal(results[0].binary.data.mimeType, 'audio/mpeg');
	assert.equal(results[0].binary.data.fileName, 'hypervoice_123_abc.mp3');
	assert.equal(results[1].binary, undefined);
	assert.equal(results[1].json.audio_url, url);
	assert.deepEqual(
		results.map((x) => x.pairedItem.item),
		[0, 1],
	);
	assert.equal(h.files.length, 1);
	assert.equal(h.files[0].headers, undefined);
	assert.equal(h.files[0].disableFollowRedirect, true);
	assert.equal(h.files[0].url, url);
});

test('usage is read once for multiple inputs', async () => {
	const h = harness([{ operation: 'getUsage' }, { operation: 'getUsage' }], () => ({
		success: true,
		remaining_minutes: 12.5,
	}));
	assert.equal((await h.run())[1].json.remaining_minutes, 12.5);
	assert.equal(h.requests.length, 1);
	assert.equal(h.requests[0].method, 'GET');
	assert.match(h.requests[0].url, /\/usage$/);
});

test('invalid input never reaches the API and valid items can continue', async () => {
	const invalid = [
		{ text: ' ' },
		{ text: '😀'.repeat(5001) },
		{ voice: '' },
		{ speed: 0.4 },
		{ speed: 2.1 },
		{ speed: NaN },
		{ output: 'bad' },
	];
	const h = harness([
		...invalid.map((row) => ({ ...script, ...row })),
		{ ...script, text: '😀'.repeat(5000) },
	]);
	h.ctx.continueOnFail = () => true;
	const result = await h.run();
	assert.equal(h.requests.length, 1);
	assert.ok(result.slice(0, -1).every((item) => item.json.error));
	assert.equal(result.at(-1).pairedItem.item, invalid.length);
});

test('unexpected URLs are rejected before downloading', async () => {
	for (const bad of [
		'http://localhost/x.mp3',
		url.replace('.net/', '.net.example/'),
		url + '/../secret',
		url + '?next=1',
		undefined,
	]) {
		const h = harness([script], () => ({ success: true, audio_url: bad }));
		await assert.rejects(h.run, /Unexpected audio URL/);
		assert.equal(h.files.length, 0);
	}
});

test('network errors never echo credentials or request payloads', async () => {
	for (const [status, pattern] of [
		[401, /API key/],
		[403, /plan/],
		[404, /voice/],
		[422, /speed/],
		[429, /busy/],
		[503, /history/],
	]) {
		const h = harness([script], () => {
			throw { response: { status }, message: 'exposed-secret' };
		});
		h.ctx.continueOnFail = () => true;
		const result = await h.run();
		assert.match(result[0].json.error, pattern);
		assert.doesNotMatch(JSON.stringify(result), /exposed-secret/);
		assert.equal(h.requests.length, 1);
	}
});

test('a bad file response never repeats the paid request', async () => {
	const h = harness([script]);
	h.ctx.helpers.httpRequest = async () => Buffer.from('<html>error</html>');
	await assert.rejects(h.run, /Speech was generated/);
	assert.equal(h.requests.length, 1);
});
function current(rows, respond) {
	const h = harness(rows, respond);
	h.ctx.getNode = () => ({ ...instance, typeVersion: 1.1 });
	return h;
}

test('new nodes stop before generating for excessive, missing or duplicate IDs and invalid rows', async () => {
	for (const rows of [
		[script, script],
		[{ ...script, maxScripts: 2 }, script],
		['same', 'same'].map((scriptId) => ({ ...script, maxScripts: 2, options: { scriptId } })),
		['ok', 'bad id'].map((scriptId) => ({ ...script, maxScripts: 2, options: { scriptId } })),
		['ok', 'bad'].map((scriptId, i) => ({
			...script,
			text: i ? '' : 'Hello',
			maxScripts: 2,
			options: { scriptId },
		})),
	]) {
		const h = current(rows);
		await assert.rejects(h.run, /Maximum Scripts|script ID|characters|128 letters/);
		assert.equal(h.requests.length, 0);
	}
	const old = harness([script, script]);
	old.ctx.getInputData = () =>
		['A', 'B'].map((voice) => ({ json: { voice, group: 'Library', directable: true } }));
	await assert.rejects(old.run, /Filter to one/);
	assert.equal(old.requests.length, 0);
});

test('a failed second transfer followed by a full rerun produces exactly three distinct takes', async () => {
	const takes = new Map();
	const h = current(
		['a', 'b', 'c'].map((scriptId) => ({
			...script,
			text: 'Read ' + scriptId,
			maxScripts: 3,
			options: { scriptId },
		})),
		(req) => {
			assert.match(req.url, /\/tts\/keyed$/);
			const key = req.headers['Idempotency-Key'];
			const replayed = takes.has(key);
			if (!replayed) takes.set(key, url.replace('_abc', '_' + key));
			return { success: true, replayed, audio_url: takes.get(key) };
		},
	);
	const get = h.ctx.helpers.httpRequest;
	let downloads = 0;
	h.ctx.helpers.httpRequest = async (req) => {
		if (++downloads === 2) throw Error('transfer interrupted');
		return get(req);
	};
	await assert.rejects(h.run, /Download Recording/);
	assert.equal(takes.size, 2);
	const result = await h.run();
	assert.equal(takes.size, 3);
	assert.deepEqual(
		result.map((r) => r.json.replayed),
		[true, true, false],
	);
	assert.deepEqual(
		result.map((r) => r.json.script_id),
		['a', 'b', 'c'],
	);
	assert.deepEqual(
		result.map((r) => r.pairedItem.item),
		[0, 1, 2],
	);
	assert.equal(h.requests.length, 5);
});

test('a recoverable download retains the URL and retrying only fetches the MP3', async () => {
	const h = current([script]);
	h.ctx.continueOnFail = () => true;
	h.ctx.helpers.httpRequest = async () => {
		throw Error('transfer interrupted');
	};
	const [failed] = await h.run();
	assert.equal(failed.json.download_failed, true);
	assert.equal(failed.json.audio_url, url);
	const retry = current([{ operation: 'downloadRecording', audioUrl: failed.json.audio_url }]);
	const [audio] = await retry.run();
	assert.equal(audio.binary.data.mimeType, 'audio/mpeg');
	assert.equal(retry.requests.length, 0);
	assert.equal(retry.files[0].headers, undefined);
	const blocked = current([
		{ operation: 'downloadRecording', audioUrl: 'https://example.org/file.mp3' },
	]);
	await assert.rejects(blocked.run, /TaskAGI MP3 URL/);
	assert.equal(blocked.files.length, 0);
});

test('daily caps, busy requests, changed scripts and uncertain generation have distinct safe messages', async () => {
	for (const [statusCode, error, message] of [
		[429, 'daily_limit', /tomorrow/],
		[429, 'busy', /still running/],
		[409, 'key_conflict', /different settings/],
		[409, 'pending', /pending/],
		[404, 'missing', /No unprotected retry/],
	]) {
		const h = current([{ ...script, options: { scriptId: 'voice-1' } }]);
		let count = 0;
		h.ctx.helpers.httpRequestWithAuthentication = async (_, req) => {
			count++;
			assert.match(req.url, /tts\/keyed$/);
			return { statusCode, body: { error, message: 'private' } };
		};
		await assert.rejects(
			h.run,
			(err) => message.test(err.message) && !err.message.includes('private'),
		);
		assert.equal(count, 1);
	}
});

test('filter catalog by language, gender, category, name and direction and protect clone samples', async () => {
	const enriched = {
		...library,
		voices: [
			{
				...library.voices[0],
				gender: 'Male',
				category: 'Narration',
				sample: 'resources/audio/sample.mp3',
			},
		],
	};
	const h = current(
		[
			{
				operation: 'listVoices',
				filters: {
					name: 'jas',
					gender: 'male',
					category: 'narr',
					language: 'EN',
					directable: true,
				},
			},
			{ operation: 'listVoices', filters: { group: 'Clone' } },
			{ operation: 'listVoices', filters: { gender: 'female' } },
		],
		() => enriched,
	);
	const rows = await h.run();
	assert.deepEqual(
		rows.map((r) => r.json.voice),
		['Jason', 'clone_Reader', 'clone_Reader@de-DE'],
	);
	assert.equal(rows[0].json.preview_url, 'https://taskagi.net/resources/audio/sample.mp3');
	assert.equal(rows[1].json.preview_url, undefined);
	assert.equal(h.requests.length, 1);
});

test('apply supported directions only to directable voices and count the tag in the limit', async () => {
	const h = current([{ ...script, options: { delivery: 'happy' } }], (req) =>
		req.url.endsWith('voices') ? library : { success: true, audio_url: url },
	);
	await h.run();
	assert.equal(h.requests[1].body.text, '[happy] Hello');
	for (const row of [{ voice: 'af_bella' }, { text: 'a'.repeat(4994) }]) {
		const bad = current([{ ...script, ...row, options: { delivery: 'happy' } }], () => library);
		await assert.rejects(bad.run, /directable|characters/);
		assert.ok(!bad.requests.some((r) => r.method === 'POST'));
	}
});

test('history returns only matching MP3 metadata and never includes the transcript', async () => {
	const h = current(
		[{ operation: 'listRecordings', limit: 5, historyFilters: { search: 'Jason' } }],
		() => ({
			success: true,
			data: [
				{ id: 7, voice: 'Jason', audio_url: url, created_at: 'today', text: 'private' },
				{ id: 8, audio_url: 'https://example.org/other.mp3' },
			],
		}),
	);
	const rows = await h.run();
	assert.equal(rows.length, 1);
	assert.deepEqual(rows[0].json, { id: 7, voice: 'Jason', audio_url: url, created_at: 'today' });
	assert.match(h.requests[0].url, /\/history$/);
	assert.deepEqual(h.requests[0].qs, { per_page: 5, search: 'Jason' });
});
test('the manual spreadsheet example stays within the native node contract', () => {
	const example = require('../examples/approved-scripts.json');
	assert.equal(example.active, false);
	assert.equal(
		example.nodes.some((n) => n.credentials || n.type.endsWith('scheduleTrigger')),
		false,
	);
	const speech = example.nodes.find((n) => n.type === instance.type);
	assert.equal(speech.typeVersion, node.description.defaultVersion);
	const metadata = require('../dist/nodes/TaskAgi/TaskAgi.node.json');
	assert.equal(Number(metadata.nodeVersion), node.description.defaultVersion);
	assert.equal(speech.parameters.maxScripts, 1);
	assert.equal(speech.parameters.output, 'url');
	assert.match(speech.parameters.options.scriptId, /\$json\.ID/);
	assert.equal(example.connections[speech.name].main[0][0].node, 'Recording ready?');
	const workflow = new Workflow({
		nodes: [{ ...speech, id: 'test', name: instance.name }],
		connections: {},
		active: false,
		nodeTypes: { getByNameAndVersion: () => node, getByName: () => node },
	});
	assert.deepEqual(workflow.getNode(instance.name).parameters.options, speech.parameters.options);
	assert.equal(workflow.getNode(instance.name).parameters.maxScripts, 1);
});
test('explicit empty or invalid script IDs cannot fall back to unprotected generation', async () => {
	for (const scriptId of ['', null, undefined, 123, 'a'.repeat(129), 'a b']) {
		const h = current([{ ...script, options: { scriptId } }]);
		await assert.rejects(h.run, /128 letters/);
		assert.equal(h.requests.length, 0);
	}
});

require('./workflow.test.cjs');
