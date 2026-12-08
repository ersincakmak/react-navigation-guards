const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, '../..');
const libSrc = path.join(repoRoot, 'src');
const shared = path.resolve(projectRoot, '../shared');
const appModules = path.join(projectRoot, 'node_modules');

// The library is consumed from source: nothing is built or installed for it.
const library = {
  'react-navigation-guards': path.join(libSrc, 'index.ts'),
  'react-navigation-guards/react': path.join(libSrc, 'react.ts'),
  'react-navigation-guards/react-native': path.join(libSrc, 'react-native', 'index.tsx'),
};

const config = getDefaultConfig(projectRoot);

// Watch the library source and the shared demo code (both live outside the app).
config.watchFolders = [libSrc, shared];

// Only resolve packages from this app's node_modules. The repo root node_modules
// is never searched, so there is exactly one copy of react / react-native.
config.resolver.nodeModulesPaths = [appModules];
config.resolver.disableHierarchicalLookup = true;

// Files outside the app (shared/, src/) must still get their packages from the app.
config.resolver.extraNodeModules = new Proxy(
  {},
  { get: (_target, name) => path.join(appModules, String(name)) }
);

const pinned = ['react', 'react-native', 'react/jsx-runtime', 'react/jsx-dev-runtime'];

// Only React Navigation 5 and 6 have this package; see the file for why it is wrapped.
const decodeUriComponent = path.join(shared, 'decodeUriComponent.js');

const defaultResolve = (context, moduleName, platform) =>
  context.resolveRequest(context, moduleName, platform);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (library[moduleName]) {
    return { type: 'sourceFile', filePath: library[moduleName] };
  }
  if (moduleName === 'decode-uri-component' && context.originModulePath !== decodeUriComponent) {
    return { type: 'sourceFile', filePath: decodeUriComponent };
  }
  // Pin react / react-native (and subpaths) to this app's node_modules.
  if (pinned.some((p) => moduleName === p || moduleName.startsWith(p + '/'))) {
    return defaultResolve(
      { ...context, originModulePath: path.join(projectRoot, 'App.tsx') },
      moduleName,
      platform
    );
  }
  return defaultResolve(context, moduleName, platform);
};

module.exports = config;
