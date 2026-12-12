$ErrorActionPreference = 'Stop'
$mediaRoot = Join-Path $PSScriptRoot 'node_modules/ffmpeg-static'
$mediaBinary = Join-Path $mediaRoot 'ffmpeg.exe'
$expectedMediaHash = '3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec'
if (!(Test-Path -LiteralPath $mediaBinary) -or (Get-FileHash -LiteralPath $mediaBinary -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedMediaHash) {
    $downloadRoot = Join-Path $PSScriptRoot '.cache'
    New-Item -ItemType Directory -Path $downloadRoot -Force | Out-Null
    $mediaArchive = Join-Path $downloadRoot 'ffmpeg-9.0.2.zip'
    Invoke-WebRequest -Uri 'https://www.gyan.dev/ffmpeg/builds/packages/ffmpeg-9.0.2-essentials_build.zip' -OutFile $mediaArchive -TimeoutSec 120
    if ((Get-FileHash -LiteralPath $mediaArchive -Algorithm SHA256).Hash.ToLowerInvariant() -ne '60f467265b1e312373dbcd92200c2618a74850f98d3d078e94296bb3fa2047ba') { throw 'Media archive integrity mismatch' }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $mediaZip = [IO.Compression.ZipFile]::OpenRead($mediaArchive)
    try {
        $mediaEntry = @($mediaZip.Entries | Where-Object { $_.FullName.EndsWith('/bin/ffmpeg.exe') })
        if ($mediaEntry.Count -ne 1) { throw 'Unexpected media archive layout' }
        $inputStream = $mediaEntry[0].Open()
        $outputStream = [IO.File]::Create($mediaBinary)
        try { $inputStream.CopyTo($outputStream) } finally { $outputStream.Dispose(); $inputStream.Dispose() }
    } finally { $mediaZip.Dispose() }
}
if ((Get-FileHash -LiteralPath $mediaBinary -Algorithm SHA256).Hash.ToLowerInvariant() -ne $expectedMediaHash) { throw 'Media executable integrity mismatch' }
& $mediaBinary -version | Select-Object -First 1
if ($LASTEXITCODE -ne 0) { throw 'Bundled media converter cannot run' }
