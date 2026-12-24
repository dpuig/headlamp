import { mkdirSync, readFileSync, copyFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => JSON.parse(readFileSync(join(root, path), 'utf8'));
const write = (path, value) =>
  writeFileSync(join(root, path), JSON.stringify(value, null, 2) + '\n');

const product = read('distribution/product.json');
const tag = 'keelglass-v' + product.version;
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== tag) {
  throw new Error('Expected tag ' + tag);
}

switch (process.argv[2]) {
  case 'manifest': {
    const manifest = read('app/app-build-manifest.json');
    mkdirSync(join(root, 'app/build'), { recursive: true });
    write('app/build/keelglass.json', {
      ...manifest,
      plugins: manifest.plugins.map(plugin => ({
        packageName:
          plugin.name === 'plugin-catalog' ? '@headlamp-k8s/plugin-catalog' : plugin.name,
        ...plugin,
      })),
      product,
      platforms: {
        ...manifest.platforms,
        mac: { ...manifest.platforms?.mac, appId: product.appId },
      },
      checkForUpdates: false,
    });
    break;
  }
  case 'plugin': {
    const pkg = read('plugins/magnesium/package.json');
    const destination = join(root, '.plugins/magnesium');
    mkdirSync(destination, { recursive: true });
    copyFileSync(join(root, 'plugins/magnesium/dist/main.js'), join(destination, 'main.js'));
    write('.plugins/magnesium/package.json', {
      ...pkg,
      headlamp: { ...pkg.headlamp, enabledByDefault: true },
    });
    break;
  }
  default:
    throw new Error('Expected manifest or plugin');
}
