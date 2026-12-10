import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('../', import.meta.url))
const version = JSON.parse(readFileSync(root + 'package.json', 'utf8')).version
let commit = process.env.ERP_BUILD_COMMIT || process.env.RENDER_GIT_COMMIT || ''
if (!commit) try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore','pipe','ignore'] }).trim() } catch {}
const buildDate = new Date(process.env.ERP_BUILD_DATE || Date.now()).toISOString()
const metadata = { name: 'Endurance Route Planner', version, buildDate, commit: /^[a-f0-9]{7,64}$/i.test(commit) ? commit : null }
for (const target of ['web','api']) {
 if (process.argv[2] && process.argv[2] !== target) continue
 writeFileSync(root + `apps/${target}/src/buildMetadata.ts`, `// Generated at build time.\nexport const buildMetadata = ${JSON.stringify(metadata)}\n`)
}
