<#
.SYNOPSIS
  第三步 (Windows 端)：交互填写 Roxy API 密钥与代理，自动创建同环境指纹窗口并打开 4 个自检与登录页
  仓库主页: https://github.com/Dgkncn/ccdt-roxy-claude-guide
  联系推特: https://x.com/zixunclub (@zixunclub)
#>

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$packageNode = Join-Path $PSScriptRoot '..\..\node.exe'
$embeddedNodes = @(
    $packageNode,
    "$env:LOCALAPPDATA\Programs\ccdt\node.exe",
    "$env:LOCALAPPDATA\Programs\CC Desk Tunnel\resources\ccdt\node.exe",
    "$env:ProgramFiles\CC Desk Tunnel\resources\ccdt\node.exe"
)
if ($nodeCmd) {
    $nodeExe = $nodeCmd.Source
} else {
    $nodeExe = $embeddedNodes | Where-Object { Test-Path $_ } | Select-Object -First 1
    if (-not $nodeExe) {
        Write-Error "未检测到 Node.js！请先安装 CCDT 客户端或单独的 CLI 包，或前往 https://nodejs.org 安装 Node.js。"
        exit 1
    }
}

$runner = Join-Path $PSScriptRoot "..\shared\roxy-api-runner.mjs"
& $nodeExe $runner
