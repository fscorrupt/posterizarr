function Get-SquareArtFileNames {
    param(
        [string]$ConfiguredFileName = 'squareArt.jpg'
    )

    $normalized = if ($ConfiguredFileName) { $ConfiguredFileName.Trim() } else { 'squareArt.jpg' }
    switch ($normalized.ToLowerInvariant()) {
        'all' { return @('squareArt.jpg', 'square.jpg', 'backgroundSquare.jpg') }
        'square.jpg' { return @('square.jpg') }
        'backgroundsquare.jpg' { return @('backgroundSquare.jpg') }
        default { return @('squareArt.jpg') }
    }
}

function Get-SquareArtTargetPaths {
    param(
        [Parameter(Mandatory = $true)][string]$AssetBaseDir,
        [Parameter(Mandatory = $true)][string]$RootFolderName,
        [string]$LibraryName = '',
        [string]$ExtraFolder = '',
        [string]$LibraryFolders = 'true',
        [string]$ConfiguredFileName = 'squareArt.jpg',
        [string]$PlatformName = $Platform
    )

    $names = Get-SquareArtFileNames -ConfiguredFileName $ConfiguredFileName
    $targets = [System.Collections.Generic.List[object]]::new()

    if ("$LibraryFolders".ToLowerInvariant() -eq 'true') {
        $entryDir = if ($ExtraFolder) {
            Join-Path (Join-Path (Join-Path $AssetBaseDir $LibraryName) $ExtraFolder) $RootFolderName
        } else {
            Join-Path (Join-Path $AssetBaseDir $LibraryName) $RootFolderName
        }
        foreach ($name in $names) {
            $full = Join-Path $entryDir $name
            $stem = [System.IO.Path]::GetFileNameWithoutExtension($name)
            if ($PlatformName -in @('Docker', 'Linux', 'macOS')) {
                $full = $full.Replace('\', '/').Replace('./', '/')
            }
            $targets.Add([PSCustomObject]@{
                FileName = $name
                Stem     = $stem
                Dir      = $entryDir
                FullPath = $full
            })
        }
    }
    else {
        $baseDir = if ($ExtraFolder) { Join-Path $AssetBaseDir $ExtraFolder } else { $AssetBaseDir }
        foreach ($name in $names) {
            $stem = [System.IO.Path]::GetFileNameWithoutExtension($name)
            $flatName = "${RootFolderName}_${stem}.jpg"
            $full = Join-Path $baseDir $flatName
            if ($PlatformName -in @('Docker', 'Linux', 'macOS')) {
                $full = $full.Replace('\', '/').Replace('./', '/')
            }
            $targets.Add([PSCustomObject]@{
                FileName = $flatName
                Stem     = "${RootFolderName}_${stem}"
                Dir      = $baseDir
                FullPath = $full
            })
        }
    }

    return @($targets)
}

function Find-LocalSquareArtFile {
    param(
        [string]$SearchDir,
        [string]$RootFolderName = '',
        [string]$LibraryFolders = 'true'
    )

    if ([string]::IsNullOrWhiteSpace($SearchDir) -or -not (Test-Path -LiteralPath $SearchDir)) {
        return $null
    }

    $extensions = @('.jpg', '.jpeg', '.png', '.webp', '.bmp')
    $stems = [System.Collections.Generic.List[string]]::new()

    if ("$LibraryFolders".ToLowerInvariant() -eq 'true') {
        foreach ($base in @('squareArt', 'square', 'backgroundSquare')) {
            $stems.Add($base)
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($RootFolderName)) {
        foreach ($base in @('squareArt', 'square', 'backgroundSquare')) {
            $stems.Add("${RootFolderName}_${base}")
            $stems.Add("${RootFolderName}-${base}")
        }
    }

    foreach ($stem in $stems) {
        foreach ($ext in $extensions) {
            $candidate = Join-Path $SearchDir "$stem$ext"
            if (Test-Path -LiteralPath $candidate) {
                return $candidate
            }
        }
    }

    return $null
}

function Invoke-SquareArtCreation {
    param(
        [Parameter(Mandatory = $true)]$Entry,
        [Parameter(Mandatory = $true)][ValidateSet('Movie', 'Show')][string]$MediaType
    )

    if ($global:SquareArt -ne 'true') { return }
    if (-not $Entry -or -not $Entry.RootFoldername) { return }

    $isMovie = ($MediaType -eq 'Movie')
    $csvType = if ($isMovie) { 'Movie Square Art' } else { 'Show Square Art' }
    $localTitleText = if ($Titletext) { $Titletext } elseif ($Entry.title) { $Entry.title } else { $Entry.RootFoldername }
    $libraryName = [string]$Entry.'Library Name'
    $extraFolder = [string]$Entry.extraFolder
    $rootFolderName = [string]$Entry.RootFoldername

    $targets = Get-SquareArtTargetPaths -AssetBaseDir $AssetPath -RootFolderName $rootFolderName -LibraryName $libraryName -ExtraFolder $extraFolder -LibraryFolders $LibraryFolders -ConfiguredFileName $global:SquareArtFileName -PlatformName $Platform
    if (-not $targets -or $targets.Count -eq 0) { return }

    $manualDir = if ($LibraryFolders -eq 'true') {
        if ($extraFolder) { Join-Path (Join-Path (Join-Path $ManualAssetPath $libraryName) $extraFolder) $rootFolderName }
        else { Join-Path (Join-Path $ManualAssetPath $libraryName) $rootFolderName }
    } else {
        if ($extraFolder) { Join-Path $ManualPath $extraFolder } else { $ManualPath }
    }

    $missingTargets = [System.Collections.Generic.List[object]]::new()
    $existingPrimaryFile = $null

    foreach ($t in $targets) {
        $hashKey = if ($Platform -in @('Docker', 'Linux', 'macOS')) {
            ($t.Dir + "/" + $t.Stem).Replace('\', '/').Replace('./', '/')
        } else {
            $resolvedDir = Resolve-Path -LiteralPath $t.Dir -ErrorAction SilentlyContinue
            if ($resolvedDir) { ($resolvedDir.ProviderPath + "\" + $t.Stem).Replace('/', '\') }
            else { ($t.Dir + "\" + $t.Stem).Replace('/', '\') }
        }
        if ($null -ne $checkedItems) { [void]$checkedItems.Add($hashKey) }

        $existsInHash = ($null -ne $directoryHashtable -and $directoryHashtable.ContainsKey($hashKey))
        $existsOnDisk = Test-Path -LiteralPath $t.FullPath
        $forceTrigger = (($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false')
        if ($forceTrigger -or (-not $existsInHash -and -not $existsOnDisk)) {
            $missingTargets.Add($t)
        }
        elseif (-not $existingPrimaryFile -and $existsOnDisk) {
            $existingPrimaryFile = $t.FullPath
        }
    }

    if ($missingTargets.Count -eq 0) {
        if ($global:UploadExistingAssets -eq 'true' -and $Upload2Plex -eq 'true' -and $Entry.ratingkey -and $existingPrimaryFile) {
            try {
                $uri = "$PlexUrl/library/metadata/$($Entry.ratingkey)/squareArts"
                Write-Entry -Subtext "Uploading existing Square Art for '$localTitleText' to Plex..." -Path $global:configLogging -Color Cyan -log Info
                $uploadResp = Invoke-WebRequest -Uri $uri -Method Post -Headers $extraPlexHeaders -InFile $existingPrimaryFile -ContentType 'image/jpeg' -SkipHttpErrorCheck -ErrorAction Stop
                if ($uploadResp.StatusCode -in @(200, 201)) {
                    $global:UploadCount = Increment-GlobalStat 'UploadCount'
                } else {
                    Write-Entry -Subtext "Plex squareArts upload returned HTTP $($uploadResp.StatusCode) for '$localTitleText'." -Path $global:configLogging -Color Yellow -log Warning
                }
            }
            catch {
                Write-Entry -Subtext "Plex squareArts upload failed for '$localTitleText': $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
            }
        }
        elseif ($show_skipped -eq 'true') {
            Write-Entry -Subtext "Already exists: $($targets[0].FullPath)" -Path $global:configLogging -Color Cyan -log Info
        }
        return
    }

    $tempSquareImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($Entry.ratingKey)_${rootFolderName}_squareArt.jpg"
    $tempSquareImage = $tempSquareImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')

    # Reset shared provider state for this asset
    $SkippingText = 'false'
    $global:tmdbid = $Entry.tmdbid
    $global:tvdbid = $Entry.tvdbid
    $global:imdbid = $Entry.imdbid
    $global:posterurl = $null
    $global:PosterWithText = $null
    $global:AssetTextLang = $null
    $global:Fallback = $null
    $global:IsFallback = $false
    $global:TMDBAssetTextLang = $null
    $global:FANARTAssetTextLang = $null
    $global:TVDBAssetTextLang = $null
    $global:MediuxAssetTextLang = $null
    $global:TMDBAssetChangeUrl = $null
    $global:FANARTAssetChangeUrl = $null
    $global:TVDBAssetChangeUrl = $null
    $global:MediuxAssetChangeUrl = $null
    $global:ImageMagickError = $null
    $global:TextlessPoster = $null
    $global:PlexartworkDownloaded = $null
    $global:IsTruncated = $null
    $TakeLocal = $false
    $LocalAssetMissing = $false
    $LocalAddOverlay = $AddSquareArtOverlay
    $LocalAddBorder = $AddSquareArtBorder

    $localManualFile = Find-LocalSquareArtFile -SearchDir $manualDir -RootFolderName $rootFolderName -LibraryFolders $LibraryFolders
    if ($localManualFile) {
        Write-Entry -Message "Found Manual Square Art for: $localTitleText ($localManualFile)" -Path $global:configLogging -Color White -log Info
        $TakeLocal = $true
    }
    elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineSquareArtFetch -eq 'true') {
        $LocalAssetMissing = $true
    }
    else {
        Write-Entry -Message "Start Square Art Search for: $localTitleText ($global:SquareArtSourceMode)" -Path $global:configLogging -Color White -log Info

        # 1. Native Square Art sources (MediUX when enabled + Fanart moviesquare/tvsquare + TVDB Icon) if NativeFirst
        if ($global:SquareArtSourceMode -ne 'BackdropCropOnly') {
            $mediuxEnabledInSquare = ($global:EffectivePrimaryProvider -eq 'MEDIUX') -or ($global:ProviderOrder -and ($global:ProviderOrder -contains 'MEDIUX'))
            if ($mediuxEnabledInSquare) {
                $nativeSeq = if ($global:ProviderOrder -and $global:ProviderOrder.Count -gt 0) { $global:ProviderOrder } else { @('MEDIUX', 'FANART', 'TVDB') }
                foreach ($prov in $nativeSeq) {
                    if ($global:posterurl) { break }
                    switch -Wildcard ($prov) {
                        'MEDIUX' {
                            if ($Entry.tmdbid) {
                                $global:posterurl = if ($isMovie) { GetMediuxMovieSquareArt } else { GetMediuxShowSquareArt }
                            }
                        }
                        'FANART' {
                            $global:posterurl = if ($isMovie) { GetFanartMovieSquareArt } else { GetFanartShowSquareArt }
                        }
                        'TVDB' {
                            if ($Entry.tvdbid) {
                                $global:posterurl = if ($isMovie) { GetTVDBMovieSquareArt } else { GetTVDBShowSquareArt }
                            }
                        }
                    }
                }
            }
            else {
                if ($isMovie) {
                    $global:posterurl = GetFanartMovieSquareArt
                    if (-not $global:posterurl -and $Entry.tvdbid) {
                        $global:posterurl = GetTVDBMovieSquareArt
                    }
                } else {
                    $global:posterurl = GetFanartShowSquareArt
                    if (-not $global:posterurl -and $Entry.tvdbid) {
                        $global:posterurl = GetTVDBShowSquareArt
                    }
                }
            }
        }

        # 2. Backdrop fallback (crop to 1:1) using configured ProviderOrder
        if (-not $global:posterurl) {
            $savedBgPrefer = $global:BackgroundPreferTextless
            $savedBgOnly = $global:BackgroundOnlyTextless
            $savedBgLang = $global:PreferredBackgroundLanguageOrder
            $savedBgLangTmdb = $global:PreferredBackgroundLanguageOrderTMDB
            $savedBgLangFanart = $global:PreferredBackgroundLanguageOrderFanart
            $savedBgLangTvdb = $global:PreferredBackgroundLanguageOrderTVDB
            try {
                if ($global:SquareArtSourceMode -eq 'BackdropCropOnly') {
                    # Force textless-first for clean crops unless user explicitly excluded xx
                    $global:PreferredBackgroundLanguageOrder = $global:PreferredSquareArtLanguageOrder
                    $global:PreferredBackgroundLanguageOrderTMDB = $global:PreferredSquareArtLanguageOrderTMDB
                    $global:PreferredBackgroundLanguageOrderFanart = $global:PreferredSquareArtLanguageOrderFanart
                    $global:PreferredBackgroundLanguageOrderTVDB = $global:PreferredSquareArtLanguageOrderTVDB
                    $global:BackgroundPreferTextless = $global:SquareArtPreferTextless
                    $global:BackgroundOnlyTextless = $global:SquareArtOnlyTextless
                }
                $providerSeq = if ($global:ProviderOrder -and $global:ProviderOrder.Count -gt 0) { $global:ProviderOrder } else { @('TMDB', 'TVDB', 'FANART', 'PLEX') }
                foreach ($prov in $providerSeq) {
                    if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                    switch -Wildcard ($prov) {
                        'TMDB' {
                            if ($Entry.tmdbid) {
                                $global:posterurl = if ($isMovie) { GetTMDBMovieBackground } else { GetTMDBShowBackground }
                            }
                        }
                        'TVDB' {
                            if ($Entry.tvdbid) {
                                $global:posterurl = if ($isMovie) { GetTVDBMovieBackground } else { GetTVDBShowBackground }
                            }
                        }
                        'FANART' {
                            $global:posterurl = if ($isMovie) { GetFanartMovieBackground } else { GetFanartShowBackground }
                        }
                        'MEDIUX' {
                            if ($Entry.tmdbid) {
                                $global:posterurl = if ($isMovie) { GetMediuxMovieBackground } else { GetMediuxShowBackground }
                            }
                        }
                        'PLEX' {
                            if ($Entry.PlexBackgroundUrl -like '/library/*') {
                                GetPlexArtwork -Type " a $MediaType Square Art" -ArtUrl ($PlexUrl + $Entry.PlexBackgroundUrl) -TempImage $tempSquareImage
                            }
                        }
                    }
                    if ($global:posterurl -or $global:PlexartworkDownloaded) {
                        $global:IsFallback = ($global:SquareArtSourceMode -ne 'BackdropCropOnly')
                    }
                }
            }
            finally {
                $global:BackgroundPreferTextless = $savedBgPrefer
                $global:BackgroundOnlyTextless = $savedBgOnly
                $global:PreferredBackgroundLanguageOrder = $savedBgLang
                $global:PreferredBackgroundLanguageOrderTMDB = $savedBgLangTmdb
                $global:PreferredBackgroundLanguageOrderFanart = $savedBgLangFanart
                $global:PreferredBackgroundLanguageOrderTVDB = $savedBgLangTvdb
            }
        }

        # 3. Poster fallback (crop to 1:1) if no backdrop was found
        if (-not $global:posterurl -and -not $global:PlexartworkDownloaded) {
            $providerSeq = if ($global:ProviderOrder -and $global:ProviderOrder.Count -gt 0) { $global:ProviderOrder } else { @('TMDB', 'TVDB', 'FANART', 'PLEX') }
            foreach ($prov in $providerSeq) {
                if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                switch -Wildcard ($prov) {
                    'TMDB' {
                        if ($Entry.tmdbid) {
                            $global:posterurl = if ($isMovie) { GetTMDBMoviePoster } else { GetTMDBShowPoster }
                        }
                    }
                    'TVDB' {
                        if ($Entry.tvdbid) {
                            $global:posterurl = if ($isMovie) { GetTVDBMoviePoster } else { GetTVDBShowPoster }
                        }
                    }
                    'FANART' {
                        $global:posterurl = if ($isMovie) { GetFanartMoviePoster } else { GetFanartShowPoster }
                    }
                    'MEDIUX' {
                        if ($Entry.tmdbid) {
                            $global:posterurl = if ($isMovie) { GetMediuxMoviePoster } else { GetMediuxShowPoster }
                        }
                    }
                    'PLEX' {
                        if ($Entry.PlexPosterUrl -like '/library/*') {
                            GetPlexArtwork -Type " a $MediaType Square Art" -ArtUrl ($PlexUrl + $Entry.PlexPosterUrl) -TempImage $tempSquareImage
                        }
                    }
                }
                if ($global:posterurl -or $global:PlexartworkDownloaded) {
                    $global:IsFallback = $true
                }
            }
        }
    }

    $joinedTitle = if ($SquareArtfontAllCaps -eq 'true') { $localTitleText.ToUpper() } else { $localTitleText }

    if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
        if ($TakeLocal) {
            Copy-Item -LiteralPath $localManualFile -Destination $tempSquareImage -Force
            if ($SkipLocalSquareArtTextAdd -eq 'true') { $SkippingText = 'true' }
            Write-Entry -Subtext "Copy local Square Art to: $tempSquareImage" -Path $global:configLogging -Color Green -log Info
        }
        elseif (-not $global:PlexartworkDownloaded) {
            try {
                Invoke-WebRequest -Uri $global:posterurl -OutFile $tempSquareImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop | Out-Null
            }
            catch {
                $statusCode = if ($_.Exception.Response) { $_.Exception.Response.StatusCode.value__ } else { $_.Exception.Message }
                Write-Entry -Subtext "Error downloading Square Art: $statusCode" -Path $global:configLogging -Color Red -log Error
                $global:errorCount = Increment-GlobalStat 'errorCount'
                return
            }
            if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                $global:AssetTextLang = $global:MediuxAssetTextLang
            }
        }

        if ($global:ImageProcessing -eq 'true') {
            Write-Entry -Subtext "Processing Square Art for: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
            $CommentArguments = "`"$tempSquareImage`" -set `"comment`" `"created with posterizarr`" `"$tempSquareImage`""
            $CommentArguments | Write-MagickLog
            InvokeMagickCommand -Command $magick -Arguments $CommentArguments

            if ($global:ImageMagickError -ne 'true') {
                $squareOverlay = if ($isMovie) { $DefaultSquareArtoverlay } else { $DefaultShowSquareArtoverlay }
                if ($UseSquareArtResolutionOverlays -eq 'true') {
                    switch -Regex ($Entry.Resolution) {
                        '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { if ($4KDoViHDR10SquareArt) { $squareOverlay = $4KDoViHDR10SquareArt }; break }
                        '(4K|2160).*(DoVi|Dolby)'                          { if ($4KDoViSquareArt) { $squareOverlay = $4KDoViSquareArt }; break }
                        '(4K|2160).*HDR'                                   { if ($4KHDR10SquareArt) { $squareOverlay = $4KHDR10SquareArt }; break }
                        '4K|2160'                                          { if ($4kSquareArt) { $squareOverlay = $4kSquareArt }; break }
                        '1080'                                             { if ($1080pSquareArt) { $squareOverlay = $1080pSquareArt }; break }
                    }
                }

                $ovSettings = Get-OverlayAndBorderSettings -AddBorder $LocalAddBorder -AddOverlay $LocalAddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                $LocalAddBorder = $ovSettings.Border
                $LocalAddOverlay = $ovSettings.Overlay

                if ($LocalAddOverlay -eq 'true' -and ([string]::IsNullOrWhiteSpace($squareOverlay) -or -not (Test-Path -LiteralPath $squareOverlay))) {
                    $LocalAddOverlay = 'false'
                }

                if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$tempSquareImage`" -resize `"$SquareArtSize^`" -gravity center -extent `"$SquareArtSize`" `"$squareOverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$SquareArtborderwidthsecond`" -bordercolor `"$SquareArtbordercolor`" -border `"$SquareArtborderwidth`" `"$tempSquareImage`""
                }
                elseif ($LocalAddBorder -eq 'true') {
                    $Arguments = "`"$tempSquareImage`" -resize `"$SquareArtSize^`" -gravity center -extent `"$SquareArtSize`" -shave `"$SquareArtborderwidthsecond`" -bordercolor `"$SquareArtbordercolor`" -border `"$SquareArtborderwidth`" `"$tempSquareImage`""
                }
                elseif ($LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$tempSquareImage`" -resize `"$SquareArtSize^`" -gravity center -extent `"$SquareArtSize`" `"$squareOverlay`" -gravity south -quality $global:outputQuality -composite `"$tempSquareImage`""
                }
                else {
                    $Arguments = "`"$tempSquareImage`" -resize `"$SquareArtSize^`" -gravity center -extent `"$SquareArtSize`" `"$tempSquareImage`""
                }
                "`"$magick`" $Arguments" | Write-MagickLog
                InvokeMagickCommand -Command $magick -Arguments $Arguments

                if ((Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText) -eq 'true') {
                    $SkippingText = 'true'
                    Write-Entry -Subtext "Skipping Square Art text because source already has text." -Path $global:configLogging -Color Yellow -log Info
                }

                if ($SkippingText -ne 'true') {
                    $ApplyTextInsteadOfLogo = 'false'
                    if ($global:UseSquareLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                        $global:LogoUrl = $null
                        $global:LogoLanguage = $null
                        $logoProviderSeq = if ($global:ProviderOrder -and $global:ProviderOrder.Count -gt 0) { $global:ProviderOrder } else { @('TMDB', 'FANART', 'TVDB') }
                        foreach ($provider in $logoProviderSeq) {
                            if (-not [string]::IsNullOrEmpty($global:LogoUrl)) { break }
                            switch ($provider) {
                                'TMDB'   { if ($Entry.tmdbid) { $global:LogoUrl = GetTMDBLogo -Type $(if ($isMovie) { 'movie' } else { 'tv' }) } }
                                'FANART' { $global:LogoUrl = GetFanartLogo -Type $(if ($isMovie) { 'movies' } else { 'tv' }) }
                                'TVDB'   { if ($Entry.tvdbid) { $global:LogoUrl = GetTVDBLogo -Type $(if ($isMovie) { 'movies' } else { 'series' }) } }
                            }
                        }
                        if (-not $global:LogoUrl -and $TextFallback -eq 'true') {
                            $ApplyTextInsteadOfLogo = 'true'
                        }
                        elseif ($global:LogoUrl) {
                            $urlExtension = [System.IO.Path]::GetExtension($global:LogoUrl).Split('?')[0]
                            if ([string]::IsNullOrWhiteSpace($urlExtension)) { $urlExtension = '.png' }
                            $logoFile = Join-Path $TempPath ("${rootFolderName}_squarelogo" + $urlExtension)
                            try {
                                Invoke-WebRequest -Uri $global:LogoUrl -OutFile $logoFile -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop | Out-Null
                                $colorEffect = Get-LogoColorEffect -ImagePath $logoFile
                                $densityFlag = if ($urlExtension -match '(?i)\.svg') { '-density 300 ' } else { '' }
                                $Arguments = "`"$tempSquareImage`" -colorspace sRGB ( -background none $densityFlag`"$logoFile`" $colorEffect -resize `"$SquareArtboxsize`" ) -gravity `"$SquareArttextgravity`" -geometry +0`"$SquareArttext_offset`" -quality $global:outputQuality -composite `"$tempSquareImage`""
                                "`"$magick`" $Arguments" | Write-MagickLog
                                InvokeMagickCommand -Command $magick -Arguments $Arguments
                            }
                            catch {
                                Write-Entry -Subtext "Error downloading Square Art logo: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                            }
                            finally {
                                Remove-Item -LiteralPath $logoFile -Force -ErrorAction SilentlyContinue | Out-Null
                            }
                        }
                    }

                    if ($ApplyTextInsteadOfLogo -eq 'true' -or $global:UseSquareLogo -ne 'true') {
                        if ($AddSquareArtText -eq 'true') {
                            $activeFont = if ($global:direction -eq 'RTL') { $RTLfontImagemagick } else { $squareartfontImagemagick }
                            $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€ ', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                            if ($NewLineOnSpecificSymbols -eq 'true') {
                                foreach ($symbol in $NewLineSymbols) {
                                    $keep = $false
                                    if ($null -ne $SymbolsToKeepOnNewLine) {
                                        foreach ($k in $SymbolsToKeepOnNewLine) {
                                            if ($symbol -like "*$k*") { $keep = $true; break }
                                        }
                                    }
                                    $rep = if ($keep) { $symbol + "`n" } else { "`n" }
                                    $joinedTitle = $joinedTitle -replace [regex]::Escape($symbol), $rep
                                }
                            }
                            if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                foreach ($wordKey in $NewLineWords.PSObject.Properties.Name) {
                                    $joinedTitle = $joinedTitle -replace [regex]::Escape($wordKey), $NewLineWords.$wordKey
                                }
                            }
                            $joinedTitlePointSize = $joinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                            $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $activeFont -box_width $SquareArtMaxWidth -box_height $SquareArtMaxHeight -min_pointsize $SquareArtminPointSize -max_pointsize $SquareArtmaxPointSize -lineSpacing $SquareArtlineSpacing -strokeWidth $(if ($AddSquareArtTextStroke -eq 'true') { $SquareArtstrokewidth } else { 0 })
                            if ($global:IsTruncated -ne $true) {
                                $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                $supChar = if ($joinedTitle -match 'Â³') { '3' } elseif ($joinedTitle -match 'Â²') { '2' } else { '' }
                                $superSize = [int]($optimalFontSize * 0.55)
                                $yNudge = [int]($optimalFontSize * 0.3)
                                $gap = 20

                                if ($supChar -ne '' -and $AddSquareArtTextStroke -eq 'true') {
                                    $Arguments = "`"$tempSquareImage`" ( -background none ( ( -font `"$activeFont`" -pointsize $optimalFontSize -fill `"$SquareArtstrokecolor`" -stroke `"$SquareArtstrokecolor`" -strokewidth `"$SquareArtstrokewidth`" label:`"$cleanTitle`" ) ( -font `"$activeFont`" -pointsize $superSize -fill `"$SquareArtstrokecolor`" -stroke `"$SquareArtstrokecolor`" -strokewidth `"$SquareArtstrokewidth`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) ( ( -font `"$activeFont`" -pointsize $optimalFontSize -fill `"$SquareArtfontcolor`" -stroke none label:`"$cleanTitle`" ) ( -font `"$activeFont`" -pointsize $superSize -fill `"$SquareArtfontcolor`" -stroke none label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) -gravity center -composite ) -gravity `"$SquareArttextgravity`" -geometry +0`"$SquareArttext_offset`" -quality $global:outputQuality -composite `"$tempSquareImage`""
                                }
                                elseif ($supChar -ne '') {
                                    $Arguments = "`"$tempSquareImage`" ( -background none ( -font `"$activeFont`" -pointsize $optimalFontSize -fill `"$SquareArtfontcolor`" label:`"$cleanTitle`" ) ( -font `"$activeFont`" -pointsize $superSize -fill `"$SquareArtfontcolor`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) -gravity `"$SquareArttextgravity`" -geometry +0`"$SquareArttext_offset`" -quality $global:outputQuality -composite `"$tempSquareImage`""
                                }
                                elseif ($AddSquareArtTextStroke -eq 'true') {
                                    $Arguments = "`"$tempSquareImage`" -gravity center -background None -layers Flatten `( -size `"$SquareArtboxsize`" -background none `( -font `"$activeFont`" -pointsize `"$optimalFontSize`" -fill `"$SquareArtstrokecolor`" -stroke `"$SquareArtstrokecolor`" -strokewidth `"$SquareArtstrokewidth`" -size `"$SquareArtboxsize`" -background none -interline-spacing `"$SquareArtlineSpacing`" -gravity `"$SquareArttextgravity`" caption:`"$joinedTitle`" `) `( -font `"$activeFont`" -pointsize `"$optimalFontSize`" -fill `"$SquareArtfontcolor`" -stroke none -size `"$SquareArtboxsize`" -background none -interline-spacing `"$SquareArtlineSpacing`" -gravity `"$SquareArttextgravity`" caption:`"$joinedTitle`" `) -gravity `"$SquareArttextgravity`" -composite -trim +repage -extent `"$SquareArtboxsize`" `) -gravity `"$SquareArttextgravity`" -geometry +0`"$SquareArttext_offset`" -quality $global:outputQuality -composite `"$tempSquareImage`""
                                }
                                else {
                                    $Arguments = "`"$tempSquareImage`" -gravity center -background None -layers Flatten ( -font `"$activeFont`" -pointsize `"$optimalFontSize`" -fill `"$SquareArtfontcolor`" -size `"$SquareArtboxsize`" -background none -interline-spacing `"$SquareArtlineSpacing`" -gravity `"$SquareArttextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$SquareArtboxsize`" ) -gravity `"$SquareArttextgravity`" -geometry +0`"$SquareArttext_offset`" -quality $global:outputQuality -composite `"$tempSquareImage`""
                                }
                                "`"$magick`" $Arguments" | Write-MagickLog
                                InvokeMagickCommand -Command $magick -Arguments $Arguments
                            }
                        }
                    }
                }
            }
        }
        else {
            $Resizeargument = "`"$tempSquareImage`" -resize `"$SquareArtSize^`" -gravity center -extent `"$SquareArtSize`" `"$tempSquareImage`""
            "`"$magick`" $Resizeargument" | Write-MagickLog
            InvokeMagickCommand -Command $magick -Arguments $Resizeargument
        }

        if ($global:ImageMagickError -ne 'true' -and (Test-Path -LiteralPath $tempSquareImage) -and $global:IsTruncated -ne $true) {
            if ($Upload2Plex -eq 'true' -and $Entry.ratingkey) {
                try {
                    $uri = "$PlexUrl/library/metadata/$($Entry.ratingkey)/squareArts"
                    Write-Entry -Subtext "Uploading Square Art to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info
                    $uploadResp = Invoke-WebRequest -Uri $uri -Method Post -Headers $extraPlexHeaders -InFile $tempSquareImage -ContentType 'image/jpeg' -SkipHttpErrorCheck -ErrorAction Stop
                    if ($uploadResp.StatusCode -in @(200, 201)) {
                        Write-Entry -Subtext "$localTitleText | Square Art successfully uploaded to Plex." -Path $global:configLogging -Color Green -log Info
                    } else {
                        Write-Entry -Subtext "Plex squareArts upload returned HTTP $($uploadResp.StatusCode) (requires PMS 1.43+)." -Path $global:configLogging -Color Yellow -log Warning
                    }
                }
                catch {
                    Write-Entry -Subtext "Plex squareArts upload failed: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                }
            }

            foreach ($target in $missingTargets) {
                try {
                    $targetDir = Split-Path -Path $target.FullPath -Parent
                    if ($targetDir -and -not (Test-Path -LiteralPath $targetDir)) {
                        New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
                    }
                    Copy-Item -LiteralPath $tempSquareImage -Destination $target.FullPath -Force -ErrorAction Stop
                    Write-Entry -Subtext "Added Square Art: $($target.FullPath)" -Path $global:configLogging -Color Green -log Info
                }
                catch {
                    Write-Entry -Subtext "Failed to write Square Art $($target.FullPath): $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
                    $global:errorCount = Increment-GlobalStat 'errorCount'
                }
            }
            Remove-Item -LiteralPath $tempSquareImage -Force -ErrorAction SilentlyContinue | Out-Null
            $global:SquareArtCount = Increment-GlobalStat 'SquareArtCount'

            $row = New-Object psobject
            $row | Add-Member -MemberType NoteProperty -Name "Title" -Value $localTitleText
            $row | Add-Member -MemberType NoteProperty -Name "Type" -Value $csvType
            $row | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $rootFolderName
            $row | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $libraryName
            $row | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { 'false' } elseif (-not $global:AssetTextLang) { 'Textless' } else { $global:AssetTextLang })
            $row | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
            $row | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
            $row | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $localManualFile } else { $global:posterurl })
            $row | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { 'true' } else { 'false' })
            $row | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($Entry.tmdbid) { $Entry.tmdbid } else { 'false' })
            $row | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($Entry.tvdbid) { $Entry.tvdbid } else { 'false' })
            $row | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($Entry.imdbid) { $Entry.imdbid } else { 'false' })
            $provType = if ($isMovie) { 'MovieSquareArt' } else { 'ShowSquareArt' }
            $row | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider $global:EffectivePrimaryProvider -Type $provType -TmdbId $Entry.tmdbid -TvdbId $Entry.tvdbid)
            $row | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
        }
        elseif (Test-Path -LiteralPath $tempSquareImage) {
            Remove-Item -LiteralPath $tempSquareImage -Force -ErrorAction SilentlyContinue | Out-Null
        }
    }
    elseif ($LocalAssetMissing) {
        Write-Entry -Subtext "Skipping Square Art [$localTitleText] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
    }
    else {
        Write-Entry -Subtext "Could not find Square Art source for: $localTitleText" -Path $global:configLogging -Color Yellow -log Warning
    }
}
