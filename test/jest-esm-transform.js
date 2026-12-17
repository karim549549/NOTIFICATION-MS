const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const ts = require('typescript');

const toCommonJsSource = (source) =>
  source
    .replace(/^const require = createRequire\(import\.meta\.url\);$/gm, '')
    .replace(/\bvar require=\w+\(\w+\)/g, '')
    .replace(/import\.meta\.dirname/g, '__dirname')
    .replace(/import\.meta\.filename/g, '__filename')
    .replace(
      /import\.meta\.url/g,
      "require('node:url').pathToFileURL(__filename).href",
    );

module.exports = {
  getCacheKey: (source, filename) =>
    createHash('sha256')
      .update(readFileSync(__filename))
      .update(filename)
      .update(source)
      .digest('hex'),

  process(source, filename) {
    const { outputText } = ts.transpileModule(toCommonJsSource(source), {
      fileName: filename,
      compilerOptions: {
        allowJs: true,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    });
    return { code: outputText };
  },
};
