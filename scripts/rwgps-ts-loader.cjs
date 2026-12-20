const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const Module = require('node:module')
const ts = createRequire(path.join(__dirname, '../apps/web/package.json'))('typescript')
exports.loadTs = function (filename) {
  const previous = require.extensions['.ts']
  const resolve = Module._resolveFilename
  // Match the production TypeScript workspace alias for CommonJS test imports.
  Module._resolveFilename = function (request, ...args) {
    return resolve.call(this, request === '@endurance-route-planner/shared' ? path.resolve(__dirname, '../packages/shared/src/index.ts') : request, ...args)
  }
  require.extensions['.ts'] = (module, file) => {
    const js = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText
    module._compile(js, file)
  }
  try { return require(filename) } finally {
    Module._resolveFilename = resolve
    if (previous) require.extensions['.ts'] = previous
    else delete require.extensions['.ts']
  }
}
