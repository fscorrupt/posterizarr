function Get-MediuxUserAgent {
    return "Posterizarr/1.0 (+https://github.com/fscorrupt/posterizarr)"
}

function Get-MediuxCacheDir {
    $baseRoot = if ($global:ScriptRoot) { $global:ScriptRoot } elseif ($PSScriptRoot) { Split-Path -Path (Split-Path -Path $PSScriptRoot -Parent) -Parent } else { (Get-Location).Path }
    return (Join-Path (Join-Path $baseRoot "Cache") "mediux")
}

function ConvertTo-NormalizedMediuxCreators {
    param([object]$Creators)

    $rawList = @()
    if ($null -eq $Creators) {
        return @()
    }
    elseif ($Creators -is [string]) {
        $rawList = $Creators -split '[,\r\n]+'
    }
    elseif ($Creators -is [System.Collections.IEnumerable]) {
        foreach ($item in $Creators) { $rawList += $item }
    }
    else {
        return @()
    }

    $seen = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
    $result = [System.Collections.Generic.List[string]]::new()
    foreach ($entry in $rawList) {
        $clean = ("$entry").Trim().TrimStart('@').Trim()
        if ([string]::IsNullOrWhiteSpace($clean)) { continue }
        if ($seen.Add($clean)) {
            [void]$result.Add($clean)
        }
    }
    return @($result)
}

function Get-MediuxSummaryCreatorUsername {
    param([object]$Summary)
    if ($null -eq $Summary) { return "" }
    $creatorObj = if ($null -ne $Summary.creator) { $Summary.creator } else { $Summary.user_created }
    if ($creatorObj -is [string]) { return $creatorObj.Trim() }
    if ($null -ne $creatorObj -and $null -ne $creatorObj.username) { return ("$($creatorObj.username)").Trim() }
    return ""
}

function Invoke-MediuxApiRequest {
    param(
        [Parameter(Mandatory = $true)][string]$Uri,
        [int]$TimeoutSec = 20
    )

    $retryDelays = @(2, 5)
    $maxAttempts = $retryDelays.Count + 1

    for ($attempt = 1; $attempt -le $maxAttempts; $attempt++) {
        $handler = $null
        $client = $null
        $request = $null
        $response = $null
        try {
            $handler = [System.Net.Http.HttpClientHandler]::new()
            $handler.AllowAutoRedirect = $false
            $client = [System.Net.Http.HttpClient]::new($handler)
            $client.Timeout = [TimeSpan]::FromSeconds($TimeoutSec)

            $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Get, $Uri)
            $null = $request.Headers.TryAddWithoutValidation("Accept", "application/json")
            $null = $request.Headers.TryAddWithoutValidation("User-Agent", (Get-MediuxUserAgent))
            if ($Uri -match '^https://api\.mediux\.io(?::443)?/' -and -not [string]::IsNullOrWhiteSpace($global:MediuxAPIKey)) {
                $null = $request.Headers.TryAddWithoutValidation("Authorization", "Bearer $($global:MediuxAPIKey.Trim())")
            }

            $response = $client.SendAsync($request).GetAwaiter().GetResult()
            $statusCode = [int]$response.StatusCode
            $location = $null
            if ($response.Headers.Location) {
                $location = $response.Headers.Location.ToString()
            }

            if ($statusCode -in @(429, 503) -and $attempt -lt $maxAttempts) {
                $delaySec = $retryDelays[$attempt - 1]
                if ($response.Headers.RetryAfter -and $response.Headers.RetryAfter.Delta.HasValue) {
                    $retryAfterSec = [int][Math]::Ceiling($response.Headers.RetryAfter.Delta.Value.TotalSeconds)
                    if ($retryAfterSec -ge 0) {
                        $delaySec = [Math]::Min(15, $retryAfterSec)
                    }
                }
                Start-Sleep -Seconds $delaySec
                continue
            }

            $bodyText = ""
            if ($response.Content) {
                $bodyText = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
            }

            $parsedJson = $null
            if (-not [string]::IsNullOrWhiteSpace($bodyText) -and ($bodyText.TrimStart().StartsWith("{") -or $bodyText.TrimStart().StartsWith("["))) {
                try {
                    $parsedJson = $bodyText | ConvertFrom-Json -ErrorAction Stop
                }
                catch {
                    $parsedJson = $null
                }
            }

            return [PSCustomObject]@{
                StatusCode = $statusCode
                Json       = $parsedJson
                Location   = $location
                Error      = $null
            }
        }
        catch {
            if ($attempt -lt $maxAttempts) {
                Start-Sleep -Seconds $retryDelays[$attempt - 1]
                continue
            }
            return [PSCustomObject]@{
                StatusCode = 0
                Json       = $null
                Location   = $null
                Error      = $_.Exception.Message
            }
        }
        finally {
            if ($response) { $response.Dispose() }
            if ($request) { $request.Dispose() }
            if ($client) { $client.Dispose() }
            if ($handler) { $handler.Dispose() }
        }
    }
}

function ConvertTo-MediuxMutableSetMap {
    param([object]$SetsObj)

    $map = [hashtable]::Synchronized(@{})
    if ($null -eq $SetsObj) { return $map }

    if ($SetsObj -is [System.Collections.IDictionary]) {
        foreach ($k in $SetsObj.Keys) {
            $map["$k"] = $SetsObj[$k]
        }
    }
    elseif ($SetsObj.PSObject) {
        foreach ($prop in $SetsObj.PSObject.Properties) {
            $map["$($prop.Name)"] = $prop.Value
        }
    }
    return $map
}

function Save-MediuxEntityCacheToDisk {
    param(
        [Parameter(Mandatory = $true)][string]$CacheFile,
        [Parameter(Mandatory = $true)][hashtable]$EntityCache
    )

    Invoke-PosterizarrMutexLock -Name 'PosterizarrMediuxCacheMutex' -Action {
        try {
            $cacheDir = Split-Path -Path $CacheFile -Parent
            if ($cacheDir -and -not (Test-Path -LiteralPath $cacheDir)) {
                New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null
            }

            $setsToWrite = @{}
            # Merge any sets persisted by concurrent runspaces before writing
            if (Test-Path -LiteralPath $CacheFile -PathType Leaf) {
                try {
                    $existingRaw = Get-Content -LiteralPath $CacheFile -Raw -Encoding UTF8 -ErrorAction Stop
                    if (-not [string]::IsNullOrWhiteSpace($existingRaw)) {
                        $existingObj = $existingRaw | ConvertFrom-Json -ErrorAction Stop
                        if ($existingObj -and $existingObj.sets) {
                            foreach ($prop in $existingObj.sets.PSObject.Properties) {
                                $setsToWrite["$($prop.Name)"] = $prop.Value
                            }
                        }
                    }
                }
                catch {}
            }
            foreach ($k in @($EntityCache.sets.Keys)) {
                $setsToWrite["$k"] = $EntityCache.sets[$k]
            }

            $payload = [ordered]@{
                cached_at_utc = $EntityCache.cached_at_utc
                canonical_id  = $EntityCache.canonical_id
                not_found     = [bool]$EntityCache.not_found
                summaries     = @($EntityCache.summaries)
                sets          = $setsToWrite
            }
            $jsonOut = $payload | ConvertTo-Json -Depth 15 -Compress
            $tmpFile = "$CacheFile.$([System.Guid]::NewGuid().ToString('N')).tmp"
            Set-Content -LiteralPath $tmpFile -Value $jsonOut -Encoding UTF8 -ErrorAction Stop
            Move-Item -LiteralPath $tmpFile -Destination $CacheFile -Force -ErrorAction Stop
        }
        catch {
            if ($tmpFile -and (Test-Path -LiteralPath $tmpFile)) {
                Remove-Item -LiteralPath $tmpFile -Force -ErrorAction SilentlyContinue
            }
        }
    }
}

function Get-MediuxEntityCache {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('movie', 'show')][string]$MediaType,
        [Parameter(Mandatory = $true)][string]$TmdbId
    )

    if (-not $global:MediuxRunCache) {
        $global:MediuxRunCache = [hashtable]::Synchronized(@{})
    }

    $cleanTmdb = $TmdbId.Trim()
    $ramKey = "${MediaType}:${cleanTmdb}"
    if ($global:MediuxRunCache.ContainsKey($ramKey)) {
        return $global:MediuxRunCache[$ramKey]
    }

    $cacheFile = Join-Path (Get-MediuxCacheDir) "${MediaType}_${cleanTmdb}.json"
    $nowUnix = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $ttlSeconds = 86400

    $diskEntry = Invoke-PosterizarrMutexLock -Name 'PosterizarrMediuxCacheMutex' -Action {
        if (-not (Test-Path -LiteralPath $cacheFile -PathType Leaf)) {
            return $null
        }
        try {
            $raw = Get-Content -LiteralPath $cacheFile -Raw -Encoding UTF8 -ErrorAction Stop
            if ([string]::IsNullOrWhiteSpace($raw)) { return $null }
            $parsed = $raw | ConvertFrom-Json -ErrorAction Stop
            if (-not $parsed -or $null -eq $parsed.cached_at_utc) { return $null }
            if (($nowUnix - [long]$parsed.cached_at_utc) -ge $ttlSeconds) { return $null }

            return [hashtable]::Synchronized(@{
                cached_at_utc = [long]$parsed.cached_at_utc
                canonical_id  = $parsed.canonical_id
                not_found     = [bool]$parsed.not_found
                summaries     = @($parsed.summaries | Where-Object { $null -ne $_ })
                sets          = (ConvertTo-MediuxMutableSetMap -SetsObj $parsed.sets)
            })
        }
        catch {
            return $null
        }
    }

    if ($null -ne $diskEntry) {
        $global:MediuxRunCache[$ramKey] = $diskEntry
        return $diskEntry
    }

    $entityResource = if ($MediaType -eq 'movie') { 'movies' } else { 'shows' }
    $lookupUrl = "https://api.mediux.io/$entityResource/tmdb/$cleanTmdb"
    $lookupResp = Invoke-MediuxApiRequest -Uri $lookupUrl -TimeoutSec 20

    if ($lookupResp.StatusCode -eq 404) {
        $notFoundEntry = [hashtable]::Synchronized(@{
            cached_at_utc = $nowUnix
            canonical_id  = $null
            not_found     = $true
            summaries     = @()
            sets          = [hashtable]::Synchronized(@{})
        })
        $global:MediuxRunCache[$ramKey] = $notFoundEntry
        Save-MediuxEntityCacheToDisk -CacheFile $cacheFile -EntityCache $notFoundEntry
        return $notFoundEntry
    }

    $canonicalId = $null
    if ($lookupResp.StatusCode -in @(301, 302, 303, 307, 308) -and $lookupResp.Location) {
        try {
            $locPath = ([Uri]$lookupResp.Location).AbsolutePath.TrimEnd('/')
            $prefix = "/$entityResource/"
            $idx = $locPath.IndexOf($prefix, [System.StringComparison]::OrdinalIgnoreCase)
            if ($idx -ge 0) {
                $rest = $locPath.Substring($idx + $prefix.Length)
                $canonicalId = ($rest -split '/')[0].Trim()
            }
        }
        catch {}
    }
    elseif ($lookupResp.StatusCode -eq 200 -and $lookupResp.Json -and $lookupResp.Json.data -and $null -ne $lookupResp.Json.data.id) {
        $canonicalId = ("$($lookupResp.Json.data.id)").Trim()
    }
    elseif ($lookupResp.StatusCode -eq 0 -or $lookupResp.StatusCode -ge 500) {
        Write-Entry -Subtext "MediUX lookup failed for TMDB $cleanTmdb (HTTP $($lookupResp.StatusCode)): $($lookupResp.Error)" -Path $global:configLogging -Color Yellow -log Warning
        return $null
    }

    if ([string]::IsNullOrWhiteSpace($canonicalId)) {
        $canonicalId = $cleanTmdb
    }

    $setsUrl = "https://api.mediux.io/$entityResource/$canonicalId/sets"
    $setsResp = Invoke-MediuxApiRequest -Uri $setsUrl -TimeoutSec 20
    if ($setsResp.StatusCode -eq 404) {
        $emptyEntry = [hashtable]::Synchronized(@{
            cached_at_utc = $nowUnix
            canonical_id  = $canonicalId
            not_found     = $false
            summaries     = @()
            sets          = [hashtable]::Synchronized(@{})
        })
        $global:MediuxRunCache[$ramKey] = $emptyEntry
        Save-MediuxEntityCacheToDisk -CacheFile $cacheFile -EntityCache $emptyEntry
        return $emptyEntry
    }
    if ($setsResp.StatusCode -ne 200 -or -not $setsResp.Json) {
        Write-Entry -Subtext "MediUX sets list failed for TMDB $cleanTmdb (HTTP $($setsResp.StatusCode)): $($setsResp.Error)" -Path $global:configLogging -Color Yellow -log Warning
        return $null
    }

    $rawSummaries = @()
    if ($setsResp.Json.data) {
        $rawSummaries = @($setsResp.Json.data | Where-Object { $null -ne $_ -and $null -ne $_.id })
    }

    $freshEntry = [hashtable]::Synchronized(@{
        cached_at_utc = $nowUnix
        canonical_id  = $canonicalId
        not_found     = $false
        summaries     = $rawSummaries
        sets          = [hashtable]::Synchronized(@{})
    })
    $global:MediuxRunCache[$ramKey] = $freshEntry
    Save-MediuxEntityCacheToDisk -CacheFile $cacheFile -EntityCache $freshEntry
    return $freshEntry
}

function Get-MediuxSetDetailCached {
    param(
        [Parameter(Mandatory = $true)][hashtable]$EntityCache,
        [Parameter(Mandatory = $true)][ValidateSet('movie', 'show')][string]$MediaType,
        [Parameter(Mandatory = $true)][string]$TmdbId,
        [Parameter(Mandatory = $true)][string]$SetId
    )

    $sid = $SetId.Trim()
    if ($EntityCache.sets.ContainsKey($sid)) {
        return $EntityCache.sets[$sid]
    }

    $setResource = if ($MediaType -eq 'movie') { 'movie-set' } else { 'show-set' }
    $detailUrl = "https://api.mediux.io/$setResource/$sid"
    $detailResp = Invoke-MediuxApiRequest -Uri $detailUrl -TimeoutSec 25
    if ($detailResp.StatusCode -ne 200 -or -not $detailResp.Json -or -not $detailResp.Json.data) {
        return $null
    }

    $detailData = $detailResp.Json.data
    $EntityCache.sets[$sid] = $detailData
    $cacheFile = Join-Path (Get-MediuxCacheDir) "${MediaType}_$($TmdbId.Trim()).json"
    Save-MediuxEntityCacheToDisk -CacheFile $cacheFile -EntityCache $EntityCache
    return $detailData
}

function Get-MediuxAssetFromSetDetail {
    param(
        [Parameter(Mandatory = $true)][object]$SetData,
        [Parameter(Mandatory = $true)][ValidateSet('movie', 'show')][string]$MediaType,
        [Parameter(Mandatory = $true)][ValidateSet('poster', 'background', 'squareart', 'season', 'titlecard')][string]$AssetType,
        [int]$SeasonNumber = -1,
        [int]$EpisodeNumber = -1
    )

    if ($MediaType -eq 'movie') {
        $movieNode = $SetData.movie
        if (-not $movieNode) { return $null }
        switch ($AssetType) {
            'poster'     { return $movieNode.poster }
            'background' { return $movieNode.backdrop }
            'squareart'  { return $movieNode.squareArt }
            default      { return $null }
        }
    }

    $showNode = $SetData.show
    if (-not $showNode) { return $null }
    switch ($AssetType) {
        'poster'     { return $showNode.poster }
        'background' { return $showNode.backdrop }
        'squareart'  { return $showNode.squareArt }
    }

    if ($SeasonNumber -lt 0 -or -not $showNode.seasons) { return $null }
    $targetSeason = $null
    foreach ($seasonNode in @($showNode.seasons)) {
        if ($null -eq $seasonNode) { continue }
        $sNumRaw = if ($null -ne $seasonNode.seasonNumber) { $seasonNode.seasonNumber } else { $seasonNode.season_number }
        if ($null -ne $sNumRaw -and ("$sNumRaw" -match '^\d+$') -and ([int]$sNumRaw -eq $SeasonNumber)) {
            $targetSeason = $seasonNode
            break
        }
    }
    if (-not $targetSeason) { return $null }

    if ($AssetType -eq 'season') {
        return $targetSeason.poster
    }

    if ($AssetType -eq 'titlecard') {
        if ($EpisodeNumber -lt 0 -or -not $targetSeason.episodes) { return $null }
        foreach ($epNode in @($targetSeason.episodes)) {
            if ($null -eq $epNode) { continue }
            $eNumRaw = if ($null -ne $epNode.episodeNumber) { $epNode.episodeNumber } else { $epNode.episode_number }
            if ($null -ne $eNumRaw -and ("$eNumRaw" -match '^\d+$') -and ([int]$eNumRaw -eq $EpisodeNumber)) {
                return $epNode.titlecard
            }
        }
    }
    return $null
}

function Resolve-MediuxArtwork {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('movie', 'show')][string]$MediaType,
        [Parameter(Mandatory = $true)][ValidateSet('poster', 'background', 'squareart', 'season', 'titlecard')][string]$AssetType,
        [string]$TmdbId,
        [object]$LanguageOrder,
        [bool]$PreferTextless = $false,
        [bool]$OnlyTextless = $false,
        [int]$SeasonNumber = -1,
        [int]$EpisodeNumber = -1,
        [int]$MinWidth = 0,
        [int]$MinHeight = 0
    )

    if ([string]::IsNullOrWhiteSpace($TmdbId) -or $TmdbId -eq 'false') {
        Write-Entry -Subtext "Can't search on MediUX, missing TMDB ID..." -Path $global:configLogging -Color Yellow -log Warning
        return $null
    }

    $cleanTmdb = $TmdbId.Trim()
    $entityCache = Get-MediuxEntityCache -MediaType $MediaType -TmdbId $cleanTmdb
    if ($null -eq $entityCache -or $entityCache.not_found -or -not $entityCache.summaries -or $entityCache.summaries.Count -eq 0) {
        return $null
    }

    $prefCreators = @(ConvertTo-NormalizedMediuxCreators -Creators $global:MediuxPreferredCreators)
    $prefLookup = @{}
    for ($i = 0; $i -lt $prefCreators.Count; $i++) {
        $prefLookup[$prefCreators[$i].ToLower()] = $i
    }

    $summaries = @($entityCache.summaries)
    if ($global:MediuxPreferredCreatorsOnly -eq $true -and $prefCreators.Count -gt 0) {
        $summaries = @(
            $summaries | Where-Object {
                $uname = (Get-MediuxSummaryCreatorUsername -Summary $_).ToLower()
                $uname -and $prefLookup.ContainsKey($uname)
            }
        )
        if ($summaries.Count -eq 0) {
            Write-Entry -Subtext "MediUX: No sets from preferred creators for TMDB $cleanTmdb" -Path $global:configLogging -Color Cyan -log Info
            return $null
        }
    }

    # Build ordered language passes
    $langList = @()
    if ($LanguageOrder -is [string]) {
        $LanguageOrder = $LanguageOrder -split '[,\s]+'
    }
    foreach ($l in @($LanguageOrder)) {
        $cl = ("$l").Trim().ToLower()
        if ($cl -and $cl -ne 'pleasefillme' -and ($langList -notcontains $cl)) {
            $langList += $cl
        }
    }

    $passes = [System.Collections.Generic.List[object]]::new()
    if ($OnlyTextless) {
        $passes.Add([string[]]@('xx'))
    }
    elseif ($PreferTextless) {
        $nonXx = [string[]]@($langList | Where-Object { $_ -ne 'xx' })
        if ($nonXx.Count -eq 0) { $nonXx = [string[]]@('en') }
        $passes.Add([string[]]@('xx'))
        $passes.Add($nonXx)
    }
    else {
        if ($langList.Count -eq 0) { $langList = @('xx', 'en') }
        $passes.Add([string[]]$langList)
    }

    $allTargetLangs = @()
    foreach ($p in $passes) {
        foreach ($l in $p) {
            if ($allTargetLangs -notcontains $l) { $allTargetLangs += $l }
        }
    }
    $langRankMap = @{}
    for ($i = 0; $i -lt $allTargetLangs.Count; $i++) {
        $langRankMap[$allTargetLangs[$i]] = $i
    }

    $pinnedSetId = $null
    if ($MediaType -eq 'show' -and $global:MediuxSelectedSetCache -and $global:MediuxSelectedSetCache.ContainsKey("show:$cleanTmdb")) {
        $pinnedSetId = "$($global:MediuxSelectedSetCache["show:$cleanTmdb"])"
    }

    $rankedSummaries = @(
        $summaries | Sort-Object -Property @(
            @{ Expression = { if ($pinnedSetId -and "$($_.id)" -eq $pinnedSetId) { 0 } else { 1 } } },
            @{ Expression = {
                $u = (Get-MediuxSummaryCreatorUsername -Summary $_).ToLower()
                if ($u -and $prefLookup.ContainsKey($u)) { $prefLookup[$u] } else { $prefCreators.Count }
            } },
            @{ Expression = {
                $sLang = if ($_.language) { "$($_.language)".Trim().ToLower() } else { 'xx' }
                if ($langRankMap.ContainsKey($sLang)) { $langRankMap[$sLang] } else { $allTargetLangs.Count }
            } },
            @{ Expression = {
                $dl = if ($null -ne $_.downloadCount) { [double]$_.downloadCount } else { 0.0 }
                -$dl
            } },
            @{ Expression = { "$($_.updatedAt)" }; Descending = $true }
        )
    )

    $maxCandidates = if ($prefCreators.Count -gt 0) { 8 } else { 5 }
    $candidates = @($rankedSummaries | Select-Object -First $maxCandidates)

    foreach ($passLangs in $passes) {
        foreach ($targetLang in $passLangs) {
            foreach ($summary in $candidates) {
                $sid = "$($summary.id)"
                $detail = Get-MediuxSetDetailCached -EntityCache $entityCache -MediaType $MediaType -TmdbId $cleanTmdb -SetId $sid
                if (-not $detail) { continue }

                $asset = Get-MediuxAssetFromSetDetail -SetData $detail -MediaType $MediaType -AssetType $AssetType -SeasonNumber $SeasonNumber -EpisodeNumber $EpisodeNumber
                if (-not $asset -or [string]::IsNullOrWhiteSpace($asset.id)) { continue }

                $assetLang = if ($asset.language) { "$($asset.language)".Trim().ToLower() } else { 'xx' }
                if ($assetLang -ne $targetLang) { continue }

                if ($global:WidthHeightFilter -eq 'true' -and ($MinWidth -gt 0 -or $MinHeight -gt 0)) {
                    $w = if ($null -ne $asset.width) { [int]$asset.width } else { 0 }
                    $h = if ($null -ne $asset.height) { [int]$asset.height } else { 0 }
                    if ($w -gt 0 -and $h -gt 0 -and ($w -lt $MinWidth -or $h -lt $MinHeight)) {
                        continue
                    }
                }

                $assetUrl = "https://img.mediux.io/assets/jpg/$($asset.id).jpg"
                $creatorName = Get-MediuxSummaryCreatorUsername -Summary $summary
                if ([string]::IsNullOrWhiteSpace($creatorName)) { $creatorName = "Unknown" }

                $global:MediuxAssetChangeUrl = "https://mediux.pro/sets/$sid"
                if ($assetLang -eq 'xx') {
                    $global:TextlessPoster = $true
                    $global:PosterWithText = $false
                    $global:MediuxAssetTextLang = $null
                }
                else {
                    $global:TextlessPoster = $false
                    $global:PosterWithText = $true
                    $global:MediuxAssetTextLang = $assetLang
                }

                if ($MediaType -eq 'show' -and $global:MediuxSelectedSetCache -and -not $global:MediuxSelectedSetCache.ContainsKey("show:$cleanTmdb")) {
                    $global:MediuxSelectedSetCache["show:$cleanTmdb"] = $sid
                }

                Write-Entry -Subtext "Found $AssetType (lang: $assetLang, creator: $creatorName, set: #$sid) on MediUX" -Path $global:configLogging -Color Blue -log Info
                return $assetUrl
            }
        }
    }

    return $null
}

function GetMediuxMoviePoster {
    Write-Entry -Subtext "Searching on MediUX for a movie poster - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    return (Resolve-MediuxArtwork -MediaType 'movie' -AssetType 'poster' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredLanguageOrder -PreferTextless ([bool]($global:PosterPreferTextless -eq $true)) -OnlyTextless ([bool]($global:PosterOnlyTextless -eq $true)) -MinWidth ([int]($global:PosterMinWidth -as [int])) -MinHeight ([int]($global:PosterMinHeight -as [int])))
}

function GetMediuxMovieBackground {
    Write-Entry -Subtext "Searching on MediUX for a movie background - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    return (Resolve-MediuxArtwork -MediaType 'movie' -AssetType 'background' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredBackgroundLanguageOrder -PreferTextless ([bool]($global:BackgroundPreferTextless -eq $true)) -OnlyTextless ([bool]($global:BackgroundOnlyTextless -eq $true)) -MinWidth ([int]($global:BgTcMinWidth -as [int])) -MinHeight ([int]($global:BgTcMinHeight -as [int])))
}

function GetMediuxMovieSquareArt {
    Write-Entry -Subtext "Searching on MediUX for movie Square Art - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    return (Resolve-MediuxArtwork -MediaType 'movie' -AssetType 'squareart' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredSquareArtLanguageOrder -PreferTextless ([bool]($global:SquareArtPreferTextless -eq $true)) -OnlyTextless ([bool]($global:SquareArtOnlyTextless -eq $true)))
}

function GetMediuxShowPoster {
    Write-Entry -Subtext "Searching on MediUX for a show poster - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    return (Resolve-MediuxArtwork -MediaType 'show' -AssetType 'poster' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredLanguageOrder -PreferTextless ([bool]($global:PosterPreferTextless -eq $true)) -OnlyTextless ([bool]($global:PosterOnlyTextless -eq $true)) -MinWidth ([int]($global:PosterMinWidth -as [int])) -MinHeight ([int]($global:PosterMinHeight -as [int])))
}

function GetMediuxShowBackground {
    Write-Entry -Subtext "Searching on MediUX for a show background - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    return (Resolve-MediuxArtwork -MediaType 'show' -AssetType 'background' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredBackgroundLanguageOrder -PreferTextless ([bool]($global:BackgroundPreferTextless -eq $true)) -OnlyTextless ([bool]($global:BackgroundOnlyTextless -eq $true)) -MinWidth ([int]($global:BgTcMinWidth -as [int])) -MinHeight ([int]($global:BgTcMinHeight -as [int])))
}

function GetMediuxShowSquareArt {
    Write-Entry -Subtext "Searching on MediUX for show Square Art - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    return (Resolve-MediuxArtwork -MediaType 'show' -AssetType 'squareart' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredSquareArtLanguageOrder -PreferTextless ([bool]($global:SquareArtPreferTextless -eq $true)) -OnlyTextless ([bool]($global:SquareArtOnlyTextless -eq $true)))
}

function GetMediuxSeasonPoster {
    Write-Entry -Subtext "Searching on MediUX for Season '$global:SeasonNumber' poster - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    $sNum = if ("$global:SeasonNumber" -match '^\d+$') { [int]$global:SeasonNumber } else { -1 }
    return (Resolve-MediuxArtwork -MediaType 'show' -AssetType 'season' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredSeasonLanguageOrder -PreferTextless ([bool]($global:SeasonPreferTextless -eq $true)) -OnlyTextless ([bool]($global:SeasonOnlyTextless -eq $true)) -SeasonNumber $sNum -MinWidth ([int]($global:PosterMinWidth -as [int])) -MinHeight ([int]($global:PosterMinHeight -as [int])))
}

function GetMediuxTitleCard {
    Write-Entry -Subtext "Searching on MediUX for: $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card - TMDBID: $global:tmdbid" -Path $global:configLogging -Color Cyan -log Info
    $sNum = if ("$global:season_number" -match '^\d+$') { [int]$global:season_number } else { -1 }
    $eNum = if ("$global:episodenumber" -match '^\d+$') { [int]$global:episodenumber } else { -1 }
    return (Resolve-MediuxArtwork -MediaType 'show' -AssetType 'titlecard' -TmdbId $global:tmdbid -LanguageOrder $global:PreferredTCLanguageOrder -PreferTextless ([bool]($global:TCPreferTextless -eq $true)) -OnlyTextless ([bool]($global:TCOnlyTextless -eq $true)) -SeasonNumber $sNum -EpisodeNumber $eNum -MinWidth ([int]($global:BgTcMinWidth -as [int])) -MinHeight ([int]($global:BgTcMinHeight -as [int])))
}
