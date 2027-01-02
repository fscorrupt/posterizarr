function Invoke-SiloApi {
    param([string]$Path, [hashtable]$Query = @{}, [switch]$Profile, [string]$Method = 'Get', [string]$Body = '')
    $uri = "$($OtherMediaServerUrl.TrimEnd('/'))/api/v2$Path"
    if ($Query.Count) {
        $pairs = foreach ($key in $Query.Keys) {
            "{0}={1}" -f [uri]::EscapeDataString($key), [uri]::EscapeDataString([string]$Query[$key])
        }
        $uri += '?' + ($pairs -join '&')
    }
    $requestHeaders = @{ Authorization = "Bearer $OtherMediaServerApiKey" }
    if ($Profile) { $requestHeaders['X-Profile-Id'] = $global:SiloProfileId }
    if ($Body) { $requestHeaders['Content-Type'] = 'application/json' }
    if ($null -eq $global:SiloMinIntervalMs) { $global:SiloMinIntervalMs = 0 }
    if ($null -eq $global:SiloRateLimitRetries) { $global:SiloRateLimitRetries = 0 }
    $attempt = 0
    while ($true) {
        if ($attempt -eq 0 -and $global:SiloMinIntervalMs -gt 0 -and $global:SiloNextRequestUtc) {
            $waitMs = [int][Math]::Ceiling(($global:SiloNextRequestUtc - [DateTime]::UtcNow).TotalMilliseconds)
            if ($waitMs -gt 0) {
                Start-Sleep -Milliseconds $waitMs
            }
        }
        if ($global:SiloMinIntervalMs -gt 0) {
            $global:SiloNextRequestUtc = [DateTime]::UtcNow.AddMilliseconds($global:SiloMinIntervalMs)
        }
        try {
            $irmParams = @{
                Uri = $uri
                Headers = $requestHeaders
                Method = $Method
                MaximumRedirection = 0
                TimeoutSec = 45
                ErrorAction = 'Stop'
            }
            if ($Body) { $irmParams['Body'] = $Body }
            return Invoke-RestMethod @irmParams
        } catch {
            $response = $_.Exception.Response
            $status = if ($response) { [int]$response.StatusCode } else { 0 }
            # Reads are idempotent, so rate-limited requests can be retried safely
            if ($status -eq 429 -and $attempt -lt 5) {
                $attempt++
                $global:SiloRateLimitRetries++
                $retryAfter = 0
                if ($response.Headers -and $response.Headers.RetryAfter) {
                    if ($response.Headers.RetryAfter.Delta) {
                        $retryAfter = $response.Headers.RetryAfter.Delta.TotalSeconds
                    } elseif ($response.Headers.RetryAfter.Date) {
                        $retryAfter = ($response.Headers.RetryAfter.Date.UtcDateTime - [DateTime]::UtcNow).TotalSeconds
                    }
                }
                $delay = if ($retryAfter -gt 0) { [Math]::Min([int][Math]::Ceiling($retryAfter), 60) } else { [Math]::Min(2 * $attempt, 60) }
                if ($global:SiloMinIntervalMs -le 0) {
                    $global:SiloMinIntervalMs = 250
                    Write-Entry -Subtext "Silo rate limit hit; enabling adaptive request pacing (250ms between requests) and retrying automatically." -Path $global:configLogging -Color Cyan -log Info
                } else {
                    $global:SiloMinIntervalMs = [Math]::Min($global:SiloMinIntervalMs + 100, 1000)
                    if ($attempt -ge 2) {
                        Write-Entry -Subtext "Silo rate limit hit at $Path. Retrying in ${delay}s... (Attempt $attempt/5, pacing: $($global:SiloMinIntervalMs)ms)" -Path $global:configLogging -Color Yellow -log Warning
                    } else {
                        Write-Entry -Subtext "Silo rate limit hit at $Path. Retrying in ${delay}s... (Attempt $attempt/5, pacing: $($global:SiloMinIntervalMs)ms)" -Path $global:configLogging -Color White -log Debug
                    }
                }
                $global:SiloNextRequestUtc = [DateTime]::UtcNow.AddSeconds($delay)
                Start-Sleep -Seconds $delay
                continue
            }
            throw "Silo API read failed at $Path ($($_.Exception.Response.StatusCode)); verify access and server availability."
        }
    }
}

function Get-SiloCollection {
    param([string]$Path, [hashtable]$Query = @{}, [switch]$Profile)
    $result = [System.Collections.Generic.List[object]]::new()
    $seen = [System.Collections.Generic.HashSet[string]]::new()
    do {
        $page = Invoke-SiloApi -Path $Path -Query $Query -Profile:$Profile
        if ($null -eq $page.items) { throw 'Silo returned an invalid collection.' }
        foreach ($item in $page.items) { $result.Add($item) }
        if (-not $page.page.has_more) { break }
        $cursor = [string]$page.page.next_cursor
        if (-not $cursor -or -not $seen.Add($cursor)) { throw 'Silo returned an invalid continuation cursor.' }
        $Query['cursor'] = $cursor
    } while ($true)
    return $result.ToArray()
}

function Resolve-SiloArtworkUrl {
    param([string]$Reference)
    if (-not $Reference) { return $null }
    $base = [uri]($OtherMediaServerUrl.TrimEnd('/') + '/')
    $resolved = if ($Reference.StartsWith('/api/v2/')) { [uri]($OtherMediaServerUrl.TrimEnd('/') + $Reference) } else { [uri]::new($base, $Reference) }
    if ($resolved.Authority -ne $base.Authority -or $resolved.Scheme -ne $base.Scheme -or $resolved.UserInfo) {
        Write-Entry -Subtext "Ignoring Silo artwork reference that is not served by the configured server (host: $($resolved.Authority))." -Path $global:configLogging -Color Yellow -log Warning
        return $null
    }
    return $resolved.AbsoluteUri
}

function Get-SiloItemsBatchMap {
    param([string[]]$ContentIds, [string]$LibraryId = '')
    $map = @{}
    if (-not $ContentIds -or $ContentIds.Count -eq 0) { return $map }
    $chunkSize = 100
    for ($offset = 0; $offset -lt $ContentIds.Count; $offset += $chunkSize) {
        $end = [Math]::Min($offset + $chunkSize - 1, $ContentIds.Count - 1)
        $chunk = @($ContentIds[$offset..$end])
        $payload = @{ ids = $chunk }
        if ($LibraryId) { $payload['library_id'] = $LibraryId }
        $body = $payload | ConvertTo-Json -Compress
        $resp = Invoke-SiloApi -Path '/catalog/items/batch' -Query @{ image_size = 'original' } -Method 'Post' -Body $body -Profile
        if ($resp -and $resp.items) {
            foreach ($entry in $resp.items) {
                if ($entry.content_id) {
                    $map[[string]$entry.content_id] = $entry
                }
            }
        }
    }
    return $map
}

function Initialize-SiloSession {
    $info = Invoke-SiloApi -Path '/system/info'
    if ($info.api_major -ne 2) { throw 'Silo API v2 is required.' }
    if (-not $global:SiloProfileId) {
        $profiles = @(Get-SiloCollection -Path '/profiles')
        $primary = @($profiles | Where-Object is_primary)
        if ($primary.Count -eq 1) { $global:SiloProfileId = [string]$primary[0].id }
        elseif ($profiles.Count -eq 1) { $global:SiloProfileId = [string]$profiles[0].id }
        else { throw 'Set SiloProfileId to the primary household profile.' }
    }
    $global:SiloItems = @{}
    $global:SiloItemsById = @{}
    $global:SiloEpisodesBySeriesLib = @{}
    $global:SiloEpisodeByKey = @{}
    $global:SiloSeasons = @{}
    $libraries = [System.Collections.Generic.List[object]]::new()
    foreach ($library in (Get-SiloCollection -Path '/user/libraries')) {
        if ($library.type -notin @('movies', 'series') -or $library.name -in $LibstoExclude) { continue }
        $libraries.Add([pscustomobject]@{
            Name = $library.name; ItemId = [string]$library.id
            CollectionType = if ($library.type -eq 'movies') { 'movies' } else { 'tvshows' }
            Locations = @()
        })
    }
    $global:SiloLibraries = $libraries.ToArray()
    Write-Entry -Message "Silo $($info.server_version): $($libraries.Count) libraries available (fast session mode)." -Path $global:configLogging -Color Cyan -log Info
    return $info
}

function Resolve-SiloArrItemFast {
    param([hashtable]$Trigger)
    $isShow = $Trigger['arr_platform'] -eq 'Sonarr'
    $siloType = if ($isShow) { 'series' } else { 'movie' }
    $refs = [System.Collections.Generic.List[hashtable]]::new()
    $tvdb = if ($isShow) { $Trigger['arr_series_tvdb'] } else { $Trigger['arr_movie_tvdb'] }
    $tmdb = if ($isShow) { $Trigger['arr_series_tmdb'] } else { $Trigger['arr_movie_tmdb'] }
    $imdb = if ($isShow) { $Trigger['arr_series_imdb'] } else { $Trigger['arr_movie_imdb'] }
    if ($tvdb) { $refs.Add(@{ tvdb_id = [string]$tvdb }) }
    if ($imdb) { $refs.Add(@{ imdb_id = [string]$imdb }) }
    if ($tmdb) { $refs.Add(@{ tmdb_id = [string]$tmdb; type = $siloType }) }
    if ($refs.Count -eq 0) { return $false }

    $body = @{ items = $refs.ToArray() } | ConvertTo-Json -Depth 4 -Compress
    $lookup = Invoke-SiloApi -Path '/admin/catalog/items/lookup' -Method 'Post' -Body $body
    $matchedRows = @($lookup.items | Where-Object { $_.type -eq $siloType })
    if ($matchedRows.Count -eq 0) { return $false }

    $libById = @{}
    foreach ($lib in @($global:SiloLibraries)) { $libById[[string]$lib.ItemId] = $lib }

    $loaded = 0
    foreach ($row in $matchedRows) {
        $encodedId = [uri]::EscapeDataString([string]$row.content_id)
        $targetLibIds = @($row.library_ids | Where-Object { $libById.ContainsKey([string]$_) })
        if ($targetLibIds.Count -eq 0) { continue }
        $detail = Invoke-SiloApi -Path "/catalog/items/$encodedId" -Query @{ image_size = 'original' } -Profile
        $allFiles = @(Get-SiloCollection -Path "/admin/items/$encodedId/files" -Query @{ limit = 200 })
        if ($isShow) {
            foreach ($season in (Get-SiloCollection -Path "/catalog/series/$encodedId/seasons" -Query @{ image_size = 'original' } -Profile)) {
                $global:SiloSeasons["$($row.content_id):$($season.season_number)"] = $season
            }
        }
        foreach ($libId in $targetLibIds) {
            $lib = $libById[[string]$libId]
            $file = $allFiles | Where-Object { [string]$_.library_id -eq [string]$libId } | Select-Object -Last 1
            $path = $file.file_path
            $root = $file.observed_root_path
            if ($isShow) {
                $path = @($detail.folder_paths)[0]
                $root = $path
            }
            $libraryRoot = if ($root) { ($root -replace '\\', '/') -replace '/[^/]+/?$', '' } else { '' }
            $item = [pscustomobject]@{
                Id = [string]$row.content_id; Name = $row.title; OriginalTitle = $detail.original_title
                Type = if ($isShow) { 'Series' } else { 'Movie' }; ProductionYear = $row.year; Path = $path; Overview = $detail.overview
                ProviderIds = @{ Imdb = $row.imdb_id; Tmdb = $row.tmdb_id; Tvdb = $row.tvdb_id }
                ImageTags = @{ Primary = (Resolve-SiloArtworkUrl $detail.poster_url); Logo = (Resolve-SiloArtworkUrl $detail.logo_url) }
                BackdropImageTags = @((Resolve-SiloArtworkUrl $detail.backdrop_url))
                Width = 0; Height = 0; MediaStreams = @()
                SiloLibraryId = [string]$lib.ItemId; SiloLibraryName = $lib.Name; SiloLibraryRoot = $libraryRoot
            }
            $global:SiloItems["$($lib.ItemId):$($row.content_id)"] = $item
            $global:SiloItemsById[$item.Id] = $item
            $loaded++
        }
    }
    if ($loaded -gt 0) {
        Write-Entry -Message "Silo fast lookup resolved $loaded item(s) without scanning full catalog." -Path $global:configLogging -Color Cyan -log Info
        return $true
    }
    return $false
}

function Initialize-SiloCatalog {
    $info = Invoke-SiloApi -Path '/system/info'
    if ($info.api_major -ne 2) { throw 'Silo API v2 is required.' }
    if (-not $global:SiloProfileId) {
        $profiles = @(Get-SiloCollection -Path '/profiles')
        $primary = @($profiles | Where-Object is_primary)
        if ($primary.Count -eq 1) { $global:SiloProfileId = [string]$primary[0].id }
        elseif ($profiles.Count -eq 1) { $global:SiloProfileId = [string]$profiles[0].id }
        else { throw 'Set SiloProfileId to the primary household profile.' }
    }
    $global:SiloItems = @{}
    $global:SiloItemsById = @{}
    $global:SiloEpisodesBySeriesLib = @{}
    $global:SiloEpisodeByKey = @{}
    $global:SiloSeasons = @{}
    $libraries = [System.Collections.Generic.List[object]]::new()
    foreach ($library in (Get-SiloCollection -Path '/user/libraries')) {
        if ($library.type -notin @('movies', 'series') -or $library.name -in $LibstoExclude) { continue }
        $locations = [System.Collections.Generic.HashSet[string]]::new()
        $rows = @(Get-SiloCollection -Path '/admin/catalog/items' -Query @{ library_id = $library.id; limit = 200 })
        foreach ($row in ($rows | Where-Object type -eq 'series')) {
            $encodedId = [uri]::EscapeDataString([string]$row.content_id)
            foreach ($season in (Get-SiloCollection -Path "/catalog/series/$encodedId/seasons" -Query @{ image_size = 'original' } -Profile)) {
                $global:SiloSeasons["$($row.content_id):$($season.season_number)"] = $season
            }
        }
        # Batch-fetch episode artwork/metadata (up to 100 per POST) to avoid thousands of per-episode GET requests
        $episodeIds = @($rows | Where-Object type -eq 'episode' | ForEach-Object { [string]$_.content_id } | Select-Object -Unique)
        $episodeBatchMap = @{}
        if ($episodeIds.Count -gt 0) {
            try {
                $episodeBatchMap = Get-SiloItemsBatchMap -ContentIds $episodeIds -LibraryId ([string]$library.id)
            } catch {
                Write-Entry -Subtext "Silo batch endpoint unavailable for library '$($library.name)'; falling back to per-episode requests." -Path $global:configLogging -Color Yellow -log Warning
                $episodeBatchMap = @{}
            }
        }
        foreach ($row in $rows) {
            $encodedId = [uri]::EscapeDataString([string]$row.content_id)
            $detail = if ($row.type -eq 'episode' -and $episodeBatchMap.ContainsKey([string]$row.content_id)) {
                $episodeBatchMap[[string]$row.content_id]
            } else {
                Invoke-SiloApi -Path "/catalog/items/$encodedId" -Query @{ image_size = 'original' } -Profile
            }
            $episodeStillUrl = if ($detail.still_url) { $detail.still_url } elseif ($detail.poster_is_episode_still -eq $false) { $null } else { $detail.poster_url }
            $files = if ($row.type -eq 'episode') { @() } else {
                @(Get-SiloCollection -Path "/admin/items/$encodedId/files" -Query @{ limit = 200 } | Where-Object { $_.library_id -eq $library.id })
            }
            $file = $files | Select-Object -Last 1
            $version = $row.versions | Where-Object { $_.library_id -eq $library.id } | Select-Object -First 1
            $path = $file.file_path
            $root = $file.observed_root_path
            if ($row.type -eq 'series') {
                $path = @($detail.folder_paths)[0]
                $root = $path
            }
            $libraryRoot = if ($root) { ($root -replace '\\', '/') -replace '/[^/]+/?$', '' } else { '' }
            if ($libraryRoot -and $row.type -ne 'episode') { [void]$locations.Add($libraryRoot) }
            $season = $global:SiloSeasons["$($row.series_id):$($row.season_number)"]
            $height = if ($version.resolution -match '^(\d+)p$') { [int]$Matches[1] } else { 0 }
            $range = switch ($version.dynamic_range) {
                'dolby_vision' { 'DOVI' }
                'hdr10' { 'HDR10' }
                'hdr10_plus' { 'HDR10' }
                'hlg' { 'HDR' }
                default { 'None' }
            }
            $type = switch ($row.type) { 'movie' { 'Movie' } 'series' { 'Series' } 'episode' { 'Episode' } }
            $item = [pscustomobject]@{
                Id = [string]$row.content_id; Name = $row.title; OriginalTitle = $detail.original_title
                Type = $type; ProductionYear = $row.year; Path = $path; Overview = $detail.overview
                ProviderIds = @{ Imdb = $row.imdb_id; Tmdb = $row.tmdb_id; Tvdb = $row.tvdb_id }
                ImageTags = @{ Primary = (Resolve-SiloArtworkUrl $(if ($row.type -eq 'episode') { $episodeStillUrl } elseif ($detail.still_url) { $detail.still_url } else { $detail.poster_url })); Logo = (Resolve-SiloArtworkUrl $detail.logo_url) }
                BackdropImageTags = @((Resolve-SiloArtworkUrl $detail.backdrop_url))
                Width = if ($height) { [int]($height * 16 / 9) } else { 0 }; Height = $height
                MediaStreams = @([pscustomobject]@{ Type = 'Video'; VideoRangeType = $range; Width = 0; Height = $height })
                SeriesId = $row.series_id; SeasonId = $season.content_id; SeasonName = "Season $($row.season_number)"
                ParentIndexNumber = $row.season_number; IndexNumber = $row.episode_number
                SeriesPrimaryImageTag = (Resolve-SiloArtworkUrl $season.poster_url)
                SiloLibraryId = [string]$library.id; SiloLibraryName = $library.name; SiloLibraryRoot = $libraryRoot
            }
            $global:SiloItems["$($library.id):$($row.content_id)"] = $item
            if (-not $global:SiloItemsById.ContainsKey($item.Id)) {
                $global:SiloItemsById[$item.Id] = $item
            }
            if ($type -eq 'Episode' -and $item.SeriesId) {
                $seriesLibKey = "$($item.SiloLibraryId):$($item.SeriesId)"
                if (-not $global:SiloEpisodesBySeriesLib.ContainsKey($seriesLibKey)) {
                    $global:SiloEpisodesBySeriesLib[$seriesLibKey] = [System.Collections.Generic.List[object]]::new()
                }
                $global:SiloEpisodesBySeriesLib[$seriesLibKey].Add($item)
                if ($null -ne $item.ParentIndexNumber -and $null -ne $item.IndexNumber) {
                    $global:SiloEpisodeByKey["$seriesLibKey`:$([int]$item.ParentIndexNumber)`:$([int]$item.IndexNumber)"] = $item
                }
            }
        }
        $libraries.Add([pscustomobject]@{
            Name = $library.name; ItemId = [string]$library.id
            CollectionType = if ($library.type -eq 'movies') { 'movies' } else { 'tvshows' }
            Locations = @($locations)
        })
    }
    $global:SiloLibraries = $libraries.ToArray()
    $pacingSummary = if ($global:SiloRateLimitRetries -gt 0) { " (adaptive pacing: $($global:SiloMinIntervalMs)ms, $($global:SiloRateLimitRetries) rate-limit retries handled)" } else { '' }
    Write-Entry -Message "Silo $($info.server_version): $($libraries.Count) libraries available.$pacingSummary" -Path $global:configLogging -Color Cyan -log Info
}

function Get-SiloArrEntries {
    param([hashtable]$Trigger)
    $fastResolved = $false
    if ($global:SiloItems.Count -eq 0) {
        try { $fastResolved = Resolve-SiloArrItemFast -Trigger $Trigger }
        catch {
            Write-Entry -Subtext "Silo fast lookup failed ($($_.Exception.Message)); falling back to full catalog scan." -Path $global:configLogging -Color Yellow -log Warning
            $fastResolved = $false
        }
        if (-not $fastResolved) { Initialize-SiloCatalog }
    }
    $isShow = $Trigger['arr_platform'] -eq 'Sonarr'
    if ($Trigger['arr_platform'] -notin @('Sonarr', 'Radarr')) { throw 'Unsupported Silo Arr platform.' }
    $title = if ($isShow) { $Trigger['arr_series_title'] } else { $Trigger['arr_movie_title'] }
    $year = if ($isShow) { $Trigger['arr_sonarr_series_year'] } else { $Trigger['arr_movie_year'] }
    $arrPath = if ($isShow) { $Trigger['arr_series_path'] } else { $Trigger['arr_movie_path'] }
    $nativeType = if ($isShow) { 'Series' } else { 'Movie' }
    if ($fastResolved) {
        # Exact match already resolved by external provider IDs; avoid failing on localized title differences
        $items = @($global:SiloItems.Values | Where-Object {
            $_.Type -eq $nativeType -and $_.SiloLibraryName -notin $LibstoExclude
        })
    } else {
        $items = @($global:SiloItems.Values | Where-Object {
            $_.Type -eq $nativeType -and $_.Name -eq $title -and $_.SiloLibraryName -notin $LibstoExclude -and
            ((-not $year) -or $_.ProductionYear -eq $year)
        })
    }
    if ($arrPath) {
        $folder = (($arrPath -replace '\\', '/').TrimEnd('/') -split '/')[-1]
        $pathMatches = @($items | Where-Object {
            $itemPath = ($_.Path -replace '\\', '/').TrimEnd('/')
            $itemFolder = if ($isShow) { ($itemPath -split '/')[-1] } else { (($itemPath -replace '/[^/]+$', '') -split '/')[-1] }
            $itemFolder -eq $folder
        })
        if ($pathMatches.Count) { $items = $pathMatches }
    }
    if (-not $items.Count) { throw "Silo Arr item '$title' was not found in included libraries." }
    if (@($items.Id | Select-Object -Unique).Count -gt 1) { throw "Silo Arr item '$title' is ambiguous; check title, year and media paths." }
    foreach ($item in $items) {
        $path = ($item.Path -replace '\\', '/').TrimEnd('/')
        $root = if ($isShow) { ($path -split '/')[-1] } else { (($path -replace '/[^/]+$', '') -split '/')[-1] }
        $seasons = @($global:SiloSeasons.GetEnumerator() | Where-Object { $_.Key.StartsWith("$($item.Id):") } | ForEach-Object Value | Sort-Object season_number)
        if ($isShow -and $null -ne $Trigger['arr_episode_season']) {
            $seasons = @($seasons | Where-Object { $_.season_number -eq $Trigger['arr_episode_season'] })
        }
        [pscustomobject]@{
            'Library Name' = $item.SiloLibraryName; 'Library Type' = $item.Type; 'Library Language' = 'en'
            Id = $item.Id; title = $item.Name; originalTitle = $item.OriginalTitle; year = $item.ProductionYear
            imdbid = $item.ProviderIds.Imdb; tmdbid = $item.ProviderIds.Tmdb; tvdbid = $item.ProviderIds.Tvdb
            Path = $item.SiloLibraryRoot; RootFoldername = $root; extraFolder = $null; Labels = ''
            OtherMediaServerPosterUrl = $item.ImageTags.Primary
            OtherMediaServerBackgroundUrl = ($item.BackdropImageTags -join ',')
            SeasonRatingKeys = ($seasons.content_id -join ','); seasonNumbers = ($seasons.season_number -join ',')
            OtherMediaServerSeasonUrls = (($seasons | ForEach-Object { Resolve-SiloArtworkUrl $_.poster_url }) -join ',')
        }
    }
}

function Get-SiloArtworkEntries {
    foreach ($item in $global:SiloItems.Values) {
        if ($item.Type -notin @('Movie', 'Series') -or $item.SiloLibraryName -in $LibstoExclude) { continue }
        $selectedLibrary = if ($RestoreLibrary) { $RestoreLibrary } else { $LibraryName }
        if ($selectedLibrary -and $selectedLibrary -ne 'all' -and $item.SiloLibraryName -ne $selectedLibrary) { continue }
        $path = ($item.Path -replace '\\', '/').TrimEnd('/')
        $folder = if ($item.Type -eq 'Series') { ($path -split '/')[-1] } else { (($path -replace '/[^/]+$', '') -split '/')[-1] }
        if (-not $folder -or $folder -in @('.', '..') -or $item.SiloLibraryName -match '[/\\:]') { throw 'Invalid Silo artwork backup folder.' }
        if ($RestoreItem -and $RestoreItem -notin @($item.Name, $item.OriginalTitle, $folder)) { continue }
        $directory = if ($LibraryFolders -eq 'true') { Join-Path (Join-Path $BackupPath $item.SiloLibraryName) $folder } else { $BackupPath }
        $backupRoot = [IO.Path]::GetFullPath($BackupPath).TrimEnd([IO.Path]::DirectorySeparatorChar)
        $resolvedDirectory = [IO.Path]::GetFullPath($directory)
        if ($resolvedDirectory -ne $backupRoot -and -not $resolvedDirectory.StartsWith($backupRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) {
            throw 'Silo artwork backup path is outside the configured backup folder.'
        }
        $slots = @(
            @{ Type = 'poster'; ImageType = 'Primary'; Name = 'poster.jpg'; FlatName = "$folder.jpg"; Url = $item.ImageTags.Primary },
            @{ Type = 'background'; ImageType = 'Backdrop'; Name = 'background.jpg'; FlatName = "$($folder)_background.jpg"; Url = @($item.BackdropImageTags)[0] },
            @{ Type = 'logo'; ImageType = 'Logo'; Name = 'logo.png'; FlatName = "$($folder)_logo.png"; Url = $item.ImageTags.Logo }
        )
        foreach ($slot in $slots) {
            [pscustomobject]@{ Id = $item.Id; MediaType = $item.Type; Type = $slot.Type; ImageType = $slot.ImageType
                Url = $slot.Url; Path = (Join-Path $directory $(if ($LibraryFolders -eq 'true') { $slot.Name } else { $slot.FlatName })) }
        }
        if ($item.Type -eq 'Series') {
            foreach ($season in ($global:SiloSeasons.GetEnumerator() | Where-Object { $_.Key.StartsWith("$($item.Id):") } | ForEach-Object Value)) {
                $number = '{0:D2}' -f [int]$season.season_number
                $filename = if ($LibraryFolders -eq 'true') { "Season$number.jpg" } else { "$($folder)_season$number.jpg" }
                [pscustomobject]@{ Id = $season.content_id; MediaType = 'Season'; Type = 'season'; ImageType = 'Primary'
                    Url = (Resolve-SiloArtworkUrl $season.poster_url); Path = (Join-Path $directory $filename) }
            }
            $seriesLibKey = "$($item.SiloLibraryId):$($item.Id)"
            $seriesEpisodes = if ($global:SiloEpisodesBySeriesLib -and $global:SiloEpisodesBySeriesLib.ContainsKey($seriesLibKey)) {
                $global:SiloEpisodesBySeriesLib[$seriesLibKey]
            } else { @() }
            foreach ($episode in $seriesEpisodes) {
                if ($null -eq $episode.ParentIndexNumber -or $null -eq $episode.IndexNumber) { continue }
                $snum = '{0:D2}' -f [int]$episode.ParentIndexNumber
                $epnum = '{0:D2}' -f [int]$episode.IndexNumber
                $filename = if ($LibraryFolders -eq 'true') { "S${snum}E${epnum}.jpg" } else { "$($folder)_S${snum}E${epnum}.jpg" }
                [pscustomobject]@{ Id = $episode.Id; MediaType = 'Episode'; Type = 'titlecard'; ImageType = 'Still'
                    Url = $episode.ImageTags.Primary; Path = (Join-Path $directory $filename) }
            }
        }
    }
    foreach ($collection in (Get-SiloCollection -Path '/admin/collections' -Query @{ limit = 200 })) {
        $libraryIds = @($collection.library_id) + @($collection.library_ids)
        $libraries = @($global:SiloLibraries | Where-Object { $_.ItemId -in $libraryIds -and $_.Name -notin $LibstoExclude })
        foreach ($library in $libraries) {
            $selectedLibrary = if ($RestoreLibrary) { $RestoreLibrary } else { $LibraryName }
            if ($selectedLibrary -and $selectedLibrary -ne 'all' -and $selectedLibrary -ne $library.Name) { continue }
            $folder = ([string]$collection.title -replace '[\\/:*?"<>|]', '_').Trim()
            if (-not $folder -or $folder -in @('.', '..') -or $library.Name -in @('.', '..') -or $library.Name -match '[/\\:]') { throw 'Invalid Silo collection backup folder.' }
            if ($RestoreItem -and $RestoreItem -notin @($collection.title, $folder)) { continue }
            $directory = if ($LibraryFolders -eq 'true') { Join-Path (Join-Path (Join-Path $BackupPath $library.Name) 'Collections') $folder } else { Join-Path $BackupPath 'Collections' }
            foreach ($slot in @(@{ Type = 'poster'; ImageType = 'Primary'; Name = 'poster.jpg'; FlatName = "$folder.jpg"; Url = $collection.poster_url },
                                 @{ Type = 'background'; ImageType = 'Backdrop'; Name = 'background.jpg'; FlatName = "$($folder)_background.jpg"; Url = $collection.backdrop_url })) {
                [pscustomobject]@{ Id = $collection.id; MediaType = 'Collection'; Type = $slot.Type; ImageType = $slot.ImageType
                    Url = (Resolve-SiloArtworkUrl $slot.Url); Path = (Join-Path $directory $(if ($LibraryFolders -eq 'true') { $slot.Name } else { $slot.FlatName })) }
            }
        }
    }
}

function Invoke-SiloArtworkBackup {
    $global:Mode = 'backup'
    foreach ($entry in Get-SiloArtworkEntries) {
        if (-not $entry.Url -or (Test-Path -LiteralPath $entry.Path)) { continue }
        $safeUrl = Resolve-SiloArtworkUrl $entry.Url
        if (-not $safeUrl) { continue }
        $parent = Split-Path $entry.Path -Parent
        [void](New-Item -ItemType Directory -Path $parent -Force)
        $temporary = "$($entry.Path).$([guid]::NewGuid().ToString('N')).tmp"
        try {
            Invoke-WebRequest -Uri $safeUrl -OutFile $temporary -MaximumRedirection 0 -TimeoutSec 60 -ErrorAction Stop
            Move-Item -LiteralPath $temporary -Destination $entry.Path -ErrorAction Stop
            $global:posterCount = Increment-GlobalStat 'posterCount'
        } finally {
            if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
        }
    }
}

function Invoke-SiloArtworkRestore {
    $global:Mode = 'restore'
    foreach ($entry in Get-SiloArtworkEntries) {
        if ($RestoreType -and $RestoreType -ne $entry.Type) { continue }
        if (Test-Path -LiteralPath $entry.Path -PathType Leaf) {
            if ($entry.MediaType -eq 'Collection') {
                $slot = if ($entry.ImageType -eq 'Backdrop') { 'backdrop' } else { 'poster' }
                Send-SiloCollectionArtwork -CollectionId $entry.Id -ImagePath $entry.Path -Type $slot
            } else {
                Send-SiloArtwork -ItemId $entry.Id -ImageType $entry.ImageType -ImagePath $entry.Path
            }
        }
    }
}

function Reset-SiloArtwork {
    param([string]$ItemId, [ValidateSet('poster', 'backdrop', 'logo', 'still')][string]$Type = 'poster')
    $item = if ($global:SiloItemsById -and $global:SiloItemsById.ContainsKey($ItemId)) {
        $global:SiloItemsById[$ItemId]
    } else {
        $global:SiloItems.Values | Where-Object Id -eq $ItemId | Select-Object -First 1
    }
    $knownSeason = $global:SiloSeasons.Values | Where-Object { [string]$_.content_id -eq $ItemId } | Select-Object -First 1
    if ($item.Type -notin @('Movie', 'Series', 'Episode') -and -not $knownSeason) { throw 'Silo reset requires a known movie, show, season or episode.' }
    if ($item.Type -eq 'Episode' -and $Type -ne 'still') { throw 'Silo episode reset requires type still.' }
    if ($item.Type -ne 'Episode' -and $Type -eq 'still') { throw 'Silo still reset is only valid for episodes.' }
    $encodedId = [uri]::EscapeDataString($ItemId)
    $candidates = @(Get-SiloCollection -Path "/admin/items/$encodedId/images" -Query @{ limit = 200 })
    $candidate = $candidates | Where-Object {
        $_.type -eq $Type -and $_.original_url -and $_.original_url -notmatch '^(upload|file)://' -and $_.provider_id
    } | Select-Object -First 1
    if (-not $candidate) { throw "Silo has no provider $Type candidate for $ItemId; current artwork was not changed." }
    $body = @{ type = $Type; original_url = $candidate.original_url; provider_id = $candidate.provider_id } | ConvertTo-Json -Compress
    $null = Invoke-RestMethod -Uri "$($OtherMediaServerUrl.TrimEnd('/'))/api/v2/admin/items/$encodedId/images/apply" -Method Post `
        -Headers @{ Authorization = "Bearer $OtherMediaServerApiKey" } -ContentType 'application/json' -Body $body `
        -MaximumRedirection 0 -TimeoutSec 60 -ErrorAction Stop
}

function Invoke-SiloPlexMirror {
    $OtherMediaServerUrl = [string]$config.SiloPart.SiloUrl
    $OtherMediaServerApiKey = [string]$config.ApiPart.SiloAPIKey
    $global:SiloProfileId = $config.SiloPart.SiloProfileId
    $LibstoExclude = $config.SiloPart.LibstoExclude
    if ($OtherMediaServerApiKey) {
        $global:OtherMediaServerHeaders = @{ Authorization = "Bearer $OtherMediaServerApiKey" }
    }
    if (-not $PlexUrl -or -not $PlexToken) {
        throw 'Plex-to-Silo sync requires Plex URL and token configured.'
    }
    if (-not $OtherMediaServerUrl -or -not $OtherMediaServerApiKey) {
        throw 'Plex-to-Silo sync requires Silo URL and API key configured.'
    }
    if (-not $global:SiloItems -or $global:SiloItems.Count -eq 0) {
        Initialize-SiloCatalog
    }
    $global:Mode = 'syncsilo'
    $sourceItems = [System.Collections.Generic.List[object]]::new()
    [xml]$sourceLibraries = CheckPlexAccess -PlexUrl $PlexUrl
    foreach ($library in $sourceLibraries.MediaContainer.Directory) {
        if ($library.title -in $config.PlexPart.LibstoExclude -or $library.type -notin @('movie', 'show')) { continue }
        $start = 0
        do {
            [xml]$page = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/sections/$($library.key)/all?includeGuids=1&X-Plex-Container-Start=$start&X-Plex-Container-Size=1000" -Headers @{ 'X-Plex-Token' = $PlexToken }).Content
            $nodes = @($page.MediaContainer.ChildNodes | Where-Object { $_.type -in @('movie', 'show') })
            foreach ($node in $nodes) { $sourceItems.Add($node) }
            $start += $nodes.Count
        } while ($nodes.Count -gt 0 -and $start -lt [int]$page.MediaContainer.totalSize)
    }
    foreach ($item in $global:SiloItems.Values) {
        if ($item.Type -notin @('Movie', 'Series') -or $item.SiloLibraryName -in $LibstoExclude) { continue }
        $identifiers = @(
            if ($item.ProviderIds.Imdb) { "imdb://$($item.ProviderIds.Imdb)" }
            if ($item.ProviderIds.Tmdb) { "tmdb://$($item.ProviderIds.Tmdb)" }
            if ($item.ProviderIds.Tvdb) { "tvdb://$($item.ProviderIds.Tvdb)" }
        )
        if (-not $identifiers.Count) { continue }
        $nativeType = if ($item.Type -eq 'Series') { 'show' } else { 'movie' }
        $matches = @($sourceItems | Where-Object {
            $_.type -eq $nativeType -and @($_.Guid | Where-Object { $_.id -in $identifiers }).Count -gt 0
        })
        if ($matches.Count -ne 1) {
            Write-Entry -Message "Silo mirror skipped '$($item.Name)': no unique Plex external-ID match." -Path $global:configLogging -Color Yellow -log Warning
            continue
        }
        $source = $matches[0]
        $targets = [System.Collections.Generic.List[object]]::new()
        $targets.Add(@{ Id = $item.Id; Source = $source; Current = @{ Primary = $item.ImageTags.Primary; Backdrop = @($item.BackdropImageTags)[0]; Logo = $item.ImageTags.Logo } })
        if ($item.Type -eq 'Series') {
            [xml]$children = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/metadata/$($source.ratingKey)/children" -Headers @{ 'X-Plex-Token' = $PlexToken }).Content
            # Plex adds an "All episodes" entry without ratingKey to shows with several seasons
            foreach ($season in @($children.MediaContainer.Directory | Where-Object { $_.type -eq 'season' -and $_.ratingKey })) {
                $nativeSeason = $global:SiloSeasons["$($item.Id):$($season.index)"]
                if ($nativeSeason) {
                    $targets.Add(@{ Id = $nativeSeason.content_id; Source = $season; Current = @{ Primary = (Resolve-SiloArtworkUrl $nativeSeason.poster_url); Backdrop = (Resolve-SiloArtworkUrl $nativeSeason.backdrop_url) } })
                }
                [xml]$epChildren = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/metadata/$($season.ratingKey)/children" -Headers @{ 'X-Plex-Token' = $PlexToken }).Content
                foreach ($ep in $epChildren.MediaContainer.Video) {
                    $epLookupKey = "$($item.SiloLibraryId):$($item.Id):$([int]$season.index):$([int]$ep.index)"
                    $nativeEpisode = if ($global:SiloEpisodeByKey -and $global:SiloEpisodeByKey.ContainsKey($epLookupKey)) {
                        $global:SiloEpisodeByKey[$epLookupKey]
                    } else { $null }
                    if ($nativeEpisode) {
                        $targets.Add(@{ Id = $nativeEpisode.Id; Source = $ep; Current = @{ Still = $nativeEpisode.ImageTags.Primary } })
                    }
                }
            }
        }
        foreach ($target in $targets) {
            $slots = if ($target.Source.type -eq 'episode') {
                @(@{ Type = 'Still'; Field = 'thumb' })
            } else {
                @(@{ Type = 'Primary'; Field = 'thumb' }, @{ Type = 'Backdrop'; Field = 'art' }, @{ Type = 'Logo'; Field = 'clearLogo' })
            }
            foreach ($slot in $slots) {
                if ($slot.Type -eq 'Logo' -and $target.Source.type -eq 'season') { continue }
                $sourcePath = [string]$target.Source.($slot.Field)
                if (-not $sourcePath.StartsWith('/') -or $sourcePath.Contains('..') -or $sourcePath.StartsWith('//')) { continue }
                # Without try/catch a 404 keeps the previous $response and uploads the wrong image
                $response = $null
                try {
                    $response = Invoke-WebRequest -Uri "$($PlexUrl.TrimEnd('/'))$sourcePath" -Headers @{ 'X-Plex-Token' = $PlexToken } -MaximumRedirection 0 -TimeoutSec 60 -ErrorAction Stop
                } catch {
                    Write-Entry -Message "Silo mirror skipped $($slot.Type) for $($target.Id): Plex artwork could not be loaded ($($_.Exception.Message))" -Path $global:configLogging -Color Yellow -log Warning
                    continue
                }
                if (-not $response -or -not $response.Content) {
                    Write-Entry -Message "Silo mirror skipped $($slot.Type) for $($target.Id): Plex returned empty artwork." -Path $global:configLogging -Color Yellow -log Warning
                    continue
                }
                $content = [byte[]]$response.Content
                if ($target.Current[$slot.Type]) {
                    $currentUrl = Resolve-SiloArtworkUrl $target.Current[$slot.Type]
                    if ($currentUrl) {
                        $current = Invoke-WebRequest -Uri $currentUrl -MaximumRedirection 0 -TimeoutSec 60 -ErrorAction Stop
                        if ([Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData([byte[]]$current.Content)) -eq [Convert]::ToBase64String([Security.Cryptography.SHA256]::HashData($content))) { continue }
                    }
                }
                $temporary = Join-Path ([IO.Path]::GetTempPath()) "silo-mirror-$([guid]::NewGuid().ToString('N')).jpg"
                try {
                    [IO.File]::WriteAllBytes($temporary, $content)
                    Send-SiloArtwork -ItemId $target.Id -ImageType $slot.Type -ImagePath $temporary
                } finally {
                    if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
                }
            }
        }
    }
    Complete-SiloRun
}

function Complete-SiloRun {
    Sync-GlobalStats
    if ($CurrentlyRunning -and (Test-Path -LiteralPath $CurrentlyRunning)) {
        Remove-Item -LiteralPath $CurrentlyRunning -ErrorAction Stop
    }
}

function Send-SiloArtwork {
    param([string]$ItemId, [string]$ImageType, [string]$ImagePath)
    $item = if ($global:SiloItemsById -and $global:SiloItemsById.ContainsKey($ItemId)) {
        $global:SiloItemsById[$ItemId]
    } else {
        $global:SiloItems.Values | Where-Object Id -eq $ItemId | Select-Object -First 1
    }
    $isEpisode = ($item.Type -eq 'Episode' -or $ItemId -match '^episode[-:]')
    $knownSeason = $global:SiloSeasons.Values | Where-Object { [string]$_.content_id -eq $ItemId } | Select-Object -First 1
    if ($item.Type -notin @('Movie', 'Series', 'Episode') -and -not $knownSeason -and -not $isEpisode) { throw 'Silo artwork target is not a known movie, show, season or episode.' }
    if ($isEpisode) {
        if ($ImageType -notin @('Primary', 'Still', 'TitleCard')) { throw 'Silo episodes support still artwork only.' }
        $slot = 'still'
    }
    elseif ($knownSeason) {
        if ($ImageType -notin @('Primary', 'Backdrop')) { throw 'Silo seasons support poster and backdrop only.' }
        $slot = if ($ImageType -eq 'Backdrop') { 'backdrop' } else { 'poster' }
    }
    else {
        $slot = switch ($ImageType) { 'Primary' { 'poster' } 'Backdrop' { 'backdrop' } 'Logo' { 'logo' } default { throw 'Unsupported Silo artwork slot.' } }
    }
    $image = Get-Item -LiteralPath $ImagePath -ErrorAction Stop
    if ($image.Length -le 0 -or $image.Length -gt 10MB) { throw 'Silo artwork must contain between 1 byte and 10 MiB.' }
    $encodedId = [uri]::EscapeDataString($ItemId)
    try {
        $null = Invoke-RestMethod -Uri "$($OtherMediaServerUrl.TrimEnd('/'))/api/v2/admin/items/$encodedId/images/upload" -Method Post `
            -Headers @{ Authorization = "Bearer $OtherMediaServerApiKey" } -Form @{ type = $slot; image = $image } `
            -MaximumRedirection 0 -TimeoutSec 60 -ErrorAction Stop
        $global:UploadCount = Increment-GlobalStat 'UploadCount'
        Write-Entry -Message "Silo $slot uploaded for $ItemId." -Path $global:configLogging -Color Green -log Info
    } catch {
        throw "Silo artwork upload failed ($($_.Exception.Response.StatusCode)); no automatic retry because the write may have succeeded."
    }
}

function Send-SiloCollectionArtwork {
    param([string]$CollectionId, [string]$ImagePath, [ValidateSet('poster', 'backdrop')][string]$Type = 'poster')
    $image = Get-Item -LiteralPath $ImagePath -ErrorAction Stop
    if ($image.Length -le 0 -or $image.Length -gt 10MB) { throw 'Silo collection artwork must contain between 1 byte and 10 MiB.' }
    $encodedId = [uri]::EscapeDataString($CollectionId)
    $null = Invoke-RestMethod -Uri "$($OtherMediaServerUrl.TrimEnd('/'))/api/v2/admin/collections/$encodedId/$Type" -Method Put `
        -Headers @{ Authorization = "Bearer $OtherMediaServerApiKey" } -Form @{ image = $image } `
        -MaximumRedirection 0 -TimeoutSec 60 -ErrorAction Stop
    $global:UploadCount = Increment-GlobalStat 'UploadCount'
}