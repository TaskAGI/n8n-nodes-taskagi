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
				return responder(options);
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
	const auth = (apiKey) => workflow.expression.getSimpleParameterValue(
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
