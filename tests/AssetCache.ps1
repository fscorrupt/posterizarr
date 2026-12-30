# Run in a fresh process with pwsh -NoProfile -File tests/AssetCache.ps1
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/../modules/functions/AssetCache.ps1"
function Write-Entry {}
function HandleScriptExit { throw $args }

$FollowSymlink = 'false'
$AssetCleanup = 'false'
$root = [System.IO.Directory]::CreateTempSubdirectory()
try {
    $assets = $root.CreateSubdirectory('assets')
    $shared = $assets.CreateSubdirectory('.shared/42')
    $outside = $root.CreateSubdirectory('outside')
    $collections = $assets.CreateSubdirectory('Collections')
    foreach ($dir in $shared, $outside, $collections) {
        [System.IO.File]::WriteAllText((Join-Path $dir.FullName 'poster.jpg'), 'manual')
    }
    [System.IO.File]::WriteAllText((Join-Path $shared.FullName 'Season01.PNG'), 'season')
    [System.IO.File]::WriteAllText((Join-Path $shared.FullName 'notes.txt'), 'ignore')

    $library = $assets.CreateSubdirectory('Library')
    $links = @{
        'A [42]' = '../.shared/42/'
        'B' = $shared.FullName
        'Broken' = '../missing'
        'Outside' = $outside.FullName
        'Excluded' = '../Collections'
        'Cycle' = '.'
        'Loop1' = 'Loop2'
        'Loop2' = 'Loop1'
        'Chain' = 'B'
    }
    foreach ($name in $links.Keys) {
        $null = [System.IO.Directory]::CreateSymbolicLink((Join-Path $library.FullName $name), $links[$name])
    }

    $cache = Get-AssetHashtable -TargetPath $assets.FullName
    foreach ($dir in '.shared/42', 'Library/A [42]', 'Library/B') {
        foreach ($image in 'poster', 'Season01') {
            $key = Join-Path $assets.FullName $dir $image
            if (-not $cache.ContainsKey($key)) { throw "Missing asset key: $key" }
        }
    }
    if ($cache.Count -ne 6 -or $global:totalSize -ne 12) { throw 'Unexpected keys or double-counted bytes' }

    $AssetCleanup = 'true'
    $cache = Get-AssetHashtable -TargetPath $assets.FullName
    if ($cache.Count -ne 2 -or $cache.ContainsKey((Join-Path $library.FullName 'B/poster'))) {
        throw 'Cleanup must not receive new deletion paths through aliases'
    }
    'Asset cache checks passed'
} finally {
    $root.Delete($true)
}
