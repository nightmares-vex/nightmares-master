
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Repository,
    [Parameter(Mandatory)][string]$InputRoot,
    [Parameter(Mandatory)][string]$Plan,
    [Parameter(Mandatory)][string]$Authorization,
    [switch]$ClipboardReadback
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = [System.Text.UTF8Encoding]::new($false, $true)
[Console]::OutputEncoding = $utf8

function Require([bool]$Condition, [string]$Message) {
    if (!$Condition) { throw $Message }
}

function Sha256([byte[]]$Bytes) {
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hasher.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant() }
    finally { $hasher.Dispose() }
}

function FileHash([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function AccessHash([string]$Path) {
    $acl = Get-Acl -LiteralPath $Path
    $sections = [Security.AccessControl.AccessControlSections]::Access -bor
        [Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Group
    return Sha256 ($utf8.GetBytes($acl.GetSecurityDescriptorSddlForm($sections)))
}

function ReadJson([string]$Path) {
    $text = $utf8.GetString([IO.File]::ReadAllBytes($Path)).TrimStart([char]0xFEFF)
    return ConvertFrom-Json -InputObject $text
}

function CanonicalRules($Value) {
    if ($Value -is [PSCustomObject]) {
        [string[]]$keys = @($Value.PSObject.Properties | ForEach-Object Name)
        [Array]::Sort($keys, [StringComparer]::Ordinal)
        $members = foreach ($key in $keys) {
            (ConvertTo-Json -InputObject $key -Compress) + ':' + (CanonicalRules $Value.PSObject.Properties[$key].Value)
        }
        return '{' + ($members -join ',') + '}'
    }
    if ($Value -is [array]) {
        $items = foreach ($item in $Value) { CanonicalRules $item }
        return '[' + ($items -join ',') + ']'
    }
    return ConvertTo-Json -InputObject $Value -Compress
}

function SafeName([string]$Name) {
    if ($Name -cnotmatch '^[A-Za-z0-9._/-]+$' -or ($Name.Split('/') | Where-Object { $_ -in @('', '.', '..') })) {
        throw 'Invalid relative input or archive entry.'
    }
}

function LocalInput([string]$Name) {
    SafeName $Name
    $path = $root
    foreach ($part in $Name.Split('/')) {
        $path = Join-Path $path $part
        $item = Get-Item -LiteralPath $path
        Require (!(($item.Attributes -band [IO.FileAttributes]::ReparsePoint))) 'Redirected input refused.'
    }
    Require (!$item.PSIsContainer) 'Regular input file required.'
    return $item.FullName
}

function VerifyInput($Reference) {
    $path = LocalInput $Reference.path
    Require ((AccessHash $path) -ceq $Reference.aclSha256) 'Input ACL differs.'
    Require ((FileHash $path) -ceq $Reference.sha256) 'Input digest differs.'
    return $path
}

function VerifyArchive($Reference) {
    $path = VerifyInput $Reference
    $inventory = @{}
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($path)
    try {
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName
            SafeName $name
            $type = ($entry.ExternalAttributes -shr 16) -band 0xF000
            Require ($type -in @(0, 0x8000) -and !$inventory.ContainsKey($name)) 'Nonregular or duplicate archive entry.'
            $stream = $entry.Open()
            $hasher = [Security.Cryptography.SHA256]::Create()
            try { $inventory[$name] = [BitConverter]::ToString($hasher.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
            finally {
                $hasher.Dispose()
                $stream.Dispose()
            }
        }
        $approvedEntries = @($Reference.files.PSObject.Properties)
        Require ($inventory.Count -gt 0 -and $inventory.Count -eq $approvedEntries.Count) 'Archive inventory differs.'
        foreach ($item in $approvedEntries) {
            Require ($inventory.Keys -ccontains $item.Name -and $inventory[$item.Name] -ceq $item.Value) 'Archive entry digest differs.'
        }
    }
    finally { $archive.Dispose() }
    return $inventory
}

$rootItem = Get-Item -LiteralPath $InputRoot
Require ($rootItem.PSIsContainer -and $rootItem.FullName -match '^[A-Za-z]:\\') 'Local input root required.'
for ($part = $rootItem; $null -ne $part; $part = $part.Parent) {
    Require (!(($part.Attributes -band [IO.FileAttributes]::ReparsePoint))) 'Redirected input root refused.'
}
$root = $rootItem.FullName

$planPath = LocalInput $Plan
$approvalPath = LocalInput $Authorization
Require ($planPath -ine $approvalPath) 'Separate authorization is required.'
$release = ReadJson $planPath
$approval = ReadJson $approvalPath
$phase = $release.phase
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
Require ($release.version -eq 1 -and $approval.version -eq 1 -and
    $phase -cin @('prepare', 'fork', 'staging', 'production', 'rules', 'postflight', 'applicationRollback', 'dataRestore', 'cleanup')) 'Unknown phase.'
Require ($release.environment -cin @('staging', 'production') -and ![string]::IsNullOrWhiteSpace($release.destination)) 'Invalid destination.'
Require ($release.identity -ieq $identity -and $approval.identity -ieq $identity) 'Operator identity differs.'
Require ($approval.approved -is [bool] -and $approval.approved -and $approval.phase -ceq $phase -and
    $approval.planSha256 -ceq (FileHash $planPath)) 'Authorization for this phase or plan differs.'
Require ($approval.environment -ceq $release.environment -and $approval.destination -ceq $release.destination) 'Approved destination differs.'
Require ($phase -cne 'staging' -or $release.environment -ceq 'staging') 'Staging phase and environment differ.'
Require ($phase -cne 'production' -or $release.environment -ceq 'production') 'Production phase and environment differ.'
Require ((AccessHash $root) -ceq $release.inputAclSha256) 'Input root ACL differs.'

foreach ($pin in @($release.commit, $release.tree, $release.tip)) {
    Require ($pin -cmatch '^[0-9a-f]{40}$') 'Incomplete Git pin.'
}
Require ($Repository -cmatch '^[A-Za-z]:[\\/]') 'Local Git checkout required.'
$repositoryItem = Get-Item -LiteralPath $Repository
Require ($repositoryItem.PSIsContainer) 'Local Git checkout required.'
for ($part = $repositoryItem; $null -ne $part; $part = $part.Parent) {
    Require (!(($part.Attributes -band [IO.FileAttributes]::ReparsePoint))) 'Redirected Git checkout refused.'
}
$head = & git -C $Repository rev-parse HEAD
Require ($LASTEXITCODE -eq 0 -and $head -ceq $release.commit) 'Checkout commit differs.'
$tree = & git -C $Repository rev-parse 'HEAD^{tree}'
Require ($LASTEXITCODE -eq 0 -and $tree -ceq $release.tree) 'Checkout tree differs.'
$dirty = & git -C $Repository status --porcelain=v1 --untracked-files=all
Require ($LASTEXITCODE -eq 0 -and !$dirty) 'Clean checkout required.'
& git -C $Repository merge-base --is-ancestor $release.tip $release.commit
Require ($LASTEXITCODE -eq 0) 'Destination tip is not an ancestor.'

$artifact = VerifyArchive $release.artifact
$applicationRollback = VerifyArchive $release.rollback
$null = VerifyInput $release.recoveryBackup
$readbackPath = VerifyInput $release.readback
if ($ClipboardReadback) {
    $copied = Get-Clipboard -Raw
    Require ($copied -is [string] -and (Sha256 ($utf8.GetBytes($copied))) -ceq $release.readback.sha256) 'Clipboard readback digest differs.'
}
$readback = ReadJson $readbackPath
Require ($readback.environment -ceq $release.environment -and $readback.destination -ceq $release.destination) 'Readback destination differs.'
Require ($readback.tip -ceq $release.tip -and $readback.commit -ceq $release.commit -and
    $readback.tree -ceq $release.tree -and $readback.artifactSha256 -ceq $release.artifact.sha256) 'Readback candidate or digest differs.'
Require ($readback.compatible -is [bool] -and $readback.compatible -and $readback.recoveryVerified -is [bool] -and
    $readback.recoveryVerified -and $readback.recoverySha256 -ceq $release.recoveryBackup.sha256) 'Recovery backup or data compatibility unverified.'
Require ($readback.rollbackCompatible -is [bool] -and $readback.rollbackCompatible -and
    $readback.rollbackSha256 -ceq $release.rollback.sha256) 'Application rollback compatibility unverified.'

$ruleContents = foreach ($rulesReference in @($release.rules.previous, $release.rules.candidate)) {
    $rulesFile = ReadJson (VerifyInput $rulesReference)
    Require ($null -ne $rulesFile.rules -and $rulesFile.rules -is [PSCustomObject]) 'Invalid Rules document.'
    CanonicalRules $rulesFile.rules
}
$rulesDelta = $ruleContents[0] -cne $ruleContents[1]
if ($phase -ceq 'rules') {
    Require ($rulesDelta -and $approval.rulesApproved -is [bool] -and $approval.rulesApproved) 'Rules delta or phase authorization missing.'
}
if ($phase -ceq 'production' -and $rulesDelta) {
    Require ($readback.activeRulesSha256 -ceq $release.rules.candidate.sha256 -and
        $readback.rulesCompatible -is [bool] -and $readback.rulesCompatible) 'Rules readback or compatibility missing.'
}
if ($phase -ceq 'postflight') {
    Require ($readback.activeRulesSha256 -ceq $release.rules.candidate.sha256) 'Active Rules digest differs in postflight.'
    foreach ($name in @('versionVerified', 'masterAllowed', 'playerScoped', 'outsiderDenied', 'p0Denied')) {
        Require ($readback.security.$name -is [bool] -and $readback.security.$name) 'Security Postflight evidence incomplete.'
    }
}

$added = @($artifact.Keys | Where-Object { !$applicationRollback.ContainsKey($_) } | Sort-Object)
$replaced = @($artifact.Keys | Where-Object { $applicationRollback.ContainsKey($_) -and $applicationRollback[$_] -cne $artifact[$_] } | Sort-Object)
$retired = @($applicationRollback.Keys | Where-Object { !$artifact.ContainsKey($_) } | Sort-Object)
if ($phase -ceq 'cleanup') {
    Require ($retired.Count -gt 0 -and $approval.cleanupApproved -is [bool] -and $approval.cleanupApproved) 'Cleanup inventory or separate authorization missing.'
    Require ($readback.cleanupBackupSha256 -ceq $release.rollback.sha256) 'Cleanup recovery archive differs.'
}
if ($phase -ceq 'dataRestore') {
    Require ($approval.dataRestoreApproved -is [bool] -and $approval.dataRestoreApproved -and
        ![string]::IsNullOrWhiteSpace($readback.recoveryScope)) 'Scoped data recovery authorization missing.'
}

[ordered]@{
    mode = 'simulation'
    status = 'PASS'
    phase = $phase
    identity = $identity
    environment = $release.environment
    destination = $release.destination
    commit = $release.commit
    tree = $release.tree
    tip = $release.tip
    artifactSha256 = $release.artifact.sha256
    readbackSha256 = $release.readback.sha256
    applicationRollbackSha256 = $release.rollback.sha256
    recoveryBackupSha256 = $release.recoveryBackup.sha256
    rulesDelta = $rulesDelta
    differential = [ordered]@{ added = $added; replaced = $replaced; retired = $retired }
} | ConvertTo-Json -Depth 4
