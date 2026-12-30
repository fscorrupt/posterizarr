function Invoke-PlexWebRequest {
    <#
    .SYNOPSIS
        Executes a web request to Plex with built-in retry logic, timeout, and rich error reporting for PowerShell 7+.
    .DESCRIPTION
        Retries on transient network errors (such as SSL drops, connection resets, timeouts, 5xx/429) with exponential backoff.
        Extracts inner exception messages to provide clear diagnostics. Automatically bypasses certificate validation issues in PS 7.
        Does not retry permanent client errors (400, 401, 403, 404).
    #>
    param (
        [Parameter(Mandatory = $true)]
        [string]$Uri,
        [hashtable]$Headers = $null,
        [int]$MaxRetries = 3,
        [int]$RetryDelaySeconds = 2,
        [string]$Method = 'GET',
        [int]$TimeoutSec = 45,
        [string]$OutFile = $null,
        [bool]$SkipCertificateCheck = $true
    )

    $attempt = 0
    while ($attempt -le $MaxRetries) {
        try {
            $splat = @{
                Uri                  = $Uri
                Method               = $Method
                TimeoutSec           = $TimeoutSec
                ErrorAction          = 'Stop'
                SkipCertificateCheck = $SkipCertificateCheck
            }
            if ($Headers) { $splat['Headers'] = $Headers }
            if ($OutFile) { $splat['OutFile'] = $OutFile }

            return (Invoke-WebRequest @splat)
        }
        catch {
            $attempt++
            $exMsg = $_.Exception.Message
            $innerMsg = if ($_.Exception.InnerException) { " (Inner: $($_.Exception.InnerException.Message))" } else { "" }
            $fullErr = "$exMsg$innerMsg"

            # Do not retry permanent HTTP client errors (400 Bad Request, 401 Unauthorized, 403 Forbidden, 404 Not Found)
            $statusCode = if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 }
            if ($statusCode -in @(400, 401, 403, 404) -or $attempt -gt $MaxRetries) {
                throw [System.InvalidOperationException]::new($fullErr, $_.Exception)
            }

            $redacted = if (Get-Command 'RedactMediaServerUrl' -ErrorAction SilentlyContinue) {
                RedactMediaServerUrl -url $Uri
            } else {
                $Uri
            }
            $delay = $RetryDelaySeconds * $attempt
            Write-Entry -Subtext "Plex request failed: $fullErr. Retrying in ${delay}s... (Attempt $attempt/$MaxRetries) | Uri: $redacted" -Path $global:configLogging -Color Yellow -log Warning
            Start-Sleep -Seconds $delay
        }
    }
}

function CheckPlexAccess {
    param (
        [string]$PlexUrl
    )
    Write-Entry -Message "Checking Plex access now..." -Path $global:configLogging -Color White -log Info
    try {
        $result = Invoke-PlexWebRequest -Uri "$PlexUrl/library/sections" -Headers $extraPlexHeaders -MaxRetries 3 -RetryDelaySeconds 3
        if ($result.StatusCode -eq 200) {
            Write-Entry -Subtext "Plex access is working..." -Path $global:configLogging -Color Green -log Info
            # Check if libs are available
            [XML]$Libs = $result.Content
            # Plex Debug info
            $plexdebuginfo = Invoke-PlexWebRequest -Uri "$PlexUrl" -Headers $extraPlexHeaders -MaxRetries 2
            [XML]$plexdebuginfo = $plexdebuginfo.Content
            Write-Entry -Subtext "Plex Server Version: $($plexdebuginfo.MediaContainer.version)" -Path $global:configLogging -Color Cyan -log Debug
            Write-Entry -Subtext "My Plex Server: $($plexdebuginfo.MediaContainer.myPlex)"-Path $global:configLogging -Color Cyan -log Debug
            Write-Entry -Subtext "Plex Server Signin State: $($plexdebuginfo.MediaContainer.myPlexSigninState)" -Path $global:configLogging -Color Cyan -log Debug
            Write-Entry -Subtext "Plex Server allow Deletion: $($plexdebuginfo.MediaContainer.allowMediaDeletion)" -Path $global:configLogging -Color Cyan -log Debug
            if ($Libs.MediaContainer.size -ge 1) {
                Write-Entry -Subtext "Found libs on Plex..." -Path $global:configLogging -Color White -log Info
                return $Libs
            }
            else {
                Write-Entry -Subtext "No libs on Plex, abort script now..." -Path $global:configLogging -Color Red -log Error
                HandleScriptExit -Message "No libs on plex"
            }
        }
    }
    catch {
        $exMsg = $_.Exception.Message
        if ($_.Exception.InnerException) {
            $exMsg += " (Inner: $($_.Exception.InnerException.Message))"
        }
        Write-Entry -Subtext "Error occurred while accessing Plex server: $exMsg" -Path $global:configLogging -Color Red -log Error
        Write-Entry -Subtext "Please check access and settings in Plex..." -Path $global:configLogging -Color Yellow -log Warning
        Write-Entry -Message "To be able to connect to Plex without authentication" -Path $global:configLogging -Color White -log Info
        Write-Entry -Message "You have to enter your IP range in 'Settings -> Network -> List of IP addresses and networks that are allowed without auth: '192.168.1.0/255.255.255.0''" -Path $global:configLogging -Color White -log Info
        # Clear Running File
        HandleScriptExit -Message "Could not access plex"
    }
}
function GetPlexArtworkUrl {
    param(
        [string]$ArtUrl,
        [string]$TempImage
    )

    Write-Entry -Subtext "Fast-scanning Plex URL for EXIF data..." -Path $global:configLogging -Color Cyan -log Info

    $global:posterurl = $null
    $ExifFound = $false
    $client = $null

    try {
        # Perform a partial download (64KB) to check for EXIF markers in memory
        $client = New-Object System.Net.Http.HttpClient
        $client.DefaultRequestHeaders.Range = New-Object System.Net.Http.Headers.RangeHeaderValue(0, 65536)

        # Add Plex Headers
        foreach ($key in $extraPlexHeaders.Keys) {
            $client.DefaultRequestHeaders.TryAddWithoutValidation($key, $extraPlexHeaders[$key])
        }

        $task = $client.GetByteArrayAsync($ArtUrl)
        $buffer = $task.GetAwaiter().GetResult()

        $content = [System.Text.Encoding]::UTF8.GetString($buffer)

        if ($content -match 'overlay|titlecard|created with ppm|created with posterizarr') {
            $ExifFound = $true
        }
    }
    catch {
        Write-Entry -Subtext "Fast-scan failed, falling back to full download. Error: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning

        try {
            Invoke-WebRequest -Uri $ArtUrl -OutFile $TempImage -Headers $extraPlexHeaders
            $magickcommand = "& `"$magick`" identify -verbose `"$TempImage`""
            if (Invoke-Expression $magickcommand | Select-String -Pattern 'overlay|titlecard|created with ppm|created with posterizarr') {
                $ExifFound = $true
            }
        }
        catch {
            Write-Entry -Subtext "Could not download Artwork from plex: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
            return
        }
    }

    finally {
        if ($null -ne $client) { $client.Dispose() }
    }

    if ($ExifFound) {
        Write-Entry -Subtext "Artwork has exif data from posterizarr/kometa/tcm, using URL..." -Path $global:configLogging -Color Green -log Info
        $global:posterurl = $ArtUrl
    }
    else {
        Write-Entry -Subtext "No posterizarr/kometa/tcm exif data found, using URL..." -Path $global:configLogging -Color Yellow -log Warning
        $global:posterurl = $ArtUrl
    }
}

function Resolve-PlexItemByFolder {
    <#
    .SYNOPSIS
        Finds the Plex movie/show in a library whose on-disk folder name equals FolderName. Returns the item node or $null.
    #>
    param(
        [Parameter(Mandatory = $true)][string]$LibraryName,
        [Parameter(Mandatory = $true)][string]$FolderName
    )

    $leaf = { param($p) (($p -replace '\\', '/').TrimEnd('/') -split '/')[-1] }

    [xml]$sectionsXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/sections" -Headers $extraPlexHeaders).content
    $section = $sectionsXml.MediaContainer.Directory | Where-Object { $_.title -eq $LibraryName } | Select-Object -First 1
    if (-not $section) {
        Write-Entry -Subtext "Plex library '$LibraryName' not found." -Path $global:configLogging -Color Yellow -log Warning
        return $null
    }

    $reqHeaders = if ($extraPlexHeaders) { $extraPlexHeaders.Clone() } else { @{} }
    $reqHeaders['X-Plex-Container-Size'] = '2000'
    $start = 0
    $sectionItems = [System.Collections.Generic.List[object]]::new()
    do {
        $reqHeaders['X-Plex-Container-Start'] = [string]$start
        [xml]$sectionXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/sections/$($section.key)/all?includeGuids=1" -Headers $reqHeaders).content
        $page = if ($section.type -eq 'movie') { @($sectionXml.MediaContainer.Video) } else { @($sectionXml.MediaContainer.Directory) }
        $page | Where-Object { $_ } | ForEach-Object { $sectionItems.Add($_) }
        $start += 2000
    } while ($page.Count -gt 0 -and $start -lt [int]$sectionXml.MediaContainer.totalSize)

    if ($section.type -eq 'movie') {
        $hits = @($sectionItems | Where-Object {
                @($_.Media.Part.file) | Where-Object { $_ -and (& $leaf (($_ -replace '\\', '/') -replace '/[^/]*$', '')) -eq $FolderName }
            })
    }
    else {
        # Section listings omit Location for shows, so narrow candidates by external ID, title, year or search, then verify via item metadata
        $shows = @($sectionItems)
        $verify = {
            param($items)
            @($items | Sort-Object ratingKey -Unique | Where-Object {
                    [xml]$meta = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/metadata/$($_.ratingKey)" -Headers $extraPlexHeaders).content
                    @($meta.MediaContainer.Directory.Location.path) | Where-Object { $_ -and (& $leaf $_) -eq $FolderName }
                })
        }
        $normalize = { param($s) ($s -replace '[^\p{L}\p{N}]', '').ToLowerInvariant() }
        $folderYear = if ($FolderName -match '\((\d{4})\)') { $Matches[1] } else { $null }
        $folderTitle = (($FolderName -replace '\s*\(\d{4}\).*$', '') -replace '\s*[\{\[][^\}\]]*[\}\]]', '').Trim()
        $folderBase = & $normalize $folderTitle

        $hits = @()
        $guids = [regex]::Matches($FolderName, '[\{\[](tvdb|tmdb|imdb)(?:id)?-(tt\d+|\d+)[\}\]]', 'IgnoreCase') | ForEach-Object { "$($_.Groups[1].Value.ToLower())://$($_.Groups[2].Value)" }
        if ($guids) {
            $hits = & $verify ($shows | Where-Object { $ids = @($_.Guid.id); $guids | Where-Object { $ids -contains $_ } })
        }
        if (-not $hits) {
            $hits = & $verify ($shows | Where-Object {
                    $t = & $normalize $_.title
                    $o = & $normalize $_.originalTitle
                    ($t -and $t -eq $folderBase) -or ($o -and $o -eq $folderBase) -or
                    ($t.Length -ge 3 -and ($folderBase.StartsWith($t) -or $t.StartsWith($folderBase)) -and (-not $folderYear -or $_.year -eq $folderYear))
                })
        }
        if (-not $hits -and $folderYear) {
            $byYear = @($shows | Where-Object { $_.year -eq $folderYear })
            if ($byYear.Count -le 50) { $hits = & $verify $byYear }
        }
        if (-not $hits -and $folderTitle) {
            [xml]$searchXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/search?query=$([uri]::EscapeDataString($folderTitle))" -Headers $extraPlexHeaders).content
            $hits = & $verify ($searchXml.MediaContainer.Directory | Where-Object { $_.type -eq 'show' -and $_.librarySectionTitle -eq $LibraryName })
        }
    }

    $hits = @($hits)
    if ($hits.Count -eq 1) {
        Write-Entry -Subtext "Plex item resolved by folder path: $($hits[0].title) (RatingKey: $($hits[0].ratingKey))" -Path $global:configLogging -Color Cyan -log Debug
        return $hits[0]
    }
    Write-Entry -Subtext "Plex folder path match returned $($hits.Count) items for '$FolderName'." -Path $global:configLogging -Color Yellow -log Info
    return $null
}

function Get-PlexSectionSeasonsBulk {
    <#
    .SYNOPSIS
        Fetches all seasons for a given TV show library in bulk and groups them by parent show ratingKey.
    .DESCRIPTION
        Calls GET /library/sections/{SectionId}/all?type=3 with pagination.
        Returns a hashtable @{ [string]$parentRatingKey = [System.Collections.Generic.List[object]]::new() }.
    #>
    param (
        [Parameter(Mandatory = $true)]
        [string]$PlexUrl,
        [Parameter(Mandatory = $true)]
        [string]$SectionId,
        [hashtable]$Headers = $null
    )

    $seasonsByShow = @{}
    $searchsize = 0
    $totalContentSize = 1
    $pageSize = 2000
    $reqHeaders = if ($Headers) { $Headers.Clone() } else { @{} }

    try {
        do {
            $reqHeaders['X-Plex-Container-Start'] = $searchsize
            $reqHeaders['X-Plex-Container-Size'] = [string]$pageSize

            $uri = "$PlexUrl/library/sections/$SectionId/all?type=3"
            $resp = Invoke-PlexWebRequest -Uri $uri -Headers $reqHeaders -MaxRetries 3 -RetryDelaySeconds 2
            [xml]$xml = $resp.Content

            if ($totalContentSize -eq 1 -and $xml.MediaContainer.totalSize) {
                $totalContentSize = [int]$xml.MediaContainer.totalSize
            }

            if ($xml.MediaContainer.Directory) {
                foreach ($sNode in $xml.MediaContainer.Directory) {
                    $pKey = [string]$sNode.parentRatingKey
                    if (-not [string]::IsNullOrEmpty($pKey)) {
                        if (-not $seasonsByShow.ContainsKey($pKey)) {
                            $seasonsByShow[$pKey] = [System.Collections.Generic.List[object]]::new()
                        }
                        $seasonsByShow[$pKey].Add($sNode)
                    }
                }
            }

            $batchCount = if ($xml.MediaContainer.size) { [int]$xml.MediaContainer.size } else { 0 }
            if ($batchCount -le 0) { break }
            $searchsize += $batchCount
        } until ($searchsize -ge $totalContentSize)
    }
    catch {
        $exMsg = $_.Exception.Message
        if ($_.Exception.InnerException) { $exMsg += " (Inner: $($_.Exception.InnerException.Message))" }
        Write-Entry -Subtext "Failed to fetch bulk seasons for Library ID $SectionId : $exMsg" -Path $global:configLogging -Color Yellow -log Warning
    }

    return $seasonsByShow
}

function Get-PlexSectionEpisodesBulk {
    <#
    .SYNOPSIS
        Fetches all episodes for a given TV show library in bulk and groups them by season ratingKey (parentRatingKey).
    .DESCRIPTION
        Calls GET /library/sections/{SectionId}/all?type=4 with pagination.
        Returns a hashtable @{ [string]$seasonRatingKey = [System.Collections.Generic.List[object]]::new() }.
    #>
    param (
        [Parameter(Mandatory = $true)]
        [string]$PlexUrl,
        [Parameter(Mandatory = $true)]
        [string]$SectionId,
        [hashtable]$Headers = $null
    )

    $episodesBySeason = @{}
    $searchsize = 0
    $totalContentSize = 1
    $pageSize = 2000
    $reqHeaders = if ($Headers) { $Headers.Clone() } else { @{} }

    try {
        do {
            $reqHeaders['X-Plex-Container-Start'] = $searchsize
            $reqHeaders['X-Plex-Container-Size'] = [string]$pageSize

            $uri = "$PlexUrl/library/sections/$SectionId/all?type=4"
            $resp = Invoke-PlexWebRequest -Uri $uri -Headers $reqHeaders -MaxRetries 3 -RetryDelaySeconds 2
            [xml]$xml = $resp.Content

            if ($totalContentSize -eq 1 -and $xml.MediaContainer.totalSize) {
                $totalContentSize = [int]$xml.MediaContainer.totalSize
            }

            if ($xml.MediaContainer.Video) {
                foreach ($epNode in $xml.MediaContainer.Video) {
                    $sKey = [string]$epNode.parentRatingKey
                    if (-not [string]::IsNullOrEmpty($sKey)) {
                        if (-not $episodesBySeason.ContainsKey($sKey)) {
                            $episodesBySeason[$sKey] = [System.Collections.Generic.List[object]]::new()
                        }
                        $episodesBySeason[$sKey].Add($epNode)
                    }
                }
            }

            $batchCount = if ($xml.MediaContainer.size) { [int]$xml.MediaContainer.size } else { 0 }
            if ($batchCount -le 0) { break }
            $searchsize += $batchCount
        } until ($searchsize -ge $totalContentSize)
    }
    catch {
        $exMsg = $_.Exception.Message
        if ($_.Exception.InnerException) { $exMsg += " (Inner: $($_.Exception.InnerException.Message))" }
        Write-Entry -Subtext "Failed to fetch bulk episodes for Library ID $SectionId : $exMsg" -Path $global:configLogging -Color Yellow -log Warning
    }

    return $episodesBySeason
}

function Get-PlexExternalIds {
    <#
    .SYNOPSIS
        Extracts TMDb, TVDB, and IMDb IDs from a Plex XML item node (supports standard Plex, legacy, and 1.43+ custom agents).
    #>
    param(
        $ItemNode,
        [string]$FallbackPath = $null
    )

    $tmdbid = $null
    $tvdbid = $null
    $imdbid = $null

    if ($null -ne $ItemNode) {
        $guidValues = [System.Collections.Generic.List[string]]::new()

        if ($ItemNode -is [System.Xml.XmlNode]) {
            foreach ($gNode in $ItemNode.SelectNodes('Guid')) {
                $idAttr = $gNode.GetAttribute('id')
                if (-not [string]::IsNullOrWhiteSpace($idAttr)) {
                    $guidValues.Add($idAttr.Trim())
                }
            }
        }
        elseif ($ItemNode.PSObject.Properties['Guid']) {
            foreach ($gNode in @($ItemNode.Guid)) {
                $idVal = if ($null -ne $gNode -and $gNode.PSObject.Properties['id']) { [string]$gNode.id } else { [string]$gNode }
                if (-not [string]::IsNullOrWhiteSpace($idVal)) {
                    $guidValues.Add($idVal.Trim())
                }
            }
        }

        # Priority 1: <Guid id="..."/> child elements
        foreach ($rawGuid in $guidValues) {
            $cleaned = ($rawGuid -split '\?', 2)[0].Trim()
            if (-not $imdbid -and $cleaned -match '^imdb://(tt\d+)$') {
                $imdbid = $Matches[1].ToLowerInvariant()
            }
            elseif (-not $tmdbid -and $cleaned -match '^(?:tmdb|themoviedb)://(\d+)$') {
                $tmdbid = $Matches[1]
            }
            elseif (-not $tvdbid -and $cleaned -match '^(?:tvdb|thetvdb)://(\d+)$') {
                $tvdbid = $Matches[1]
            }
        }

        # Priority 2: Primary guid="..." attribute (legacy agents + Plex 1.43+ custom agent show/movie GUIDs)
        if (-not $tmdbid -or -not $tvdbid -or -not $imdbid) {
            $primaryGuid = $null
            if ($ItemNode -is [System.Xml.XmlElement]) {
                $primaryGuid = $ItemNode.GetAttribute('guid')
            }
            elseif ($ItemNode.PSObject.Properties['guid'] -and ($ItemNode.guid -is [string])) {
                $primaryGuid = $ItemNode.guid
            }

            if (-not [string]::IsNullOrWhiteSpace($primaryGuid)) {
                $cleanedPrimary = ($primaryGuid.Trim() -split '\?', 2)[0].Trim()
                if (-not $imdbid -and $cleanedPrimary -match '^(?:imdb|com\.plexapp\.agents\.imdb)://(tt\d+)$') {
                    $imdbid = $Matches[1].ToLowerInvariant()
                }
                elseif (-not $tmdbid -and $cleanedPrimary -match '^(?:tmdb|themoviedb|com\.plexapp\.agents\.themoviedb)://(\d+)$') {
                    $tmdbid = $Matches[1]
                }
                elseif (-not $tvdbid -and $cleanedPrimary -match '^(?:tvdb|thetvdb|com\.plexapp\.agents\.thetvdb)://(\d+)$') {
                    $tvdbid = $Matches[1]
                }
                elseif (-not $tvdbid -and $cleanedPrimary -match '^tv\.plex\.agents\.custom\.[^:/]*tvdb[^:/]*://show/(?:series-)?(\d+)$') {
                    $tvdbid = $Matches[1]
                }
                elseif (-not $tmdbid -and $cleanedPrimary -match '^tv\.plex\.agents\.custom\.[^:/]*tmdb[^:/]*://(?:movie|show)/(?:movie-|series-|show-|tv-)?(\d+)$') {
                    $tmdbid = $Matches[1]
                }
            }
        }
    }

    # Priority 3: Folder / file path tags like {tvdb-12345}
    if ((-not $tmdbid -or -not $tvdbid -or -not $imdbid) -and -not [string]::IsNullOrWhiteSpace($FallbackPath)) {
        $tagMatches = [regex]::Matches($FallbackPath, '[\[\{\(]\s*(tvdb|tmdb|imdb)(?:id)?[-=:\s]+(tt\d+|\d+)\s*[\]\}\)]', [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)
        foreach ($m in $tagMatches) {
            $kind = $m.Groups[1].Value.ToLowerInvariant()
            $val = $m.Groups[2].Value
            if ($kind -eq 'imdb' -and -not $imdbid -and $val -match '^tt\d+$') {
                $imdbid = $val.ToLowerInvariant()
            }
            elseif ($kind -eq 'tmdb' -and -not $tmdbid -and $val -match '^\d+$') {
                $tmdbid = $val
            }
            elseif ($kind -eq 'tvdb' -and -not $tvdbid -and $val -match '^\d+$') {
                $tvdbid = $val
            }
        }
    }

    return [PSCustomObject]@{
        TmdbId = $tmdbid
        TvdbId = $tvdbid
        ImdbId = $imdbid
    }
}

function ConvertTo-NormalizedPlexExternalId {
    <#
    .SYNOPSIS
        Normalizes an external media ID (tvdb, tmdb, imdb) and rejects empty, zero, or boolean switch values.
    #>
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('tvdb', 'tmdb', 'imdb')]
        [string]$Provider,

        $Value
    )

    if ($null -eq $Value -or $Value -is [bool]) {
        return $null
    }

    $trimmed = ([string]$Value).Trim()
    if ([string]::IsNullOrWhiteSpace($trimmed)) {
        return $null
    }

    if ($Provider -eq 'imdb') {
        if ($trimmed -match '^tt\d+$') {
            return $trimmed.ToLowerInvariant()
        }
        return $null
    }

    if ($trimmed -match '^\d+$') {
        $numVal = 0L
        if ([long]::TryParse($trimmed, [ref]$numVal) -and $numVal -gt 0) {
            return [string]$numVal
        }
    }

    return $null
}

function Test-PlexExternalIdMatch {
    <#
    .SYNOPSIS
        Checks whether a Plex item node matches supplied external IDs without any conflicting provider IDs.
    #>
    param(
        $ItemNode,
        $TvdbId = $null,
        $ImdbId = $null,
        $TmdbId = $null,
        [string]$FallbackPath = $null
    )

    $targetTvdb = ConvertTo-NormalizedPlexExternalId -Provider 'tvdb' -Value $TvdbId
    $targetImdb = ConvertTo-NormalizedPlexExternalId -Provider 'imdb' -Value $ImdbId
    $targetTmdb = ConvertTo-NormalizedPlexExternalId -Provider 'tmdb' -Value $TmdbId

    $suppliedCount = 0
    if ($targetTvdb) { $suppliedCount++ }
    if ($targetImdb) { $suppliedCount++ }
    if ($targetTmdb) { $suppliedCount++ }

    $itemIds = Get-PlexExternalIds -ItemNode $ItemNode -FallbackPath $FallbackPath
    $itemTvdb = ConvertTo-NormalizedPlexExternalId -Provider 'tvdb' -Value $itemIds.TvdbId
    $itemImdb = ConvertTo-NormalizedPlexExternalId -Provider 'imdb' -Value $itemIds.ImdbId
    $itemTmdb = ConvertTo-NormalizedPlexExternalId -Provider 'tmdb' -Value $itemIds.TmdbId

    $matchCount = 0
    $hasConflict = $false

    if ($targetTvdb -and $itemTvdb) {
        if ($targetTvdb -eq $itemTvdb) { $matchCount++ } else { $hasConflict = $true }
    }
    if ($targetImdb -and $itemImdb) {
        if ($targetImdb -eq $itemImdb) { $matchCount++ } else { $hasConflict = $true }
    }
    if ($targetTmdb -and $itemTmdb) {
        if ($targetTmdb -eq $itemTmdb) { $matchCount++ } else { $hasConflict = $true }
    }

    return [PSCustomObject]@{
        IsMatch       = (-not $hasConflict -and $matchCount -gt 0)
        HasConflict   = $hasConflict
        MatchCount    = $matchCount
        SuppliedCount = $suppliedCount
        ItemIds       = $itemIds
    }
}

function Select-PlexCandidateByPath {
    <#
    .SYNOPSIS
        Disambiguates multiple Plex candidates by comparing trailing path segments against the Arr folder path.
    #>
    param(
        [object[]]$Candidates,
        [Parameter(Mandatory = $true)]
        [ValidateSet('show', 'movie')]
        [string]$MediaType,
        [string]$ArrPath
    )

    $candidateList = @($Candidates | Where-Object { $null -ne $_ })
    if ($candidateList.Count -le 1 -or [string]::IsNullOrWhiteSpace($ArrPath)) {
        return $null
    }

    $arrSegments = @(($ArrPath.TrimEnd('\', '/') -split '[\\/]+') | Where-Object { $_ })
    if ($arrSegments.Count -eq 0) {
        return $null
    }

    $scored = foreach ($candidate in $candidateList) {
        $node = if ($candidate.PSObject.Properties['Item'] -and $null -ne $candidate.Item) { $candidate.Item } else { $candidate }
        $candidateDirs = [System.Collections.Generic.List[string]]::new()

        if ($MediaType -eq 'movie') {
            foreach ($partFile in @($node.Media.Part.file)) {
                if (-not [string]::IsNullOrWhiteSpace([string]$partFile)) {
                    $candidateDirs.Add(([string]$partFile -replace '[\\/][^\\/]*$', ''))
                }
            }
        }
        else {
            foreach ($locPath in @($node.Location.path)) {
                if (-not [string]::IsNullOrWhiteSpace([string]$locPath)) {
                    $candidateDirs.Add(([string]$locPath).TrimEnd('\', '/'))
                }
            }
            if ($candidateDirs.Count -eq 0) {
                $rKey = if ($node.PSObject.Properties['ratingKey'] -and -not [string]::IsNullOrWhiteSpace([string]$node.ratingKey)) {
                    [string]$node.ratingKey
                } elseif ($candidate.PSObject.Properties['RatingKey'] -and -not [string]::IsNullOrWhiteSpace([string]$candidate.RatingKey)) {
                    [string]$candidate.RatingKey
                } else {
                    $null
                }
                if ($rKey -and $rKey -match '^\d+$') {
                    try {
                        [xml]$metaXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/metadata/$rKey" -Headers $extraPlexHeaders).Content
                        foreach ($locPath in @($metaXml.MediaContainer.Directory.Location.path)) {
                            if (-not [string]::IsNullOrWhiteSpace([string]$locPath)) {
                                $candidateDirs.Add(([string]$locPath).TrimEnd('\', '/'))
                            }
                        }
                    }
                    catch {
                        # Ignore metadata fetch errors during tie-breaking
                    }
                }
            }
        }

        $bestScore = 0
        foreach ($dirPath in $candidateDirs) {
            $partSegments = @(($dirPath -split '[\\/]+') | Where-Object { $_ })
            $score = 0
            while ($score -lt $arrSegments.Count -and $score -lt $partSegments.Count -and
                $arrSegments[$arrSegments.Count - 1 - $score] -ieq $partSegments[$partSegments.Count - 1 - $score]) {
                $score++
            }
            if ($score -gt $bestScore) {
                $bestScore = $score
            }
        }

        [PSCustomObject]@{
            Candidate = $candidate
            Score     = $bestScore
        }
    }

    $topScore = ($scored | Measure-Object -Property Score -Maximum).Maximum
    if ($null -eq $topScore -or $topScore -le 0) {
        return $null
    }

    $topCandidates = @($scored | Where-Object { $_.Score -eq $topScore })
    if ($topCandidates.Count -eq 1) {
        return $topCandidates[0].Candidate
    }

    return $null
}

function Resolve-PlexItemByExternalIds {
    <#
    .SYNOPSIS
        Enumerates non-excluded Plex sections of a given media type and resolves items matching supplied external IDs without conflicts.
    #>
    param(
        [Parameter(Mandatory = $true)]
        [ValidateSet('show', 'movie')]
        [string]$MediaType,

        $TvdbId = $null,
        $ImdbId = $null,
        $TmdbId = $null,
        [string]$ArrPath = $null,
        [string]$Year = $null,
        [string[]]$ExcludedLibraries = @(),
        [xml]$SectionsXml = $null
    )

    $normTvdb = ConvertTo-NormalizedPlexExternalId -Provider 'tvdb' -Value $TvdbId
    $normImdb = ConvertTo-NormalizedPlexExternalId -Provider 'imdb' -Value $ImdbId
    $normTmdb = ConvertTo-NormalizedPlexExternalId -Provider 'tmdb' -Value $TmdbId

    if (-not $normTvdb -and -not $normImdb -and -not $normTmdb) {
        return @()
    }

    $sectionsSource = $SectionsXml
    if ($null -eq $sectionsSource) {
        [xml]$sectionsSource = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/sections" -Headers $extraPlexHeaders).Content
    }

    $targetSections = @($sectionsSource.MediaContainer.Directory | Where-Object {
        $null -ne $_ -and $_.type -eq $MediaType -and $_.title -notin $ExcludedLibraries
    })

    if ($targetSections.Count -eq 0) {
        return @()
    }

    $matches = [System.Collections.Generic.List[object]]::new()
    $pageSize = 2000

    foreach ($section in $targetSections) {
        $reqHeaders = if ($extraPlexHeaders) { $extraPlexHeaders.Clone() } else { @{} }
        $reqHeaders['X-Plex-Container-Size'] = [string]$pageSize
        $start = 0

        do {
            $reqHeaders['X-Plex-Container-Start'] = [string]$start
            $safeSectionKey = [uri]::EscapeDataString([string]$section.key)
            [xml]$sectionXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/sections/$safeSectionKey/all?includeGuids=1" -Headers $reqHeaders).Content
            $pageNodes = if ($MediaType -eq 'movie') { @($sectionXml.MediaContainer.Video) } else { @($sectionXml.MediaContainer.Directory) }
            $pageNodes = @($pageNodes | Where-Object { $null -ne $_ })

            foreach ($node in $pageNodes) {
                $fallbackPath = if ($MediaType -eq 'movie') {
                    @($node.Media.Part.file | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) }) | Select-Object -First 1
                } else {
                    @($node.Location.path | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) }) | Select-Object -First 1
                }

                $idCheck = Test-PlexExternalIdMatch -ItemNode $node -TvdbId $normTvdb -ImdbId $normImdb -TmdbId $normTmdb -FallbackPath $fallbackPath
                if ($idCheck.IsMatch) {
                    $matches.Add([PSCustomObject]@{
                        Item                = $node
                        RatingKey           = [string]$node.ratingKey
                        Title               = [string]$node.title
                        Year                = [string]$node.year
                        LibrarySectionTitle = [string]$section.title
                        LibrarySectionId    = [string]$section.key
                        MatchCount          = $idCheck.MatchCount
                    })
                }
            }

            $batchCount = $pageNodes.Count
            if ($batchCount -le 0) { break }
            $start += $batchCount
            $totalSize = if ($sectionXml.MediaContainer.totalSize) { [int]$sectionXml.MediaContainer.totalSize } else { 0 }
        } while ($totalSize -gt 0 -and $start -lt $totalSize)
    }

    $resultList = @($matches)
    if ($resultList.Count -gt 1) {
        $maxMatchCount = ($resultList | Measure-Object -Property MatchCount -Maximum).Maximum
        $resultList = @($resultList | Where-Object { $_.MatchCount -eq $maxMatchCount })

        if ($resultList.Count -gt 1 -and -not [string]::IsNullOrWhiteSpace($ArrPath)) {
            $pathWinner = Select-PlexCandidateByPath -Candidates $resultList -MediaType $MediaType -ArrPath $ArrPath
            if ($null -ne $pathWinner) {
                $resultList = @($pathWinner)
            }
        }

        if ($resultList.Count -gt 1 -and -not [string]::IsNullOrWhiteSpace($Year)) {
            $yearFiltered = @($resultList | Where-Object { $_.Year -eq $Year })
            if ($yearFiltered.Count -gt 0) {
                $resultList = $yearFiltered
            }
        }
    }

    return @($resultList)
}
