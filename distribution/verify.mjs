import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const read = path => JSON.parse(readFileSync(path, 'utf8'));
const product = read(new URL('./product.json', import.meta.url));
const [target, dir] = process.argv.slice(2);
assert.ok(dir && ['desktop', 'web'].includes(target), 'Expected desktop or web and resource path');
const desktop = target === 'desktop';
const pluginRoot = join(dir, desktop ? '.plugins' : 'static-plugins');
const expected = desktop
  ? ['app-catalog', 'magnesium', 'plugin-catalog', 'prometheus']
  : ['magnesium', 'prometheus'];
assert.deepEqual(readdirSync(pluginRoot).sort(), expected);
for (const file of ['headlamp-server', 'frontend/index.html', 'LICENSE', 'NOTICE']) {
  assert.ok(statSync(join(dir, file)).size > 0, file);
}
const plugins = join(pluginRoot, 'magnesium');
assert.equal(read(join(plugins, 'package.json')).headlamp.enabledByDefault, true);
assert.ok(
  readFileSync(join(plugins, 'main.js')).equals(readFileSync('plugins/magnesium/dist/main.js'))
);
if (desktop) {
  const manifest = read(join(dir, 'app-build-manifest.json'));
  assert.deepEqual(manifest.product, product);
  assert.equal(manifest.checkForUpdates, false);
  const pkg = read(join(dir, 'app/package.json'));
  assert.equal(pkg.author, product.companyName);
  assert.equal(pkg.homepage, 'https://github.com/dpuig/keelglass');
  assert.equal(pkg.name, product.name);
  assert.equal(pkg.version, product.version);
  assert.equal(pkg.productName, product.productName);
}
