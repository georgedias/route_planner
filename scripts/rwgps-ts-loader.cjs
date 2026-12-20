const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const ts = createRequire(path.join(__dirname, '../apps/web/package.json'))('typescript')
exports.loadTs = function (filename) {
  const previous = require.extensions['.ts']
  require.extensions['.ts'] = (module, file) => {
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    module._compile(js, file)
  }
  try { return require(filename) } finally {
    if (previous) require.extensions['.ts'] = previous
    else delete require.extensions['.ts']
  }
}
