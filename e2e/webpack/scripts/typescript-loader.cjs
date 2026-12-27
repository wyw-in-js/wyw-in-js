const ts = require('typescript');

// Compiles one file without the types of the others, as ts-loader does with
// `transpileOnly`, and as Babel, SWC and esbuild do.
module.exports = function typescriptLoader(source) {
  return ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ESNext,
    },
    fileName: this.resourcePath,
  }).outputText;
};
