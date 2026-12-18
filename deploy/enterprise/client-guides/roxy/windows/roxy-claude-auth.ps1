# Run locally in PowerShell, from the extracted roxy folder.
$ErrorActionPreference = 'Stop'
$nodes = @()
if (Test-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\cctun.mjs') -PathType Leaf) {
    $nodes += (Join-Path $PSScriptRoot '..\..\node.exe')
}
$nodes += @(
    "$env:LOCALAPPDATA\Programs\cctun\node.exe",
    "$env:LOCALAPPDATA\Programs\CC Tunnel\resources\cctun\node.exe",
    "$env:ProgramFiles\CC Tunnel\resources\cctun\node.exe"
)
$systemNode = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($systemNode) { $nodes += $systemNode.Source }
foreach ($runtime in $nodes) {
    if (-not (Test-Path -LiteralPath $runtime -PathType Leaf)) { continue }
    & $runtime -e 'process.exit(parseInt(process.versions.node) >= 24 ? 0 : 1)'
    if ($LASTEXITCODE -eq 0) {
        & $runtime (Join-Path $PSScriptRoot '..\shared\roxy-api-runner.mjs')
        exit $LASTEXITCODE
    }
}
throw '未找到运行环境，请安装配套 cctun 或 Node.js 24。'
