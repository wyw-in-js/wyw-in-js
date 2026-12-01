module.exports = {
  extends: ['@wyw-in-js/eslint-config/library'],
  ignorePatterns: ['next-env.d.ts'],
  overrides: [
    {
      files: ['theme.config.js'],
      parser: '@babel/eslint-parser',
      parserOptions: {
        babelOptions: {
          presets: ['@babel/preset-react'],
        },
      },
    },
  ],
};
