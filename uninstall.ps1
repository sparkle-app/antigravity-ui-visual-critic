$Local = ($args -contains '-Local') -or ($args -contains '--local') -or ($env:AV_LOCAL -eq '1')

$ErrorActionPreference = 'Stop'

if ($Local) {
    $BaseDir = Join-Path (Get-Location).Path '.agent'
    $Files = @(
        (Join-Path $BaseDir 'agents\ui-visual-critic-subagent.md'),
        (Join-Path $BaseDir 'rules\ui-visual-critic-subagent-rule.md'),
        (Join-Path $BaseDir 'tools\saliency_cli.mjs'),
        (Join-Path $BaseDir 'tools\saliency.html')
    )
} else {
    $HomeDir = $env:USERPROFILE
    $Files = @(
        (Join-Path $HomeDir '.gemini\config\agents\ui-visual-critic-subagent.md'),
        (Join-Path $HomeDir '.gemini\config\rules\ui-visual-critic-subagent-rule.md'),
        (Join-Path $HomeDir '.gemini\antigravity\tools\saliency_cli.mjs'),
        (Join-Path $HomeDir '.gemini\antigravity\tools\saliency.html')
    )
}

foreach ($f in $Files) {
    if (Test-Path $f) {
        Remove-Item -Force $f
        Write-Host "Удалён: $f" -ForegroundColor Yellow
    } else {
        Write-Host "Не найден (пропущен): $f" -ForegroundColor DarkGray
    }
}

Write-Host "Удаление UI Visual Critic завершено." -ForegroundColor Green
