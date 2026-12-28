function Get-ExtraArtworkSpec {
    param(
        [Parameter(Mandatory = $true)][ValidateSet('Logo', 'Thumb')][string]$Kind
    )

    switch ($Kind) {
        'Logo' {
            return [PSCustomObject]@{
                Kind        = 'Logo'
                Label       = 'Logo'
                FileStem    = 'logo'
                Extensions  = @('.png', '.webp', '.jpg', '.jpeg')
                ImageType   = 'Logo'
                ManualStems = @('logo', 'clearlogo')
            }
        }
        'Thumb' {
            return [PSCustomObject]@{
                Kind        = 'Thumb'
                Label       = 'Thumb'
                FileStem    = 'thumb'
                Extensions  = @('.jpg', '.jpeg', '.png', '.webp')
                ImageType   = 'Thumb'
                ManualStems = @('thumb', 'landscape')
            }
        }
    }
}

function Find-LocalExtraArtworkFile {
    param(
        [string]$SearchDir,
        [string[]]$Stems,
        [string]$RootFolderName = '',
        [string]$LibraryFolders = 'true'
    )

    if ([string]::IsNullOrWhiteSpace($SearchDir) -or -not (Test-Path -LiteralPath $SearchDir)) {
        return $null
    }

    $extensions = @('.png', '.jpg', '.jpeg', '.webp', '.bmp')
    $candidates = [System.Collections.Generic.List[string]]::new()
    if ("$LibraryFolders".ToLowerInvariant() -eq 'true') {
        foreach ($stem in $Stems) { $candidates.Add($stem) }
    }
    if (-not [string]::IsNullOrWhiteSpace($RootFolderName)) {
        foreach ($stem in $Stems) {
            $candidates.Add("${RootFolderName}_${stem}")
            $candidates.Add("${RootFolderName}-${stem}")
        }
    }

    foreach ($candidate in $candidates) {
        foreach ($ext in $extensions) {
            $path = Join-Path $SearchDir "$candidate$ext"
            if (Test-Path -LiteralPath $path) {
                return $path
            }
        }
    }
    return $null
}

function GetFanartThumb {
    <#
        Fanart.tv landscape thumbs (moviethumb / tvthumb): 16:9 artwork with the title on it,
        which is what Jellyfin/Emby/Kodi show as "Thumb" (landscape.jpg).
    #>
    param(
        [Parameter(Mandatory = $true)][ValidateSet('movies', 'tv')][string]$Type
    )
    if (-not $global:FanartTvAPIKey) { return $null }

    $field = if ($Type -eq 'tv') { 'tvthumb' } else { 'moviethumb' }
    Write-Entry -Subtext "Searching on Fanart.tv for a Thumb ($field)" -Path $global:configLogging -Color Cyan -log Info
    foreach ($id in @($global:tmdbid, $global:tvdbid, $global:imdbid)) {
        if (-not $id) { continue }
        $entrytemp = $null
        try {
            if ($Type -eq 'tv') {
                $entrytemp = Get-FanartTvshow -id $id -ErrorAction Stop -WarningAction SilentlyContinue
            }
            else {
                $entrytemp = Get-FanartTvmovie -id $id -ErrorAction Stop -WarningAction SilentlyContinue
            }
        }
        catch {
            Write-AssetProviderRequestFailure -Provider 'Fanart.tv' -ErrorRecord $_ -WarningOnly -SuppressNotFoundWarning
        }
        if (-not $entrytemp -or -not $entrytemp.$field) { continue }

        foreach ($lang in $global:PreferredThumbLanguageOrderFanart) {
            $matched = @($entrytemp.$field | Where-Object { $_.lang -eq $lang })
            if ($matched.Count -gt 0) {
                $global:AssetTextLang = if ($lang -eq '00') { $null } else { $lang }
                Write-Entry -Subtext "Found $field with Language '$lang' on FANART" -Path $global:configLogging -Color Blue -log Info
                return $matched[0].url
            }
        }
    }
    Write-Entry -Subtext "No $field found on Fanart.tv" -Path $global:configLogging -Color Yellow -log Warning
    return $null
}

function Upload-PlexClearLogo {
    param(
        [Parameter(Mandatory = $true)][string]$RatingKey,
        [Parameter(Mandatory = $true)][string]$ImagePath,
        [string]$TitleText = ''
    )

    if (-not $RatingKey -or -not (Test-Path -LiteralPath $ImagePath)) { return $false }

    $ext = [System.IO.Path]::GetExtension($ImagePath).ToLowerInvariant()
    $contentType = switch ($ext) {
        '.png' { 'image/png' }
        '.webp' { 'image/webp' }
        '.jpg' { 'image/jpeg' }
        '.jpeg' { 'image/jpeg' }
        default {
            Write-Entry -Subtext "Skipping Plex clearLogo upload for '$TitleText': unsupported image format '$ext'" -Path $global:configLogging -Color Yellow -log Warning
            return $false
        }
    }

    $uri = "$PlexUrl/library/metadata/$RatingKey/clearLogos"
    try {
        Write-Entry -Subtext "Uploading Logo to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info
        $headers = if ($extraPlexHeaders) { $extraPlexHeaders } else { $PlexHeaders }
        $uploadResp = Invoke-WebRequest -Uri $uri -Method Post -Headers $headers -InFile ([Management.Automation.WildcardPattern]::Escape($ImagePath)) -ContentType $contentType -SkipHttpErrorCheck -ErrorAction Stop
        if ($uploadResp.StatusCode -in @(200, 201)) {
            $logTitle = if ($TitleText) { "$TitleText | " } else { '' }
            Write-Entry -Subtext "${logTitle}Logo successfully uploaded to Plex." -Path $global:configLogging -Color Green -log Info
            $global:UploadCount = Increment-GlobalStat 'UploadCount'
            return $true
        }
        Write-Entry -Subtext "Plex clearLogos upload returned HTTP $($uploadResp.StatusCode)." -Path $global:configLogging -Color Yellow -log Warning
        return $false
    }
    catch {
        Write-Entry -Subtext "Plex clearLogos upload failed: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
        return $false
    }
}

function Invoke-ExtraArtworkCreation {
    <#
        Keeps a local master copy of an extra artwork type (Logo or Thumb) in the asset folder,
        next to poster.jpg / background.jpg, and pushes it to Jellyfin/Emby/Silo.

        - Existing asset: re-uploaded when UploadExistingAssets is true (restores artwork the
          media server lost, e.g. after Radarr/Sonarr deleted the files saved in the media folder).
        - Manual asset (manualassets/<library>/<folder>/logo.png | thumb.jpg) always wins.
        - Otherwise fetched online once and stored, so the choice stays fixed.
    #>
    param(
        [Parameter(Mandatory = $true)]$Entry,
        [Parameter(Mandatory = $true)][ValidateSet('Movie', 'Show')][string]$MediaType,
        [Parameter(Mandatory = $true)][ValidateSet('Logo', 'Thumb')][string]$Kind
    )

    if (-not $Entry -or -not $Entry.RootFoldername) { return }

    $spec = Get-ExtraArtworkSpec -Kind $Kind
    $isMovie = ($MediaType -eq 'Movie')
    $titleText = if ($Entry.title) { $Entry.title } else { $Entry.RootFoldername }
    $libraryName = [string]$Entry.'Library Name'
    $extraFolder = [string]$Entry.extraFolder
    $rootFolderName = [string]$Entry.RootFoldername
    $canUploadOther = ($UsePlex -ne 'true' -and $Entry.Id)
    $canUploadPlexLogo = ($Kind -eq 'Logo' -and $UsePlex -eq 'true' -and $Upload2Plex -eq 'true' -and $Entry.ratingkey)

    # Asset and manual paths, following the poster/background layout
    if ($LibraryFolders -eq 'true') {
        $assetDir = if ($extraFolder) { Join-Path (Join-Path (Join-Path $AssetPath $libraryName) $extraFolder) $rootFolderName } else { Join-Path (Join-Path $AssetPath $libraryName) $rootFolderName }
        $assetStem = $spec.FileStem
        $manualDir = if ($extraFolder) { Join-Path (Join-Path (Join-Path $ManualAssetPath $libraryName) $extraFolder) $rootFolderName } else { Join-Path (Join-Path $ManualAssetPath $libraryName) $rootFolderName }
    }
    else {
        $assetDir = if ($extraFolder) { Join-Path $AssetPath $extraFolder } else { $AssetPath }
        $assetStem = "${rootFolderName}_$($spec.FileStem)"
        $manualDir = if ($extraFolder) { Join-Path $ManualAssetPath $extraFolder } else { $ManualAssetPath }
    }
    if ($Platform -in @('Docker', 'Linux', 'macOS')) {
        $assetDir = $assetDir.Replace('\', '/').Replace('./', '/')
    }
    # The master copy keeps the source format (e.g. logo.png, logo.webp), so look for any supported extension
    $assetFile = $null
    foreach ($ext in $spec.Extensions) {
        $candidate = Join-Path $assetDir ($assetStem + $ext)
        if (Test-Path -LiteralPath $candidate) { $assetFile = $candidate; break }
    }

    $hashKey = if ($Platform -in @('Docker', 'Linux', 'macOS')) { ($assetDir + '/' + $assetStem) } else { ($assetDir + '\' + $assetStem).Replace('/', '\') }
    # Keep the asset when AssetCleanup runs
    if ($null -ne $checkedItems) { [void]$checkedItems.Add($hashKey) }

    $existsOnDisk = [bool]$assetFile
    $forceTrigger = (($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false')
    $manualFile = Find-LocalExtraArtworkFile -SearchDir $manualDir -Stems $spec.ManualStems -RootFolderName $rootFolderName -LibraryFolders $LibraryFolders

    # 1. Existing master copy: only re-push it
    if ($existsOnDisk -and -not $forceTrigger -and -not $manualFile) {
        if ($global:UploadExistingAssets -eq 'true' -and $canUploadOther) {
            Write-Entry -Subtext "Uploading existing $($spec.Label) for: $titleText" -Path $global:configLogging -Color White -log Info
            UploadOtherMediaServerArtwork -itemId $Entry.Id -imageType $spec.ImageType -imagePath $assetFile
        }
        elseif ($global:UploadExistingAssets -eq 'true' -and $canUploadPlexLogo) {
            Write-Entry -Subtext "Uploading existing $($spec.Label) to Plex for: $titleText" -Path $global:configLogging -Color White -log Info
            $null = Upload-PlexClearLogo -RatingKey $Entry.ratingkey -ImagePath $assetFile -TitleText $titleText
        }
        elseif ($show_skipped -eq 'true') {
            Write-Entry -Subtext "Already exists: $assetFile" -Path $global:configLogging -Color Cyan -log Info
        }
        return
    }

    # 2. Manual asset, or online source
    $global:tmdbid = $Entry.tmdbid
    $global:tvdbid = $Entry.tvdbid
    $global:imdbid = $Entry.imdbid
    $global:AssetTextLang = $null
    $sourceUrl = $null
    $sourceLabel = $null

    if ($manualFile) {
        Write-Entry -Message "Found Manual $($spec.Label) for: $titleText ($manualFile)" -Path $global:configLogging -Color White -log Info
        $sourceLabel = $manualFile
    }
    elseif ($global:DisableOnlineAssetFetch -eq 'true') {
        Write-Entry -Subtext "Skipping $($spec.Label) [$titleText] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
        return
    }
    elseif ($Kind -eq 'Logo') {
        Write-Entry -Message "Start $($spec.Label) Search for: $titleText" -Path $global:configLogging -Color White -log Info
        # Logo getters read the logo-type switches used for text-on-poster; force plain clearlogos here
        $savedClearlogo = $global:UseClearlogo
        $savedClearart = $global:UseClearart
        try {
            $global:UseClearlogo = 'true'
            $global:UseClearart = 'false'
            $global:LogoUrl = $null
            $providerSeq = if ($global:ProviderOrder -and $global:ProviderOrder.Count -gt 0) { $global:ProviderOrder } else { @('TMDB', 'FANART', 'TVDB') }
            foreach ($provider in $providerSeq) {
                if ($sourceUrl) { break }
                switch ($provider) {
                    'TMDB' { if ($Entry.tmdbid) { $sourceUrl = GetTMDBLogo -Type $(if ($isMovie) { 'movie' } else { 'tv' }) } }
                    'FANART' { $sourceUrl = GetFanartLogo -Type $(if ($isMovie) { 'movies' } else { 'tv' }) }
                    'TVDB' { if ($Entry.tvdbid) { $sourceUrl = GetTVDBLogo -Type $(if ($isMovie) { 'movies' } else { 'series' }) } }
                }
            }
            if ($sourceUrl) { $global:AssetTextLang = $global:LogoLanguage }
        }
        finally {
            $global:UseClearlogo = $savedClearlogo
            $global:UseClearart = $savedClearart
        }
    }
    else {
        Write-Entry -Message "Start $($spec.Label) Search for: $titleText" -Path $global:configLogging -Color White -log Info
        $sourceUrl = GetFanartThumb -Type $(if ($isMovie) { 'movies' } else { 'tv' })

        # Fallback: a background in the thumb language order (localized backgrounds carry the title)
        if (-not $sourceUrl) {
            $saved = @{
                Order       = $global:PreferredBackgroundLanguageOrder
                OrderTMDB   = $global:PreferredBackgroundLanguageOrderTMDB
                OrderFanart = $global:PreferredBackgroundLanguageOrderFanart
                OrderTVDB   = $global:PreferredBackgroundLanguageOrderTVDB
                Prefer      = $global:BackgroundPreferTextless
                Only        = $global:BackgroundOnlyTextless
            }
            try {
                $global:PreferredBackgroundLanguageOrder = $global:PreferredThumbLanguageOrder
                $global:PreferredBackgroundLanguageOrderTMDB = $global:PreferredThumbLanguageOrderTMDB
                $global:PreferredBackgroundLanguageOrderFanart = $global:PreferredThumbLanguageOrderFanart
                $global:PreferredBackgroundLanguageOrderTVDB = $global:PreferredThumbLanguageOrderTVDB
                $global:BackgroundPreferTextless = $global:ThumbPreferTextless
                $global:BackgroundOnlyTextless = $global:ThumbOnlyTextless
                $global:posterurl = $null
                if ($Entry.tmdbid) {
                    $sourceUrl = if ($isMovie) { GetTMDBMovieBackground } else { GetTMDBShowBackground }
                }
                if (-not $sourceUrl -and $Entry.tvdbid) {
                    $sourceUrl = if ($isMovie) { GetTVDBMovieBackground } else { GetTVDBShowBackground }
                }
            }
            finally {
                $global:PreferredBackgroundLanguageOrder = $saved.Order
                $global:PreferredBackgroundLanguageOrderTMDB = $saved.OrderTMDB
                $global:PreferredBackgroundLanguageOrderFanart = $saved.OrderFanart
                $global:PreferredBackgroundLanguageOrderTVDB = $saved.OrderTVDB
                $global:BackgroundPreferTextless = $saved.Prefer
                $global:BackgroundOnlyTextless = $saved.Only
            }
            if ($sourceUrl) { $global:IsFallback = $true }
        }
    }

    if (-not $manualFile -and -not $sourceUrl) {
        Write-Entry -Subtext "Could not find a $($spec.Label) for: $titleText" -Path $global:configLogging -Color Yellow -log Warning
        return
    }

    # 3. Download/copy into temp and store it as the master copy, in the source format
    # TMDB serves PNG renditions of SVG logos at the requested size; Jellyfin renders SVGs at their
    # intrinsic viewBox (often ~40px wide), so fetch TMDB's PNG instead of the raw SVG.
    if (-not $manualFile -and $sourceUrl -match '^https://image\.tmdb\.org/.+\.svg(\?.*)?$') {
        $sourceUrl = $sourceUrl -replace '\.svg(\?.*)?$', '.png$1'
        Write-Entry -Subtext "Using TMDB PNG rendition for SVG $($spec.Label): $sourceUrl" -Path $global:configLogging -Color Cyan -log Info
    }
    $safeName = ("$($Entry.ratingKey)_${rootFolderName}_$($spec.FileStem)") -replace '[\[\]\{\}]', '_'
    $sourceExt = if ($manualFile) { [System.IO.Path]::GetExtension($manualFile) } else { [System.IO.Path]::GetExtension(($sourceUrl -split '\?')[0]) }
    $sourceExt = "$sourceExt".ToLowerInvariant()
    if ($sourceExt -notin $spec.Extensions) {
        Write-Entry -Subtext "Skipping $($spec.Label) for '$titleText': unsupported source format '$sourceExt'" -Path $global:configLogging -Color Yellow -log Warning
        return
    }
    $tempSource = Join-Path $global:ScriptRoot "temp\$safeName$sourceExt"
    $newAssetFile = Join-Path $assetDir ($assetStem + $sourceExt)

    try {
        if ($manualFile) {
            Copy-Item -LiteralPath $manualFile -Destination $tempSource -Force -ErrorAction Stop
        }
        else {
            Invoke-WebRequest -Uri $sourceUrl -OutFile $tempSource -TimeoutSec 30 -ErrorAction Stop | Out-Null
        }

        if (-not (Test-Path -LiteralPath $assetDir)) {
            New-Item -ItemType Directory -Path $assetDir -Force | Out-Null
        }
        # Only one master copy per type: drop a previous one stored in another format
        foreach ($ext in $spec.Extensions) {
            $old = Join-Path $assetDir ($assetStem + $ext)
            if ($old -ne $newAssetFile -and (Test-Path -LiteralPath $old)) {
                Remove-Item -LiteralPath $old -Force -ErrorAction SilentlyContinue
            }
        }
        Move-Item -LiteralPath $tempSource -Destination $newAssetFile -Force -ErrorAction Stop
        $assetFile = $newAssetFile
        Write-Entry -Subtext "Added: $assetFile" -Path $global:configLogging -Color Green -log Info
    }
    catch {
        Write-Entry -Subtext "Error creating $($spec.Label) for '$titleText': $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
        $global:errorCount = Increment-GlobalStat 'errorCount'
        Remove-Item -LiteralPath $tempSource -Force -ErrorAction SilentlyContinue | Out-Null
        return
    }

    if ($canUploadOther) {
        UploadOtherMediaServerArtwork -itemId $Entry.Id -imageType $spec.ImageType -imagePath $assetFile -SkipExifCheck
    }
    elseif ($canUploadPlexLogo) {
        $null = Upload-PlexClearLogo -RatingKey $Entry.ratingkey -ImagePath $assetFile -TitleText $titleText
    }

    $row = New-Object psobject
    $row | Add-Member -MemberType NoteProperty -Name "Title" -Value $titleText
    $row | Add-Member -MemberType NoteProperty -Name "Type" -Value "$MediaType $($spec.Label)"
    $row | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $rootFolderName
    $row | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $libraryName
    $row | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($manualFile) { 'false' } elseif (-not $global:AssetTextLang) { 'Textless' } else { $global:AssetTextLang })
    $row | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
    $row | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value 'false'
    $row | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($manualFile) { $manualFile } else { $sourceUrl })
    $row | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($manualFile) { 'true' } else { 'false' })
    $row | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($Entry.tmdbid) { $Entry.tmdbid } else { 'false' })
    $row | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($Entry.tvdbid) { $Entry.tvdbid } else { 'false' })
    $row | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($Entry.imdbid) { $Entry.imdbid } else { 'false' })
    $row | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false'
    $row | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
    $global:IsFallback = $false
}
