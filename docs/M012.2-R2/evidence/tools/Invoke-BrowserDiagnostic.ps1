[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Repository,
    [Parameter(Mandatory)][string]$Lab,
    [Parameter(Mandatory)][string]$Evidence,
    [Parameter(Mandatory)][ValidateSet('world','npcs','smoke-pass','smoke-fail')][string]$Case,
    [Parameter(Mandatory)][ValidatePattern('^[a-zA-Z0-9][a-zA-Z0-9_-]*$')][string]$Attempt
)
$ErrorActionPreference = 'Stop'
if ((whoami.exe).Trim() -notmatch '\\vex-dev$') { throw 'Vex-Dev identity required' }
Set-Location -LiteralPath $Repository
$commit = (git rev-parse HEAD).Trim()
$tree = (git rev-parse 'HEAD^{tree}').Trim()
$status = @(git status --porcelain=v1)
if ($LASTEXITCODE) { throw 'Unable to identify checkout status' }
$out = Join-Path $Evidence "$Case-$Attempt"
New-Item -ItemType Directory -Path $out -ErrorAction Stop | Out-Null
if ($status.Count) {
    git diff --binary HEAD -- ci/rules/test_browser.py ci/rules/test_npc_ui.py |
        Set-Content -Encoding utf8 -LiteralPath (Join-Path $out 'working-test-delta.patch')
}
$py = Join-Path $Lab 'runtime\python\python.exe'
$env:PYTHONPATH = Join-Path $Lab 'runtime\python\site-packages'
$env:PYTHONNOUSERSITE = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $Lab 'runtime\browsers'
$env:TEMP = Join-Path ([IO.Path]::GetTempPath()) "q122r2\$Case-$Attempt"
$env:TMP = $env:TEMP
[IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
$chrome = Join-Path $env:PLAYWRIGHT_BROWSERS_PATH 'chromium-1255\chrome-win64\chrome.exe'
$scripts = @{world='ci/rules/test_browser.py';npcs='ci/rules/test_npc_ui.py'}
if ($scripts.ContainsKey($Case)) {
    $childArgs = @('-B', $scripts[$Case], '--chrome', $chrome, '--screens', (Join-Path $out 'screens'))
} else {
    $code = if ($Case -eq 'smoke-pass') { 0 } else { 23 }
    $childArgs = @('-B', '-c', "import sys; print('stdout marker'); print('stderr marker', file=sys.stderr); sys.exit($code)")
}
$record = [ordered]@{
    case=$Case; attempt=$Attempt; official=$false; commit=$commit; tree=$tree
    worktreeStatus=$status; command=@($py) + $childArgs; status='running'
    startedUtc=[DateTimeOffset]::UtcNow.ToString('o')
    exitCode=$null; endedUtc=$null; elapsedSeconds=$null
}
$metadata = Join-Path $out 'attempt.json'
function Save-Attempt {
    [IO.File]::WriteAllText($metadata, ($record | ConvertTo-Json -Depth 6) + [char]10)
}
Save-Attempt
$clock = [Diagnostics.Stopwatch]::StartNew()
try {
    $PSNativeCommandUseErrorActionPreference = $false
    & $py @childArgs 1> (Join-Path $out 'stdout.log') 2> (Join-Path $out 'stderr.log')
    $record.exitCode = $LASTEXITCODE
    $record.status = if ($record.exitCode -eq 0) { 'success' } else { 'failure' }
} finally {
    $clock.Stop()
    if ($record.status -eq 'running') { $record.status = 'interrupted-or-launch-error' }
    $record.endedUtc = [DateTimeOffset]::UtcNow.ToString('o')
    $record.elapsedSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 3)
    Save-Attempt
}
exit $record.exitCode
