# Rail Rush launcher: serves the game on http://localhost and opens it in your browser.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root
Write-Host ""
Write-Host "  RAIL RUSH  -  AJ vs. the Peasant" -ForegroundColor Yellow
Write-Host "  ---------------------------------"

$animDst = Join-Path $Root 'animations'
if (Test-Path (Join-Path $Root 'assets\map\Subway_Railway_Environment.glb')) { Write-Host "  Map: OK" -ForegroundColor Green }
if (Test-Path (Join-Path $animDst 'clips.json')) { Write-Host "  Animations: OK" -ForegroundColor Green }
$musicDir0 = Join-Path $Root 'music'; if (-not (Test-Path $musicDir0)) { New-Item -ItemType Directory $musicDir0 | Out-Null }
$musicCount = @(Get-ChildItem $musicDir0 -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -match '^\.(mp3|ogg|m4a|wav|aac|flac)$' }).Count
Write-Host "  Your music tracks: $musicCount" -ForegroundColor Green

# ---- 3. tiny web server ---------------------------------------------------
$mime = @{ '.html'='text/html; charset=utf-8'; '.js'='text/javascript; charset=utf-8'; '.json'='application/json'; '.css'='text/css';
  '.glb'='model/gltf-binary'; '.gltf'='model/gltf+json'; '.fbx'='application/octet-stream'; '.bin'='application/octet-stream';
  '.png'='image/png'; '.jpg'='image/jpeg'; '.jpeg'='image/jpeg'; '.ogg'='audio/ogg'; '.mp3'='audio/mpeg'; '.wav'='audio/wav'; '.m4a'='audio/mp4'; '.aac'='audio/aac'; '.flac'='audio/flac'; '.ico'='image/x-icon'; '.wasm'='application/wasm' }
$listener = $null
foreach ($port in 8737..8760) {
  try { $l = New-Object System.Net.HttpListener; $l.Prefixes.Add("http://localhost:$port/"); $l.Start(); $listener = $l; break } catch { }
}
if (-not $listener) { Write-Host "  Could not open a local port." -ForegroundColor Red; Read-Host "Press Enter to exit"; exit 1 }
$url = $listener.Prefixes | Select-Object -First 1
Write-Host ""
Write-Host "  Game running at $url" -ForegroundColor Cyan
Write-Host "  Keep this window open while you play. Close it to stop the game."
Start-Process $url

$rootFull = (Resolve-Path $Root).Path
while ($listener.IsListening) {
  try { $ctx = $listener.GetContext() } catch { break }
  $req = $ctx.Request; $res = $ctx.Response
  try {
    $path = [Uri]::UnescapeDataString($req.Url.AbsolutePath)
    if ($path -eq '/api/animations') {
      $files = @(Get-ChildItem $animDst -Filter *.fbx -File | ForEach-Object { $_.Name })
      $body = [Text.Encoding]::UTF8.GetBytes((@{ files = $files } | ConvertTo-Json -Compress))
      $res.ContentType = 'application/json'; $res.ContentLength64 = $body.Length; $res.OutputStream.Write($body, 0, $body.Length)
    } elseif ($path -eq '/api/music') {
      $musicDir = Join-Path $rootFull 'music'
      $files = @(Get-ChildItem $musicDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -match '^\.(mp3|ogg|m4a|wav|aac|flac)$' } | Sort-Object Name | ForEach-Object { $_.Name })
      $body = [Text.Encoding]::UTF8.GetBytes((@{ files = $files } | ConvertTo-Json -Compress))
      $res.ContentType = 'application/json'; $res.ContentLength64 = $body.Length; $res.OutputStream.Write($body, 0, $body.Length)
    } else {
      if ($path -eq '/') { $path = '/index.html' }
      $file = [IO.Path]::GetFullPath((Join-Path $rootFull $path.TrimStart('/')))
      if ($file.StartsWith($rootFull) -and (Test-Path $file -PathType Leaf)) {
        $ext = [IO.Path]::GetExtension($file).ToLower()
        $res.ContentType = $(if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' })
        $res.Headers.Add('Cache-Control', 'no-cache')
        $fs = [IO.File]::OpenRead($file); $res.ContentLength64 = $fs.Length
        try { $fs.CopyTo($res.OutputStream, 1048576) } finally { $fs.Close() }
      } else { $res.StatusCode = 404 }
    }
  } catch { try { $res.StatusCode = 500 } catch { } }
  finally { try { $res.OutputStream.Close() } catch { } }
}
