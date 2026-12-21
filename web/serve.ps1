<#
  serve.ps1 — 취준 노트를 내 컴퓨터에서 띄우는 작은 서버 (설치할 것 없음)

  사용법 (이 폴더에서 파워셸을 열고):
    powershell -ExecutionPolicy Bypass -File serve.ps1
    powershell -ExecutionPolicy Bypass -File serve.ps1 -Port 8788      # 포트 바꾸기
    powershell -ExecutionPolicy Bypass -File serve.ps1 -NoBrowser      # 브라우저 자동 실행 끄기
  끝내기: 이 창에서 Ctrl+C

  - 이 컴퓨터(localhost)에서만 열립니다. 다른 기기에서는 접속되지 않습니다.
  - 이 폴더 안의 파일만 내보냅니다 (.. 로 바깥 폴더를 읽을 수 없습니다).
  - index.html 을 더블클릭(file://)하면 브라우저가 자바스크립트 모듈을 막기 때문에 이 서버가 필요합니다.
#>
param(
  [int]$Port = 8787,
  [switch]$NoBrowser
)

$ErrorActionPreference = 'Stop'
$root = [System.IO.Path]::GetFullPath($PSScriptRoot).TrimEnd('\', '/')
$sep = [System.IO.Path]::DirectorySeparatorChar
$prefix = "http://localhost:$Port/"

# 사람인 연결은 로컬과 Vercel에서 같은 코드를 사용한다.
$node = Get-Command -Name node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($node -and [int](& $node.Source -p "process.versions.node.split('.')[0]") -ge 22) {
  & $node.Source (Join-Path $root 'serve.mjs') $Port | ForEach-Object {
    if ($_ -eq 'READY') {
      Write-Host "  취준 노트  $prefix  (Ctrl+C 종료)" -ForegroundColor Green
      if (-not $NoBrowser) { Start-Process $prefix }
    }
  }
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  return
}

$mime = @{
  '.html' = 'text/html; charset=utf-8';  '.htm'  = 'text/html; charset=utf-8'
  '.js'   = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css'  = 'text/css; charset=utf-8';   '.json' = 'application/json; charset=utf-8'
  '.txt'  = 'text/plain; charset=utf-8'; '.md'   = 'text/plain; charset=utf-8'
  '.svg'  = 'image/svg+xml'; '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'
  '.gif'  = 'image/gif'; '.webp' = 'image/webp'; '.ico' = 'image/x-icon'
  '.woff' = 'font/woff'; '.woff2' = 'font/woff2'; '.pdf' = 'application/pdf'; '.wasm' = 'application/wasm'
}

$csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' data: blob:; connect-src 'self' https://cdn.jsdelivr.net; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"

function Set-SecurityHeaders($res) {
  $res.Headers['X-Content-Type-Options'] = 'nosniff'
  $res.Headers['Referrer-Policy'] = 'no-referrer'
  $res.Headers['X-Frame-Options'] = 'DENY'
  $res.Headers['Permissions-Policy'] = 'camera=(), microphone=(), geolocation=()'
  $res.Headers['Content-Security-Policy'] = $csp
}

function Send-Text($res, [int]$code, [string]$text) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
  $res.StatusCode = $code
  $res.ContentType = 'text/plain; charset=utf-8'
  $res.ContentLength64 = $bytes.Length
  $res.OutputStream.Write($bytes, 0, $bytes.Length)
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add($prefix)
try {
  $listener.Start()
} catch {
  Write-Host "포트 $Port 을(를) 열 수 없습니다. 이미 쓰는 중이면 -Port 8788 처럼 다른 번호로 실행하세요." -ForegroundColor Red
  exit 1
}

Write-Host ""
Write-Host "  취준 노트가 열렸습니다:  $prefix" -ForegroundColor Green
Write-Host "  끝내려면 이 창에서 Ctrl+C"
Write-Host ""
if (-not $NoBrowser) { Start-Process $prefix }

try {
  while ($listener.IsListening) {
    # 요청을 기다리는 동안에도 Ctrl+C 가 먹도록 짧게 나눠 기다립니다
    $pending = $listener.GetContextAsync()
    while (-not $pending.AsyncWaitHandle.WaitOne(200)) { }
    $ctx = $pending.GetAwaiter().GetResult()
    $req = $ctx.Request
    $res = $ctx.Response
    try {
      Set-SecurityHeaders $res
      $hostHeader = $req.Headers['Host']
      if ($hostHeader -ne "localhost:$Port" -and $hostHeader -ne "127.0.0.1:$Port") {
        Send-Text $res 403 '허용되지 않은 Host 헤더입니다.'
        continue
      }
      if ($req.HttpMethod -ne 'GET' -and $req.HttpMethod -ne 'HEAD') {
        Send-Text $res 405 'GET 만 받습니다.'
        continue
      }
      $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)
      if ($path -eq '/' -or $path -eq '') { $path = '/index.html' }
      if ($path -notmatch '^/(index\.html|public-data\.js|robots\.txt|favicon\.ico|(src|styles|vendor|assets)/.+)$' `
          -or $path.Contains('\') -or ($path.Split('/') -contains '..')) {
        Send-Text $res 404 "없는 파일입니다: $path"
        continue
      }
      $rel = $path.TrimStart('/').Replace('/', $sep).Replace('\', $sep)
      $full = [System.IO.Path]::GetFullPath([System.IO.Path]::Combine($root, $rel))

      # 이 폴더 바깥은 절대 내보내지 않습니다
      if (-not $full.StartsWith($root + $sep, [System.StringComparison]::OrdinalIgnoreCase)) {
        Send-Text $res 403 '이 폴더 밖의 파일은 열 수 없습니다.'
        continue
      }
      if (-not [System.IO.File]::Exists($full)) {
        Send-Text $res 404 "없는 파일입니다: $path"
        continue
      }

      $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
      $type = $mime[$ext]
      if (-not $type) { $type = 'application/octet-stream' }
      $info = [System.IO.FileInfo]::new($full)
      $res.StatusCode = 200
      $res.ContentType = $type
      $res.Headers['Cache-Control'] = 'no-cache'
      $res.ContentLength64 = $info.Length
      if ($req.HttpMethod -eq 'GET') {
        $fs = [System.IO.File]::OpenRead($full)
        try { $fs.CopyTo($res.OutputStream) } finally { $fs.Dispose() }
      }
    } catch {
      # 브라우저가 중간에 끊은 경우 등 — 서버는 계속 돕니다
    } finally {
      try { $res.Close() } catch { }
    }
  }
} finally {
  $listener.Stop()
  $listener.Close()
}
