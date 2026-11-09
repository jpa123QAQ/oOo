param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
& $Python -m PyInstaller --noconfirm --clean --onefile --console --name alpha-wechat-sender --distpath .sender-dist --workpath .sender-build --specpath .sender-build resources/wechat-sender/windows_sender.py
if ($LASTEXITCODE -ne 0) { throw 'WeChat sender helper build failed' }
Copy-Item -LiteralPath .sender-dist/alpha-wechat-sender.exe -Destination resources/wechat-sender/alpha-wechat-sender.exe -Force
$senderManifest = Get-Content -LiteralPath resources/rebuild-components.json -Raw | ConvertFrom-Json
$senderManifest.files | Add-Member -NotePropertyName 'wechat-sender/alpha-wechat-sender.exe' -NotePropertyValue (Get-FileHash resources/wechat-sender/alpha-wechat-sender.exe -Algorithm SHA256).Hash.ToLowerInvariant() -Force
$senderManifest.components | Add-Member -NotePropertyName 'sender' -NotePropertyValue @{path='wechat-sender/alpha-wechat-sender.exe';dependencies=@()} -Force
$senderManifest | Add-Member -NotePropertyName sender_source -NotePropertyValue @{path='wechat-sender/windows_sender.py';sha256=(Get-FileHash resources/wechat-sender/windows_sender.py -Algorithm SHA256).Hash.ToLowerInvariant();accessibility_sha256=(Get-FileHash resources/wechat-sender/qt_accessibility.py -Algorithm SHA256).Hash.ToLowerInvariant();revision='qt-submit-context-22';scope='Candidate: scoped Qt internal input/shortcut focus notifications without SetFocus, SetForegroundWindow or global input. One directed Return pair, exact text readback, stable empty-input receipt, bounded cleanup and no retries. Local Qt fixture validation passed; live WeChat 4.1.15.56 acceptance is pending. This is not a verified live background-send claim.'} -Force
$senderManifest | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath resources/rebuild-components.json -Encoding utf8


