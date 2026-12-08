#!/usr/bin/env node
/**
 * Reports whether the installed @react-navigation/core supports the
 * `UNSTABLE_router` navigator prop, and where a backport has to be written.
 * It reads only; it never edits anything.
 *
 *   node inspect-core.js [projectDir] [--json] [--verify]
 *
 * status:
 *   native     the package ships the prop itself          → no patch
 *   patched    the backport is present in every build     → nothing to do
 *   partial    the backport is present in some builds     → finish the rest
 *   unpatched  no support                                 → write the backport
 *   unknown    the navigator code was not found           → nothing was checked
 *
 * --verify exits 1 unless the status is `native` or `patched`.
 * `unknown` always exits 2, like a missing install: it is not a result.
 *
 * Nothing here depends on a version number or on exact source text: support
 * is detected by looking for the prop in the installed code, and the builds
 * are found by walking the package.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const projectDir = path.resolve(args.find(a => !a.startsWith('--')) || process.cwd());

const PROP = 'UNSTABLE_router';
const CONTEXT = 'RouterOverrideContext';
const WANTED = new Set(['createNavigatorFactory', 'useNavigationBuilder', 'types', CONTEXT]);

/**
 * Walks up from the project like Node does. `require.resolve` is not used:
 * versions with an "exports" map do not always expose ./package.json.
 */
function findCore(from) {
  for (let dir = from; ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', '@react-navigation', 'core');
    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return fs.realpathSync(candidate);
    }
    if (dir === path.dirname(dir)) {
      return undefined;
    }
  }
}
const root = findCore(projectDir);
if (!root) {
  console.error(
    `inspect-core: @react-navigation/core is not installed for ${projectDir}. Run the package manager's install first.`
  );
  process.exit(2);
}
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

/* ------------------------------ find the files ----------------------------- */

const stem = file => path.basename(file).replace(/(\.d)?\.(tsx?|jsx?|mjs|cjs)$/, '');
const isDeclaration = file => /\.d\.(ts|mts|cts)$/.test(file);

/** dir (relative) → { stem → relative file } */
const dirs = new Map();
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (!entry.name.endsWith('.map') && WANTED.has(stem(entry.name))) {
      const rel = path.relative(root, full);
      const key = path.dirname(rel);
      if (!dirs.has(key)) dirs.set(key, {});
      dirs.get(key)[stem(entry.name)] = rel;
    }
  }
})(root);

/* --------------------- which tool reads which directory -------------------- */

const READERS = {
  'react-native': 'Metro (React Native)',
  source: 'tools that read the "source" field',
  main: 'Jest, Node (CommonJS)',
  module: 'web bundlers (ES modules)',
  types: 'TypeScript',
  typings: 'TypeScript',
};
const readBy = new Map();
const note = (file, reader) => {
  if (typeof file !== 'string') return;
  const key = path.dirname(path.normalize(file));
  if (!readBy.has(key)) readBy.set(key, new Set());
  readBy.get(key).add(reader);
};
for (const [field, reader] of Object.entries(READERS)) note(pkg[field], reader);
(function exportsOf(value, condition) {
  if (typeof value === 'string') note(value, `"exports" (${condition || 'default'})`);
  else if (value && typeof value === 'object') {
    for (const [key, inner] of Object.entries(value)) exportsOf(inner, key);
  }
})(pkg.exports, '');

/* ---------------------------------- checks --------------------------------- */

const text = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const count = (haystack, needle) => haystack.split(needle).length - 1;

const builds = [...dirs.entries()]
  .map(([dir, files]) => {
    const builder = files.useNavigationBuilder;
    const factory = files.createNavigatorFactory;
    const declarations = [builder, factory, files.types].some(f => f && isDeclaration(f));
    const build = {
      dir,
      kind: declarations ? 'types' : 'code',
      readBy: [...(readBy.get(dir) || [])],
      files,
      todo: [],
    };
    if (build.kind === 'code' && builder && factory) {
      const b = text(builder);
      const f = text(factory);
      build.nativeProp = b.includes(PROP) && !files[CONTEXT];
      if (!build.nativeProp) {
        if (!files[CONTEXT]) build.todo.push(`add ${CONTEXT} next to ${path.basename(builder)}`);
        if (!(f.includes(PROP) && f.includes(CONTEXT)))
          build.todo.push(`${factory}: wrap Navigator, pass ${PROP} through the context`);
        // import + useContext + Provider reset
        if (!(count(b, CONTEXT) >= 3 && b.includes('.Provider')))
          build.todo.push(`${builder}: apply the override to the router, reset the context for the screens`);
      }
    }
    // The prop's type lives in the types file; a .tsx source dir has both roles.
    if (files.types && (build.kind === 'types' || /\.tsx?$/.test(files.types))) {
      const hasType = text(files.types).includes(PROP);
      build.typed = hasType;
      if (!hasType && !build.nativeProp) build.todo.push(`${files.types}: add ${PROP} to DefaultNavigatorOptions`);
    }
    return build;
  })
  .filter(b => b.files.useNavigationBuilder || b.files.createNavigatorFactory || b.typed !== undefined)
  .sort((a, b) => a.dir.localeCompare(b.dir));

const code = builds.filter(b => b.kind === 'code' && b.files.useNavigationBuilder);
let status;
// No code build found: the layout is not one this script knows. Without this,
// the empty list below would read as "nothing left to do".
if (code.length === 0) status = 'unknown';
else if (code.every(b => b.nativeProp)) status = 'native';
else if (builds.every(b => b.todo.length === 0)) status = 'patched';
else if (builds.some(b => b.files[CONTEXT]) || builds.some(b => b.typed && !b.nativeProp)) status = 'partial';
else status = 'unpatched';

/* ---------------------------------- output --------------------------------- */

const report = { version: pkg.version, root, status, builds };

if (flags.has('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const HEADLINE = {
    native: `already supports ${PROP}. Do not patch: use the prop as it is.`,
    patched: `the ${PROP} backport is present in every build.`,
    partial: `the ${PROP} backport is incomplete: finish the builds listed below.`,
    unpatched: `has no ${PROP}. The backport has to be written in the builds below.`,
    unknown: `could not be inspected: no useNavigationBuilder was found in the package, so nothing was checked. Find the navigator code by hand before deciding.`,
  };
  console.log(`@react-navigation/core ${pkg.version}: ${HEADLINE[status]}`);
  console.log(`  ${root}`);
  if (status !== 'native') {
    for (const build of builds) {
      const readers = build.readBy.length ? build.readBy.join(', ') : 'not referenced by package.json';
      console.log(`\n  ${build.dir}/  [${build.kind}]  read by: ${readers}`);
      for (const [name, file] of Object.entries(build.files)) console.log(`    ${name}: ${file}`);
      for (const item of build.todo) console.log(`    TODO ${item}`);
      if (build.todo.length === 0) console.log('    ok');
    }
  }
}

if (status === 'unknown') {
  process.exit(2);
}
if (flags.has('--verify') && status !== 'native' && status !== 'patched') {
  process.exit(1);
}
