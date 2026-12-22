const assert = require('node:assert/strict');
const fs = require('node:fs');
const manifest = require('../package.json');
const report = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const archives = Object.values(report);
assert.equal(archives.length, 1);
const [archive] = archives;
const metadata = require('../dist/nodes/TaskAgi/TaskAgi.node.json');

assert.equal(archive.name, manifest.name);
assert.equal(archive.version, manifest.version);
assert.equal(metadata.node, manifest.name + '.taskAgi');
assert.deepEqual(archive.files.map(file => file.path).sort(), [
  'LICENSE',
  'README.md',
  'package.json',
  ...manifest.n8n.credentials,
  ...manifest.n8n.nodes,
  'dist/nodes/TaskAgi/TaskAgi.node.json',
  'dist/nodes/TaskAgi/speech.js',
  'dist/nodes/TaskAgi/taskagi.dark.svg',
  'dist/nodes/TaskAgi/taskagi.svg',
].sort());
console.log('Verified', archive.filename, archive.files.length, 'files');
