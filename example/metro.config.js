const { existsSync } = require('fs');
const path = require('path');
const { getDefaultConfig } = require('@react-native/metro-config');
const { withMetroConfig } = require('react-native-monorepo-config');

const root = path.resolve(__dirname, '..');
// `src/core/*`, `src/engine/*` and `src/generated/*` are file links into the monorepo (packages/nabrila-core-js/src
// the site's src/lib/engine and packages/sdk-strings/dist). Metro follows a link to the real file, so it has to watch the real
// folders, and the core's `../engine/x` (a folder link inside nabrila-core-js, which Metro does not
// crawl) is sent to the real engine folder.
const repo = path.resolve(root, '..', '..');
const coreSrc = path.join(repo, 'packages', 'nabrila-core-js', 'src');
const engineDir = path.join(repo, 'src', 'lib', 'engine');
const stringsDir = path.join(repo, 'packages', 'sdk-strings', 'dist');

/**
 * Metro configuration
 * https://facebook.github.io/metro/docs/configuration
 *
 * @type {import('metro-config').MetroConfig}
 */
const config = withMetroConfig(getDefaultConfig(__dirname), {
  root,
  dirname: __dirname,
  conditions: ['nabrila-react-native-source'],
});

// The public mirror contains ordinary files, with no external folders to watch.
config.watchFolders.push(...[coreSrc, engineDir, stringsDir].filter(existsSync));
// The linked files live outside the example, but Babel's helpers (@babel/runtime) are the example's.
config.resolver.nodeModulesPaths = [
  ...(config.resolver.nodeModulesPaths ?? []),
  path.join(__dirname, 'node_modules'),
  path.join(root, 'node_modules'),
];

const resolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const engine = /^\.\.\/engine\/([\w-]+)(?:\.ts)?$/.exec(moduleName);
  if (engine && context.originModulePath.startsWith(coreSrc + path.sep)) {
    return { type: 'sourceFile', filePath: path.join(engineDir, `${engine[1]}.ts`) };
  }
  return (resolveRequest ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
