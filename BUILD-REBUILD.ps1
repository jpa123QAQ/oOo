param([string]$ElectronRuntime = '')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
& "$PSScriptRoot/PREPARE-MEDIA.ps1"
node scripts/verify-media.cjs
if ($LASTEXITCODE -ne 0) { throw 'Media runtime verification failed' }
pnpm exec tsc --noEmit -p tsconfig.json
if ($LASTEXITCODE -ne 0) { throw 'Renderer type check failed' }
pnpm exec tsc --noEmit -p tsconfig.node.json
if ($LASTEXITCODE -ne 0) { throw 'Main process type check failed' }
pnpm run check:rebuild
if ($LASTEXITCODE -ne 0) { throw 'Component tests failed' }
pnpm exec vite build
if ($LASTEXITCODE -ne 0) { throw 'Vite build failed' }
$buildArguments = @('exec', 'electron-builder', '--publish', 'never', '--dir', '--win', '--x64', '--config.electronVersion=44.0.0', '--config.npmRebuild=false')
if ($ElectronRuntime) {
  $resolvedRuntime = (Resolve-Path -LiteralPath $ElectronRuntime).Path
  if (-not (Test-Path -LiteralPath (Join-Path $resolvedRuntime 'electron.exe'))) { throw 'Electron runtime must contain electron.exe' }
  $buildArguments += "--config.electronDist=$resolvedRuntime"
}
pnpm @buildArguments
if ($LASTEXITCODE -ne 0) { throw 'Desktop packaging failed' }
node scripts/harden-rebuild-runtime.cjs ../weflow-packaged/win-unpacked/oOo.exe
if ($LASTEXITCODE -ne 0) { throw 'Runtime hardening failed' }
