const fs = require('node:fs'),
	{ spawnSync } = require('node:child_process'),
	assert = require('node:assert/strict');
const flow = JSON.parse(fs.readFileSync('/qa/approved-scripts.json'));
const creds = [
	{
		type: 'taskAgiApi',
		id: 'TaskAGITest00001',
		name: 'TaskAGI test fixture',
		data: { apiKey: '42|' + require('node:crypto').randomUUID() },
	},
];
const rows = fs
	.readFileSync('/qa/scripts.csv', 'utf8')
	.trim()
	.split(/\r?\n/)
	.map((line) => line.split(','));
const db = '/tmp/db.json';
const read = () => JSON.parse(fs.readFileSync(db));
const save = (o) => fs.writeFileSync(db, JSON.stringify(o));
const row = (id) => [id, 'New test script ' + id, 'af_bella', 'Ready', '', '', ''];
save({
	rows: [
		...rows,
		row('flaky'),
		row('broken'),
		row('lost'),
		row('no-voice'),
		row('outage'),
		row('writefail'),
		row('other'),
	],
	failWrite: 'writefail',
	seq: 0,
	events: [],
	records: {},
	files: {},
});
for (const type of ['googleDriveOAuth2Api', 'googleSheetsOAuth2Api'])
	creds.push({
		type,
		id: type + 'Test',
		name: type + ' test',
		data: {
			clientId: 'fixture',
			clientSecret: 'fixture',
			oauthTokenData: {
				access_token: 'offline',
				refresh_token: 'fixture',
				token_type: 'Bearer',
				expires_in: 3600,
			},
		},
	});
flow.id = 'TaskAGIGoogle001';
for (const node of flow.nodes) {
	const c = creds.find(
		(c) =>
			node.parameters.nodeCredentialType === c.type ||
			node.type.endsWith(c.type.split('OAuth')[0].replace(/Api$/, '')),
	);
	if (c) node.credentials = { [c.type]: { id: c.id, name: c.name } };
	if (node.name === 'Batch settings')
		for (const a of node.parameters.assignments.assignments) {
			if (a.name === 'sheetId') a.value = 'testSheet123456789';
			if (a.name === 'folderId') a.value = 'testFolder123456789';
		}
}
fs.writeFileSync('/tmp/credentials.json', JSON.stringify(creds));
fs.writeFileSync('/tmp/workflow.json', JSON.stringify(flow));
function run(args, offline = false) {
	const r = spawnSync('n8n', args, {
		env: { ...process.env, ...(offline ? { NODE_OPTIONS: '--require=/qa/fake.cjs' } : {}) },
		encoding: 'utf8',
		maxBuffer: 32e6,
		timeout: 145000,
	});
	console.log(
		args[0],
		r.status,
		r.stdout
			.split('\n')
			.filter((l) => l.startsWith('QA unmatched') || l.startsWith('QA bad-body'))
			.slice(-4),
	);
	if (r.error) throw r.error;
	if (!offline) {
		if (r.status) throw Error(r.stderr.slice(-180));
		return;
	}
	const start = r.stdout.search(
		/^\{\s*"(?:data|startData|resultData|mode|executionId|status|finished)"/m,
	);
	let out;
	for (
		let i = r.stdout.lastIndexOf('}');
		i >= 0 && start >= 0;
		i = i === 0 ? -1 : r.stdout.lastIndexOf('}', i - 1)
	) {
		try {
			out = JSON.parse(r.stdout.slice(start, i + 1));
			break;
		} catch {}
	}
	const result = out?.data?.resultData || out?.resultData;
	if (!result) {
		console.log(
			'error',
			r.stdout
				.split('\n')
				.filter((l) => l.includes('Error') || l.includes('failed'))
				.slice(-5)
				.map((l) => l.slice(0, 175)),
			r.stderr.slice(-220),
		);
		process.exit(1);
	}
	for (const [k, runs] of Object.entries(result.runData)) {
		const msg = runs.find((r) => r.error || r.data?.main?.[0]?.[0]?.json?.error);
		if (
			msg &&
			![
				'Download MP3',
				'Retry download',
				'Upload to Drive',
				'Recover lost reply',
				'Generate speech',
				'Write back the link',
				'Save checkpoint',
				'Look for existing MP3',
			].includes(k)
		)
			console.log(
				'issue',
				k,
				JSON.stringify(msg.error?.message || msg.data?.main?.[0]?.[0]?.json?.error).slice(0, 175),
			);
	}
	const report = result.runData['Batch report']?.[0]?.data?.main[0][0].json;
	console.log(
		'last',
		result.lastNodeExecuted,
		result.error?.message,
		report?.summary,
		report?.recoveredDownloads,
		report?.recoveredUploadReplies,
	);
	if (!report || r.status) {
		console.log('trace', r.stdout.slice(-320));
		process.exit(1);
	}
	return report;
}
for (const f of ['credentials', 'workflow']) run(['import:' + f, '--input=/tmp/' + f + '.json']);
const execute = () => run(['execute', '--id=' + flow.id, '--rawOutput'], true);
const first = execute();

let s = read();
console.log(
	'sheet',
	s.rows.map((r) => [r[0], r[3], r[5]?.slice(0, 24)]),
);
const get = (id) => s.rows.find((r) => r[0] === id);
const times = (action, id) =>
	s.events.filter((e) => e[0] === action && (!id || e[1] === id)).length;
const reset = (id) => {
	const r = get(id);
	r[3] = 'Ready';
	r[4] = '';
};
const count = () => Object.keys(s.files).length;
assert.equal(first.completed, 4);
assert.equal(first.failed, 4);
assert.equal(first.recoveredDownloads, 1);
assert.equal(first.recoveredUploadReplies, 1);
assert.equal(first.sheetWriteErrors, 1);
assert.equal(count(), 5);
assert.equal(times('download', 'flaky'), 2);
assert.equal(times('speech', 'flaky'), 1);
assert.equal(times('speech', '102-v1'), 0);
assert.equal(get('102-v1')[3], 'Draft');
assert.equal(get('broken')[3], 'Failed');
assert.match(get('broken')[5], /download failed/);
assert.equal(get('other')[3], 'Done');
assert.equal(get('writefail')[3], 'Processing');
assert.equal(get('no-voice')[3], 'Failed');
assert.match(get('no-voice')[5], /plan/);
assert.equal(get('outage')[3], 'Failed');
assert.equal(
	first.rows.find((x) => x.ID === 'writefail').link.startsWith('https://drive.google.com/'),
	true,
);
const fileCount = count();
const savedId = get('outage')[6].split('|')[0];
const before = s.events.length;
s.fixed = true;
delete s.failWrite;
for (const id of ['broken', 'outage', 'writefail', 'lost']) reset(id);
save(s);
const second = execute();
s = read();
console.log('Rerun', s.events.slice(before));
assert.equal(second.completed, 4);
assert.equal(second.failed, 0);
assert.equal(second.reusedRecordings, 2);
assert.equal(second.existingDriveFiles, 2);
assert.equal(times('speech', 'writefail'), 1);
assert.equal(times('speech', 'lost'), 1);
assert.equal(count(), fileCount + 2);
assert.equal(s.files[savedId].name, 'take-outage.mp3');
for (const id of ['broken', 'outage', 'writefail', 'lost']) {
	const r = get(id);
	assert.equal(r[3], 'Done');
	assert.equal(r[5], '');
	assert.equal(r[4], 'https://drive.google.com/file/d/' + r[6].split('|')[0] + '/view');
}
assert.equal(s.events.slice(before).filter((e) => e[0] === 'speech' && !e[2]).length, 0);
const stable = s.events.length;
const none = execute();
s = read();
assert.equal(none.selected, 0);
assert.equal(s.events.length, stable);
reset('101-v1');
get('101-v1')[1] = 'Changed same ID';
reset('no-voice');
get('no-voice')[6] = get('no-voice')[6].replace(/\d{13}$/, '1000000000000');
s.rows.push(
	row('conflict'),
	row('blocked'),
	row('claimed'),
	row('lookup'),
	row('dupe'),
	row('dupe'),
	row('invalid'),
	row('drift'),
);
get('invalid')[2] = '';
s.failReserve = 'blocked';
s.files.collision = {
	id: 'unrelatedID',
	name: 'take-conflict.mp3',
	mimeType: 'audio/mpeg',
	size: '123',
};
s.rows.push(['already', 'Linked', 'af_bella', 'Ready', 'https://example.org/link', '', '']);
save(s);
const refused = execute();
s = read();
console.log(
	'Blocked cases',
	refused.rows.map((r) => [r.ID, r.outcome, r.message.slice(0, 32)]),
);
assert.equal(refused.failed, 9);
assert.equal(refused.skipped, 1);
assert.equal(
	s.events.slice(stable).some((e) => ['speech', 'upload', 'download'].includes(e[0])),
	false,
);
assert.match(get('101-v1')[5], /differs/);
assert.match(get('no-voice')[5], /expired/);
assert.match(get('conflict')[5], /could not be matched/);
assert.match(get('lookup')[5], /could not verify/i);
assert.match(get('drift')[5], /reservation/);
assert.match(get('blocked')[5], /reservation/);
assert.equal(get('claimed')[3], 'Processing');
assert.equal(get('dupe')[3], 'Ready');
assert.equal(get('already')[4], 'https://example.org/link');
assert.equal(count(), fileCount + 3);
// A new spreadsheet may only contain column names. No rows should be claimed.
const eventCount = s.events.length;
s.rows = [rows[0]];
save(s);
const empty = execute();
assert.equal(empty.selected, 0);
assert.deepEqual(empty.rows, []);
assert.equal(read().events.length, eventCount);
console.log('Header-only sheet passed without writes.');
console.log('PASS all n8n workflow tests');
