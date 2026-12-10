// The SDK UMD bundle expects the browser's `self` global even for its pure validator.
global.self = globalThis;
const { parseManifest } = require('@remnote/plugin-sdk');
const result = parseManifest(require('../public/manifest.json'));
if (!result.success) { console.error(result); process.exit(1); }
console.log('SDK manifest validation passed');
