
param(
    [Parameter(Mandatory)][string]$Archive,
    [Parameter(Mandatory)][string]$ReferenceRoot
)
$ErrorActionPreference = 'Stop'
$revision = 'f4f96a7e576bc4e57daffa531e82600a09e64c51'
$expectedDigest = '6441f544741d1006c4430b594c6bd7c779b3462a34409e6a4b1e619f19459c50'
$archivePath = (Resolve-Path -LiteralPath $Archive).Path
$digest = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
if ($digest -cne $expectedDigest) { throw 'Lo SHA-256 della copia non corrisponde al valore confermato dal PO.' }
$api = 'https://api.github.com/repos/mickylink7/nightmares-companion'
$headers = @{'User-Agent'='Nightmares-R1-readonly'; 'Accept'='application/vnd.github+json'}
$commit = Invoke-RestMethod -Uri "$api/git/commits/$revision" -Headers $headers -TimeoutSec 20
if ($commit.sha -cne $revision) { throw 'Il commit restituito non corrisponde.' }
$tree = Invoke-RestMethod -Uri "$api/git/trees/$($commit.tree.sha)" -Headers $headers -TimeoutSec 20
if ($tree.truncated -or $tree.sha -cne $commit.tree.sha) { throw 'Tree non verificabile.' }

$names = @('.nojekyll','LEGGIMI.txt','README.md','icon-192.png','icon-512.png','index.html','manifest.webmanifest','sw.js')
$prefix = "nightmares-companion-$revision/"
$zip = [IO.Compression.ZipFile]::OpenRead($archivePath)
$files = [Collections.Generic.Dictionary[string,byte[]]]::new([StringComparer]::Ordinal)
$proof = [Collections.Generic.List[object]]::new()
try {
    foreach ($entry in $zip.Entries) {
        if ($entry.FullName -ceq $prefix -and !$entry.Name) { continue }
        if (!$entry.FullName.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'Path ZIP inatteso.' }
        $name = $entry.FullName.Substring($prefix.Length)
        if ($name -cnotin $names -or $entry.Length -gt 1000000) { throw "File ZIP inatteso: $name" }
        $inputStream = $entry.Open()
        $buffer = [IO.MemoryStream]::new()
        try {
            $inputStream.CopyTo($buffer)
            $files.Add($name,$buffer.ToArray())
        } finally { $inputStream.Dispose(); $buffer.Dispose() }
    }
} finally { $zip.Dispose() }
if ($files.Count -ne $names.Count -or $tree.tree.Count -ne $names.Count) { throw 'Inventario divergente.' }
foreach ($name in $names) {
    $items = @($tree.tree | Where-Object path -CEQ $name)
    if ($items.Count -ne 1 -or $items[0].type -ne 'blob' -or $items[0].mode -ne '100644') { throw "Tipo o nome divergente: $name." }
    $bytes = $files[$name]
    $prefixBytes = [Text.Encoding]::ASCII.GetBytes("blob $($bytes.Length)" + [char]0)
    $hasher = [Security.Cryptography.IncrementalHash]::CreateHash([Security.Cryptography.HashAlgorithmName]::SHA1)
    try {
        $hasher.AppendData($prefixBytes)
        $hasher.AppendData($bytes)
        $blob = [Convert]::ToHexString($hasher.GetHashAndReset()).ToLowerInvariant()
    } finally { $hasher.Dispose() }
    if ($blob -cne $items[0].sha -or $bytes.Length -ne $items[0].size) { throw "Blob divergente: $name." }
    $proof.Add([ordered]@{
        path=$name; bytes=$bytes.Length; gitBlob=$blob
        sha256=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($bytes)).ToLowerInvariant()
    })
}

$html = [Text.Encoding]::UTF8.GetString($files['index.html'])
$worker = [Text.Encoding]::UTF8.GetString($files['sw.js'])
$manifest = [Text.Encoding]::UTF8.GetString($files['manifest.webmanifest']) | ConvertFrom-Json
if (($html + $worker) -match 'AIza[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|BEGIN [A-Z ]*PRIVATE KEY|https?://[^ /]+(?:firebaseio\.com|firebasedatabase\.app|firebaseapp\.com)') {
    throw 'Trovata una configurazione o credenziale inattesa. Nessuna copia di consultazione creata.'
}
$root = [IO.Path]::GetFullPath($ReferenceRoot)
[IO.Directory]::CreateDirectory($root) | Out-Null
foreach ($name in @('index.html','manifest.webmanifest','sw.js','icon-192.png','icon-512.png')) {
    $target = Join-Path $root $name
    if (Test-Path -LiteralPath $target) {
        if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne ($proof | Where-Object path -eq $name).sha256) {
            throw "File non corrispondente già presente nella directory di consultazione: $name"
        }
    } else {
        $stream = [IO.File]::Open($target,[IO.FileMode]::CreateNew)
        try { $stream.Write($files[$name]) } finally { $stream.Dispose() }
    }
}
$doc = [ordered]@{
    repository='https://github.com/mickylink7/nightmares-companion'
    method='Copia ZIP del PO, confronto GitHub REST senza autenticazione con SHA Git dei blob calcolati sui byte decompressi'
    archive=(Split-Path -Leaf $archivePath)
    archiveSha256=$digest
    archiveBytes=(Get-Item -LiteralPath $archivePath).Length
    commit=$commit.sha
    publicTree=$tree.sha
    parentCount=$commit.parents.Count
    manifest=[ordered]@{name=$manifest.name; id=$manifest.id; scope=$manifest.scope; startUrl=$manifest.start_url}
    workerMarkers=@([regex]::Matches($worker,'[A-Za-z0-9._-]*100-release1[A-Za-z0-9._-]*') | ForEach-Object Value | Sort-Object -Unique)
    files=$proof
}
$report = Join-Path $PSScriptRoot '../checks/provenance.json'
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($report)) | Out-Null
[IO.File]::WriteAllText($report,($doc | ConvertTo-Json -Depth 6) + [char]10,[Text.UTF8Encoding]::new($false))
"PASS | $($proof.Count)/$($names.Count) blob pubblici, tree $($tree.sha), SHA-256 ZIP $digest"
