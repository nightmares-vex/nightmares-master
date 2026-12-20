[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$InputRoot,
    [Parameter(Mandatory)][string]$Candidate,
    [Parameter(Mandatory)][string]$Rollback
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$utf8 = [Text.UTF8Encoding]::new($false, $true)
[Console]::OutputEncoding = $utf8

function InputItem([string]$Relative) {
    if ($Relative -cnotmatch '\A[A-Za-z0-9._/-]+\z' -or ($Relative.Split('/') | Where-Object { $_ -in @('', '.', '..') })) {
        throw 'Invalid relative artifact input.'
    }
    $path = $root.FullName
    foreach ($part in $Relative.Split('/')) {
        $path = Join-Path $path $part
        $item = Get-Item -LiteralPath $path
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected artifact input refused.' }
    }
    if ($item.PSIsContainer) { throw 'Expected a regular artifact input file.' }
    return $item
}

function Digest([string]$Path) {
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

function AccessDigest([string]$Path) {
    $parts = [Security.AccessControl.AccessControlSections]::Owner -bor
        [Security.AccessControl.AccessControlSections]::Group -bor [Security.AccessControl.AccessControlSections]::Access
    $sddl = (Get-Acl -LiteralPath $Path).GetSecurityDescriptorSddlForm($parts)
    $hasher = [Security.Cryptography.SHA256]::Create()
    try { return [BitConverter]::ToString($hasher.ComputeHash($utf8.GetBytes($sddl))).Replace('-', '').ToLowerInvariant() }
    finally { $hasher.Dispose() }
}

function Reference([string]$Directory, [string]$Archive, [string]$Release) {
    $manifestPath = (InputItem ($Directory + '/PAYLOAD-MANIFEST.json')).FullName
    $manifest = ConvertFrom-Json -InputObject ($utf8.GetString([IO.File]::ReadAllBytes($manifestPath)))
    if ($manifest.schema -ne 1 -or $manifest.profile -cne 'firebase-emulator-loopback' -or
        $manifest.release -cne $Release -or $manifest.release_eligible -ne $false -or
        $manifest.commit -cnotmatch '\A[a-f0-9]{40}\z' -or $manifest.tree -cnotmatch '\A[a-f0-9]{40}\z') {
        throw 'Local packaging profile or Git pin differs.'
    }

    $zipRelative = $Directory + '/' + $Archive
    $zip = InputItem $zipRelative
    $zipHash = Digest $zip.FullName
    $expectedZip = $manifest.archives.PSObject.Properties[$Archive].Value
    if ($zipHash -cne $expectedZip.sha256 -or $zip.Length -ne $expectedZip.bytes) { throw 'Archive digest or length differs.' }

    $inventory = [ordered]@{}
    foreach ($row in $manifest.files) {
        if ($inventory.Contains($row.path) -or $row.sha256 -cnotmatch '\A[a-f0-9]{64}\z') { throw 'Invalid file inventory.' }
        $inventory.Add($row.path, $row.sha256)
    }

    return [ordered]@{
        commit = $manifest.commit
        tree = $manifest.tree
        manifestSha256 = (Digest $manifestPath)
        input = [ordered]@{ path = $zipRelative; sha256 = $zipHash; aclSha256 = (AccessDigest $zip.FullName); files = $inventory }
    }
}

$root = Get-Item -LiteralPath $InputRoot
if (!$root.PSIsContainer -or $root.FullName -notmatch '\A[A-Za-z]:\\') { throw 'Expected a local input root.' }
for ($part = $root; $null -ne $part; $part = $part.Parent) {
    if ($part.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Redirected input root refused.' }
}
# Accept the two exact local candidate names, with the corresponding release
# still verified by Reference and all existing digest, ACL and Git-pin checks.
$candidateManifest = ConvertFrom-Json -InputObject ($utf8.GetString(
    [IO.File]::ReadAllBytes((InputItem ($Candidate + '/PAYLOAD-MANIFEST.json')).FullName)))
switch -CaseSensitive ($candidateManifest.release) {
    '1.9.0 Candidate' { $candidateArchive = 'NIGHTMARES-1.9.0-CANDIDATE-LOCAL.zip'; $candidateRelease = '1.9.0 Candidate' }
    '2.0.0 Stable' { $candidateArchive = 'NIGHTMARES-2.0.0-STABLE-LOCAL.zip'; $candidateRelease = '2.0.0 Stable' }
    default { throw 'Unsupported local candidate release.' }
}
[ordered]@{
    mode = 'simulation-inputs'
    profile = 'firebase-emulator-loopback'
    inputAclSha256 = (AccessDigest $root.FullName)
    artifact = (Reference $Candidate $candidateArchive $candidateRelease)
    rollback = (Reference $Rollback 'NIGHTMARES-0.8.0-RC-LOCAL-ROLLBACK.zip' '0.8.0 RC')
} | ConvertTo-Json -Depth 6
