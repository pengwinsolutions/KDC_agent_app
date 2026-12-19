module.exports = {
  presets: [
    ['module:@react-native/babel-preset', { jsxImportSource: 'nativewind' }],
    'nativewind/babel',
  ],
  plugins: [
    '@babel/plugin-transform-export-namespace-from',
    // KDC_API_URL=… at build time points a build at another https server (e.g. staging). Only this variable is inlined; nothing else from the shell.
    ['transform-inline-environment-variables', { include: ['KDC_API_URL'] }],
  ],
};
