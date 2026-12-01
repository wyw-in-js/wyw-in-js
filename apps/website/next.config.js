const withNextra = require('nextra')({
  theme: 'nextra-theme-docs',
  themeConfig: './theme.config.js',
});

module.exports = withNextra({
  output: 'export',
  distDir: 'dist',
  images: {
    unoptimized: true,
  },
});
