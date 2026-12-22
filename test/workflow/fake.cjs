const fs = require('node:fs'),
	nock = require('nock');
nock.disableNetConnect();
nock.enableNetConnect(/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/);
const db = '/tmp/db.json';
let state = JSON.parse(fs.readFileSync(db));
const { rows, files, events, records } = state;
const store = () => fs.writeFileSync(db, JSON.stringify(state));
function log(k, ...args) {
	console.log('QA', k, ...args);
	events.push([k, ...args]);
	store();
}
const meta = {
	spreadsheetId: 'testSheet123456789',
	properties: { title: 'Test', locale: 'en_US' },
	sheets: [
		{
			properties: {
				title: 'Sheet1',
				sheetId: 0,
				index: 0,
				sheetType: 'GRID',
				gridProperties: { rowCount: 100, columnCount: 8 },
			},
		},
	],
};
function trim(row) {
	const copy = row.slice();
	while (copy.at(-1) === '') copy.pop();
	return copy;
}
const drive = nock('https://www.googleapis.com').persist(),
	sheet = nock('https://sheets.googleapis.com').persist(),
	task = nock('https://taskagi.net').persist();
sheet.get(/.*/).reply(function (u) {
	const uri = decodeURIComponent(u.split('?')[0]);
	if (!uri.includes('values')) return [200, meta];
	return [
		200,
		{
			range: 'Sheet1!A1:G' + rows.length,
			majorDimension: 'ROWS',
			values: uri.endsWith('1:1') ? rows.slice(0, 1) : rows.map(trim),
		},
	];
});
sheet.post(/.*/).reply(function (u, body) {
	if (body.dataFilters) {
		const req = body.dataFilters[0].gridRange;
		const row = rows[req.startRowIndex];
		const v = trim(row);
		if (row[0] === 'drift') v[1] = 'Edited while running';
		return [200, { valueRanges: [{ valueRange: { values: [v] } }] }];
	}
	if (body.requests) {
		const op = body.requests[0].findReplace;
		const r = rows[op.range.startRowIndex];
		const col = op.range.startColumnIndex;
		if (r[0] === 'claimed') r[col] = 'Processing';
		const ok = r[col] === op.find;
		if (ok) r[col] = op.replacement;
		log('claim', r[0], ok);
		return [200, { replies: [{ findReplace: ok ? { occurrencesChanged: 1 } : {} }] }];
	}
	const updates = body.data.map((d) => {
		const [, c, i] = d.range.match(/!([A-Z])(\d+)/);
		return [c.charCodeAt(0) - 65, Number(i) - 1, d.values[0][0]];
	});
	const id = rows[updates[0][1]][0];
	log('write', id, updates.map((x) => x[0]).join(','));
	if (state.failReserve === id && updates.some((x) => x[0] === 6))
		return [503, { error: { message: 'Simulated checkpoint failure' } }];
	if (state.failWrite === id && updates.some((x) => x[0] === 3))
		return [503, { error: { message: 'Simulated write error' } }];
	for (const [col, j, v] of updates) rows[j][col] = v;
	store();
	return [
		200,
		{
			totalUpdatedRows: 1,
			totalUpdatedCells: updates.length,
			responses: body.data.map((d) => ({ updatedRange: d.range, updatedRows: 1 })),
		},
	];
});
drive.get(/\/drive\/v3\/files.*/).reply(function (u) {
	if (u.split('?')[0].endsWith('/testFolder123456789'))
		return [
			200,
			{
				id: 'testFolder123456789',
				mimeType: 'application/vnd.google-apps.folder',
				trashed: false,
				capabilities: { canAddChildren: !state.readOnly },
			},
		];
	if (u.includes('generateIds')) {
		const id = 'testFile12345678' + ++state.seq;
		log('reserve', id);
		return [200, { ids: [id] }];
	}
	const q = new URL(u, 'https://www.googleapis.com').searchParams.get('q');
	if (q) {
		const name = q.match(/name = '([^']+)'/)[1];
		log('search', name);
		if (name === 'take-lookup.mp3')
			return [503, { error: { message: 'Drive lookup unavailable' } }];
		return [200, { files: Object.values(files).filter((f) => f.name === name) }];
	}
	const id = u.split('?')[0].split('/').pop();
	log('recover', id);
	return files[id] ? [200, files[id]] : [404, { error: { message: 'Not found' } }];
});
const audio = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2048, 0x80)]);
task.post('/api/hypervoice/v5/tts/keyed').reply(function (u, body) {
	const key = this.req.headers['idempotency-key'];
	if (
		!key ||
		body.voice !== 'af_bella' ||
		!this.req.headers.authorization?.startsWith('Bearer 42|')
	)
		throw Error('Invalid request');
	const id = key.split(':').pop();
	const replayed = !!records[key];
	log('speech', id, replayed);
	if (id === 'no-voice') return [403, { success: false }];
	const audio_url = 'https://taskagi.net/storage/resources/audio/test-' + id + '.mp3';
	records[key] = audio_url;
	store();
	return [200, { success: true, audio_url, replayed }];
});
task.get(/\/storage\/resources\/audio\/test-/).reply(function (u) {
	if (this.req.headers.authorization) throw Error('Unexpected auth');
	const id = u.split('/test-')[1].split('.')[0];
	log('download', id);
	if (
		(id === 'broken' && !state.fixed) ||
		(id === 'flaky' && events.filter((x) => x[0] === 'download' && x[1] === id).length === 1)
	)
		return [503, 'transfer interrupted'];
	return [200, audio, { 'Content-Type': 'audio/mpeg' }];
});
drive.post(/\/upload\/drive\/v3\/files.*/).reply(function (uri, body) {
	const type = this.req.headers['content-type'];
	const bytes = Buffer.isBuffer(body)
		? body
		: Buffer.from(body, /^[0-9a-f]+$/i.test(body) ? 'hex' : 'utf8');
	const str = bytes.toString('latin1');
	if (
		!type.startsWith('multipart/related; boundary=') ||
		!str.startsWith('--' + type.split('boundary=')[1]) ||
		!bytes.includes(audio)
	) {
		log('bad-body', type, bytes.length, str.slice(0, 70));
		return [400, {}];
	}
	const f = JSON.parse(str.split('\r\n\r\n')[1].split('\r\n')[0]);
	log('upload', f.id, f.name);
	if (f.name === 'take-outage.mp3' && !state.fixed) return [503, { error: { message: 'Offline' } }];
	if (files[f.id]) return [409, { error: { message: 'ID exists' } }];
	if (
		!str.endsWith('--' + type.split('boundary=')[1] + '--\r\n') ||
		f.parents[0] !== 'testFolder123456789' ||
		f.mimeType !== 'audio/mpeg' ||
		!/^[a-f0-9]{64}$/.test(f.appProperties.taskagi)
	)
		throw Error('Invalid multipart or metadata');
	files[f.id] = { ...f, trashed: false, size: String(audio.length) };
	store();
	if (f.name === 'take-lost.mp3') return [503, { error: { message: 'Lost response' } }];
	return [200, files[f.id]];
});
nock.emitter.on('no match', (r) =>
	console.log('QA unmatched', r.method, (r.path || '').split('?')[0].slice(0, 140)),
);
