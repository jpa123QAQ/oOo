param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
& $Python -m PyInstaller --noconfirm --clean --onefile --console --name alpha-keyscan --distpath .keyscan-dist --workpath .keyscan-build --specpath .keyscan-build resources/keyscan/windows_keyscan.py
if ($LASTEXITCODE -ne 0) { throw 'Read-only key helper build failed' }
Copy-Item -LiteralPath .keyscan-dist/alpha-keyscan.exe -Destination resources/keyscan/alpha-keyscan.exe -Force
$componentManifest = Get-Content -LiteralPath resources/rebuild-components.json -Raw | ConvertFrom-Json
$componentManifest.files.'keyscan/alpha-keyscan.exe' = (Get-FileHash -LiteralPath resources/keyscan/alpha-keyscan.exe -Algorithm SHA256).Hash.ToLowerInvariant()
$componentManifest.readonly_key_source.sha256 = (Get-FileHash -LiteralPath resources/keyscan/windows_keyscan.py -Algorithm SHA256).Hash.ToLowerInvariant()
$componentManifest | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath resources/rebuild-components.json -Encoding utf8
