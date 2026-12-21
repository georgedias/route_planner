import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
const target = process.argv[2]
if (!['web','api'].includes(target)) throw Error('Invalid workspace')
const metadata = new URL(`../apps/${target}/src/buildMetadata.ts`, import.meta.url)
const original = readFileSync(metadata)
const require = createRequire(new URL(`../apps/${target}/package.json`, import.meta.url))
function run(args) {
 const result = spawnSync(process.execPath,args,{stdio:'inherit'})
 if (result.error) throw result.error
 if (result.status !== 0) throw Error(`Build command failed (${result.status})`)
}
try {
 run([fileURLToPath(new URL('./generate-build-metadata.mjs',import.meta.url)),target])
 if (target === 'web') { run([require.resolve('vue-tsc/bin/vue-tsc.js'),'-b']); run([require.resolve('vite/package.json').replace(/package\.json$/,'bin/vite.js'),'build']) }
 else {
  run([require.resolve('@nestjs/cli/bin/nest.js'),'build'])
  // Shared TypeScript contracts make the API emit relative to the monorepo root.
  // Keep the existing production/Docker entry point stable and fail if emit is missing.
  const entry = new URL('../apps/api/dist/apps/api/src/main.js', import.meta.url)
  readFileSync(entry)
  writeFileSync(new URL('../apps/api/dist/main.js', import.meta.url),
   "'use strict'\nrequire('./apps/api/src/main.js')\n")
 }
} finally { writeFileSync(metadata,original) }
