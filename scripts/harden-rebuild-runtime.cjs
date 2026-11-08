const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const builderRequire = createRequire(require.resolve('electron-builder'))
const fusesRequire = createRequire(builderRequire.resolve('app-builder-lib'))
const { getCurrentFuseWire, flipFuses, FuseVersion, FuseV1Options } = fusesRequire('@electron/fuses')
async function main() {
  const executable = path.resolve(process.argv[2])
  if (fs.statSync(executable).nlink !== 1) throw new Error('Runtime must be a separate copy')
  const before = await getCurrentFuseWire(executable)
  // Upstream background workers use child_process.fork with Electron's Node mode.
  await flipFuses(executable, { version: FuseVersion.V1, [FuseV1Options.RunAsNode]: true, [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, [FuseV1Options.EnableNodeCliInspectArguments]: false })
  const after = await getCurrentFuseWire(executable)
  console.log(JSON.stringify({ before, after }))
}
main().catch(error => { console.error(String(error)); process.exitCode = 1 })
