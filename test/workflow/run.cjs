const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '../..');
const pkg = require('../../package.json');
const deps = path.resolve(process.env.TASKAGI_TEST_DEPS || path.join(__dirname, 'node_modules'));
if (!fs.existsSync(path.join(deps, 'nock/package.json')))
	throw Error('Install test dependencies as described in examples/README.md.');
const qa = fs.mkdtempSync(path.join(os.tmpdir(), 'taskagi-workflow-'));
try {
	for (const source of ['check.cjs', 'fake.cjs'])
		fs.copyFileSync(path.join(__dirname, source), path.join(qa, source));
	for (const source of ['approved-scripts.json', 'scripts.csv'])
		fs.copyFileSync(path.join(root, 'examples', source), path.join(qa, source));
	const nodes = path.join(qa, 'nodes');
	const local = path.join(nodes, 'node_modules', pkg.name);
	fs.mkdirSync(local, { recursive: true });
	fs.writeFileSync(
		path.join(nodes, 'package.json'),
		JSON.stringify({
			name: 'n8n-local-nodes',
			private: true,
			dependencies: { [pkg.name]: pkg.version },
		}),
	);
	fs.copyFileSync(path.join(root, 'package.json'), path.join(local, 'package.json'));
	fs.cpSync(path.join(root, 'dist'), path.join(local, 'dist'), { recursive: true });
	const result = spawnSync(
		'docker',
		[
			'run',
			'--rm',
			'--network',
			'none',
			'--entrypoint',
			'node',
			'--mount',
			'type=bind,source=' + qa + ',target=/qa,readonly',
			'--mount',
			'type=bind,source=' + deps + ',target=/test-deps,readonly',
			'--mount',
			'type=bind,source=' + nodes + ',target=/home/node/.n8n/nodes,readonly',
			'-e',
			'NODE_PATH=/test-deps:/usr/local/lib/node_modules/n8n/node_modules',
			'-e',
			'N8N_DIAGNOSTICS_ENABLED=false',
			'-e',
			'N8N_VERSION_NOTIFICATIONS_ENABLED=false',
			'-e',
			'N8N_PERSONALIZATION_ENABLED=false',
			'-e',
			'N8N_RUNNERS_TASK_BROKER_PORT=5699',
			'n8nio/n8n:2.50.17',
			'/qa/check.cjs',
		],
		{ stdio: 'inherit' },
	);
	if (result.error) throw result.error;
	process.exitCode = result.status ?? 1;
} finally {
	fs.rmSync(qa, { recursive: true, force: true });
}
