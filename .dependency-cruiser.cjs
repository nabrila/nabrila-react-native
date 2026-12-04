/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment:
        'No import cycles in src/ that run: a cycle made only of `import type` is erased by the compiler.',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'engine-is-pure',
      severity: 'error',
      comment: 'src/engine (the site engine) is plain TypeScript: it imports only itself.',
      from: { path: '^src/engine/' },
      to: { pathNot: '^src/engine/' },
    },
    {
      name: 'core-is-framework-free',
      severity: 'error',
      comment:
        'src/core (@nabrila/core) runs in any JavaScript SDK: no React, no React Native, nothing of this package outside core and engine. The platform enters through ports.',
      from: { path: '^src/core/' },
      to: { pathNot: '^src/(core|engine)/' },
    },
    {
      name: 'generated-is-data',
      severity: 'error',
      comment: 'src/generated holds tokens and strings: it imports nothing.',
      from: { path: '^src/generated/' },
      to: {},
    },
    {
      name: 'no-ui-below-the-flow',
      severity: 'error',
      comment:
        'Hooks and the runtime record and deliver; the screens (src/flow) sit on top of them.',
      from: { path: '^src/(hooks|core|engine)/' },
      to: { path: '^src/flow/' },
    },
    {
      name: 'no-test-code-in-the-package',
      severity: 'error',
      comment: 'What ships never imports tests, mocks or the example app.',
      from: { path: '^src/', pathNot: '^src/(__tests__|__mocks__)/' },
      to: { path: '^(src/(__tests__|__mocks__)/|example/)' },
    },
    {
      name: 'no-unlisted-packages',
      severity: 'error',
      comment: 'What ships imports only its peer dependencies (react, react-native).',
      from: { path: '^src/', pathNot: '^src/(__tests__|__mocks__)/' },
      to: { dependencyTypesNot: ['local', 'npm-peer', 'type-only'] },
    },
  ],
  options: {
    doNotFollow: { path: ['node_modules'] },
    tsPreCompilationDeps: true,
    preserveSymlinks: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      extensions: ['.ts', '.tsx', '.js', '.json'],
      exportsFields: ['exports'],
      conditionNames: ['nabrila-react-native-source', 'react-native', 'import', 'default'],
    },
  },
};
