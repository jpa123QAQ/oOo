param([string]$Python = 'python')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
& $Python -m PyInstaller --noconfirm --clean --onedir --console --collect-all winrt --name alpha-wechat-sender --distpath .sender-dist --workpath .sender-build --specpath .sender-build resources/wechat-sender/windows_sender.py
if ($LASTEXITCODE -ne 0) { throw 'WeChat sender helper build failed' }
$bundle = Join-Path $PSScriptRoot '.sender-dist/alpha-wechat-sender'
$senderDir = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'resources/wechat-sender')).Path
$runtime = Join-Path $senderDir '_internal'
if (Test-Path -LiteralPath $runtime) {
    $existingRuntime = Get-Item -LiteralPath $runtime
    if ($existingRuntime.FullName -ne $runtime -or ($existingRuntime.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Unexpected sender runtime path'
    }
    Remove-Item -LiteralPath $runtime -Recurse -Force
}
Copy-Item -LiteralPath (Join-Path $bundle '_internal') -Destination $runtime -Recurse
$executable = Join-Path $senderDir 'alpha-wechat-sender.exe'
Copy-Item -LiteralPath (Join-Path $bundle 'alpha-wechat-sender.exe') -Destination $executable -Force
$senderManifest = Get-Content -LiteralPath resources/rebuild-components.json -Raw | ConvertFrom-Json
$senderManifest.files | Add-Member -NotePropertyName 'wechat-sender/alpha-wechat-sender.exe' -NotePropertyValue (Get-FileHash -LiteralPath $executable -Algorithm SHA256).Hash.ToLowerInvariant() -Force
$oldDependencies = @($senderManifest.files.PSObject.Properties.Name | Where-Object { $_.StartsWith('wechat-sender/_internal/') })
foreach ($oldPath in $oldDependencies) { $senderManifest.files.PSObject.Properties.Remove($oldPath) }
$dependencies = @(
    Get-ChildItem -LiteralPath $runtime -File -Recurse | Sort-Object FullName | ForEach-Object {
        $relative = 'wechat-sender/' + [IO.Path]::GetRelativePath($senderDir, $_.FullName).Replace('\', '/')
        $senderManifest.files | Add-Member -NotePropertyName $relative -NotePropertyValue (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -Force
        $relative
    }
)
$senderManifest.components | Add-Member -NotePropertyName 'sender' -NotePropertyValue @{path='wechat-sender/alpha-wechat-sender.exe';dependencies=$dependencies} -Force
$senderManifest | Add-Member -NotePropertyName sender_source -NotePropertyValue @{path='wechat-sender/windows_sender.py';sha256=(Get-FileHash resources/wechat-sender/windows_sender.py -Algorithm SHA256).Hash.ToLowerInvariant();revision='verified-qt-46';attachments_sha256=(Get-FileHash resources/wechat-sender/attachments.py -Algorithm SHA256).Hash.ToLowerInvariant();clipboard_sha256=(Get-FileHash resources/wechat-sender/file_clipboard.py -Algorithm SHA256).Hash.ToLowerInvariant();visual_sha256=(Get-FileHash resources/wechat-sender/visual_composer.py -Algorithm SHA256).Hash.ToLowerInvariant();scope='Use UIA or a verified local Weixin canvas, confirm the draft and a new outgoing bubble.'} -Force
$senderManifest | ConvertTo-Json -Depth 15 | Set-Content -LiteralPath resources/rebuild-components.json -Encoding utf8


