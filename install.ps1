$Local = ($args -contains '-Local') -or ($args -contains '--local') -or ($env:AV_LOCAL -eq '1')

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RepoBase = if ($env:AV_REPO_BASE) { $env:AV_REPO_BASE } else { 'https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/src' }

if ($Local) {
    $BaseDir   = Join-Path (Get-Location).Path '.agent'
    $AgentsDir = Join-Path $BaseDir 'agents'
    $RulesDir  = Join-Path $BaseDir 'rules'
    $ToolsDir  = Join-Path $BaseDir 'tools'
    $ScopeName = "локально в проект ($BaseDir)"
} else {
    $HomeDir   = $env:USERPROFILE
    $AgentsDir = Join-Path $HomeDir '.gemini\config\agents'
    $RulesDir  = Join-Path $HomeDir '.gemini\config\rules'
    $ToolsDir  = Join-Path $HomeDir '.gemini\antigravity\tools'
    $ScopeName = "глобально ($HomeDir\.gemini)"
}

New-Item -ItemType Directory -Force -Path $AgentsDir, $RulesDir, $ToolsDir | Out-Null

$AgentPath        = Join-Path $AgentsDir 'ui-visual-critic-subagent.md'
$RulePath         = Join-Path $RulesDir  'ui-visual-critic-subagent-rule.md'
$SaliencyCliPath  = Join-Path $ToolsDir  'saliency_cli.mjs'
$SaliencyHtmlPath = Join-Path $ToolsDir  'saliency.html'

$wc = New-Object System.Net.WebClient
$wc.Encoding = [System.Text.Encoding]::UTF8

try {
    $wc.DownloadFile("$RepoBase/agents/ui-visual-critic-subagent.md", $AgentPath)
    $wc.DownloadFile("$RepoBase/tools/saliency_cli.mjs", $SaliencyCliPath)
    $wc.DownloadFile("$RepoBase/tools/saliency.html", $SaliencyHtmlPath)

    $cliNormalized = $SaliencyCliPath -replace '\\', '/'
    $ruleContent = $wc.DownloadString("$RepoBase/rules/ui-visual-critic-subagent-rule.md")
    $ruleContent = $ruleContent.Replace('{{SALIENCY_CLI_PATH}}', $cliNormalized)

    [System.IO.File]::WriteAllText($RulePath, $ruleContent, (New-Object System.Text.UTF8Encoding($false)))
} finally {
    $wc.Dispose()
}

Write-Host "UI Visual Critic установлен ${ScopeName}:" -ForegroundColor Green
Write-Host "  Субагент          : $AgentPath"
Write-Host "  Правило           : $RulePath"
Write-Host "  CLI-анализатор    : $SaliencyCliPath"
Write-Host "  HTML-анализатор   : $SaliencyHtmlPath (для ручной проверки в браузере)"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "Внимание: Node.js не найден в PATH. Для автоматического расчёта карты внимания установите Node.js 18+." -ForegroundColor Yellow
}
