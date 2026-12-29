. (Join-Path $PSScriptRoot 'daemon-common.ps1')
$env:NODE_NO_WARNINGS = '1'
$env:FACTORY_ISOLATED_TEST = '1'
$env:OPENAI_API_KEY = $null
$env:HTTP_PROXY = $null
$env:HTTPS_PROXY = $null
Push-Location -LiteralPath $Root
try {
    & $Node --test 'tests/*.test.mjs' 'cli/cli.test.mjs'
    if ($LASTEXITCODE) { throw 'Unit tests failed' }
    & $Node tests/ui.mjs
    if ($LASTEXITCODE) { throw 'UI tests failed' }
} finally { Pop-Location }
