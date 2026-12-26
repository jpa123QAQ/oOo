# Build the Windows x64 read-only SMTC helper without installing an SDK.
$ErrorActionPreference = 'Stop'
$fw = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$md = Join-Path $env:WINDIR 'System32\WinMetadata'
$out = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\resources\island'))
New-Item -ItemType Directory -Path $out -Force | Out-Null
& "$fw\csc.exe" /nologo /optimize+ /platform:x64 /target:exe /codepage:65001   `
  "/reference:$fw\System.Runtime.InteropServices.WindowsRuntime.dll" "/reference:$fw\System.Runtime.WindowsRuntime.dll" `
  "/reference:$fw\System.Runtime.dll" "/reference:$fw\System.Collections.dll" `
  "/reference:$md\Windows.Foundation.winmd" "/reference:$md\Windows.Media.winmd" "/reference:$md\Windows.Storage.winmd" `
  /reference:System.Web.Extensions.dll /reference:System.Drawing.dll "/out:$out\oOo.Media.exe" "$PSScriptRoot\MediaBridge.cs"
if ($LASTEXITCODE -ne 0) { throw 'Media bridge compilation failed' }
& "$out\oOo.Media.exe" --check
if ($LASTEXITCODE -ne 0) { throw 'SMTC unavailable' }