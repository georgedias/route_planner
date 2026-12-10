import { spawnSync } from 'node:child_process'
const env = {...process.env, ERP_BUILD_DATE: new Date().toISOString()}
for (const workspace of ['web','api']) {
 const result = spawnSync(process.execPath, [process.env.npm_execpath, 'run','build','--workspace',`@endurance-route-planner/${workspace}`], {env,stdio:'inherit'})
 if (result.error) throw result.error
 if (result.status !== 0) process.exit(result.status || 1)
}
