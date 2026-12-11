[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Repository,
    [Parameter(Mandatory)][string]$Lab,
    [Parameter(Mandatory)][ValidateSet('preflight','integrity','javascript','python','firebase','playwright','audit','gate')][string]$Job,
    [string]$Attempt = '01',
    [string]$ExpectedCommit,
    [string]$ExpectedTree,
    [string]$NeedsPath,
    [string]$ScratchRoot = (Join-Path ([IO.Path]::GetTempPath()) 'q122r1')
)
$ErrorActionPreference = 'Stop'
if ($Attempt -notmatch '^[A-Za-z0-9._-]+$') { throw 'Invalid attempt identifier' }
Set-Location -LiteralPath $Repository
$identity = (whoami.exe).Trim()
if ($identity -notmatch '\\vex-dev$') { throw 'Approved Vex-Dev identity required' }
$commit = (git rev-parse HEAD).Trim()
$tree = (git rev-parse 'HEAD^{tree}').Trim()
if ($LASTEXITCODE -ne 0 -or ($ExpectedCommit -and $commit -ne $ExpectedCommit) -or ($ExpectedTree -and $tree -ne $ExpectedTree)) {
    throw 'Checkout identity mismatch'
}
if (git status --porcelain=v1) { throw 'A clean qualification worktree is required' }
$spec = Get-Content -Raw -LiteralPath 'ci/suites.json' | ConvertFrom-Json
$nodeDir = Join-Path $Lab ("runtime\node-v{0}-win-x64" -f $spec.runtimes.node)
$pythonDir = Join-Path $Lab 'runtime\python'
$pythonExe = Join-Path $pythonDir 'python.exe'
$javaDir = 'C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot\bin'
$env:PATH = "$nodeDir;$pythonDir;$javaDir;$env:PATH"
Get-ChildItem Env: | Where-Object Name -Match '^(FIREBASE_|GOOGLE_|GCLOUD_|CLOUDSDK_|AWS_|ACTIONS_|NPM_CONFIG_|GITHUB_|GH_TOKEN$|NODE_OPTIONS$|JAVA_TOOL_OPTIONS$|JDK_JAVA_OPTIONS$|_JAVA_OPTIONS$|JAVA_HOME$|PYTHON[A-Z_]*$|CHROMIUM_PATH$|NIGHTMARES_FIREBASE_WEB_SDK$)' |
    ForEach-Object { [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process') }
$env:PYTHONPATH = Join-Path $pythonDir 'site-packages'
$env:PYTHONNOUSERSITE = '1'
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $Lab 'runtime\browsers'
$env:FIREBASE_EMULATORS_PATH = Join-Path $Lab 'emulators'
$env:NO_PROXY = '127.0.0.1,localhost'
$env:CI = 'true'
$env:CI_NEEDS = $null
$out = Join-Path $Lab "runs\$Job-$Attempt"
if (Test-Path -LiteralPath $out) { throw "Attempt already exists: $out" }
[IO.Directory]::CreateDirectory($out) | Out-Null
$env:TEMP = Join-Path $ScratchRoot "$Job-$Attempt"
$env:TMP = $env:TEMP
[IO.Directory]::CreateDirectory($env:TEMP) | Out-Null
$env:XDG_CONFIG_HOME = Join-Path $env:TEMP 'config'
[IO.Directory]::CreateDirectory($env:XDG_CONFIG_HOME) | Out-Null
$versions = [ordered]@{
  node = (& (Join-Path $nodeDir 'node.exe') --version).Trim()
  npm = (& (Join-Path $nodeDir 'npm.cmd') --version).Trim()
  python = (& $pythonExe -B -c "import platform; print(platform.python_version())").Trim()
  java = ((& (Join-Path $javaDir 'java.exe') -version 2>&1) | Select-Object -First 1).ToString()
}
if ($versions.node -ne ('v' + $spec.runtimes.node) -or $versions.python -ne $spec.runtimes.python -or
    $versions.java -notmatch ('version "' + $spec.runtimes.java + '(?:\.|")')) { throw 'Runtime pin mismatch' }
$started = [DateTimeOffset]::UtcNow
$clock = [Diagnostics.Stopwatch]::StartNew()
$command = @('-B','ci/run.py',$Job,'--out',$out)
if ($Job -eq 'gate') {
    if (-not $NeedsPath) { throw 'Rendered CI_NEEDS file required' }
    $env:CI_NEEDS = Get-Content -LiteralPath $NeedsPath -Raw
}
if ($Job -eq 'preflight') {
    $command = @('-B', (Join-Path $Lab 'preflight.py'))
}
if ($Job -eq 'firebase') {
    $bound = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners() |
        Where-Object Port -In 9000,9099
    if ($bound) { throw 'Required loopback emulator ports already in use' }
}
& $pythonExe @command *> (Join-Path $out 'runner.log')
$code = $LASTEXITCODE
$clock.Stop()
[ordered]@{
  job = $Job
  attempt = $Attempt
  identity = $identity
  commit = $commit
  tree = $tree
  executable = $pythonExe
  arguments = $command
  versions = $versions
  startedUtc = $started.ToString('o')
  endedUtc = [DateTimeOffset]::UtcNow.ToString('o')
  elapsedSeconds = [Math]::Round($clock.Elapsed.TotalSeconds, 3)
  exitCode = $code
} | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $out 'attempt.json') -Encoding utf8
Get-Content -LiteralPath (Join-Path $out 'runner.log') -Tail 3
exit $code
