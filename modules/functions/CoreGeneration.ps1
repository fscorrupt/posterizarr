function Invoke-MoviePosterCreation {
    param (
        $entry
    )
        if ($null -eq $entry) { return }
        Set-LibraryLanguageOverride -LibraryName $entry.'Library Name' -MediaType 'Movie'
        try {
            if ($($entry.RootFoldername)) {
                # check if item has skip label
                if ($entry.labels -match 'skip_posterizarr') {
                    Write-Entry -Message "Skipping '$($entry.title)' because it has a skip label..." -Path $global:configLogging -Color Yellow -log Warning
                }
                Else {
                    $SkippingText = 'false'
                    $global:posterurl = $null
                    $global:ImageMagickError = $null
                    $global:TMDBfallbackposterurl = $null
                    $global:fanartfallbackposterurl = $null
                    $global:IsFallback = $null
                    $global:PlexartworkDownloaded = $null
                    $global:langCode = $null
                    $global:direction = $null

                    # Determine the language direction
                    $global:langCode = $entry.'Library Language'
                    $global:direction = $global:languageDirections[$global:langCode]

                    $cjkPattern = '[\p{IsHiragana}\p{IsKatakana}\p{IsCJKUnifiedIdeographs}\p{IsCyrillic}\p{IsDevanagari}\p{IsThai}\p{IsEthiopic}\p{IsGeorgian}\p{IsArmenian}\p{IsBengali}]'

                    if ($UseOriginalTitle -eq 'true') {
                        if ($entry.originalTitle -match $cjkPattern) {
                            $Titletext = $entry.title
                        }
                        else {
                            $Titletext = $entry.originalTitle
                        }
                    }
                    Else {
                        if ($entry.title -match $cjkPattern) {
                            $Titletext = $entry.originalTitle
                        }
                        else {
                            $Titletext = $entry.title
                        }
                    }

                    if ([string]::IsNullOrWhiteSpace($Titletext)) {
                        # Native Cyrillic/CJK content often has no distinct originalTitle in Plex,
                        # which left Titletext blank above and broke the metadata search entirely.
                        # Fall back to whichever of title/originalTitle actually has a value.
                        if (-not [string]::IsNullOrWhiteSpace($entry.title)) {
                            $Titletext = $entry.title
                        }
                        elseif (-not [string]::IsNullOrWhiteSpace($entry.originalTitle)) {
                            $Titletext = $entry.originalTitle
                        }
                    }

                    if ($LibraryFolders -eq 'true') {
                        $LibraryName = $entry.'Library Name'
                        if ($entry.extraFolder) {
                            $EntryDir = "$AssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                            $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                        }
                        Else {
                            $EntryDir = "$AssetPath\$LibraryName\$($entry.RootFoldername)"
                            $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.RootFoldername)"
                        }
                        $PosterImageoriginal = "$EntryDir\poster.jpg"
                        $TestPath = $EntryDir
                        $ManualTestPath = $ManualEntryDir
                        $Testfile = "poster"

                    }
                    Else {
                        if ($entry.extraFolder) {
                            $PosterImageoriginal = "$AssetPath\$($entry.extraFolder)\$($entry.RootFoldername).jpg"
                        }
                        Else {
                            $PosterImageoriginal = "$AssetPath\$($entry.RootFoldername).jpg"
                        }
                        $TestPath = $AssetPath
                        $ManualTestPath = $ManualPath
                        $Testfile = $($entry.RootFoldername)
                    }

                    if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                        $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                        $PosterImageoriginal = ($PosterImageoriginal).Replace('\', '/').Replace('./', '/')
                        $manualtestpath = ($ManualTestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    }
                    else {
                        $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                        $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestPath -ErrorAction SilentlyContinue
                        if ($fullTestPath) {
                            $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                        }
                        Else {
                            $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                        }
                        if ($fullManualTestPath) {
                            $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                        }
                        Else {
                            $Manualtestpath = ($ManualTestPath + "\" + $Testfile).Replace('/', '\')
                        }
                    }
                    Write-Entry -Message "Test Path is: $TestPath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Test File is: $Testfile" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved Full Test Path is: $fullTestPath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved hash Test Path is: $hashtestpath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Manual Test Path is: $ManualTestPath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved Manual Test Path is: $Manualtestpath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved Manual Full Test Path is: $fullManualTestPath" -Path $global:configLogging -Color Cyan -log Debug
                    $PosterImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($entry.ratingKey)_$($entry.RootFoldername).jpg"
                    $PosterImage = $PosterImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')

                    # Now we can start the Poster Part
                    if ($global:Posters -eq 'true') {
                        $checkedItems.Add($hashtestpath)
                        if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath"))) {
                            # Define Global Variables
                            $SkippingText = 'false'
                            $global:tmdbid = $entry.tmdbid
                            $global:tvdbid = $entry.tvdbid
                            $global:imdbid = $entry.imdbid
                            $global:TextlessPoster = $null
                            $global:posterurl = $null
                            $global:PosterWithText = $null
                            $global:AssetTextLang = $null
                            $global:TMDBAssetTextLang = $null
                            $global:FANARTAssetTextLang = $null
                            $global:TVDBAssetTextLang = $null
                            $global:MediuxAssetTextLang = $null
                            $global:TMDBAssetChangeUrl = $null
                            $global:FANARTAssetChangeUrl = $null
                            $global:TVDBAssetChangeUrl = $null
                            $global:MediuxAssetChangeUrl = $null
                            $global:Fallback = $null
                            $global:IsFallback = $null
                            $global:ImageMagickError = $null
                            $TakeLocal = $null
                            $LocalAssetMissing = $null
                            $Arturl = $null
                            $LocalAddOverlay = $AddOverlay
                            $LocalAddBorder = $AddBorder

                            if ($entry.PlexPosterUrl -like "/library/*") {
                                $Arturl = $plexurl + $entry.PlexPosterUrl
                            }
                            elseif ($entry.OtherMediaServerPosterUrl) {
                                $Arturl = if ($UseSilo -eq 'true') { $entry.OtherMediaServerPosterUrl } else { "$OtherMediaServerUrl/items/$($entry.Id)/images/Primary/" }
                            }

                            foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                                $filePath = "$ManualTestPath$ext"
                                if (Test-Path -LiteralPath $filePath) {
                                    Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                    $posterext = $ext
                                    break
                                }
                            }

                            if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                                Write-Entry -Message "Found Manual Poster for: $Titletext" -Path $global:configLogging -Color White -log Info
                                $TakeLocal = $true
                            }
                            Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlinePosterFetch -eq 'true') {
                                $LocalAssetMissing = 'true'
                            }
                            Else {
                                # [Posterizarr TextlessFallback] Pre-check logo availability to revert to text poster if needed.
                                $tempLogoAvailable = $false
                                if ($TextlessPosterBypass -eq 'true' -and $UseLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                    $tempLogoUrl = $null
                                    $searchOrder = $global:ProviderOrder
                                    foreach ($provider in $searchOrder) {
                                        if (-not [string]::IsNullOrEmpty($tempLogoUrl)) { break }
                                        switch ($provider) {
                                            'TMDB' { if ($entry.tmdbid) { $tempLogoUrl = GetTMDBLogo -Type movie } }
                                            'FANART' { $t = if('movie' -eq 'movie') {'movies'} else {'tv'}; $tempLogoUrl = GetFanartLogo -Type $t }
                                            'TVDB' { if ($entry.tvdbid) { $t = if('movie' -eq 'movie') {'movies'} else {'series'}; $tempLogoUrl = GetTVDBLogo -Type $t } }
                                        }
                                    }
                                    if ($tempLogoUrl) { $tempLogoAvailable = $true }

                                    if (-not $tempLogoAvailable) {
                                        Write-Entry -Message "TextlessFallback (textposter): No logo available. Forcing standard Text Asset." -Path $global:configLogging -Color Cyan -log Info
                                        $global:OriginalPreferTextless = $global:PosterPreferTextless
                                        $global:OriginalOnlyTextless = $global:PosterOnlyTextless
                                        $global:OriginalPreferredLanguageOrder = $global:PreferredLanguageOrder
                                        $tempOrder = @($global:PreferredLanguageOrder | Where-Object { $_ -ne 'xx' })
                                        if (-not $tempOrder) { $tempOrder = @('en') }
                                        $global:PreferredLanguageOrder = $tempOrder
                                        Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $tempOrder
                                        $global:PosterPreferTextless = $false
                                        $global:PosterOnlyTextless = $false
                                        $global:ForceTextAssetRestoration = '$global:PosterPreferTextless'
                                    }
                                }
                                Write-Entry -Message "Start Poster Search for: $Titletext" -Path $global:configLogging -Color White -log Info
                                $global:IsFallback = $false
                                $global:FallbackText = $null
                            if ($global:UseCustomProviderOrder) {
                                $global:LoopFallbackPosterUrl = $null
                                foreach ($provider in $global:ProviderOrder) {
                                    if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                                    switch -Wildcard ($provider) {
                                        'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBMoviePoster } }
                                        'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBMoviePoster } }
                                        'FANART' { $global:posterurl = GetFanartMoviePoster }
                                        'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxMoviePoster } }
                                        'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Movie Poster' -ArtUrl $Arturl -TempImage $PosterImage } }
                                    }

                                    if ($global:posterurl -and $global:PosterPreferTextless -eq $true -and !$global:TextlessPoster) {
                                        if (!$global:LoopFallbackPosterUrl) { $global:LoopFallbackPosterUrl = $global:posterurl }
                                        $global:posterurl = $null
                                        $global:IsFallback = $true
                                    }

                                    if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                        Write-Entry -Subtext "Took image from custom provider loop: $provider" -Path $global:configLogging -Color Cyan -log Info
                                        if ($provider -ne $global:ProviderOrder[0]) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (!$global:posterurl -and $global:LoopFallbackPosterUrl -and $global:PosterOnlyTextless -ne $true) {
                                    $global:posterurl = $global:LoopFallbackPosterUrl
                                    Write-Entry -Subtext "Took fallback image with text from custom provider loop because no textless poster was found." -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                            Else {
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBMoviePoster }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartMoviePoster } }
                                    'FANART' { $global:posterurl = GetFanartMoviePoster }
                                    'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBMoviePoster }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartMoviePoster } }
                                    'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxMoviePoster }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBMoviePoster }; if (!$global:posterurl) { $global:posterurl = GetFanartMoviePoster } }
                                    'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Movie Poster' -ArtUrl $Arturl -TempImage $PosterImage } }
                                    Default { $global:posterurl = GetFanartMoviePoster }
                                }
                                switch -Wildcard ($global:Fallback) {
                                    'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBMoviePoster } }
                                    'FANART' { $global:posterurl = GetFanartMoviePoster }
                                }
                                if ($global:PosterPreferTextless -eq $true) {
                                    if (!$global:TextlessPoster -and $global:fanartfallbackposterurl) {
                                        $global:posterurl = $global:fanartfallbackposterurl
                                        Write-Entry -Subtext "Took Fanart.tv Fallback poster because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                        $global:IsFallback = $true
                                    }
                                    if (!$global:TextlessPoster -and $global:TMDBfallbackposterurl) {
                                        $global:posterurl = $global:TMDBfallbackposterurl
                                        Write-Entry -Subtext "Took TMDB Fallback poster because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                        $global:IsFallback = $true
                                    }
                                    if (!$global:TextlessPoster -and $global:TVDBfallbackposterurl) {
                                        $global:posterurl = $global:TVDBfallbackposterurl
                                        Write-Entry -Subtext "Took TVDB Fallback poster because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                        $global:IsFallback = $true
                                    }
                                    if ($global:EffectivePrimaryProvider -eq 'TVDB' -and !$global:PosterOnlyTextless -and !$global:posterurl) {
                                        if ($entry.tmdbid) {
                                            $global:posterurl = GetTMDBMoviePoster
                                            $global:IsFallback = $true
                                        }
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartMoviePoster
                                            $global:IsFallback = $true
                                        }
                                    }
                                }

                                if ($global:PosterOnlyTextless -and !$global:posterurl) {
                                    if ($global:EffectivePrimaryProvider -eq 'TVDB') {
                                        if ($entry.tmdbid) {
                                            $global:posterurl = GetTMDBMoviePoster
                                            $global:IsFallback = $true
                                        }
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartMoviePoster
                                            $global:IsFallback = $true
                                        }
                                    }
                                    Elseif ($global:EffectivePrimaryProvider -eq 'FANART') {
                                        if ($entry.tmdbid) {
                                            $global:posterurl = GetTMDBMoviePoster
                                            $global:IsFallback = $true
                                        }
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetTVDBMoviePoster
                                            $global:IsFallback = $true
                                        }
                                    }
                                    Else {
                                        $global:posterurl = GetFanartMoviePoster
                                        if (!$global:EffectivePrimaryProvider -eq 'FANART') {
                                            $global:IsFallback = $true
                                        }
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetTVDBMoviePoster
                                            $global:IsFallback = $true
                                        }
                                    }
                                }

                                if (!$global:posterurl) {
                                    if ($global:EffectivePrimaryProvider -ne 'TVDB' -and !$global:PosterOnlyTextless -and !$global:PosterPreferTextless) {
                                        $global:posterurl = GetTVDBMoviePoster
                                        $global:IsFallback = $true
                                    }
                                    if (!$global:posterurl -and !$global:PosterOnlyTextless) {
                                        if ($ArtUrl) {
                                            GetPlexArtwork -Type ' a Movie Poster' -ArtUrl $Arturl -TempImage $PosterImage
                                            $global:IsFallback = $true
                                        }
                                        Else {
                                            Write-Entry -Subtext "MediaServer Poster Url empty, cannot search on MediaServer, likely there is no artwork..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                    }
                                    if (!$global:posterurl -and $global:imdbid -and !$global:PosterOnlyTextless) {
                                        Write-Entry -Subtext "Searching on IMDB for a movie poster" -Path $global:configLogging -Color Cyan -log Info
                                        $global:posterurl = GetIMDBPoster
                                        $global:IsFallback = $true
                                        if (!$global:posterurl) {
                                            Write-Entry -Subtext "Could not find a poster on any site" -Path $global:configLogging -Color Red -log Error
                                        }
                                    }
                                }
                            }
                            }
                            if ($fontAllCaps -eq 'true') {
                                $joinedTitle = $Titletext.ToUpper()
                            }
                            Else {
                                $joinedTitle = $Titletext
                            }
                            if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                                if ($TakeLocal) {
                                    Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                        Copy-Item -LiteralPath $_.FullName -Destination $PosterImage | Out-Null
                                    }
                                    if ($SkipLocalPosterTextAdd -eq 'true') {
                                        $SkippingText = 'true'
                                    }
                                    Write-Entry -Subtext "Copy local asset to: $PosterImage" -Path $global:configLogging -Color Green -log Info
                                }
                                Else {
                                    try {
                                        if (!$global:PlexartworkDownloaded) {
                                            $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $PosterImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                        }
                                    }
                                    catch {
                                        if ($_.Exception.Response) {
                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                        }
                                        else {
                                            $statusCode = $_.Exception.Message
                                        }
                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                    }
                                    Write-Entry -Subtext "Poster url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                    if ($global:posterurl -like 'https://image.tmdb.org*') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading Poster with Text from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless Poster from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($global:posterurl -like 'https://assets.fanart.tv*') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading Poster with Text from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:FANARTAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless Poster from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:FANARTAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading Poster with Text from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless Poster from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading Poster with Text from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless Poster from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                        Write-Entry -Subtext "Downloading Poster from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Poster from 'IMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:IsFallback = $true
                                    }
                                }
                                $global:IsTruncated = $null
                                if ($global:ForceTextAssetRestoration -ne $null) {
                                    if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                        $global:PosterPreferTextless = $global:OriginalPreferTextless
                                        $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                            $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                            $global:OriginalPreferredLanguageOrder = $null
                                        }
                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                        $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                        $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                            $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                            $global:OriginalPreferredBackgroundLanguageOrder = $null
                                        }
                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                        $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                        $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                            $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                            $global:OriginalPreferredSeasonLanguageOrder = $null
                                        }
                                    }
                                    $global:ForceTextAssetRestoration = $null
                                }
                                if ($global:ImageProcessing -eq 'true') {
                                    Write-Entry -Subtext "Processing Poster for: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                    $CommentArguments = "`"$PosterImage`" -set `"comment`" `"created with posterizarr`" `"$PosterImage`""
                                    $CommentlogEntry = "`"$magick`" $CommentArguments"
                                    $CommentlogEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                    if ($global:ImageMagickError -ne 'true') {
                                        if ($UsePosterResolutionOverlays -eq 'true') {
                                            switch -Regex ($entry.Resolution) {
                                                '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $Posteroverlay = $4KDoViHDR10; break }
                                                '(4K|2160).*(DoVi|Dolby)'                          { $Posteroverlay = $4KDoVi; break }
                                                '(4K|2160).*HDR'                                   { $Posteroverlay = $4KHDR10; break }
                                                '4K|2160'                                          { $Posteroverlay = $4kposter; break }
                                                '1080'                                             { $Posteroverlay = $1080pPoster; break }
                                                Default                                            { $Posteroverlay = $DefaultPosteroverlay }
                                            }
                                            Write-Entry -Subtext "  Matched Resolution [$($entry.Resolution)] -> Poster overlay: [$([System.IO.Path]::GetFileName("$Posteroverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        Else {
                                            $Posteroverlay = $DefaultPosteroverlay
                                        }
                                        # Logic for SkipAddTextAndOverlay (Skip Overlay, keep Border)
                                        if (($SkipAddTextAndOverlay -eq 'true') -and $global:PosterWithText) {
                                            $LocalAddOverlay = 'false'
                                        }

                                        # Logic for SkipAddTextAndBorder (Skip Border, keep Overlay)
                                        if (($SkipAddTextAndBorder -eq 'true') -and $global:PosterWithText) {
                                            $LocalAddBorder = 'false'
                                        }

                                        # Logic for "If both are true, only resize"
                                        if ($SkipAddTextAndOverlay -eq 'true' -and $SkipAddTextAndBorder -eq 'true' -and $global:PosterWithText) {
                                            $LocalAddBorder = 'false'
                                            $LocalAddOverlay = 'false'
                                        }
                                        # Calculate the height to maintain the aspect ratio with a width of 1000 pixels
                                        if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                            $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Posteroverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$borderwidthsecond`"  -bordercolor `"$bordercolor`" -border `"$borderwidth`" `"$PosterImage`""
                                            Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                        }
                                        elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                            $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" -shave `"$borderwidthsecond`"  -bordercolor `"$bordercolor`" -border `"$borderwidth`" `"$PosterImage`""
                                            Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                                        }
                                        elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                            $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Posteroverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                                            Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                        }
                                        else {
                                            $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                                            Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                                        }
                                        $logEntry = "`"$magick`" $Arguments"
                                        $logEntry | Write-MagickLog
                                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                                        if (($SkipAddText -eq 'true' -or $SkipAddTextAndOverlay -eq 'true') -and $global:PosterWithText) {
                                            $SkippingText = 'true'
                                            Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                        }
                                        # ONLY proceed with Logo or Text application if SkippingText is NOT true
                                        if ($SkippingText -ne 'true') {
                                            if ($UseLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                                $ApplyTextInsteadOfLogo = $null
                                                $global:LogoUrl = $null
                                                $global:LogoLanguage = $null
                                                $allProviders = @('TMDB', 'FANART', 'TVDB')
                                                $searchOrder = $global:ProviderOrder

                                                foreach ($provider in $searchOrder) {
                                                    if (-not [string]::IsNullOrEmpty($global:LogoUrl)) { break }
                                                    switch ($provider) {
                                                        'TMDB' { if ($entry.tmdbid) { $global:LogoUrl = GetTMDBLogo -Type movie } }
                                                        'FANART' { $global:LogoUrl = GetFanartLogo -Type movies }
                                                        'TVDB' { if ($entry.tvdbid) { $global:LogoUrl = GetTVDBLogo -Type movies } }
                                                    }
                                                }
                                                if (-not [string]::IsNullOrEmpty($global:LogoUrl)) {
                                                    $global:IsFallback = $false
                                                    switch ($global:EffectivePrimaryProvider) {
                                                        'TMDB' {
                                                            if (-not ($global:LogoUrl.StartsWith("https://image.tmdb.org"))) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        'TVDB' {
                                                            if (-not ($global:LogoUrl.StartsWith("https://artworks.thetvdb.com"))) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        'FANART' {
                                                            if (-not ($global:LogoUrl.StartsWith("https://assets.fanart.tv"))) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                    }
                                                    if ($global:IsFallback) {
                                                        Write-Entry -Subtext "Logo Source: Fallback (URL did not match $global:EffectivePrimaryProvider)" -Path $global:configLogging -Color Yellow -log Debug
                                                    }
                                                }
                                                if ([string]::IsNullOrEmpty($global:LogoUrl)) {
                                                    Write-Entry -Subtext "Could not find a logo on any provider (Tried: $($searchOrder -join ', '))" -Path $global:configLogging -Color Yellow -log Warning
                                                }
                                                if (!$global:LogoUrl -and $TextFallback -eq 'true') {
                                                    $ApplyTextInsteadOfLogo = 'true'
                                                    Write-Entry -Subtext "Falling back to text as no logo was found." -Path $global:configLogging -Color Yellow -log Warning
                                                    $global:IsFallback = $true
                                                }
                                                ElseIf ($global:LogoUrl) {
                                                    $urlExtension = [System.IO.Path]::GetExtension($global:LogoUrl).Split('?')[0]
                                                    if ([string]::IsNullOrWhiteSpace($urlExtension)) { $urlExtension = ".png" }
                                                                                                                    $LogoImage = Join-Path $TempPath ("$($entry.RootFoldername)_logo" + $urlExtension); Write-Entry -Message "Logo Used: $global:LogoUrl" -Path $global:configLogging -Color Cyan -log Debug
                                                    try {
                                                        $response = Invoke-WebRequest -Uri $global:LogoUrl -OutFile $LogoImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                    }
                                                    catch {
                                                        if ($_.Exception.Response) {
                                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                                        }
                                                        else {
                                                            $statusCode = $_.Exception.Message
                                                        }
                                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                    }
                                                    # Only apply color if enabled AND color is defined
                                                    $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                                                    $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                                                    if ($urlExtension -match "(?i)\.svg") {
                                                        Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                                                        $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none -density 300 `"$LogoImage`" $colorEffect -resize `"$boxsize`" `) -gravity `"$textgravity`" -geometry +0+`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                    }
                                                    else {
                                                        $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none `"$LogoImage`" $colorEffect -resize `"$boxsize`" `) -gravity `"$textgravity`" -geometry +0+`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                    }
                                                    Write-Entry -Subtext "Logo URL: $global:LogoUrl" -Path $global:configLogging -Color White -log Info
                                                    Write-Entry -Subtext "Applying Logo..." -Path $global:configLogging -Color White -log Info
                                                    $logEntry = "`"$magick`" $Arguments"
                                                    $logEntry | Write-MagickLog
                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments

                                                    Remove-Item -LiteralPath $LogoImage -Force -ErrorAction SilentlyContinue | out-null
                                                }
                                            }
                                            if ($ApplyTextInsteadOfLogo -eq 'true' -or $UseLogo -eq 'false') {
                                                if ($AddText -eq 'true' -and $SkippingText -eq 'false') {
                                                    if ($global:direction -eq "RTL") {
                                                        $fontImagemagick = $RTLfontImagemagick
                                                    }
                                                    $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                    $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                    # Loop through each symbol and replace it with a newline
                                                    if ($NewLineOnSpecificSymbols -eq 'true') {
                                                        foreach ($symbol in $NewLineSymbols) {
                                                            # Replace the symbol with a newline
                                                            $replacementString = "`n"

                                                            # Check if the symbol should be kept
                                                            $keepThisSymbol = $false
                                                            if ($null -ne $SymbolsToKeepOnNewLine) {
                                                                # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                                foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                    # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                    if ($symbol -like "*$k*") {
                                                                        $keepThisSymbol = $true
                                                                        break # Match found, no need to keep checking
                                                                    }
                                                                }
                                                            }

                                                            # If it's a "keep" symbol, change the replacement string
                                                            if ($keepThisSymbol) {
                                                                # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                                $replacementString = $symbol + "`n"
                                                            }
                                                            $joinedTitle = $joinedTitle -replace [regex]::Escape($symbol), $replacementString
                                                        }
                                                    }
                                                    if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                        $properties = $NewLineWords.PSObject.Properties.Name

                                                        # Check if properties exist and the list is not empty
                                                        if ($null -ne $properties -and $properties.Count -gt 0) {
                                                            foreach ($wordKey in $properties) {
                                                                $replacementValue = $NewLineWords.$wordKey

                                                                # Using [regex]::Escape handles any special characters in the word keys
                                                                $joinedTitle = $joinedTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                            }
                                                        }
                                                    }
                                                    $joinedTitlePointSize = $joinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                    $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $fontImagemagick -box_width $MaxWidth  -box_height $MaxHeight -min_pointsize $minPointSize -max_pointsize $maxPointSize -lineSpacing $lineSpacing -strokeWidth $(if ($AddTextStroke -eq 'true') { $strokewidth } else { 0 })

                                                    if ($global:IsTruncated -ne $true) {
                                                        Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                        $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                                        $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                                        $supChar = if ($joinedTitle -match 'Â³') { "3" } elseif ($joinedTitle -match 'Â²') { "2" } else { "" }
                                                        $superSize = [int]($optimalFontSize * 0.55)
                                                        $yNudge = [int]($optimalFontSize * 0.3)
                                                        $gap = 20

                                                        if ($supChar -ne "" -and $AddTextStroke -eq 'true') {
                                                            # SUPERSCRIPT + STROKE MODE
                                                            $Arguments = "`"$PosterImage`" ( -background none " +
                                                            "( ( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" label:`"$cleanTitle`" ) " +
                                                            "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                            "( ( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$fontcolor`" -stroke none label:`"$cleanTitle`" ) " +
                                                            "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$fontcolor`" -stroke none label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                            "-gravity center -composite ) -gravity south -geometry +0`"$text_offset`" -composite `"$PosterImage`""
                                                        }
                                                        elseif ($supChar -ne "") {
                                                            # SUPERSCRIPT ONLY MODE (No Stroke)
                                                            $Arguments = "`"$PosterImage`" ( -background none " +
                                                            "( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$fontcolor`" label:`"$cleanTitle`" ) " +
                                                            "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$fontcolor`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap " +
                                                            ") -gravity south -geometry +0`"$text_offset`" -composite `"$PosterImage`""
                                                        }
                                                        else {
                                                            # STANDARD MODE (Normal caption logic)
                                                            if ($AddTextStroke -eq 'true') {
                                                                $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$boxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$fontcolor`" -stroke none -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$boxsize`" `) -gravity south -geometry +0`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                            }
                                                            Else {
                                                                $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten ( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$fontcolor`" -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$boxsize`" ) -gravity south -geometry +0`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                            }
                                                        }

                                                        Write-Entry -Subtext "Applying Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                                        $logEntry = "`"$magick`" $Arguments"
                                                        $logEntry | Write-MagickLog
                                                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                Else {
                                    $Resizeargument = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                                    Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                    $logEntry = "`"$magick`" $Resizeargument"
                                    $logEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                                }
                                # Move file back to original naming with Brackets.
                                if ($global:ImageMagickError -ne 'true') {
                                    if (Get-ChildItem -LiteralPath $PosterImage -ErrorAction SilentlyContinue) {
                                        if ($global:IsTruncated -ne $true) {
                                            if ($UseOtherMediaServer -eq 'true' -and $entry.Id) {
                                                Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($entry.Id)" -Path $global:configLogging -Color Cyan -log Debug
                                                UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Primary" -imagePath $PosterImage
                                            }
                                            if ($Upload2Plex -eq 'true') {
                                                try {
                                                    Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                    # Verify variables before uploading
                                                    Write-Entry -Subtext "PosterImage: $PosterImage" -Path $global:configLogging -Color Cyan -log Debug
                                                    Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                    Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                    $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/posters"
                                                    Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                    # Try uploading, capturing the response in detail
                                                    $Upload = Invoke-WebRequest -Uri $uri `
                                                        -Method Post `
                                                        -Headers $extraPlexHeaders `
                                                        -InFile ([Management.Automation.WildcardPattern]::Escape($PosterImage)) `
-ContentType 'image/jpeg' `
                                                        -SkipHttpErrorCheck `
                                                        -ErrorAction Stop

                                                    if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                        Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                        Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                    }
                                                    else {
                                                        Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                        Write-Entry -Subtext "$Titletext | Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                        $null = Increment-GlobalStat 'PlexRootPosterUploads'
                                                    }
                                                }
                                                catch {
                                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                                    Write-Entry -Subtext "[ERROR-HERE] Movie poster for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                }
                                            }
                                            try {
                                                $PosterTargetDir = Split-Path -Path $PosterImageoriginal -Parent
                                                if ($PosterTargetDir -and -not (Test-Path -LiteralPath $PosterTargetDir)) {
                                                    New-Item -ItemType Directory -Path $PosterTargetDir -Force | Out-Null
                                                }
                                                # Attempt to move the item
                                                Move-Item -LiteralPath $PosterImage -Destination $PosterImageoriginal -Force -ErrorAction Stop

                                                # Log success if move was successful
                                                Write-Entry -Subtext "Added: $PosterImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                            }
                                            catch {
                                                # Log the error if the move operation fails
                                                Write-Entry -Subtext "Failed to move $PosterImage to $PosterImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                                Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie poster for '$($entry.title)' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                            }
                                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                            $global:posterCount = Increment-GlobalStat 'posterCount'
                                        }
                                        Else {
                                            Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        $movietemp = New-Object psobject
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Movie'
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $PosterImage } Else { $global:posterurl })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                        $movietemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                        switch -Wildcard ($global:EffectivePrimaryProvider) {
                                            'TMDB' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            'FANART' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            'TVDB' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            'MEDIUX' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            Default { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                        }

                                        # Export the array to a CSV file
                                        $movietemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                        if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $movietemp.Type -title $movietemp.Title -Lib $movietemp.LibraryName -DLSource $movietemp.'Download Source' -lang $movietemp.Language -favurl $movietemp.'Fav Provider Link' -fallback $movietemp.Fallback -Truncated $movietemp.TextTruncated -ImagePath $(if ($PosterImageoriginal -and (Test-Path -LiteralPath $PosterImageoriginal -PathType Leaf)) { $PosterImageoriginal } else { $PosterImage }) }
                                    }
                                }
                            }
                            Elseif ($LocalAssetMissing -eq 'true') {
                                Write-Entry -Subtext "Skipping [$Titletext] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                            }
                            Else {
                                Write-Entry -Subtext "Missing movie poster URL for: $($entry.title)" -Path $global:configLogging  -Color Red -log Error
                                Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie poster for '$($entry.title)' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                $movietemp = New-Object psobject
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Movie'
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                $movietemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                                $movietemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                                $movietemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                $movietemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                $movietemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                $movietemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    'FANART' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    'TVDB' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    'MEDIUX' { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Movie' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    Default { $movietemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                }

                                # Export the array to a CSV file
                                $movietemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $movietemp.Type -title $movietemp.Title -Lib $movietemp.LibraryName -DLSource $movietemp.'Download Source' -lang $movietemp.Language -favurl $movietemp.'Fav Provider Link' -fallback $movietemp.Fallback -Truncated $movietemp.TextTruncated }
                            }
                        }
                        else {
                            if ($global:UploadExistingAssets -eq 'true') {
                                if ($entry.PlexPosterUrl -like "/library/*") {
                                    $Arturl = $plexurl + $entry.PlexPosterUrl
                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                    try {
                                        GetPlexArtwork -Type "$Titletext Artwork." -ArtUrl $Arturl -TempImage $PosterImage
                                        if ($global:PlexartworkDownloaded -eq 'true') {
                                            Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                            # Verify variables before uploading
                                            Write-Entry -Subtext "PosterImage: $PosterImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                            Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                            Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                            $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/posters"
                                            Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                            # Try uploading, capturing the response in detail
                                            $Upload = Invoke-WebRequest -Uri $uri `
                                                -Method Post `
                                                -Headers $extraPlexHeaders `
                                                -InFile ([Management.Automation.WildcardPattern]::Escape($PosterImageoriginal)) `
-ContentType 'image/jpeg' `
                                                -SkipHttpErrorCheck `
                                                -ErrorAction Stop

                                            if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                            else {
                                                Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                Write-Entry -Subtext "$Titletext | Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                $null = Increment-GlobalStat 'PlexRootPosterUploads'
                                            }
                                            $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                        }
                                    }
                                    catch {
                                        Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                        $global:errorCount = Increment-GlobalStat 'errorCount'
                                        Write-Entry -Subtext "[ERROR-HERE] Movie poster for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                    }
                                }
                                elseif ($entry.Id) {
                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                    Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                    UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Primary" -imagePath $PosterImageoriginal
                                }
                                if (Test-Path $PosterImage -ErrorAction SilentlyContinue) {
                                    Remove-Item -LiteralPath $PosterImage | Out-Null
                                    Write-Entry -Message "Deleting Temp Image: $PosterImage" -Path $global:configLogging -Color White -log Info
                                }
                            }
                            Else {
                                if ($show_skipped -eq 'true' ) {
                                    Write-Entry -Subtext "Already exists: $PosterImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                        }
                    }
                    # Now we can start the Background Poster Part
                    if ($global:BackgroundPosters -eq 'true') {
                        if ($LibraryFolders -eq 'true') {
                            $LibraryName = $entry.'Library Name'
                            if ($entry.extraFolder) {
                                $EntryDir = "$AssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                                $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                            }
                            Else {
                                $EntryDir = "$AssetPath\$LibraryName\$($entry.RootFoldername)"
                                $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.RootFoldername)"
                            }
                            $backgroundImageoriginal = "$EntryDir\background.jpg"
                            $TestPath = $EntryDir
                            $ManualTestPath = $ManualEntryDir
                            $Testfile = "background"

                        }
                        Else {
                            if ($entry.extraFolder) {
                                $backgroundImageoriginal = "$AssetPath\$($entry.extraFolder)\$($entry.RootFoldername)_background.jpg"
                            }
                            Else {
                                $backgroundImageoriginal = "$AssetPath\$($entry.RootFoldername)_background.jpg"
                            }
                            $TestPath = $AssetPath
                            $ManualTestPath = $ManualPath
                            $Testfile = "$($entry.RootFoldername)_background"
                        }

                        if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                            $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                            $backgroundImageoriginal = ($backgroundImageoriginal).Replace('\', '/').Replace('./', '/')
                            $manualtestpath = ($ManualTestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                        }
                        else {
                            $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                            $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestPath -ErrorAction SilentlyContinue
                            if ($fullTestPath) {
                                $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                            }
                            Else {
                                $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                            }
                            if ($fullManualTestPath) {
                                $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                            }
                            Else {
                                $Manualtestpath = ($ManualTestPath + "\" + $Testfile).Replace('/', '\')
                            }
                        }

                        $backgroundImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($entry.ratingKey)_$($entry.RootFoldername)_background.jpg"
                        $backgroundImage = $backgroundImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')
                        $checkedItems.Add($hashtestpath)
                        if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath"))) {
                            # Define Global Variables
                            $SkippingText = 'false'
                            $global:tmdbid = $entry.tmdbid
                            $global:tvdbid = $entry.tvdbid
                            $global:imdbid = $entry.imdbid
                            $global:PlexartworkDownloaded = $null
                            $global:posterurl = $null
                            $global:PosterWithText = $null
                            $global:AssetTextLang = $null
                            $global:Fallback = $null
                            $global:IsFallback = $null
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
                            $global:TMDBfallbackposterurl = $null
                            $global:fanartfallbackposterurl = $null
                            $TakeLocal = $null
                            $LocalAssetMissing = $null
                            $Arturl = $null
                            $LocalAddOverlay = $AddBackgroundOverlay
                            $LocalAddBorder = $AddBackgroundBorder

                            if ($entry.PlexBackgroundUrl -like "/library/*") {
                                $Arturl = $plexurl + $entry.PlexBackgroundUrl
                            }
                            elseif ($entry.OtherMediaServerBackgroundUrl) {
                                $Arturl = if ($UseSilo -eq 'true') { ($entry.OtherMediaServerBackgroundUrl -split ',')[0] } else { "$OtherMediaServerUrl/items/$($entry.Id)/images/backdrop/" }
                            }

                            foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                                $filePath = "$ManualTestPath$ext"
                                if (Test-Path -LiteralPath $filePath) {
                                    Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                    $posterext = $ext
                                    break
                                }
                            }

                            if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                                Write-Entry -Message "Found Manual Background for: $Titletext" -Path $global:configLogging -Color White -log Info
                                $TakeLocal = $true
                            }
                            Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineBackgroundFetch -eq 'true') {
                                $LocalAssetMissing = 'true'
                            }
                            Else {
                                # [Posterizarr TextlessFallback] Pre-check logo availability to revert to text poster if needed.
                                $tempLogoAvailable = $false
                                if ($TextlessPosterBypass -eq 'true' -and $UseBGLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                    $tempLogoUrl = $null
                                    $searchOrder = $global:ProviderOrder
                                    foreach ($provider in $searchOrder) {
                                        if (-not [string]::IsNullOrEmpty($tempLogoUrl)) { break }
                                        switch ($provider) {
                                            'TMDB' { if ($entry.tmdbid) { $tempLogoUrl = GetTMDBLogo -Type movie } }
                                            'FANART' { $t = if('movie' -eq 'movie') {'movies'} else {'tv'}; $tempLogoUrl = GetFanartLogo -Type $t }
                                            'TVDB' { if ($entry.tvdbid) { $t = if('movie' -eq 'movie') {'movies'} else {'series'}; $tempLogoUrl = GetTVDBLogo -Type $t } }
                                        }
                                    }
                                    if ($tempLogoUrl) { $tempLogoAvailable = $true }

                                    if (-not $tempLogoAvailable) {
                                        Write-Entry -Message "TextlessFallback (textposter): No logo available. Forcing standard Text Asset." -Path $global:configLogging -Color Cyan -log Info
                                        $global:OriginalPreferTextless = $global:BackgroundPreferTextless
                                        $global:OriginalOnlyTextless = $global:BackgroundOnlyTextless
                                        $global:OriginalPreferredBackgroundLanguageOrder = $global:PreferredBackgroundLanguageOrder
                                        $tempOrder = @($global:PreferredBackgroundLanguageOrder | Where-Object { $_ -ne 'xx' })
                                        if (-not $tempOrder) { $tempOrder = @('en') }
                                        $global:PreferredBackgroundLanguageOrder = $tempOrder
                                        Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $tempOrder
                                        $global:BackgroundPreferTextless = $false
                                        $global:BackgroundOnlyTextless = $false
                                        $global:ForceTextAssetRestoration = '$global:BackgroundPreferTextless'
                                    }
                                }
                                Write-Entry -Message "Start Background Search for: $Titletext" -Path $global:configLogging -Color White -log Info
                                $global:IsFallback = $false
                                $global:FallbackText = $null
                            if ($global:UseCustomProviderOrder) {
                                $global:LoopFallbackPosterUrl = $null
                                foreach ($provider in $global:ProviderOrder) {
                                    if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                                    switch -Wildcard ($provider) {
                                        'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBMovieBackground } }
                                        'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBMovieBackground } }
                                        'FANART' { $global:posterurl = GetFanartMovieBackground }
                                        'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxMovieBackground } }
                                        'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Movie Background' -ArtUrl $Arturl -TempImage $backgroundImage } }
                                    }

                                    if ($global:posterurl -and $global:BackgroundPreferTextless -eq 'true' -and !$global:TextlessPoster) {
                                        if (!$global:LoopFallbackPosterUrl) { $global:LoopFallbackPosterUrl = $global:posterurl }
                                        $global:posterurl = $null
                                        $global:IsFallback = $true
                                    }

                                    if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                        Write-Entry -Subtext "Took image from custom provider loop: $provider" -Path $global:configLogging -Color Cyan -log Info
                                        if ($provider -ne $global:ProviderOrder[0]) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (!$global:posterurl -and $global:LoopFallbackPosterUrl -and $global:BackgroundOnlyTextless -ne $true) {
                                    $global:posterurl = $global:LoopFallbackPosterUrl
                                    Write-Entry -Subtext "Took fallback image with text from custom provider loop because no textless background was found." -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                            Else {
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBMovieBackground }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartMovieBackground } }
                                    'FANART' { $global:posterurl = GetFanartMovieBackground }
                                    'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBMovieBackground }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartMovieBackground } }
                                    'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxMovieBackground }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBMovieBackground }; if (!$global:posterurl) { $global:posterurl = GetFanartMovieBackground } }
                                    'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Movie Background' -ArtUrl $Arturl -TempImage $backgroundImage } }
                                    Default { $global:posterurl = GetFanartMovieBackground }
                                }
                                switch -Wildcard ($global:Fallback) {
                                    'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBMovieBackground } }
                                    'FANART' { $global:posterurl = GetFanartMovieBackground }
                                }
                                if ($global:BackgroundPreferTextless -eq $true) {
                                    if (!$global:TextlessPoster -and $global:fanartfallbackposterurl) {
                                        $global:posterurl = $global:fanartfallbackposterurl
                                        Write-Entry -Subtext "Took Fanart.tv Fallback background because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                        $global:IsFallback = $true
                                    }
                                    if (!$global:TextlessPoster -and $global:TMDBfallbackposterurl) {
                                        $global:posterurl = $global:TMDBfallbackposterurl
                                        Write-Entry -Subtext "Took TMDB Fallback background because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                        $global:IsFallback = $true
                                    }
                                    if ($global:EffectivePrimaryProvider -eq 'TVDB' -and !$global:BackgroundOnlyTextless -and !$global:posterurl) {
                                        if ($entry.tmdbid) {
                                            $global:posterurl = GetTMDBMovieBackground
                                            $global:IsFallback = $true
                                        }
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartMovieBackground
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if ($global:BackgroundOnlyTextless -and !$global:posterurl) {
                                    if ($global:EffectivePrimaryProvider -eq 'TVDB') {
                                        if ($entry.tmdbid) {
                                            $global:posterurl = GetTMDBMovieBackground
                                            $global:IsFallback = $true
                                        }
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartMovieBackground
                                            $global:IsFallback = $true
                                        }
                                    }
                                    Else {
                                        $global:posterurl = GetFanartMovieBackground
                                        if (!$global:EffectivePrimaryProvider -eq 'FANART') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (!$global:posterurl) {
                                    if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                        $global:posterurl = GetTVDBMovieBackground
                                        if ($global:posterurl) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if (!$global:posterurl) {
                                        if ($ArtUrl) {
                                            GetPlexArtwork -Type ' a Movie Background' -ArtUrl $Arturl -TempImage $backgroundImage
                                            if ($global:posterurl) {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        Else {
                                            Write-Entry -Subtext "MediaServer Background Url empty, cannot search on MediaServer, likely there is no artwork on MediaServer..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        if (!$global:posterurl) {
                                            Write-Entry -Subtext "Could not find a Background on any site" -Path $global:configLogging -Color Red -log Error
                                        }
                                    }
                                }

                            }
                                if ($BackgroundfontAllCaps -eq 'true') {
                                    $joinedTitle = $Titletext.ToUpper()
                                }
                                Else {
                                    $joinedTitle = $Titletext
                                }
                            }
                            if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                                if ($TakeLocal) {
                                    Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                        Copy-Item -LiteralPath $_.FullName -Destination $BackgroundImage | Out-Null
                                    }
                                    if ($SkipLocalBackgroundTextAdd -eq 'true') {
                                        $SkippingText = 'true'
                                    }
                                    Write-Entry -Subtext "Copy local asset to: $BackgroundImage" -Path $global:configLogging -Color Green -log Info
                                }
                                Else {
                                    try {
                                        if (!$global:PlexartworkDownloaded) {
                                            $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $BackgroundImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                        }
                                    }
                                    catch {
                                        if ($_.Exception.Response) {
                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                        }
                                        else {
                                            $statusCode = $_.Exception.Message
                                        }
                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie background for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                    }
                                    Write-Entry -Subtext "Poster url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                    if ($global:posterurl -like 'https://image.tmdb.org*') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading background with Text from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless background from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($global:posterurl -like 'https://assets.fanart.tv*') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading background with Text from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:FANARTAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless background from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:FANARTAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading background with Text from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless background from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                        if ($global:PosterWithText) {
                                            Write-Entry -Subtext "Downloading background with Text from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Textless background from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    elseif ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                        Write-Entry -Subtext "Downloading Background from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading background from 'IMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:IsFallback = $true
                                    }
                                }
                                $global:IsTruncated = $null
                                if ($global:ForceTextAssetRestoration -ne $null) {
                                    if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                        $global:PosterPreferTextless = $global:OriginalPreferTextless
                                        $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                            $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                            $global:OriginalPreferredLanguageOrder = $null
                                        }
                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                        $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                        $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                            $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                            $global:OriginalPreferredBackgroundLanguageOrder = $null
                                        }
                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                        $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                        $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                            $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                            $global:OriginalPreferredSeasonLanguageOrder = $null
                                        }
                                    }
                                    $global:ForceTextAssetRestoration = $null
                                }
                                if ($global:ImageProcessing -eq 'true') {
                                    Write-Entry -Subtext "Processing background for: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                    $CommentArguments = "`"$backgroundImage`" -set `"comment`" `"created with posterizarr`" `"$backgroundImage`""
                                    $CommentlogEntry = "`"$magick`" $CommentArguments"
                                    $CommentlogEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                    if ($global:ImageMagickError -ne 'true') {
                                        if ($UseBackgroundResolutionOverlays -eq 'true') {
                                            switch -Regex ($entry.Resolution) {
                                                '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $backgroundoverlay = $4KDoViHDR10Background; break }
                                                '(4K|2160).*(DoVi|Dolby)'                          { $backgroundoverlay = $4KDoViBackground; break }
                                                '(4K|2160).*HDR'                                   { $backgroundoverlay = $4KHDR10Background; break }
                                                '4K|2160'                                          { $backgroundoverlay = $4kBackground; break }
                                                '1080'                                             { $backgroundoverlay = $1080pBackground; break }
                                                Default                                            { $backgroundoverlay = $Defaultbackgroundoverlay }
                                            }
                                            Write-Entry -Subtext "  Matched Resolution [$($entry.Resolution)] -> Background overlay: [$([System.IO.Path]::GetFileName("$backgroundoverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        Else {
                                            $backgroundoverlay = $Defaultbackgroundoverlay
                                        }
                                        # Logic for SkipAddTextAndOverlay (Skip Overlay, keep Border)
                                        if (($SkipAddTextAndOverlay -eq 'true') -and $global:PosterWithText) {
                                            $LocalAddOverlay = 'false'
                                        }

                                        # Logic for SkipAddTextAndBorder (Skip Border, keep Overlay)
                                        if (($SkipAddTextAndBorder -eq 'true') -and $global:PosterWithText) {
                                            $LocalAddBorder = 'false'
                                        }

                                        # Logic for "If both are true, only resize"
                                        if ($SkipAddTextAndOverlay -eq 'true' -and $SkipAddTextAndBorder -eq 'true' -and $global:PosterWithText) {
                                            $LocalAddBorder = 'false'
                                            $LocalAddOverlay = 'false'
                                        }
                                        # Calculate the height to maintain the aspect ratio with a width of 1000 pixels
                                        if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                            $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$backgroundoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$Backgroundborderwidthsecond`"  -bordercolor `"$Backgroundbordercolor`" -border `"$Backgroundborderwidth`" `"$backgroundImage`""
                                            Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                        }
                                        elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                            $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" -shave `"$Backgroundborderwidthsecond`"  -bordercolor `"$Backgroundbordercolor`" -border `"$Backgroundborderwidth`" `"$backgroundImage`""
                                            Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                                        }
                                        elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                            $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$Backgroundoverlay`" -gravity south -quality $global:outputQuality -composite `"$backgroundImage`""
                                            Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                        }
                                        else {
                                            $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$backgroundImage`""
                                            Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                                        }
                                        $logEntry = "`"$magick`" $Arguments"
                                        $logEntry | Write-MagickLog
                                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                                        if (($SkipAddText -eq 'true' -or $SkipAddTextAndOverlay -eq 'true') -and $global:PosterWithText) {
                                            $SkippingText = 'true'
                                            Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                        }
                                        # ONLY proceed with Logo or Text application if SkippingText is NOT true
                                        if ($SkippingText -ne 'true') {
                                            if ($UseBGLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                                $ApplyTextInsteadOfLogo = $null
                                                $global:LogoUrl = $null
                                                $global:LogoLanguage = $null
                                                $allProviders = @('TMDB', 'FANART', 'TVDB')
                                                $searchOrder = $global:ProviderOrder

                                                foreach ($provider in $searchOrder) {
                                                    if (-not [string]::IsNullOrEmpty($global:LogoUrl)) { break }
                                                    switch ($provider) {
                                                        'TMDB' { if ($entry.tmdbid) { $global:LogoUrl = GetTMDBLogo -Type movie } }
                                                        'FANART' { $global:LogoUrl = GetFanartLogo -Type movies }
                                                        'TVDB' { if ($entry.tvdbid) { $global:LogoUrl = GetTVDBLogo -Type movies } }
                                                    }
                                                }
                                                if (-not [string]::IsNullOrEmpty($global:LogoUrl)) {
                                                    $global:IsFallback = $false
                                                    switch ($global:EffectivePrimaryProvider) {
                                                        'TMDB' {
                                                            if (-not ($global:LogoUrl.StartsWith("https://image.tmdb.org"))) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        'TVDB' {
                                                            if (-not ($global:LogoUrl.StartsWith("https://artworks.thetvdb.com"))) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        'FANART' {
                                                            if (-not ($global:LogoUrl.StartsWith("https://assets.fanart.tv"))) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                    }
                                                    if ($global:IsFallback) {
                                                        Write-Entry -Subtext "Logo Source: Fallback (URL did not match $global:EffectivePrimaryProvider)" -Path $global:configLogging -Color Yellow -log Debug
                                                    }
                                                }
                                                if ([string]::IsNullOrEmpty($global:LogoUrl)) {
                                                    Write-Entry -Subtext "Could not find a logo on any provider (Tried: $($searchOrder -join ', '))" -Path $global:configLogging -Color Yellow -log Warning
                                                }
                                                if (!$global:LogoUrl -and $TextFallback -eq 'true') {
                                                    $ApplyTextInsteadOfLogo = 'true'
                                                    Write-Entry -Subtext "Falling back to text as no logo was found." -Path $global:configLogging -Color Yellow -log Warning
                                                    $global:IsFallback = $true
                                                }
                                                ElseIf ($global:LogoUrl) {
                                                    $urlExtension = [System.IO.Path]::GetExtension($global:LogoUrl).Split('?')[0]
                                                    if ([string]::IsNullOrWhiteSpace($urlExtension)) { $urlExtension = ".png" }
                                                                                                                    $LogoImage = Join-Path $TempPath ("$($entry.RootFoldername)_logo" + $urlExtension); Write-Entry -Message "Logo Used: $global:LogoUrl" -Path $global:configLogging -Color Cyan -log Debug
                                                    try {
                                                        $response = Invoke-WebRequest -Uri $global:LogoUrl -OutFile $LogoImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                    }
                                                    catch {
                                                        if ($_.Exception.Response) {
                                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                                        }
                                                        else {
                                                            $statusCode = $_.Exception.Message
                                                        }
                                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie background for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                                    }
                                                    # Only apply color if enabled AND color is defined
                                                    $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                                                    $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                                                    if ($urlExtension -match "(?i)\.svg") {
                                                        Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                                                        $Arguments = "`"$backgroundImage`" -colorspace sRGB ( -background none -density 300 `"$LogoImage`" $colorEffect -resize `"$Backgroundboxsize`" `) -gravity `"$Backgroundtextgravity`" -geometry +0+`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                    }
                                                    else {
                                                        $Arguments = "`"$backgroundImage`" -colorspace sRGB ( -background none `"$LogoImage`" $colorEffect -resize `"$Backgroundboxsize`" `) -gravity `"$Backgroundtextgravity`" -geometry +0+`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                    }
                                                    Write-Entry -Subtext "Logo URL: $global:LogoUrl" -Path $global:configLogging -Color White -log Info
                                                    Write-Entry -Subtext "Applying Logo..." -Path $global:configLogging -Color White -log Info
                                                    $logEntry = "`"$magick`" $Arguments"
                                                    $logEntry | Write-MagickLog
                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments

                                                    Remove-Item -LiteralPath $LogoImage -Force -ErrorAction SilentlyContinue | out-null
                                                }
                                            }
                                            if ($ApplyTextInsteadOfLogo -eq 'true' -or $UseBGLogo -eq 'false') {
                                                if ($AddBackgroundText -eq 'true' -and $SkippingText -eq 'false') {
                                                    if ($global:direction -eq "RTL") {
                                                        $backgroundfontImagemagick = $RTLfontImagemagick
                                                    }
                                                    $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                    $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                    # Loop through each symbol and replace it with a newline
                                                    if ($NewLineOnSpecificSymbols -eq 'true') {
                                                        foreach ($symbol in $NewLineSymbols) {
                                                            # Replace the symbol with a newline
                                                            $replacementString = "`n"

                                                            # Check if the symbol should be kept
                                                            $keepThisSymbol = $false
                                                            if ($null -ne $SymbolsToKeepOnNewLine) {
                                                                # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                                foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                    # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                    if ($symbol -like "*$k*") {
                                                                        $keepThisSymbol = $true
                                                                        break # Match found, no need to keep checking
                                                                    }
                                                                }
                                                            }

                                                            # If it's a "keep" symbol, change the replacement string
                                                            if ($keepThisSymbol) {
                                                                # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                                $replacementString = $symbol + "`n"
                                                            }
                                                            $joinedTitle = $joinedTitle -replace [regex]::Escape($symbol), $replacementString
                                                        }
                                                    }
                                                    if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                        $properties = $NewLineWords.PSObject.Properties.Name

                                                        # Check if properties exist and the list is not empty
                                                        if ($null -ne $properties -and $properties.Count -gt 0) {
                                                            foreach ($wordKey in $properties) {
                                                                $replacementValue = $NewLineWords.$wordKey

                                                                # Using [regex]::Escape handles any special characters in the word keys
                                                                $joinedTitle = $joinedTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                            }
                                                        }
                                                    }
                                                    $joinedTitlePointSize = $joinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                    $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $backgroundfontImagemagick -box_width $BackgroundMaxWidth  -box_height $BackgroundMaxHeight -min_pointsize $BackgroundminPointSize -max_pointsize $BackgroundmaxPointSize -lineSpacing $BackgroundlineSpacing -strokeWidth $(if ($AddBackgroundTextStroke -eq 'true') { $Backgroundstrokewidth } else { 0 })
                                                    if ($global:IsTruncated -ne $true) {
                                                        Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                        $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                                        $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                                        $supChar = if ($joinedTitle -match 'Â³') { "3" } elseif ($joinedTitle -match 'Â²') { "2" } else { "" }
                                                        $superSize = [int]($optimalFontSize * 0.55)
                                                        $yNudge = [int]($optimalFontSize * 0.3)
                                                        $gap = 20

                                                        if ($supChar -ne "" -and $AddBackgroundTextStroke -eq 'true') {
                                                            # SUPERSCRIPT + STROKE MODE
                                                            $Arguments = "`"$backgroundImage`" ( -background none " +
                                                            "( ( -font `"$backgroundfontImagemagick`" -pointsize $optimalFontSize -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" label:`"$cleanTitle`" ) " +
                                                            "( -font `"$backgroundfontImagemagick`" -pointsize $superSize -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                            "( ( -font `"$backgroundfontImagemagick`" -pointsize $optimalFontSize -fill `"$Backgroundfontcolor`" -stroke none label:`"$cleanTitle`" ) " +
                                                            "( -font `"$backgroundfontImagemagick`" -pointsize $superSize -fill `"$Backgroundfontcolor`" -stroke none label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                            "-gravity center -composite ) -gravity south -geometry +0`"$Backgroundtext_offset`" -composite `"$backgroundImage`""
                                                        }
                                                        elseif ($supChar -ne "") {
                                                            # SUPERSCRIPT ONLY MODE (No Stroke)
                                                            $Arguments = "`"$backgroundImage`" ( -background none " +
                                                            "( -font `"$backgroundfontImagemagick`" -pointsize $optimalFontSize -fill `"$Backgroundfontcolor`" label:`"$cleanTitle`" ) " +
                                                            "( -font `"$backgroundfontImagemagick`" -pointsize $superSize -fill `"$Backgroundfontcolor`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap " +
                                                            ") -gravity south -geometry +0`"$Backgroundtext_offset`" -composite `"$backgroundImage`""
                                                        }
                                                        else {
                                                            # STANDARD MODE (Normal caption logic)
                                                            if ($AddBackgroundTextStroke -eq 'true') {
                                                                $Arguments = "`"$backgroundImage`" -gravity center -background None -layers Flatten `( -size `"$Backgroundboxsize`" -background none `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" `) `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundfontcolor`" -stroke none -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Backgroundboxsize`" `) -gravity south -geometry +0`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                            }
                                                            Else {
                                                                $Arguments = "`"$backgroundImage`" -gravity center -background None -layers Flatten ( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundfontcolor`" -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$Backgroundboxsize`" ) -gravity south -geometry +0`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                            }
                                                        }

                                                        Write-Entry -Subtext "Applying Background text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                                        $logEntry = "`"$magick`" $Arguments"
                                                        $logEntry | Write-MagickLog
                                                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                Else {
                                    $Resizeargument = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$backgroundImage`""
                                    Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                    $logEntry = "`"$magick`" $Resizeargument"
                                    $logEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                                }
                                if ($global:ImageMagickError -ne 'true') {
                                    # Move file back to original naming with Brackets.
                                    if (Get-ChildItem -LiteralPath $backgroundImage -ErrorAction SilentlyContinue) {
                                        if ($global:IsTruncated -ne $true) {
                                            if ($UseOtherMediaServer -eq 'true' -and $entry.Id) {
                                                Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($entry.Id)" -Path $global:configLogging -Color Cyan -log Debug
                                                UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Backdrop" -imagePath $backgroundImage
                                            }
                                            if ($Upload2Plex -eq 'true') {
                                                try {
                                                    Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                    # Verify variables before uploading
                                                    Write-Entry -Subtext "BackgroundImage: $backgroundImage" -Path $global:configLogging -Color Cyan -log Debug
                                                    Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                    Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                    $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/arts"
                                                    Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                    # Try uploading, capturing the response in detail
                                                    $Upload = Invoke-WebRequest -Uri $uri `
                                                        -Method Post `
                                                        -Headers $extraPlexHeaders `
                                                        -InFile ([Management.Automation.WildcardPattern]::Escape($backgroundImage)) `
-ContentType 'image/jpeg' `
                                                        -SkipHttpErrorCheck `
                                                        -ErrorAction Stop

                                                    if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                        Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                        Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                    }
                                                    else {
                                                        Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                        Write-Entry -Subtext "$Titletext | Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                    }
                                                }
                                                catch {
                                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                                    Write-Entry -Subtext "[ERROR-HERE] Movie background for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                }
                                            }
                                            try {
                                                $BackgroundTargetDir = Split-Path -Path $backgroundImageoriginal -Parent
                                                if ($BackgroundTargetDir -and -not (Test-Path -LiteralPath $BackgroundTargetDir)) {
                                                    New-Item -ItemType Directory -Path $BackgroundTargetDir -Force | Out-Null
                                                }
                                                # Attempt to move the item
                                                Move-Item -LiteralPath $backgroundImage -Destination $backgroundImageoriginal -Force -ErrorAction Stop

                                                # Log success if move was successful
                                                Write-Entry -Subtext "Added: $backgroundImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                            }
                                            catch {
                                                # Log the error if the move operation fails
                                                Write-Entry -Subtext "Failed to move $backgroundImage to $backgroundImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                                Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie background for '$($entry.title)' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                            }
                                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                            $global:posterCount = Increment-GlobalStat 'posterCount'
                                            $global:BackgroundCount = Increment-GlobalStat 'BackgroundCount'
                                        }
                                        Else {
                                            Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        $moviebackgroundtemp = New-Object psobject
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Movie Background'
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $backgroundImage } Else { $global:posterurl })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                        $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                        switch -Wildcard ($global:EffectivePrimaryProvider) {
                                            'TMDB' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            'FANART' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            'TVDB' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            'MEDIUX' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                            Default { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                        }
                                        # Export the array to a CSV file
                                        $moviebackgroundtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                        if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $moviebackgroundtemp.Type -title $moviebackgroundtemp.Title -Lib $moviebackgroundtemp.LibraryName -DLSource $moviebackgroundtemp.'Download Source' -lang $moviebackgroundtemp.Language -favurl $moviebackgroundtemp.'Fav Provider Link' -fallback $moviebackgroundtemp.Fallback -Truncated $moviebackgroundtemp.TextTruncated -ImagePath $(if ($backgroundImageoriginal -and (Test-Path -LiteralPath $backgroundImageoriginal -PathType Leaf)) { $backgroundImageoriginal } else { $backgroundImage }) }
                                    }
                                }
                            }
                            Elseif ($LocalAssetMissing -eq 'true') {
                                Write-Entry -Subtext "Skipping [$Titletext] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                            }
                            Else {
                                Write-Entry -Subtext "Missing movie background URL for: $($entry.title)" -Path $global:configLogging  -Color Red -log Error
                                Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie background for '$($entry.title)' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                $moviebackgroundtemp = New-Object psobject
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Movie Background'
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    'FANART' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    'TVDB' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    'MEDIUX' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                    Default { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                }

                                # Export the array to a CSV file
                                $moviebackgroundtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $moviebackgroundtemp.Type -title $moviebackgroundtemp.Title -Lib $moviebackgroundtemp.LibraryName -DLSource $moviebackgroundtemp.'Download Source' -lang $moviebackgroundtemp.Language -favurl $moviebackgroundtemp.'Fav Provider Link' -fallback $moviebackgroundtemp.Fallback -Truncated $moviebackgroundtemp.TextTruncated }
                            }
                        }
                        else {
                            if ($global:UploadExistingAssets -eq 'true') {
                                if ($entry.PlexBackgroundUrl -like "/library/*") {
                                    $Arturl = $plexurl + $entry.PlexBackgroundUrl
                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                    try {
                                        GetPlexArtwork -Type " $Titletext | Backgound Artwork." -ArtUrl $Arturl -TempImage $backgroundImage
                                        if ($global:PlexartworkDownloaded -eq 'true') {
                                            Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                            # Verify variables before uploading
                                            Write-Entry -Subtext "BackgroundImage: $backgroundImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                            Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                            Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                            $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/arts"
                                            Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                            # Try uploading, capturing the response in detail
                                            $Upload = Invoke-WebRequest -Uri $uri `
                                                -Method Post `
                                                -Headers $extraPlexHeaders `
                                                -InFile ([Management.Automation.WildcardPattern]::Escape($backgroundImageoriginal)) `
-ContentType 'image/jpeg' `
                                                -SkipHttpErrorCheck `
                                                -ErrorAction Stop

                                            if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                            else {
                                                Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                Write-Entry -Subtext "$Titletext | Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                            }
                                            $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                        }
                                    }
                                    catch {
                                        Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                        $global:errorCount = Increment-GlobalStat 'errorCount'
                                        Write-Entry -Subtext "[ERROR-HERE] Movie background for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                    }
                                }
                                elseif ($entry.Id) {
                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                    Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                    UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Backdrop" -imagePath $backgroundImageoriginal
                                }
                                if (Test-Path $backgroundImage -ErrorAction SilentlyContinue) {
                                    Remove-Item -LiteralPath $backgroundImage | Out-Null
                                    Write-Entry -Message "Deleting Temp Image: $backgroundImage" -Path $global:configLogging -Color White -log Info
                                }
                            }
                            Else {
                                if ($show_skipped -eq 'true' ) {
                                    Write-Entry -Subtext "Already exists: $backgroundImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                        }
                    }
                    if ($global:SquareArt -eq 'true') {
                        Invoke-SquareArtCreation -Entry $entry -MediaType 'Movie'
                    }
                    if ($global:LogoAssets -eq 'true') {
                        Invoke-ExtraArtworkCreation -Entry $entry -MediaType 'Movie' -Kind 'Logo'
                    }
                    if ($global:ThumbAssets -eq 'true') {
                        Invoke-ExtraArtworkCreation -Entry $entry -MediaType 'Movie' -Kind 'Thumb'
                    }
                }
            }
            Else {
                Write-Entry -Message "Rootfolder value: $($entry.RootFoldername)" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Path value: $($entry.Path)" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Missing RootFolder for: $($entry.title) - you have to manually create the poster for it..." -Path $global:configLogging -Color Red -log Error
                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie for '$($entry.title)' - missing root folder. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

            }
        }
        catch {
            Write-Entry -Subtext "Error processing movie '$($entry.title)': $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
            write-Entry -Subtext "At line $($_.InvocationInfo.ScriptLineNumber)" -Path $global:configLogging -Color Red -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Movie for '$($entry.title)' - processing failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
            if ($global:PosterOnlyTextless) {
                $moviebackgroundtemp = New-Object psobject
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Movie Background'
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                switch -Wildcard ($global:EffectivePrimaryProvider) {
                    'TMDB' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                    'FANART' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                    'TVDB' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                    'MEDIUX' { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'MovieBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                    Default { $moviebackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                }

                # Export the array to a CSV file
                $moviebackgroundtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $moviebackgroundtemp.Type -title $moviebackgroundtemp.Title -Lib $moviebackgroundtemp.LibraryName -DLSource $moviebackgroundtemp.'Download Source' -lang $moviebackgroundtemp.Language -favurl $moviebackgroundtemp.'Fav Provider Link' -fallback $moviebackgroundtemp.Fallback -Truncated $moviebackgroundtemp.TextTruncated }
            }

        }
    }

function Invoke-ShowPosterCreation {
    param (
        $entry
    )
        if ($null -eq $entry) { return }
        Set-LibraryLanguageOverride -LibraryName $entry.'Library Name' -MediaType 'Show'

        if ($($entry.RootFoldername)) {
            # check if item has skip label
            if ($entry.labels -match 'skip_posterizarr') {
                Write-Entry -Message "Skipping '$($entry.title)' because it has a skip label..." -Path $global:configLogging -Color Yellow -log Warning
            }
            Else {
                # Define Global Variables
                $SkippingText = 'false'
                $global:tmdbsearched = $null
                $global:tmdbid = $entry.tmdbid
                $global:tvdbid = $entry.tvdbid
                $global:imdbid = $entry.imdbid
                $Seasonpostersearchtext = $null
                $global:ImageMagickError = $null
                $Episodepostersearchtext = $null
                $global:TMDBfallbackposterurl = $null
                $global:fanartfallbackposterurl = $null
                $FanartSearched = $null
                $global:plexalreadysearched = $null
                $global:posterurl = $null
                $global:PosterWithText = $null
                $global:AssetTextLang = $null
                $global:TMDBAssetTextLang = $null
                $global:FANARTAssetTextLang = $null
                $global:TVDBAssetTextLang = $null
                $global:MediuxAssetTextLang = $null
                $global:TMDBAssetChangeUrl = $null
                $global:FANARTAssetChangeUrl = $null
                $global:TVDBAssetChangeUrl = $null
                $global:MediuxAssetChangeUrl = $null
                $global:IsFallback = $null
                $global:FallbackText = $null
                $global:Fallback = $null
                $global:TextlessPoster = $null
                $global:tvdbalreadysearched = $null
                $global:PlexartworkDownloaded = $null
                $global:langCode = $null
                $global:direction = $null
                $TakeLocal = $null
                $LocalAssetMissing = $null
                $LocalAddOverlay = $AddOverlay
                $LocalAddBorder = $AddBorder
                $SeasonTemplateJustCreated = $false

                # Determine the language direction
                $global:langCode = $entry.'Library Language'
                $global:direction = $global:languageDirections[$global:langCode]

                $cjkPattern = '[\p{IsHiragana}\p{IsKatakana}\p{IsCJKUnifiedIdeographs}\p{IsCyrillic}\p{IsDevanagari}\p{IsThai}\p{IsEthiopic}\p{IsGeorgian}\p{IsArmenian}\p{IsBengali}]'

                if ($UseOriginalTitle -eq 'true') {
                    if ($entry.originalTitle -match $cjkPattern) {
                        $Titletext = $entry.title
                    }
                    else {
                        $Titletext = $entry.originalTitle
                    }
                }
                Else {
                    if ($entry.title -match $cjkPattern) {
                        $Titletext = $entry.originalTitle
                    }
                    else {
                        $Titletext = $entry.title
                    }
                }

                if ([string]::IsNullOrWhiteSpace($Titletext)) {
                    # Native Cyrillic/CJK content often has no distinct originalTitle in Plex,
                    # which left Titletext blank above and broke the metadata search entirely.
                    # Fall back to whichever of title/originalTitle actually has a value.
                    if (-not [string]::IsNullOrWhiteSpace($entry.title)) {
                        $Titletext = $entry.title
                    }
                    elseif (-not [string]::IsNullOrWhiteSpace($entry.originalTitle)) {
                        $Titletext = $entry.originalTitle
                    }
                }

                if ($LibraryFolders -eq 'true') {
                    $LibraryName = $entry.'Library Name'
                    if ($entry.extraFolder) {
                        $EntryDir = "$AssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                        $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                    }
                    Else {
                        $EntryDir = "$AssetPath\$LibraryName\$($entry.RootFoldername)"
                        $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.RootFoldername)"
                    }
                    $PosterImageoriginal = "$EntryDir\poster.jpg"
                    $TestPath = $EntryDir
                    $ManualTestPath = $ManualEntryDir
                    $Testfile = "poster"

                }
                Else {
                    if ($entry.extraFolder) {
                        $PosterImageoriginal = "$AssetPath\$($entry.extraFolder)\$($entry.RootFoldername).jpg"
                    }
                    Else {
                        $PosterImageoriginal = "$AssetPath\$($entry.RootFoldername).jpg"
                    }
                    $TestPath = $AssetPath
                    $ManualTestPath = $ManualPath
                    $Testfile = $($entry.RootFoldername)
                }

                if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                    $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    $PosterImageoriginal = ($PosterImageoriginal).Replace('\', '/').Replace('./', '/')
                    $manualtestpath = ($ManualTestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                }
                else {
                    $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                    $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestPath -ErrorAction SilentlyContinue
                    if ($fullTestPath) {
                        $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                    }
                    Else {
                        $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                    }
                    if ($fullManualTestPath) {
                        $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                    }
                    Else {
                        $Manualtestpath = ($ManualTestPath + "\" + $Testfile).Replace('/', '\')
                    }
                }

                Write-Entry -Message "Test Path is: $TestPath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Test File is: $Testfile" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved Full Test Path is: $fullTestPath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved hash Test Path is: $hashtestpath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Manual Test Path is: $ManualTestPath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved Manual Test Path is: $Manualtestpath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved Manual Full Test Path is: $fullManualTestPath" -Path $global:configLogging -Color Cyan -log Debug

                $PosterImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($entry.ratingKey)_$($entry.RootFoldername).jpg"
                $PosterImage = $PosterImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')

                # Now we can start the Poster Part
                if ($global:Posters -eq 'true') {
                    $checkedItems.Add($hashtestpath)
                    if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath"))) {
                        $Arturl = $null
                        if ($entry.PlexPosterUrl -like "/library/*") {
                            $Arturl = $plexurl + $entry.PlexPosterUrl
                        }
                        elseif ($entry.OtherMediaServerPosterUrl) {
                            $Arturl = if ($UseSilo -eq 'true') { $entry.OtherMediaServerPosterUrl } else { "$OtherMediaServerUrl/items/$($entry.Id)/images/Primary/" }
                        }
                        foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                            $filePath = "$ManualTestPath$ext"
                            if (Test-Path -LiteralPath $filePath) {
                                Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                $posterext = $ext
                                break
                            }
                        }
                        if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                            Write-Entry -Message "Found Manual Poster for: $Titletext" -Path $global:configLogging -Color White -log Info
                            $TakeLocal = $true
                        }
                        Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlinePosterFetch -eq 'true') {
                            $LocalAssetMissing = 'true'
                        }
                        Else {
                            # [Posterizarr TextlessFallback] Pre-check logo availability to revert to text poster if needed.
                            $tempLogoAvailable = $false
                            if ($TextlessPosterBypass -eq 'true' -and $UseLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                $tempLogoUrl = $null
                                $searchOrder = $global:ProviderOrder
                                foreach ($provider in $searchOrder) {
                                    if (-not [string]::IsNullOrEmpty($tempLogoUrl)) { break }
                                    switch ($provider) {
                                        'TMDB' { if ($entry.tmdbid) { $tempLogoUrl = GetTMDBLogo -Type tv } }
                                        'FANART' { $t = if('tv' -eq 'movie') {'movies'} else {'tv'}; $tempLogoUrl = GetFanartLogo -Type $t }
                                        'TVDB' { if ($entry.tvdbid) { $t = if('tv' -eq 'movie') {'movies'} else {'series'}; $tempLogoUrl = GetTVDBLogo -Type $t } }
                                    }
                                }
                                if ($tempLogoUrl) { $tempLogoAvailable = $true }

                                if (-not $tempLogoAvailable) {
                                    Write-Entry -Message "TextlessFallback (textposter): No logo available. Forcing standard Text Asset." -Path $global:configLogging -Color Cyan -log Info
                                    $global:OriginalPreferTextless = $global:PosterPreferTextless
                                    $global:OriginalOnlyTextless = $global:PosterOnlyTextless
                                    $global:OriginalPreferredLanguageOrder = $global:PreferredLanguageOrder
                                    $tempOrder = @($global:PreferredLanguageOrder | Where-Object { $_ -ne 'xx' })
                                    if (-not $tempOrder) { $tempOrder = @('en') }
                                    $global:PreferredLanguageOrder = $tempOrder
                                    Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $tempOrder
                                    $global:PosterPreferTextless = $false
                                    $global:PosterOnlyTextless = $false
                                    $global:ForceTextAssetRestoration = '$global:PosterPreferTextless'
                                }
                            }
                            Write-Entry -Message "Start Poster Search for: $Titletext" -Path $global:configLogging -Color White -log Info
                            $global:IsFallback = $false
                            $global:FallbackText = $null
                            if ($global:UseCustomProviderOrder) {
                                $global:LoopFallbackPosterUrl = $null
                                foreach ($provider in $global:ProviderOrder) {
                                    if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                                    switch -Wildcard ($provider) {
                                        'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowPoster } }
                                        'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBShowPoster } }
                                        'FANART' { $global:posterurl = GetFanartShowPoster }
                                        'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxShowPoster } }
                                        'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Show Poster' -ArtUrl $Arturl -TempImage $PosterImage } }
                                    }

                                    if ($global:posterurl -and $global:PosterPreferTextless -eq $true -and !$global:TextlessPoster) {
                                        if (!$global:LoopFallbackPosterUrl) { $global:LoopFallbackPosterUrl = $global:posterurl }
                                        $global:posterurl = $null
                                        $global:IsFallback = $true
                                    }

                                    if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                        Write-Entry -Subtext "Took image from custom provider loop: $provider" -Path $global:configLogging -Color Cyan -log Info
                                        if ($provider -ne $global:ProviderOrder[0]) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (!$global:posterurl -and $global:LoopFallbackPosterUrl -and $global:PosterOnlyTextless -ne $true) {
                                    $global:posterurl = $global:LoopFallbackPosterUrl
                                    Write-Entry -Subtext "Took fallback image with text from custom provider loop because no textless poster was found." -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                            Else {
                            switch -Wildcard ($global:EffectivePrimaryProvider) {
                                'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowPoster }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowPoster } }
                                'FANART' { $global:posterurl = GetFanartShowPoster }
                                'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBShowPoster }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowPoster } }
                                'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxShowPoster }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBShowPoster }; if (!$global:posterurl) { $global:posterurl = GetFanartShowPoster } }
                                'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Show Poster' -ArtUrl $Arturl -TempImage $PosterImage } }
                                Default { $global:posterurl = GetFanartShowPoster }
                            }
                            if (!$global:posterurl) {
                                Write-Entry -Subtext "Could not find a poster on: $global:EffectivePrimaryProvider" -Path $global:configLogging -Color White -log Info
                            }
                            switch -Wildcard ($global:Fallback) {
                                'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowPoster } Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning } }
                                'FANART' { $global:posterurl = GetFanartShowPoster }
                            }
                            if ($global:PosterPreferTextless -eq $true) {
                                if (!$global:TextlessPoster -and $global:fanartfallbackposterurl) {
                                    $global:posterurl = $global:fanartfallbackposterurl
                                    Write-Entry -Subtext "Took Fanart.tv Fallback poster because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                    $global:IsFallback = $true
                                }
                                if (!$global:TextlessPoster -and $global:TMDBfallbackposterurl) {
                                    $global:posterurl = $global:TMDBfallbackposterurl
                                    Write-Entry -Subtext "Took TMDB Fallback poster because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                    $global:IsFallback = $true
                                }
                                if (!$global:TextlessPoster -and $global:TVDBfallbackposterurl) {
                                    $global:posterurl = $global:TVDBfallbackposterurl
                                    Write-Entry -Subtext "Took TVDB Fallback poster because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                    $global:IsFallback = $true
                                }
                                # try to find textless on TVDB
                                if ($global:TextlessPoster -ne 'true' -and $entry.tvdbid -and $global:EffectivePrimaryProvider -ne 'TVDB') {
                                    $global:posterurl = GetTVDBShowPoster
                                    $global:IsFallback = $true
                                    $global:tvdbalreadysearched = $true
                                }
                                if ($global:EffectivePrimaryProvider -eq 'TVDB' -and $global:TextlessPoster -ne 'true') {
                                    $global:posterurl = GetFanartShowPoster
                                    $global:IsFallback = $true
                                }
                            }

                            if (!$global:TextlessPoster -eq 'true' -and $global:posterurl) {
                                $global:PosterWithText = $true
                            }

                            if (!$global:posterurl -and $global:tvdbalreadysearched -ne "True") {
                                $global:posterurl = GetTVDBShowPoster
                                $global:IsFallback = $true
                                if (!$global:posterurl -and !$global:TMDBfallbackposterurl -and !$global:fanartfallbackposterurl) {
                                    if ($ArtUrl -and !$global:PosterOnlyTextless) {
                                        GetPlexArtwork -Type ' a Show Poster' -ArtUrl $Arturl -TempImage $PosterImage
                                        $global:plexalreadysearched = $True
                                    }
                                    Else {
                                        Write-Entry -Subtext "MediaServer Poster Url empty, cannot search on MediaServer, likely there is no artwork..." -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                    if (!$global:posterurl) {
                                        Write-Entry -Subtext "Could not find a poster on any site" -Path $global:configLogging -Color Red -log Error
                                    }
                                }
                            }
                            if (!$global:posterurl -and !$global:plexalreadysearched -eq 'true') {
                                $global:IsFallback = $true
                                if ($ArtUrl -and !$global:PosterOnlyTextless) {
                                    GetPlexArtwork -Type ' a Show Poster' -ArtUrl $Arturl -TempImage $PosterImage
                                    $global:plexalreadysearched = $True
                                }
                                Else {
                                    Write-Entry -Subtext "MediaServer Poster Url empty, cannot search on MediaServer, likely there is no artwork..." -Path $global:configLogging -Color Yellow -log Warning
                                }
                                if (!$global:posterurl) {
                                    Write-Entry -Subtext "Could not find a poster on any site" -Path $global:configLogging -Color Red -log Error
                                }
                            }
                            if (!$global:TextlessPoster -eq 'true' -and $global:TMDBfallbackposterurl) {
                                $global:posterurl = $global:TMDBfallbackposterurl
                            }
                            if (!$global:TextlessPoster -eq 'true' -and $global:fanartfallbackposterurl) {
                                $global:posterurl = $global:fanartfallbackposterurl
                            }
                        }
                            }
                        if ($fontAllCaps -eq 'true') {
                            $joinedTitle = $Titletext.ToUpper()
                        }
                        Else {
                            $joinedTitle = $Titletext
                        }
                        if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                            if ($TakeLocal) {
                                Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                    Copy-Item -LiteralPath $_.FullName -Destination $PosterImage | Out-Null
                                }
                                if ($SkipLocalPosterTextAdd -eq 'true') {
                                    $SkippingText = 'true'
                                }
                                Write-Entry -Subtext "Copy local asset to: $PosterImage" -Path $global:configLogging -Color Green -log Info
                            }
                            Else {
                                try {
                                    if (!$global:PlexartworkDownloaded) {
                                        $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $PosterImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                    }
                                }
                                catch {
                                    if ($_.Exception.Response) {
                                        $statusCode = $_.Exception.Response.StatusCode.value__
                                    }
                                    else {
                                        $statusCode = $_.Exception.Message
                                    }
                                    Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                    $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                }
                                Write-Entry -Subtext "Poster url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                if ($global:posterurl -like 'https://image.tmdb.org*') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading Poster with Text from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless Poster from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($global:posterurl -like 'https://assets.fanart.tv*') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading Poster with Text from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:FANARTAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless Poster from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:FANARTAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'Fanart') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading Poster with Text from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless Poster from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading Poster with Text from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless Poster from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                    Write-Entry -Subtext "Downloading Poster from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                        $global:IsFallback = $true
                                    }
                                }
                                Else {
                                    Write-Entry -Subtext "Downloading Poster from 'IMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    $global:IsFallback = $true
                                }
                            }
                            $isMediaServerPoster = $global:PlexartworkDownloaded -or ($PlexUrl -and $global:posterurl -like "$PlexUrl*") -or ($OtherMediaServerUrl -and $global:posterurl -like "$OtherMediaServerUrl*")
                            if ($global:AutoCreateSeasonTemplate -eq 'true' -and -not $TakeLocal -and -not $isMediaServerPoster) {
                                $targetTemplateDir = if ($LibraryFolders -eq 'true') { $ManualEntryDir } else { if ($ManualTestPath) { $ManualTestPath } else { $ManualAssetPath } }
                                $targetTemplateFile = if ($LibraryFolders -eq 'true') {
                                    Join-Path -Path $targetTemplateDir -ChildPath "SeasonTemplate.jpg"
                                } else {
                                    Join-Path -Path $targetTemplateDir -ChildPath "$($entry.RootFoldername)_SeasonTemplate.jpg"
                                }

                                if (-not (Test-Path -LiteralPath $targetTemplateFile)) {
                                    try {
                                        if (-not (Test-Path -LiteralPath $targetTemplateDir)) {
                                            New-Item -ItemType Directory -Path $targetTemplateDir -Force | Out-Null
                                        }
                                        Copy-Item -LiteralPath $PosterImage -Destination $targetTemplateFile -Force -ErrorAction Stop
                                        Write-Entry -Subtext "Auto-created Season Template: $targetTemplateFile" -Path $global:configLogging -Color Cyan -log Info
                                        # Flag that the template was freshly created in this run so seasons are
                                        # always regenerated regardless of filesystem timestamp resolution.
                                        $SeasonTemplateJustCreated = $true
                                    }
                                    catch {
                                        Write-Entry -Subtext "Failed to auto-create Season Template: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                }
                                else {
                                    $SeasonTemplateJustCreated = $false
                                }
                            }
                            $global:IsTruncated = $null
                            if ($global:ForceTextAssetRestoration -ne $null) {
                                if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                    $global:PosterPreferTextless = $global:OriginalPreferTextless
                                    $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                        $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                        $global:OriginalPreferredLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                    $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                    $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                        $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                        $global:OriginalPreferredBackgroundLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                    $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                    $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                        $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                        $global:OriginalPreferredSeasonLanguageOrder = $null
                                    }
                                }
                                $global:ForceTextAssetRestoration = $null
                            }
                            if ($global:ImageProcessing -eq 'true') {
                                Write-Entry -Subtext "Processing Poster for: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                $CommentArguments = "`"$PosterImage`" -set `"comment`" `"created with posterizarr`" `"$PosterImage`""
                                $CommentlogEntry = "`"$magick`" $CommentArguments"
                                $CommentlogEntry | Write-MagickLog
                                InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                if ($global:ImageMagickError -ne 'true') {
                                    if ($UsePosterResolutionOverlays -eq 'true') {
                                        switch -Regex ($entry.Resolution) {
                                            '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $Posteroverlay = $4KDoViHDR10; break }
                                            '(4K|2160).*(DoVi|Dolby)'                          { $Posteroverlay = $4KDoVi; break }
                                            '(4K|2160).*HDR'                                   { $Posteroverlay = $4KHDR10; break }
                                            '4K|2160'                                          { $Posteroverlay = $4kposter; break }
                                            '1080'                                             { $Posteroverlay = $1080pPoster; break }
                                            Default                                            { $Posteroverlay = $DefaultShowPosteroverlay }
                                        }
                                        Write-Entry -Subtext "  Matched Resolution [$($entry.Resolution)] -> Show Poster overlay: [$([System.IO.Path]::GetFileName("$Posteroverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                    }
                                    Else {
                                        $Posteroverlay = $DefaultShowPosteroverlay
                                    }
                                    # Logic for SkipAddTextAndOverlay (Skip Overlay, keep Border)
                                    if (($SkipAddTextAndOverlay -eq 'true') -and $global:PosterWithText) {
                                        $LocalAddOverlay = 'false'
                                    }

                                    # Logic for SkipAddTextAndBorder (Skip Border, keep Overlay)
                                    if (($SkipAddTextAndBorder -eq 'true') -and $global:PosterWithText) {
                                        $LocalAddBorder = 'false'
                                    }

                                    # Logic for "If both are true, only resize"
                                    if ($SkipAddTextAndOverlay -eq 'true' -and $SkipAddTextAndBorder -eq 'true' -and $global:PosterWithText) {
                                        $LocalAddBorder = 'false'
                                        $LocalAddOverlay = 'false'
                                    }
                                    # Calculate the height to maintain the aspect ratio with a width of 1000 pixels
                                    if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                        $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Posteroverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$borderwidthsecond`"  -bordercolor `"$bordercolor`" -border `"$borderwidth`" `"$PosterImage`""
                                        Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                    }
                                    elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                        $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" -shave `"$borderwidthsecond`"  -bordercolor `"$bordercolor`" -border `"$borderwidth`" `"$PosterImage`""
                                        Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                                    }
                                    elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                        $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Posteroverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                                        Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                    }
                                    else {
                                        $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                                        Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                                    }
                                    $logEntry = "`"$magick`" $Arguments"
                                    $logEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                    if (($SkipAddText -eq 'true' -or $SkipAddTextAndOverlay -eq 'true') -and $global:PosterWithText) {
                                        $SkippingText = 'true'
                                        Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                    }
                                    # ONLY proceed with Logo or Text application if SkippingText is NOT true
                                    if ($SkippingText -ne 'true') {
                                        if ($UseLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                            $ApplyTextInsteadOfLogo = $null
                                            $global:LogoUrl = $null
                                            $global:LogoLanguage = $null
                                            $allProviders = @('TMDB', 'FANART', 'TVDB')
                                            $searchOrder = $global:ProviderOrder

                                            foreach ($provider in $searchOrder) {
                                                if (-not [string]::IsNullOrEmpty($global:LogoUrl)) { break }
                                                switch ($provider) {
                                                    'TMDB' { if ($entry.tmdbid) { $global:LogoUrl = GetTMDBLogo -Type tv } }
                                                    'FANART' { $global:LogoUrl = GetFanartLogo -Type tv }
                                                    'TVDB' { if ($entry.tvdbid) { $global:LogoUrl = GetTVDBLogo -Type series } }
                                                }
                                            }
                                            if (-not [string]::IsNullOrEmpty($global:LogoUrl)) {
                                                $global:IsFallback = $false
                                                switch ($global:EffectivePrimaryProvider) {
                                                    'TMDB' {
                                                        if (-not ($global:LogoUrl.StartsWith("https://image.tmdb.org"))) {
                                                            $global:IsFallback = $true
                                                        }
                                                    }
                                                    'TVDB' {
                                                        if (-not ($global:LogoUrl.StartsWith("https://artworks.thetvdb.com"))) {
                                                            $global:IsFallback = $true
                                                        }
                                                    }
                                                    'FANART' {
                                                        if (-not ($global:LogoUrl.StartsWith("https://assets.fanart.tv"))) {
                                                            $global:IsFallback = $true
                                                        }
                                                    }
                                                }
                                                if ($global:IsFallback) {
                                                    Write-Entry -Subtext "Logo Source: Fallback (URL did not match $global:EffectivePrimaryProvider)" -Path $global:configLogging -Color Yellow -log Debug
                                                }
                                            }
                                            if ([string]::IsNullOrEmpty($global:LogoUrl)) {
                                                Write-Entry -Subtext "Could not find a logo on any provider (Tried: $($searchOrder -join ', '))" -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            if (!$global:LogoUrl -and $TextFallback -eq 'true') {
                                                $ApplyTextInsteadOfLogo = 'true'
                                                Write-Entry -Subtext "Falling back to text as no logo was found." -Path $global:configLogging -Color Yellow -log Warning
                                                $global:IsFallback = $true
                                            }
                                            ElseIf ($global:LogoUrl) {
                                                $urlExtension = [System.IO.Path]::GetExtension($global:LogoUrl).Split('?')[0]
                                                if ([string]::IsNullOrWhiteSpace($urlExtension)) { $urlExtension = ".png" }
                                                                                                                $LogoImage = Join-Path $TempPath ("$($entry.RootFoldername)_logo" + $urlExtension); Write-Entry -Message "Logo Used: $global:LogoUrl" -Path $global:configLogging -Color Cyan -log Debug
                                                try {
                                                    $response = Invoke-WebRequest -Uri $global:LogoUrl -OutFile $LogoImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                }
                                                catch {
                                                    if ($_.Exception.Response) {
                                                        $statusCode = $_.Exception.Response.StatusCode.value__
                                                    }
                                                    else {
                                                        $statusCode = $_.Exception.Message
                                                    }
                                                    Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                    $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                                }
                                                # Only apply color if enabled AND color is defined
                                                $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                                                $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                                                if ($urlExtension -match "(?i)\.svg") {
                                                    Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                                                    $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none -density 300 `"$LogoImage`" $colorEffect -resize `"$boxsize`" `) -gravity `"$textgravity`" -geometry +0+`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                }
                                                else {
                                                    $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none `"$LogoImage`" $colorEffect -resize `"$boxsize`" `) -gravity `"$textgravity`" -geometry +0+`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                }
                                                Write-Entry -Subtext "Logo URL: $global:LogoUrl" -Path $global:configLogging -Color White -log Info
                                                Write-Entry -Subtext "Applying Logo..." -Path $global:configLogging -Color White -log Info
                                                $logEntry = "`"$magick`" $Arguments"
                                                $logEntry | Write-MagickLog
                                                InvokeMagickCommand -Command $magick -Arguments $Arguments

                                                Remove-Item -LiteralPath $LogoImage -Force -ErrorAction SilentlyContinue | out-null
                                            }
                                        }
                                        if ($ApplyTextInsteadOfLogo -eq 'true' -or $UseLogo -eq 'false') {
                                            if ($AddText -eq 'true' -and $SkippingText -eq 'false') {
                                                if ($global:direction -eq "RTL") {
                                                    $fontImagemagick = $RTLfontImagemagick
                                                }
                                                $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''

                                                # Loop through each symbol and replace it with a newline
                                                if ($NewLineOnSpecificSymbols -eq 'true') {
                                                    foreach ($symbol in $NewLineSymbols) {
                                                        # Replace the symbol with a newline
                                                        $replacementString = "`n"

                                                        # Check if the symbol should be kept
                                                        $keepThisSymbol = $false
                                                        if ($null -ne $SymbolsToKeepOnNewLine) {
                                                            # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                            foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                if ($symbol -like "*$k*") {
                                                                    $keepThisSymbol = $true
                                                                    break # Match found, no need to keep checking
                                                                }
                                                            }
                                                        }

                                                        # If it's a "keep" symbol, change the replacement string
                                                        if ($keepThisSymbol) {
                                                            # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                            $replacementString = $symbol + "`n"
                                                        }
                                                        $joinedTitle = $joinedTitle -replace [regex]::Escape($symbol), $replacementString
                                                    }
                                                }
                                                if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                    $properties = $NewLineWords.PSObject.Properties.Name

                                                    # Check if properties exist and the list is not empty
                                                    if ($null -ne $properties -and $properties.Count -gt 0) {
                                                        foreach ($wordKey in $properties) {
                                                            $replacementValue = $NewLineWords.$wordKey

                                                            # Using [regex]::Escape handles any special characters in the word keys
                                                            $joinedTitle = $joinedTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                        }
                                                    }
                                                }
                                                $joinedTitlePointSize = $joinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $fontImagemagick -box_width $MaxWidth  -box_height $MaxHeight -min_pointsize $minPointSize -max_pointsize $maxPointSize -lineSpacing $lineSpacing -strokeWidth $(if ($AddTextStroke -eq 'true') { $strokewidth } else { 0 })
                                                if ($global:IsTruncated -ne $true) {
                                                    Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                    $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                                    $supChar = if ($joinedTitle -match 'Â³') { "3" } elseif ($joinedTitle -match 'Â²') { "2" } else { "" }

                                                    $superSize = [int]($optimalFontSize * 0.55)
                                                    $yNudge = [int]($optimalFontSize * 0.3)
                                                    $gap = 20

                                                    if ($supChar -ne "" -and $AddTextStroke -eq 'true') {
                                                        # SUPERSCRIPT + STROKE MODE
                                                        $Arguments = "`"$PosterImage`" ( -background none " +
                                                        "( ( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" label:`"$cleanTitle`" ) " +
                                                        "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                        "( ( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$fontcolor`" -stroke none label:`"$cleanTitle`" ) " +
                                                        "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$fontcolor`" -stroke none label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                        "-gravity center -composite ) -gravity south -geometry +0`"$text_offset`" -composite `"$PosterImage`""
                                                    }
                                                    elseif ($supChar -ne "") {
                                                        # SUPERSCRIPT ONLY MODE (No Stroke)
                                                        $Arguments = "`"$PosterImage`" ( -background none " +
                                                        "( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$fontcolor`" label:`"$cleanTitle`" ) " +
                                                        "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$fontcolor`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap " +
                                                        ") -gravity south -geometry +0`"$text_offset`" -composite `"$PosterImage`""
                                                    }
                                                    else {
                                                        # STANDARD MODE (Normal caption logic)
                                                        if ($AddTextStroke -eq 'true') {
                                                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$boxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$fontcolor`" -stroke none -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$boxsize`" `) -gravity south -geometry +0`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                        }
                                                        Else {
                                                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten ( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$fontcolor`" -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$boxsize`" ) -gravity south -geometry +0`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                                                        }
                                                    }

                                                    Write-Entry -Subtext "Applying Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                                    $logEntry = "`"$magick`" $Arguments"
                                                    $logEntry | Write-MagickLog
                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            Else {
                                $Resizeargument = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                                Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                $logEntry = "`"$magick`" $Resizeargument"
                                $logEntry | Write-MagickLog
                                InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                            }
                            if ($global:ImageMagickError -ne 'true') {
                                if (Get-ChildItem -LiteralPath $PosterImage -ErrorAction SilentlyContinue) {
                                    # Move file back to original naming with Brackets.
                                    if ($global:IsTruncated -ne $true) {
                                        if ($UseOtherMediaServer -eq 'true' -and $entry.Id) {
                                            Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($entry.Id)" -Path $global:configLogging -Color Cyan -log Debug
                                            UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Primary" -imagePath $PosterImage
                                        }
                                        if ($Upload2Plex -eq 'true') {
                                            try {
                                                Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                # Verify variables before uploading
                                                Write-Entry -Subtext "PosterImage: $PosterImage" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/posters"
                                                Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                # Try uploading, capturing the response in detail
                                                $Upload = Invoke-WebRequest -Uri $uri `
                                                    -Method Post `
                                                    -Headers $extraPlexHeaders `
                                                    -InFile ([Management.Automation.WildcardPattern]::Escape($PosterImage)) `
-ContentType 'image/jpeg' `
                                                    -SkipHttpErrorCheck `
                                                    -ErrorAction Stop

                                                if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                    Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                    Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                }
                                                else {
                                                    Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                    Write-Entry -Subtext "$Titletext | Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                    $null = Increment-GlobalStat 'PlexRootPosterUploads'
                                                }
                                            }
                                            catch {
                                                Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                $global:errorCount = Increment-GlobalStat 'errorCount'
                                                Write-Entry -Subtext "[ERROR-HERE] Show poster for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                            }
                                        }
                                        try {
                                            $PosterTargetDir = Split-Path -Path $PosterImageoriginal -Parent
                                            if ($PosterTargetDir -and -not (Test-Path -LiteralPath $PosterTargetDir)) {
                                                New-Item -ItemType Directory -Path $PosterTargetDir -Force | Out-Null
                                            }
                                            # Attempt to move the item
                                            Move-Item -LiteralPath $PosterImage -Destination $PosterImageoriginal -Force -ErrorAction Stop

                                            # Log success if move was successful
                                            Write-Entry -Subtext "Added: $PosterImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                        }
                                        catch {
                                            # Log the error if the move operation fails
                                            Write-Entry -Subtext "Failed to move $PosterImage to $PosterImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                            Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show poster for '$($entry.title)' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                        }
                                        Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                        $global:posterCount = Increment-GlobalStat 'posterCount'
                                    }
                                    Else {
                                        Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                    $showtemp = New-Object psobject
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Show'
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $PosterImage } Else { $global:posterurl })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                    $showtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                        'TMDB' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        'FANART' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        'TVDB' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        'MEDIUX' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        Default { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                    }
                                    # Export the array to a CSV file
                                    $showtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                    if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $showtemp.Type -title $showtemp.Title -Lib $showtemp.LibraryName -DLSource $showtemp.'Download Source' -lang $showtemp.Language -favurl $showtemp.'Fav Provider Link' -fallback $showtemp.Fallback -Truncated $showtemp.TextTruncated -ImagePath $(if ($PosterImageoriginal -and (Test-Path -LiteralPath $PosterImageoriginal -PathType Leaf)) { $PosterImageoriginal } else { $PosterImage }) }
                                }
                            }
                        }
                        Elseif ($LocalAssetMissing -eq 'true') {
                            Write-Entry -Subtext "Skipping [$Titletext] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                        }
                        Else {
                            Write-Entry -Subtext "Missing show poster URL for: $($entry.title)" -Path $global:configLogging  -Color Red -log Error
                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show poster for '$($entry.title)' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                            $showtemp = New-Object psobject
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Show'
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                            $showtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                            $showtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                            $showtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                            $showtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                            $showtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                            $showtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                            switch -Wildcard ($global:EffectivePrimaryProvider) {
                                'TMDB' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                'FANART' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                'TVDB' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                'MEDIUX' { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Show' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                Default { $showtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                            }

                            # Export the array to a CSV file
                            $showtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                            if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $showtemp.Type -title $showtemp.Title -Lib $showtemp.LibraryName -DLSource $showtemp.'Download Source' -lang $showtemp.Language -favurl $showtemp.'Fav Provider Link' -fallback $showtemp.Fallback -Truncated $showtemp.TextTruncated }
                        }
                    }
                    else {
                        if ($global:UploadExistingAssets -eq 'true') {
                            if ($entry.PlexPosterUrl -like "/library/*") {
                                $Arturl = $plexurl + $entry.PlexPosterUrl
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                try {
                                    GetPlexArtwork -Type "$Titletext Artwork." -ArtUrl $Arturl -TempImage $PosterImage
                                    if ($global:PlexartworkDownloaded -eq 'true') {
                                        Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                        # Verify variables before uploading
                                        Write-Entry -Subtext "PosterImage: $PosterImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                        $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/posters"
                                        Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                        # Try uploading, capturing the response in detail
                                        $Upload = Invoke-WebRequest -Uri $uri `
                                            -Method Post `
                                            -Headers $extraPlexHeaders `
                                            -InFile ([Management.Automation.WildcardPattern]::Escape($PosterImageoriginal)) `
-ContentType 'image/jpeg' `
                                            -SkipHttpErrorCheck `
                                            -ErrorAction Stop

                                        if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                            Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                            Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        else {
                                            Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                            Write-Entry -Subtext "$Titletext | Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                            $null = Increment-GlobalStat 'PlexRootPosterUploads'
                                        }
                                        $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                    }
                                }
                                catch {
                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                    Write-Entry -Subtext "[ERROR-HERE] Show poster for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                }
                            }
                            elseif ($entry.Id) {
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Primary" -imagePath $PosterImageoriginal
                            }
                            if (Test-Path $PosterImage -ErrorAction SilentlyContinue) {
                                Remove-Item -LiteralPath $PosterImage | Out-Null
                                Write-Entry -Message "Deleting Temp Image: $PosterImage" -Path $global:configLogging -Color White -log Info
                            }
                        }
                        Else {
                            if ($show_skipped -eq 'true' ) {
                                Write-Entry -Subtext "Already exists: $PosterImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                            }
                            if ($global:AutoCreateSeasonTemplate -eq 'true') {
                                $targetTemplateDir = if ($LibraryFolders -eq 'true') { $ManualEntryDir } else { if ($ManualTestPath) { $ManualTestPath } else { $ManualAssetPath } }
                                $targetTemplateFile = if ($LibraryFolders -eq 'true') {
                                    Join-Path -Path $targetTemplateDir -ChildPath "SeasonTemplate.jpg"
                                } else {
                                    Join-Path -Path $targetTemplateDir -ChildPath "$($entry.RootFoldername)_SeasonTemplate.jpg"
                                }
                                if (-not (Test-Path -LiteralPath $targetTemplateFile)) {
                                    $sourcePoster = $null
                                    foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp')) {
                                        $candidate = if ($LibraryFolders -eq 'true') {
                                            Join-Path -Path $targetTemplateDir -ChildPath "poster$ext"
                                        } else {
                                            Join-Path -Path $targetTemplateDir -ChildPath "$($entry.RootFoldername)$ext"
                                        }
                                        if (Test-Path -LiteralPath $candidate) {
                                            $sourcePoster = $candidate
                                            break
                                        }
                                    }
                                    if ($sourcePoster) {
                                        try {
                                            if (-not (Test-Path -LiteralPath $targetTemplateDir)) {
                                                New-Item -ItemType Directory -Path $targetTemplateDir -Force | Out-Null
                                            }
                                            Copy-Item -LiteralPath $sourcePoster -Destination $targetTemplateFile -Force -ErrorAction Stop
                                            Write-Entry -Subtext "Auto-created Season Template from existing poster: $targetTemplateFile" -Path $global:configLogging -Color Cyan -log Info
                                            # Flag that the template was freshly created in this run so seasons are
                                            # always regenerated regardless of filesystem timestamp resolution.
                                            $SeasonTemplateJustCreated = $true
                                        }
                                        catch {
                                            Write-Entry -Subtext "Failed to auto-create Season Template from existing poster: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                    }
                                }
                                else {
                                    $SeasonTemplateJustCreated = $false
                                }
                            }
                        }
                    }
                }
                # Now we can start the Background Part
                if ($global:BackgroundPosters -eq 'true') {
                    if ($LibraryFolders -eq 'true') {
                        $LibraryName = $entry.'Library Name'
                        if ($entry.extraFolder) {
                            $EntryDir = "$AssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                            $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.extraFolder)\$($entry.RootFoldername)"
                        }
                        Else {
                            $EntryDir = "$AssetPath\$LibraryName\$($entry.RootFoldername)"
                            $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($entry.RootFoldername)"
                        }
                        $backgroundImageoriginal = "$EntryDir\background.jpg"
                        $TestPath = $EntryDir
                        $ManualTestPath = $ManualEntryDir
                        $Testfile = "background"

                    }
                    Else {
                        if ($entry.extraFolder) {
                            $backgroundImageoriginal = "$AssetPath\$($entry.extraFolder)\$($entry.RootFoldername)_background.jpg"
                        }
                        Else {
                            $backgroundImageoriginal = "$AssetPath\$($entry.RootFoldername)_background.jpg"
                        }
                        $TestPath = $AssetPath
                        $ManualTestPath = $ManualPath
                        $Testfile = "$($entry.RootFoldername)_background"
                    }

                    if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                        $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                        $backgroundImageoriginal = ($backgroundImageoriginal).Replace('\', '/').Replace('./', '/')
                        $manualtestpath = ($ManualTestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    }
                    else {
                        $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                        $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestPath -ErrorAction SilentlyContinue
                        if ($fullTestPath) {
                            $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                        }
                        Else {
                            $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                        }
                        if ($fullManualTestPath) {
                            $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                        }
                        Else {
                            $Manualtestpath = ($ManualTestPath + "\" + $Testfile).Replace('/', '\')
                        }
                    }

                    Write-Entry -Message "Test Path is: $TestPath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Test File is: $Testfile" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved Full Test Path is: $fullTestPath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved hash Test Path is: $hashtestpath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Manual Test Path is: $ManualTestPath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved Manual Test Path is: $Manualtestpath" -Path $global:configLogging -Color Cyan -log Debug
                    Write-Entry -Message "Resolved Manual Full Test Path is: $fullManualTestPath" -Path $global:configLogging -Color Cyan -log Debug

                    $backgroundImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($entry.ratingKey)_$($entry.RootFoldername)_background.jpg"
                    $backgroundImage = $backgroundImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')
                    $checkedItems.Add($hashtestpath)

                    if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath"))) {
                        # Define Global Variables
                        $SkippingText = 'false'
                        $global:tmdbid = $entry.tmdbid
                        $global:tvdbid = $entry.tvdbid
                        $global:imdbid = $entry.imdbid
                        $global:PlexartworkDownloaded = $null
                        $global:posterurl = $null
                        $global:PosterWithText = $null
                        $global:AssetTextLang = $null
                        $global:Fallback = $null
                        $global:IsFallback = $null
                        $global:FallbackText = $null
                        $global:TMDBAssetTextLang = $null
                        $global:FANARTAssetTextLang = $null
                        $global:TVDBAssetTextLang = $null
                        $global:MediuxAssetTextLang = $null
                        $global:TMDBAssetChangeUrl = $null
                        $global:FANARTAssetChangeUrl = $null
                        $global:TVDBAssetChangeUrl = $null
                        $global:MediuxAssetChangeUrl = $null
                        $global:TextlessPoster = $null
                        $global:ImageMagickError = $null
                        $global:TMDBfallbackposterurl = $null
                        $global:fanartfallbackposterurl = $null
                        $TakeLocal = $null
                        $LocalAssetMissing = $null
                        $Arturl = $null
                        $LocalAddOverlay = $AddBackgroundOverlay
                        $LocalAddBorder = $AddBackgroundBorder

                        if ($entry.PlexBackgroundUrl -like "/library/*") {
                            $Arturl = $plexurl + $entry.PlexBackgroundUrl
                        }
                        elseif ($entry.OtherMediaServerBackgroundUrl) {
                            $Arturl = if ($UseSilo -eq 'true') { ($entry.OtherMediaServerBackgroundUrl -split ',')[0] } else { "$OtherMediaServerUrl/items/$($entry.Id)/images/backdrop/" }
                        }

                        foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                            $filePath = "$ManualTestPath$ext"
                            if (Test-Path -LiteralPath $filePath) {
                                Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                $posterext = $ext
                                break
                            }
                        }
                        if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                            Write-Entry -Message "Found Manual Background for: $Titletext" -Path $global:configLogging -Color White -log Info
                            $TakeLocal = $true
                        }
                        Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineBackgroundFetch -eq 'true') {
                            $LocalAssetMissing = 'true'
                        }
                        Else {
                            # [Posterizarr TextlessFallback] Pre-check logo availability to revert to text poster if needed.
                            $tempLogoAvailable = $false
                            if ($TextlessPosterBypass -eq 'true' -and $UseBGLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                $tempLogoUrl = $null
                                $searchOrder = $global:ProviderOrder
                                foreach ($provider in $searchOrder) {
                                    if (-not [string]::IsNullOrEmpty($tempLogoUrl)) { break }
                                    switch ($provider) {
                                        'TMDB' { if ($entry.tmdbid) { $tempLogoUrl = GetTMDBLogo -Type tv } }
                                        'FANART' { $t = if('tv' -eq 'movie') {'movies'} else {'tv'}; $tempLogoUrl = GetFanartLogo -Type $t }
                                        'TVDB' { if ($entry.tvdbid) { $t = if('tv' -eq 'movie') {'movies'} else {'series'}; $tempLogoUrl = GetTVDBLogo -Type $t } }
                                    }
                                }
                                if ($tempLogoUrl) { $tempLogoAvailable = $true }

                                if (-not $tempLogoAvailable) {
                                    Write-Entry -Message "TextlessFallback (textposter): No logo available. Forcing standard Text Asset." -Path $global:configLogging -Color Cyan -log Info
                                    $global:OriginalPreferTextless = $global:BackgroundPreferTextless
                                    $global:OriginalOnlyTextless = $global:BackgroundOnlyTextless
                                    $global:OriginalPreferredBackgroundLanguageOrder = $global:PreferredBackgroundLanguageOrder
                                    $tempOrder = @($global:PreferredBackgroundLanguageOrder | Where-Object { $_ -ne 'xx' })
                                    if (-not $tempOrder) { $tempOrder = @('en') }
                                    $global:PreferredBackgroundLanguageOrder = $tempOrder
                                    Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $tempOrder
                                    $global:BackgroundPreferTextless = $false
                                    $global:BackgroundOnlyTextless = $false
                                    $global:ForceTextAssetRestoration = '$global:BackgroundPreferTextless'
                                }
                            }
                            Write-Entry -Message "Start Background Search for: $Titletext" -Path $global:configLogging -Color White -log Info
                            $global:IsFallback = $false
                            $global:FallbackText = $null
                            if ($global:UseCustomProviderOrder) {
                                $global:LoopFallbackPosterUrl = $null
                                foreach ($provider in $global:ProviderOrder) {
                                    if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                                    switch -Wildcard ($provider) {
                                        'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowBackground } }
                                        'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBShowBackground } }
                                        'FANART' { $global:posterurl = GetFanartShowBackground }
                                        'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxShowBackground } }
                                        'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Show Background' -ArtUrl $Arturl -TempImage $backgroundImage } }
                                    }

                                    if ($global:posterurl -and $global:BackgroundPreferTextless -eq 'true' -and !$global:TextlessPoster) {
                                        if (!$global:LoopFallbackPosterUrl) { $global:LoopFallbackPosterUrl = $global:posterurl }
                                        $global:posterurl = $null
                                        $global:IsFallback = $true
                                    }

                                    if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                        Write-Entry -Subtext "Took image from custom provider loop: $provider" -Path $global:configLogging -Color Cyan -log Info
                                        if ($provider -ne $global:ProviderOrder[0]) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (!$global:posterurl -and $global:LoopFallbackPosterUrl -and $global:BackgroundOnlyTextless -ne $true) {
                                    $global:posterurl = $global:LoopFallbackPosterUrl
                                    Write-Entry -Subtext "Took fallback image with text from custom provider loop because no textless background was found." -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                            Else {
                            switch -Wildcard ($global:EffectivePrimaryProvider) {
                                'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowBackground }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowBackground } }
                                'FANART' { $global:posterurl = GetFanartShowBackground }
                                'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBShowBackground }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowBackground } }
                                'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxShowBackground }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBShowBackground }; if (!$global:posterurl) { $global:posterurl = GetFanartShowBackground } }
                                'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Show Background' -ArtUrl $Arturl -TempImage $backgroundImage } }
                                Default { $global:posterurl = GetFanartShowBackground }
                            }
                            switch -Wildcard ($global:Fallback) {
                                'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowBackground } }
                                'FANART' { $global:posterurl = GetFanartShowBackground }
                            }
                            # Textless-only mode also prefers textless. Retry failed requests, but skip completed lookups.
                            $tmdbBackgroundChecked = $false
                            $fanartBackgroundChecked = $false
                            if ($global:BackgroundPreferTextless -eq $true) {
                                if (!$global:TextlessPoster -and $global:fanartfallbackposterurl) {
                                    $global:posterurl = $global:fanartfallbackposterurl
                                    Write-Entry -Subtext "Took Fanart.tv Fallback background because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                    $global:IsFallback = $true
                                }
                                if (!$global:TextlessPoster -and $global:TMDBfallbackposterurl) {
                                    $global:posterurl = $global:TMDBfallbackposterurl
                                    Write-Entry -Subtext "Took TMDB Fallback background because it is your Fav Provider" -Path $global:configLogging -Color Cyan -log Info
                                    $global:IsFallback = $true
                                }
                                if ($global:EffectivePrimaryProvider -eq 'TVDB' -and !$global:posterurl) {
                                    if ($entry.tmdbid) {
                                        $global:posterurl = GetTMDBShowBackground -LookupCompleted ([ref]$tmdbBackgroundChecked)
                                        if ($global:posterurl) {
                                            $global:IsFallback = $true
                                        }
                                        $global:FallbackText = 'True-Background'
                                    }
                                    if (!$global:posterurl) {
                                        $global:posterurl = GetFanartShowBackground -LookupCompleted ([ref]$fanartBackgroundChecked)
                                        if ($global:posterurl) {
                                            $global:IsFallback = $true
                                        }
                                        $global:FallbackText = 'True-Background'
                                    }
                                }
                            }
                            if ($global:BackgroundOnlyTextless -and !$global:posterurl) {
                                if ($global:EffectivePrimaryProvider -eq 'TVDB') {
                                    if ($entry.tmdbid -and !$tmdbBackgroundChecked) {
                                        $global:posterurl = GetTMDBShowBackground
                                        $global:IsFallback = $true
                                        $global:FallbackText = 'True-Background'
                                    }
                                    if (!$global:posterurl -and !$fanartBackgroundChecked) {
                                        $global:posterurl = GetFanartShowBackground
                                        $global:IsFallback = $true
                                        $global:FallbackText = 'True-Background'
                                    }
                                }
                                Else {
                                    $global:posterurl = GetFanartShowBackground
                                }
                            }
                            if (!$global:posterurl) {
                                if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                    $global:posterurl = GetTVDBShowBackground
                                    if ($global:posterurl) {
                                        $global:IsFallback = $true
                                    }
                                }
                                $global:FallbackText = 'True-Background'
                                if (!$global:posterurl) {
                                    if ($ArtUrl) {
                                        GetPlexArtwork -Type ' a Show Background' -ArtUrl $Arturl -TempImage $backgroundImage
                                        if ($global:posterurl) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    Else {
                                        Write-Entry -Subtext "Plex Background Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                    if (!$global:posterurl) {
                                        Write-Entry -Subtext "Could not find a background on any site" -Path $global:configLogging -Color Red -log Error
                                    }
                                }

                            }
                        }
                            }
                        if ($BackgroundfontAllCaps -eq 'true') {
                            $joinedTitle = $Titletext.ToUpper()
                        }
                        Else {
                            $joinedTitle = $Titletext
                        }
                        if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                            if ($TakeLocal) {
                                Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                    Copy-Item -LiteralPath $_.FullName -Destination $BackgroundImage | Out-Null
                                }
                                if ($SkipLocalBackgroundTextAdd -eq 'true') {
                                    $SkippingText = 'true'
                                }
                                Write-Entry -Subtext "Copy local asset to: $BackgroundImage" -Path $global:configLogging -Color Green -log Info
                            }
                            Else {
                                try {
                                    if (!$global:PlexartworkDownloaded) {
                                        $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $BackgroundImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                    }
                                }
                                catch {
                                    if ($_.Exception.Response) {
                                        $statusCode = $_.Exception.Response.StatusCode.value__
                                    }
                                    else {
                                        $statusCode = $_.Exception.Message
                                    }
                                    Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                    $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show background for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                }
                                Write-Entry -Subtext "Poster url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                if ($global:posterurl -like 'https://image.tmdb.org*') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading background with Text from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless background from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($global:posterurl -like 'https://assets.fanart.tv*') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading background with Text from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:FANARTAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless background from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:FANARTAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading background with Text from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless background from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                    if ($global:PosterWithText) {
                                        Write-Entry -Subtext "Downloading background with Text from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                    }
                                    Else {
                                        Write-Entry -Subtext "Downloading Textless background from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                    }
                                    if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                        $global:IsFallback = $true
                                    }
                                }
                                elseif ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                    Write-Entry -Subtext "Downloading Background from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                        $global:IsFallback = $true
                                    }
                                }
                                Else {
                                    Write-Entry -Subtext "Downloading background from 'IMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    $global:IsFallback = $true
                                }
                            }
                            $global:IsTruncated = $null
                            if ($global:ForceTextAssetRestoration -ne $null) {
                                if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                    $global:PosterPreferTextless = $global:OriginalPreferTextless
                                    $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                        $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                        $global:OriginalPreferredLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                    $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                    $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                        $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                        $global:OriginalPreferredBackgroundLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                    $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                    $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                        $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                        $global:OriginalPreferredSeasonLanguageOrder = $null
                                    }
                                }
                                $global:ForceTextAssetRestoration = $null
                            }
                            if ($global:ImageProcessing -eq 'true') {
                                Write-Entry -Subtext "Processing background for: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                $CommentArguments = "`"$backgroundImage`" -set `"comment`" `"created with posterizarr`" `"$backgroundImage`""
                                $CommentlogEntry = "`"$magick`" $CommentArguments"
                                $CommentlogEntry | Write-MagickLog
                                InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                if ($global:ImageMagickError -ne 'true') {
                                    if ($UseBackgroundResolutionOverlays -eq 'true') {
                                        switch -Regex ($entry.Resolution) {
                                            '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $backgroundoverlay = $4KDoViHDR10Background; break }
                                            '(4K|2160).*(DoVi|Dolby)'                          { $backgroundoverlay = $4KDoViBackground; break }
                                            '(4K|2160).*HDR'                                   { $backgroundoverlay = $4KHDR10Background; break }
                                            '4K|2160'                                          { $backgroundoverlay = $4kBackground; break }
                                            '1080'                                             { $backgroundoverlay = $1080pBackground; break }
                                            Default                                            { $backgroundoverlay = $DefaultShowBackgroundoverlay }
                                        }
                                        Write-Entry -Subtext "  Matched Resolution [$($entry.Resolution)] -> Show Background overlay: [$([System.IO.Path]::GetFileName("$backgroundoverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                    }
                                    Else {
                                        $backgroundoverlay = $DefaultShowBackgroundoverlay
                                    }
                                    $settings = Get-OverlayAndBorderSettings -AddBorder $LocalAddBorder -AddOverlay $LocalAddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                                    $LocalAddBorder = $settings.Border
                                    $LocalAddOverlay = $settings.Overlay
                                    # Calculate the height to maintain the aspect ratio with a width of 1000 pixels
                                    if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                        $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$Backgroundoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$Backgroundborderwidthsecond`"  -bordercolor `"$Backgroundbordercolor`" -border `"$Backgroundborderwidth`" `"$backgroundImage`""
                                        Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                    }
                                    elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                        $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" -shave `"$Backgroundborderwidthsecond`"  -bordercolor `"$Backgroundbordercolor`" -border `"$Backgroundborderwidth`" `"$backgroundImage`""
                                        Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                                    }
                                    elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                        $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$Backgroundoverlay`" -gravity south -quality $global:outputQuality -composite `"$backgroundImage`""
                                        Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                    }
                                    else {
                                        $Arguments = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$backgroundImage`""
                                        Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                                    }
                                    $logEntry = "`"$magick`" $Arguments"
                                    $logEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                    if ($SkippingText -ne 'true') {
                                        $SkippingText = Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText
                                    }
                                    if ($SkippingText -eq 'true') {
                                        Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                    }
                                    # ONLY proceed with Logo or Text application if SkippingText is NOT true
                                    if ($SkippingText -ne 'true') {
                                        if ($UseBGLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                            $ApplyTextInsteadOfLogo = $null
                                            $global:LogoUrl = $null
                                            $global:LogoLanguage = $null
                                            $allProviders = @('TMDB', 'FANART', 'TVDB')
                                            $searchOrder = $global:ProviderOrder

                                            foreach ($provider in $searchOrder) {
                                                if (-not [string]::IsNullOrEmpty($global:LogoUrl)) { break }
                                                switch ($provider) {
                                                    'TMDB' { if ($entry.tmdbid) { $global:LogoUrl = GetTMDBLogo -Type tv } }
                                                    'FANART' { $global:LogoUrl = GetFanartLogo -Type tv }
                                                    'TVDB' { if ($entry.tvdbid) { $global:LogoUrl = GetTVDBLogo -Type series } }
                                                }
                                            }
                                            if (-not [string]::IsNullOrEmpty($global:LogoUrl)) {
                                                $global:IsFallback = $false
                                                switch ($global:EffectivePrimaryProvider) {
                                                    'TMDB' {
                                                        if (-not ($global:LogoUrl.StartsWith("https://image.tmdb.org"))) {
                                                            $global:IsFallback = $true
                                                        }
                                                    }
                                                    'TVDB' {
                                                        if (-not ($global:LogoUrl.StartsWith("https://artworks.thetvdb.com"))) {
                                                            $global:IsFallback = $true
                                                        }
                                                    }
                                                    'FANART' {
                                                        if (-not ($global:LogoUrl.StartsWith("https://assets.fanart.tv"))) {
                                                            $global:IsFallback = $true
                                                        }
                                                    }
                                                }
                                                if ($global:IsFallback) {
                                                    Write-Entry -Subtext "Logo Source: Fallback (URL did not match $global:EffectivePrimaryProvider)" -Path $global:configLogging -Color Yellow -log Debug
                                                }
                                            }
                                            if ([string]::IsNullOrEmpty($global:LogoUrl)) {
                                                Write-Entry -Subtext "Could not find a logo on any provider (Tried: $($searchOrder -join ', '))" -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            if (!$global:LogoUrl -and $TextFallback -eq 'true') {
                                                $ApplyTextInsteadOfLogo = 'true'
                                                Write-Entry -Subtext "Falling back to text as no logo was found." -Path $global:configLogging -Color Yellow -log Warning
                                                $global:IsFallback = $true
                                            }
                                            ElseIf ($global:LogoUrl) {
                                                $urlExtension = [System.IO.Path]::GetExtension($global:LogoUrl).Split('?')[0]
                                                if ([string]::IsNullOrWhiteSpace($urlExtension)) { $urlExtension = ".png" }
                                                                                                                $LogoImage = Join-Path $TempPath ("$($entry.RootFoldername)_logo" + $urlExtension); Write-Entry -Message "Logo Used: $global:LogoUrl" -Path $global:configLogging -Color Cyan -log Debug
                                                try {
                                                    $response = Invoke-WebRequest -Uri $global:LogoUrl -OutFile $LogoImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                }
                                                catch {
                                                    if ($_.Exception.Response) {
                                                        $statusCode = $_.Exception.Response.StatusCode.value__
                                                    }
                                                    else {
                                                        $statusCode = $_.Exception.Message
                                                    }
                                                    Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                    $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show background for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                                }
                                                # Only apply color if enabled AND color is defined
                                                $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                                                $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                                                if ($urlExtension -match "(?i)\.svg") {
                                                    Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                                                    $Arguments = "`"$backgroundImage`" -colorspace sRGB ( -background none -density 300 `"$LogoImage`" $colorEffect -resize `"$Backgroundboxsize`" `) -gravity `"$Backgroundtextgravity`" -geometry +0+`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                }
                                                else {
                                                    $Arguments = "`"$backgroundImage`" -colorspace sRGB ( -background none `"$LogoImage`" $colorEffect -resize `"$Backgroundboxsize`" `) -gravity `"$Backgroundtextgravity`" -geometry +0+`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                }
                                                Write-Entry -Subtext "Logo URL: $global:LogoUrl" -Path $global:configLogging -Color White -log Info
                                                Write-Entry -Subtext "Applying Logo..." -Path $global:configLogging -Color White -log Info
                                                $logEntry = "`"$magick`" $Arguments"
                                                $logEntry | Write-MagickLog
                                                InvokeMagickCommand -Command $magick -Arguments $Arguments

                                                Remove-Item -LiteralPath $LogoImage -Force -ErrorAction SilentlyContinue | out-null
                                            }
                                        }
                                        if ($ApplyTextInsteadOfLogo -eq 'true' -or $UseBGLogo -eq 'false') {
                                            if ($AddBackgroundText -eq 'true' -and $SkippingText -eq 'false') {
                                                if ($global:direction -eq "RTL") {
                                                    $backgroundfontImagemagick = $RTLfontImagemagick
                                                }
                                                $joinedTitle = $joinedTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''

                                                # Loop through each symbol and replace it with a newline
                                                if ($NewLineOnSpecificSymbols -eq 'true') {
                                                    foreach ($symbol in $NewLineSymbols) {
                                                        # Replace the symbol with a newline
                                                        $replacementString = "`n"

                                                        # Check if the symbol should be kept
                                                        $keepThisSymbol = $false
                                                        if ($null -ne $SymbolsToKeepOnNewLine) {
                                                            # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                            foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                if ($symbol -like "*$k*") {
                                                                    $keepThisSymbol = $true
                                                                    break # Match found, no need to keep checking
                                                                }
                                                            }
                                                        }

                                                        # If it's a "keep" symbol, change the replacement string
                                                        if ($keepThisSymbol) {
                                                            # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                            $replacementString = $symbol + "`n"
                                                        }
                                                        $joinedTitle = $joinedTitle -replace [regex]::Escape($symbol), $replacementString
                                                    }
                                                }
                                                if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                    $properties = $NewLineWords.PSObject.Properties.Name

                                                    # Check if properties exist and the list is not empty
                                                    if ($null -ne $properties -and $properties.Count -gt 0) {
                                                        foreach ($wordKey in $properties) {
                                                            $replacementValue = $NewLineWords.$wordKey

                                                            # Using [regex]::Escape handles any special characters in the word keys
                                                            $joinedTitle = $joinedTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                        }
                                                    }
                                                }
                                                $joinedTitlePointSize = $joinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $backgroundfontImagemagick -box_width $BackgroundMaxWidth  -box_height $BackgroundMaxHeight -min_pointsize $BackgroundminPointSize -max_pointsize $BackgroundmaxPointSize -lineSpacing $BackgroundlineSpacing -strokeWidth $(if ($AddBackgroundTextStroke -eq 'true') { $Backgroundstrokewidth } else { 0 })
                                                if ($global:IsTruncated -ne $true) {
                                                    Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                    $cleanTitle = $joinedTitle -replace 'Â³', '' -replace 'Â²', ''
                                                    $supChar = if ($joinedTitle -match 'Â³') { "3" } elseif ($joinedTitle -match 'Â²') { "2" } else { "" }

                                                    $superSize = [int]($optimalFontSize * 0.55)
                                                    $yNudge = [int]($optimalFontSize * 0.3)
                                                    $gap = 20

                                                    if ($supChar -ne "" -and $AddBackgroundTextStroke -eq 'true') {
                                                        # SUPERSCRIPT + STROKE MODE
                                                        $Arguments = "`"$backgroundImage`" ( -background none " +
                                                        "( ( -font `"$backgroundfontImagemagick`" -pointsize $optimalFontSize -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" label:`"$cleanTitle`" ) " +
                                                        "( -font `"$backgroundfontImagemagick`" -pointsize $superSize -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                        "( ( -font `"$backgroundfontImagemagick`" -pointsize $optimalFontSize -fill `"$Backgroundfontcolor`" -stroke none label:`"$cleanTitle`" ) " +
                                                        "( -font `"$backgroundfontImagemagick`" -pointsize $superSize -fill `"$Backgroundfontcolor`" -stroke none label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                        "-gravity center -composite ) -gravity south -geometry +0`"$Backgroundtext_offset`" -composite `"$backgroundImage`""
                                                    }
                                                    elseif ($supChar -ne "") {
                                                        # SUPERSCRIPT ONLY MODE (No Stroke)
                                                        $Arguments = "`"$backgroundImage`" ( -background none " +
                                                        "( -font `"$backgroundfontImagemagick`" -pointsize $optimalFontSize -fill `"$Backgroundfontcolor`" label:`"$cleanTitle`" ) " +
                                                        "( -font `"$backgroundfontImagemagick`" -pointsize $superSize -fill `"$Backgroundfontcolor`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap " +
                                                        ") -gravity south -geometry +0`"$Backgroundtext_offset`" -composite `"$backgroundImage`""
                                                    }
                                                    else {
                                                        # STANDARD MODE (Normal caption logic)
                                                        if ($AddBackgroundTextStroke -eq 'true') {
                                                            $Arguments = "`"$backgroundImage`" -gravity center -background None -layers Flatten `( -size `"$Backgroundboxsize`" -background none `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" `) `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundfontcolor`" -stroke none -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Backgroundboxsize`" `) -gravity south -geometry +0`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                        }
                                                        Else {
                                                            $Arguments = "`"$backgroundImage`" -gravity center -background None -layers Flatten ( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundfontcolor`" -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$Backgroundboxsize`" ) -gravity south -geometry +0`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$backgroundImage`""
                                                        }
                                                    }

                                                    Write-Entry -Subtext "Applying Background text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                                                    $logEntry = "`"$magick`" $Arguments"
                                                    $logEntry | Write-MagickLog
                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            Else {
                                $Resizeargument = "`"$backgroundImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$backgroundImage`""
                                Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                $logEntry = "`"$magick`" $Resizeargument"
                                $logEntry | Write-MagickLog
                                InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                            }
                            if ($global:ImageMagickError -ne 'true') {
                                # Move file back to original naming with Brackets.
                                if (Get-ChildItem -LiteralPath $backgroundImage -ErrorAction SilentlyContinue) {
                                    if ($global:IsTruncated -ne $true) {
                                        if ($UseOtherMediaServer -eq 'true' -and $entry.Id) {
                                            Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($entry.Id)" -Path $global:configLogging -Color Cyan -log Debug
                                            UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Backdrop" -imagePath $backgroundImage
                                        }
                                        if ($Upload2Plex -eq 'true') {
                                            try {
                                                Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                # Verify variables before uploading
                                                Write-Entry -Subtext "BackgroundImage: $backgroundImage" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/arts"
                                                Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                # Try uploading, capturing the response in detail
                                                $Upload = Invoke-WebRequest -Uri $uri `
                                                    -Method Post `
                                                    -Headers $extraPlexHeaders `
                                                    -InFile ([Management.Automation.WildcardPattern]::Escape($backgroundImage)) `
-ContentType 'image/jpeg' `
                                                    -SkipHttpErrorCheck `
                                                    -ErrorAction Stop

                                                if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                    Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                    Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                }
                                                else {
                                                    Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                    Write-Entry -Subtext "$Titletext | Background successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                }
                                            }
                                            catch {
                                                Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                $global:errorCount = Increment-GlobalStat 'errorCount'
                                                Write-Entry -Subtext "[ERROR-HERE] Show background for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                            }
                                        }
                                        try {
                                            $BackgroundTargetDir = Split-Path -Path $backgroundImageoriginal -Parent
                                            if ($BackgroundTargetDir -and -not (Test-Path -LiteralPath $BackgroundTargetDir)) {
                                                New-Item -ItemType Directory -Path $BackgroundTargetDir -Force | Out-Null
                                            }
                                            # Attempt to move the item
                                            Move-Item -LiteralPath $backgroundImage -Destination $backgroundImageoriginal -Force -ErrorAction Stop

                                            # Log success if move was successful
                                            Write-Entry -Subtext "Added: $backgroundImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                        }
                                        catch {
                                            # Log the error if the move operation fails
                                            Write-Entry -Subtext "Failed to move $backgroundImage to $backgroundImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                            Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show background for '$($entry.title)' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                        }
                                        $global:BackgroundCount = Increment-GlobalStat 'BackgroundCount'
                                        Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                        $global:posterCount = Increment-GlobalStat 'posterCount'
                                    }
                                    Else {
                                        Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                    $showbackgroundtemp = New-Object psobject
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Show Background'
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $backgroundImage } Else { $global:posterurl })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                    $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                        'TMDB' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        'FANART' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        'TVDB' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        'MEDIUX' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                        Default { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                    }
                                    # Export the array to a CSV file
                                    $showbackgroundtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                    if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $showbackgroundtemp.Type -title $showbackgroundtemp.Title -Lib $showbackgroundtemp.LibraryName -DLSource $showbackgroundtemp.'Download Source' -lang $showbackgroundtemp.Language -favurl $showbackgroundtemp.'Fav Provider Link' -fallback $showbackgroundtemp.Fallback -Truncated $showbackgroundtemp.TextTruncated -ImagePath $(if ($backgroundImageoriginal -and (Test-Path -LiteralPath $backgroundImageoriginal -PathType Leaf)) { $backgroundImageoriginal } else { $backgroundImage }) }
                                }
                            }
                        }
                        Elseif ($LocalAssetMissing -eq 'true') {
                            Write-Entry -Subtext "Skipping [$Titletext] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                        }
                        Else {
                            Write-Entry -Subtext "Missing show background URL for: $($entry.title)" -Path $global:configLogging  -Color Red -log Error
                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show background for '$($entry.title)' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                            $showbackgroundtemp = New-Object psobject
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $Titletext
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Show Background'
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                            $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                            switch -Wildcard ($global:EffectivePrimaryProvider) {
                                'TMDB' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                'FANART' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                'TVDB' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                'MEDIUX' { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'ShowBackground' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid) }
                                Default { $showbackgroundtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                            }

                            # Export the array to a CSV file
                            $showbackgroundtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                            if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $showbackgroundtemp.Type -title $showbackgroundtemp.Title -Lib $showbackgroundtemp.LibraryName -DLSource $showbackgroundtemp.'Download Source' -lang $showbackgroundtemp.Language -favurl $showbackgroundtemp.'Fav Provider Link' -fallback $showbackgroundtemp.Fallback -Truncated $showbackgroundtemp.TextTruncated }
                        }
                    }
                    else {
                        if ($global:UploadExistingAssets -eq 'true') {
                            if ($entry.PlexBackgroundUrl -like "/library/*") {
                                $Arturl = $plexurl + $entry.PlexBackgroundUrl
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                try {
                                    GetPlexArtwork -Type " $Titletext | Backgound Artwork." -ArtUrl $Arturl -TempImage $backgroundImage
                                    if ($global:PlexartworkDownloaded -eq 'true') {
                                        Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                        # Verify variables before uploading
                                        Write-Entry -Subtext "BackgroundImage: $backgroundImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "RatingKey: $($entry.ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                        $uri = "$PlexUrl/library/metadata/$($entry.ratingkey)/arts"
                                        Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                        # Try uploading, capturing the response in detail
                                        $Upload = Invoke-WebRequest -Uri $uri `
                                            -Method Post `
                                            -Headers $extraPlexHeaders `
                                            -InFile ([Management.Automation.WildcardPattern]::Escape($backgroundImageoriginal)) `
-ContentType 'image/jpeg' `
                                            -SkipHttpErrorCheck `
                                            -ErrorAction Stop

                                        if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                            Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                            Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        else {
                                            Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                            Write-Entry -Subtext "$Titletext | Background successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                        }
                                        $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                    }
                                }
                                catch {
                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                    Write-Entry -Subtext "[ERROR-HERE] Show background for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                }
                            }
                            elseif ($entry.Id) {
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                UploadOtherMediaServerArtwork -itemId $entry.Id -imageType "Backdrop" -imagePath $backgroundImageoriginal
                            }
                            if (Test-Path $backgroundImage -ErrorAction SilentlyContinue) {
                                Remove-Item -LiteralPath $backgroundImage | Out-Null
                                Write-Entry -Message "Deleting Temp Image: $backgroundImage" -Path $global:configLogging -Color White -log Info
                            }
                        }
                        Else {
                            if ($show_skipped -eq 'true' ) {
                                Write-Entry -Subtext "Already exists: $backgroundImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                            }
                        }
                    }
                }
                if ($global:SquareArt -eq 'true') {
                    Invoke-SquareArtCreation -Entry $entry -MediaType 'Show'
                }
                if ($global:LogoAssets -eq 'true') {
                    Invoke-ExtraArtworkCreation -Entry $entry -MediaType 'Show' -Kind 'Logo'
                }
                if ($global:ThumbAssets -eq 'true') {
                    Invoke-ExtraArtworkCreation -Entry $entry -MediaType 'Show' -Kind 'Thumb'
                }
                # Now we can start the Season Part
                if ($global:SeasonPosters -eq 'true') {
                    $global:IsFallback = $null
                    $global:FallbackText = $null
                    $global:AssetTextLang = $null
                    $global:Fallback = $null
                    $global:TMDBAssetTextLang = $null
                    $global:FANARTAssetTextLang = $null
                    $global:TVDBAssetTextLang = $null
                    $global:MediuxAssetTextLang = $null
                    $global:TMDBAssetChangeUrl = $null
                    $global:FANARTAssetChangeUrl = $null
                    $global:TVDBAssetChangeUrl = $null
                    $global:MediuxAssetChangeUrl = $null
                    $global:PosterWithText = $null
                    $global:ImageMagickError = $null
                    $global:TextlessPoster = $null
                    $global:seasonNames = @(if (-not [string]::IsNullOrWhiteSpace([string]$entry.SeasonNames)) { [string]$entry.SeasonNames -split ';' })
                    $global:SeasonRatingKeys = @(if (-not [string]::IsNullOrWhiteSpace([string]$entry.SeasonRatingKeys)) { [string]$entry.SeasonRatingKeys -split ',' })
                    $global:seasonNumbers = @(if (-not [string]::IsNullOrWhiteSpace([string]$entry.seasonNumbers)) { [string]$entry.seasonNumbers -split ',' })
                    $global:PlexSeasonUrls = @(if (-not [string]::IsNullOrWhiteSpace([string]$entry.PlexSeasonUrls)) { [string]$entry.PlexSeasonUrls -split ',' })
                    $global:OtherMediaServerSeasonUrls = @(if (-not [string]::IsNullOrWhiteSpace([string]$entry.OtherMediaServerSeasonUrls)) { [string]$entry.OtherMediaServerSeasonUrls -split ',' })
                    if ($global:seasonNumbers.Count -eq 0) {
                        Write-Entry -Subtext "No seasons found for '$Titletext' - skipping Season Poster creation." -Path $global:configLogging -Color Cyan -log Debug
                    }
                    for ($i = 0; $i -lt $global:seasonNumbers.Count; $i++) {
                        $currentSeasonNumber = [string]$global:seasonNumbers[$i]
                        if ([string]::IsNullOrWhiteSpace($currentSeasonNumber)) {
                            Write-Entry -Subtext "Skipping empty season number at index $i for '$Titletext'." -Path $global:configLogging -Color Cyan -log Debug
                            continue
                        }
                        $currentSeasonNumber = $currentSeasonNumber.Trim()
                        $currentSeasonName = if ($i -lt $global:seasonNames.Count) { [string]$global:seasonNames[$i] } else { "" }
                        $SkippingText = 'false'
                        $Seasonpostersearchtext = $null
                        $global:seasontmp = $null
                        $global:TextlessPoster = $null
                        $global:tmdbsearched = $null
                        $global:PlexartworkDownloaded = $null
                        $global:posterurl = $null
                        $global:IsFallback = $null
                        $global:FallbackText = $null
                        $global:AssetTextLang = $null
                        $global:Fallback = $null
                        $global:TMDBAssetTextLang = $null
                        $global:FANARTAssetTextLang = $null
                        $global:TVDBAssetTextLang = $null
                        $global:MediuxAssetTextLang = $null
                        $global:TMDBAssetChangeUrl = $null
                        $global:FANARTAssetChangeUrl = $null
                        $global:TVDBAssetChangeUrl = $null
                        $global:MediuxAssetChangeUrl = $null
                        $global:PosterWithText = $null
                        $global:ImageMagickError = $null
                        $global:TMDBSeasonFallback = $null
                        $global:TVDBSeasonFallback = $null
                        $global:FANARTSeasonFallback = $null
                        $TakeLocal = $null
                        $LocalAssetMissing = $null
                        $LocalAddOverlay = $AddSeasonOverlay
                        $LocalAddBorder = $AddSeasonBorder
                        if ($SeasonfontAllCaps -eq 'true') {
                            if ($OverrideSeasonName -eq 'true') {
                                if ($currentSeasonNumber -eq '0') {
                                    $global:seasonTitle = $SpecialSeasonOverrideText.ToUpper()
                                }
                                Else {
                                    $global:seasonTitle = $SeasonOverrideText.ToUpper() + " " + $currentSeasonNumber
                                }
                            }
                            Else {
                                $global:seasonTitle = $currentSeasonName.ToUpper()
                            }
                        }
                        Else {
                            if ($OverrideSeasonName -eq 'true') {
                                if ($currentSeasonNumber -eq '0') {
                                    $global:seasonTitle = $SpecialSeasonOverrideText
                                }
                                Else {
                                    $global:seasonTitle = $SeasonOverrideText + " " + $currentSeasonNumber
                                }
                            }
                            Else {
                                $global:seasonTitle = $currentSeasonName
                            }
                        }
                        $global:SeasonNumber = $currentSeasonNumber
                        $global:SeasonRatingKey = if ($i -lt $global:SeasonRatingKeys.Count) { $global:SeasonRatingKeys[$i] } else { $null }
                        $global:PlexSeasonUrl = if ($i -lt $global:PlexSeasonUrls.Count) { $global:PlexSeasonUrls[$i] } else { $null }
                        $global:seasontmp = "Season" + $global:SeasonNumber.PadLeft(2, '0')
                        if ($LibraryFolders -eq 'true') {
                            $SeasonImageoriginal = "$EntryDir\$global:seasontmp.jpg"
                            $TestPath = $EntryDir
                            $ManualTestDir = $ManualEntryDir
                            $Testfile = "$global:seasontmp"
                            $TestfileTemplate = "SeasonTemplate"
                        }
                        Else {
                            if ($entry.extraFolder) {
                                $SeasonImageoriginal = "$AssetPath\$($entry.extraFolder)\$($entry.RootFoldername)_$global:seasontmp.jpg"
                            }
                            Else {
                                $SeasonImageoriginal = "$AssetPath\$($entry.RootFoldername)_$global:seasontmp.jpg"
                            }
                            $TestPath = $AssetPath
                            $ManualTestDir = $ManualPath
                            $Testfile = "$($entry.RootFoldername)_$global:seasontmp"
                            $TestfileTemplate = "$($entry.RootFoldername)_SeasonTemplate"
                        }

                        if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                            $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                            $SeasonImageoriginal = ($SeasonImageoriginal).Replace('\', '/').Replace('./', '/')
                            $Manualtestpath = ($ManualTestDir + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                            $Templatetestpath = ($ManualTestDir + "/" + $TestfileTemplate).Replace('\', '/').Replace('./', '/')
                        }
                        else {
                            $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                            $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestDir -ErrorAction SilentlyContinue
                            if ($fullTestPath) {
                                $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                            }
                            Else {
                                $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                            }
                            if ($fullManualTestPath) {
                                $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                                $Templatetestpath = ($fullManualTestPath.ProviderPath + "\" + $TestfileTemplate).Replace('/', '\')
                            }
                            Else {
                                $Manualtestpath = ($ManualTestDir + "\" + $Testfile).Replace('/', '\')
                                $Templatetestpath = ($ManualTestDir + "\" + $TestfileTemplate).Replace('/', '\')
                            }
                        }
                        $ManualTestPath = $Manualtestpath

                        Write-Entry -Message "Test Path is: $TestPath" -Path $global:configLogging -Color Cyan -log Debug
                        Write-Entry -Message "Test File is: $Testfile" -Path $global:configLogging -Color Cyan -log Debug
                        Write-Entry -Message "Resolved Full Test Path is: $fullTestPath" -Path $global:configLogging -Color Cyan -log Debug
                        Write-Entry -Message "Resolved hash Test Path is: $hashtestpath" -Path $global:configLogging -Color Cyan -log Debug
                        Write-Entry -Message "Manual Test Path is: $ManualTestDir" -Path $global:configLogging -Color Cyan -log Debug
                        Write-Entry -Message "Resolved Manual Test Path is: $Manualtestpath" -Path $global:configLogging -Color Cyan -log Debug
                        Write-Entry -Message "Resolved Manual Full Test Path is: $fullManualTestPath" -Path $global:configLogging -Color Cyan -log Debug

                        $SeasonImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($entry.ratingKey)_$($entry.RootFoldername)_$global:seasontmp.jpg"
                        $SeasonImage = $SeasonImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')
                        $checkedItems.Add($hashtestpath)

                        $needsRegen = $false
                        if ($global:AutoCreateSeasonTemplate -eq 'true' -and $global:AutoUpdateExistingSeasonPosters -eq 'true') {
                            # If the template was freshly created/updated in this same run, always regenerate
                            # the season posters. Relying solely on timestamp comparison is unreliable because
                            # the OS filesystem metadata cache may not reflect the just-written file immediately,
                            # especially under parallel jobs.
                            if ($SeasonTemplateJustCreated -eq $true) {
                                $needsRegen = $true
                                Write-Entry -Message "Season Template was created in this run. Triggering regeneration for all seasons of this show." -Path $global:configLogging -Color Cyan -log Info
                            }
                            else {
                                foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                                    $checkTemplate = "$Templatetestpath$ext"
                                    if (Test-Path -LiteralPath $checkTemplate) {
                                        if (Test-Path -LiteralPath $SeasonImageoriginal) {
                                            try {
                                                $templateTime = (Get-Item -LiteralPath $checkTemplate).LastWriteTime
                                                $seasonTime = (Get-Item -LiteralPath $SeasonImageoriginal).LastWriteTime
                                                if ($templateTime -gt $seasonTime) {
                                                    $needsRegen = $true
                                                    Write-Entry -Message "Season Template is newer than existing Season Poster ($($checkTemplate) > $($SeasonImageoriginal)). Triggering regeneration." -Path $global:configLogging -Color Cyan -log Info
                                                    break
                                                }
                                            }
                                            catch {}
                                        }
                                    }
                                }
                            }
                        }

                        if ($needsRegen -or (($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath"))) {
                            $Arturl = $null
                            if ($global:PlexSeasonUrl -like "/library/*") {
                                $Arturl = $plexurl + $global:PlexSeasonUrl
                            }
                            elseif ($global:OtherMediaServerSeasonUrls.Count -gt $i -and $global:OtherMediaServerSeasonUrls[$i]) {
                                $Arturl = $global:OtherMediaServerSeasonUrls[$i]
                            }
                            foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                                $manualFile = "$Manualtestpath$ext"
                                $templateFile = "$Templatetestpath$ext"
                                $filePath = $null

                                if (Test-Path -LiteralPath $manualFile) {
                                    $filePath = $manualFile
                                }
                                elseif (Test-Path -LiteralPath $templateFile) {
                                    $filePath = $templateFile
                                }

                                if ($filePath) {
                                    Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                    $posterext = $ext
                                    break
                                }
                            }
                            $UsingTemplate = $false
                            if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                                Write-Entry -Message "Found Manual Season Poster for: $Titletext" -Path $global:configLogging -Color White -log Info
                                $ManualTestPath = $Manualtestpath
                                $TakeLocal = $true
                            }
                            elseif ((Test-Path -LiteralPath "$($Templatetestpath)$posterext") -and $Templatetestpath -ne '\') {
                                Write-Entry -Message "Found Template Poster..." -Path $global:configLogging -Color White -log Info
                                $ManualTestPath = $Templatetestpath
                                $TakeLocal = $true
                                $UsingTemplate = $true
                            }
                            Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineSeasonFetch -eq 'true') {
                                $LocalAssetMissing = 'true'
                            }
                            Else {
                                if (!$Seasonpostersearchtext) {
                                    # [Posterizarr TextlessFallback] Pre-check logo availability to revert to text poster if needed.
                                    $tempLogoAvailable = $false
                                    if ($TextlessPosterBypass -eq 'true' -and $UseLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                        $tempLogoUrl = $null
                                        $searchOrder = $global:ProviderOrder
                                        foreach ($provider in $searchOrder) {
                                            if (-not [string]::IsNullOrEmpty($tempLogoUrl)) { break }
                                            switch ($provider) {
                                                'TMDB' { if ($entry.tmdbid) { $tempLogoUrl = GetTMDBLogo -Type tv } }
                                                'FANART' { $t = if('tv' -eq 'movie') {'movies'} else {'tv'}; $tempLogoUrl = GetFanartLogo -Type $t }
                                                'TVDB' { if ($entry.tvdbid) { $t = if('tv' -eq 'movie') {'movies'} else {'series'}; $tempLogoUrl = GetTVDBLogo -Type $t } }
                                            }
                                        }
                                        if ($tempLogoUrl) { $tempLogoAvailable = $true }

                                        if (-not $tempLogoAvailable) {
                                            Write-Entry -Message "TextlessFallback (textposter): No logo available. Forcing standard Text Asset." -Path $global:configLogging -Color Cyan -log Info
                                            $global:OriginalPreferTextless = $global:SeasonPosterPreferTextless
                                            $global:OriginalOnlyTextless = $global:SeasonPosterOnlyTextless
                                            $global:OriginalPreferredSeasonLanguageOrder = $global:PreferredSeasonLanguageOrder
                                            $tempOrder = @($global:PreferredSeasonLanguageOrder | Where-Object { $_ -ne 'xx' })
                                            if (-not $tempOrder) { $tempOrder = @('en') }
                                            $global:PreferredSeasonLanguageOrder = $tempOrder
                                            Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $tempOrder
                                            $global:SeasonPosterPreferTextless = $false
                                            $global:SeasonPosterOnlyTextless = $false
                                            $global:ForceTextAssetRestoration = '$global:SeasonPosterPreferTextless'
                                        }
                                    }
                                    Write-Entry -Message "Start Season Poster Search for: $Titletext | $global:seasonTitle" -Path $global:configLogging -Color White -log Info
                                    $global:IsFallback = $false
                                    $global:FallbackText = $null
                                if ($global:UseCustomProviderOrder) {
                                    $global:LoopFallbackPosterUrl = $null
                                    foreach ($provider in $global:ProviderOrder) {
                                        if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                                        switch -Wildcard ($provider) {
                                            'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBSeasonPoster } }
                                            'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBSeasonPoster } }
                                            'FANART' { $global:posterurl = GetFanartSeasonPoster }
                                            'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxSeasonPoster } }
                                            'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Season Poster' -ArtUrl $Arturl -TempImage $SeasonImage } }
                                        }

                                        if ($global:posterurl -and $global:SeasonPreferTextless -eq $true -and !$global:TextlessPoster) {
                                            if (!$global:LoopFallbackPosterUrl) { $global:LoopFallbackPosterUrl = $global:posterurl }
                                            $global:posterurl = $null
                                            $global:IsFallback = $true
                                        }

                                        if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                            Write-Entry -Subtext "Took image from custom provider loop: $provider" -Path $global:configLogging -Color Cyan -log Info
                                            if ($provider -ne $global:ProviderOrder[0]) {
                                                $global:IsFallback = $true
                                            }
                                        }
                                    }
                                    if (!$global:posterurl -and $global:LoopFallbackPosterUrl -and $global:SeasonOnlyTextless -ne $true) {
                                        $global:posterurl = $global:LoopFallbackPosterUrl
                                        Write-Entry -Subtext "Took fallback image with text from custom provider loop because no textless poster was found." -Path $global:configLogging -Color Cyan -log Info
                                    }
                                }
                                Else {
                                    $Seasonpostersearchtext = $true
                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBSeasonPoster }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning } }
                                    'FANART' { $global:posterurl = GetFanartSeasonPoster }
                                    'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBSeasonPoster }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning } }
                                    'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxSeasonPoster }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBSeasonPoster } }
                                    'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Season Poster' -ArtUrl $Arturl -TempImage $SeasonImage } }
                                    Default { $global:posterurl = GetFanartSeasonPoster }
                                }
                                # do a specific order
                                if ($global:SeasonPreferTextless -eq $true) {
                                    if (!$global:posterurl -or !$global:TextlessPoster) {
                                        if (!$entry.tmdbid -and $global:EffectivePrimaryProvider -ne 'TMDB') {
                                            Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        if (!$entry.tvdbid -and $global:EffectivePrimaryProvider -ne 'TVDB') {
                                            Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB' -and $entry.tmdbid) {
                                            $global:posterurl = GetTMDBSeasonPoster
                                            $global:IsFallback = $true
                                            Write-Entry -Subtext "Function GetTMDBSeasonPoster called..." -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        if (!$global:posterurl -or !$global:TextlessPoster) {
                                            if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                                $global:posterurl = GetFanartSeasonPoster
                                                Write-Entry -Subtext "Function GetFanartSeasonPoster called..." -Path $global:configLogging -Color Cyan -log Debug
                                                if ($global:posterurl) {
                                                    $global:IsFallback = $true
                                                }
                                                Write-Entry -Subtext "IsFallback: $global:IsFallback" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                        }
                                        if ((!$global:posterurl -or !$global:TextlessPoster) -and $entry.tvdbid) {
                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                $global:posterurl = GetTVDBSeasonPoster
                                                if ($global:posterurl) {
                                                    $global:IsFallback = $true
                                                }
                                                Write-Entry -Subtext "Function GetTVDBSeasonPoster called..." -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "IsFallback: $global:IsFallback" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                        }
                                    }
                                    if (!$global:posterurl) {
                                        Write-Entry -Subtext "Could not find a season poster on any site" -Path $global:configLogging -Color Red -log Error
                                    }
                                    if (!$global:TextlessPoster -and $ShowFallback -eq 'true') {
                                        # Lets just try to grab a show poster.
                                        Write-Entry -Subtext "Fallback to Show Poster..." -Path $global:configLogging -Color DarkMagenta -log Info
                                        switch -Wildcard ($global:EffectivePrimaryProvider) {
                                            'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowPoster }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowPoster -SeasonFallback } }
                                            'FANART' { $global:posterurl = GetFanartShowPoster -SeasonFallback }
                                            'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBShowPoster }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowPoster -SeasonFallback } }
                                            'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxShowPoster }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBShowPoster }; if (!$global:posterurl) { $global:posterurl = GetFanartShowPoster -SeasonFallback } }
                                            'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Show Poster' -ArtUrl $Arturl -TempImage $PosterImage } }
                                            Default { $global:posterurl = GetFanartShowPoster -SeasonFallback }
                                        }
                                        if ($global:posterurl) {
                                            Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                            $global:IsFallback = $true
                                            $global:FallbackText = 'True-Show'
                                        }
                                        Else {
                                            if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                                $global:posterurl = GetTMDBShowPoster
                                                if ($global:posterurl) {
                                                    Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                    $global:IsFallback = $true
                                                    $global:FallbackText = 'True-Show'
                                                }
                                            }
                                            if ($global:EffectivePrimaryProvider -ne 'TVDB' -and !$global:posterurl) {
                                                $global:posterurl = GetTVDBShowPoster
                                                if ($global:posterurl) {
                                                    Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                    $global:IsFallback = $true
                                                    $global:FallbackText = 'True-Show'
                                                }
                                            }
                                            if ($global:EffectivePrimaryProvider -ne 'FANART' -and !$global:posterurl) {
                                                $global:posterurl = GetFanartShowPoster -SeasonFallback
                                                if ($global:posterurl) {
                                                    Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                    $global:IsFallback = $true
                                                    $global:FallbackText = 'True-Show'
                                                }
                                            }
                                            if ($global:EffectivePrimaryProvider -ne 'PLEX' -and !$global:posterurl) {
                                                $plexFallbackUrl = if ($entry.PlexPosterUrl) { $entry.PlexPosterUrl } elseif ($ArtUrl) { $ArtUrl } else { $null }
                                                if ($plexFallbackUrl) {
                                                    GetPlexArtwork -Type ' a Show Poster' -ArtUrl $plexFallbackUrl -TempImage $SeasonImage
                                                    if ($global:posterurl) {
                                                        Write-Entry -Subtext "Using Plex Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                        $global:IsFallback = $true
                                                        $global:FallbackText = 'True-Show'
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                Else {
                                    if (!$global:posterurl) {
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB' -and $entry.tmdbid) {
                                            $global:posterurl = GetTMDBSeasonPoster
                                            if ($global:posterurl) {
                                                $global:IsFallback = $true
                                            }
                                            Write-Entry -Subtext "Function GetTMDBSeasonPoster called..." -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        if (!$global:posterurl) {
                                            if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                                $global:posterurl = GetFanartSeasonPoster
                                                Write-Entry -Subtext "Function GetFanartSeasonPoster called..." -Path $global:configLogging -Color Cyan -log Debug
                                                if ($global:posterurl) {
                                                    $global:IsFallback = $true
                                                }
                                                Write-Entry -Subtext "IsFallback: $global:IsFallback" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                        }
                                        if (!$global:posterurl -and $entry.tvdbid) {
                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                $global:posterurl = GetTVDBSeasonPoster
                                                if ($global:posterurl) {
                                                    $global:IsFallback = $true
                                                }
                                                Write-Entry -Subtext "Function GetTVDBSeasonPoster called..." -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "IsFallback: $global:IsFallback" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                        }
                                        if ($ArtUrl) {
                                            if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                                GetPlexArtwork -Type ' a Season Poster' -ArtUrl $Arturl -TempImage $SeasonImage
                                                if ($global:posterurl) {
                                                    $global:IsFallback = $true
                                                }
                                                Write-Entry -Subtext "Function GetPlexArtwork called..." -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "IsFallback: $global:IsFallback" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                        }
                                        Else {
                                            Write-Entry -Subtext "Plex Season Poster Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                    }
                                    if (!$global:posterurl) {
                                        Write-Entry -Subtext "Could not find a season poster on any site" -Path $global:configLogging -Color Red -log Error
                                    }
                                }
                                }
                                if (!$global:posterurl -and $ShowFallback -eq 'true') {
                                    # Lets just try to grab a show poster.
                                    Write-Entry -Subtext "Fallback to Show Poster..." -Path $global:configLogging -Color DarkMagenta -log Info
                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                        'TMDB' { if ($entry.tmdbid) { $global:posterurl = GetTMDBShowPoster }Else { Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowPoster -SeasonFallback } }
                                        'FANART' { $global:posterurl = GetFanartShowPoster -SeasonFallback }
                                        'TVDB' { if ($entry.tvdbid) { $global:posterurl = GetTVDBShowPoster }Else { Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning; $global:posterurl = GetFanartShowPoster -SeasonFallback } }
                                        'MEDIUX' { if ($entry.tmdbid) { $global:posterurl = GetMediuxShowPoster }; if (!$global:posterurl -and $entry.tmdbid) { $global:posterurl = GetTMDBShowPoster }; if (!$global:posterurl) { $global:posterurl = GetFanartShowPoster -SeasonFallback } }
                                        'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ' a Show Poster' -ArtUrl $Arturl -TempImage $PosterImage } }
                                        Default { $global:posterurl = GetFanartShowPoster -SeasonFallback }
                                    }
                                    if ($global:posterurl) {
                                        Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                        $global:IsFallback = $true
                                        $global:FallbackText = 'True-Show'
                                    }
                                    Else {
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                            $global:posterurl = GetTMDBShowPoster
                                            if ($global:posterurl) {
                                                Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                $global:IsFallback = $true
                                                $global:FallbackText = 'True-Show'
                                            }
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'TVDB' -and !$global:posterurl) {
                                            $global:posterurl = GetTVDBShowPoster
                                            if ($global:posterurl) {
                                                Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                $global:IsFallback = $true
                                                $global:FallbackText = 'True-Show'
                                            }
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'FANART' -and !$global:posterurl) {
                                            $global:posterurl = GetFanartShowPoster -SeasonFallback
                                            if ($global:posterurl) {
                                                Write-Entry -Subtext "Using the Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                $global:IsFallback = $true
                                                $global:FallbackText = 'True-Show'
                                            }
                                        }
                                        if ($global:EffectivePrimaryProvider -ne 'PLEX' -and !$global:posterurl) {
                                            $plexFallbackUrl = if ($entry.PlexPosterUrl) { $entry.PlexPosterUrl } elseif ($ArtUrl) { $ArtUrl } else { $null }
                                            if ($plexFallbackUrl) {
                                                GetPlexArtwork -Type ' a Show Poster' -ArtUrl $plexFallbackUrl -TempImage $SeasonImage
                                                if ($global:posterurl) {
                                                    Write-Entry -Subtext "Using Plex Show Poster as Season Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                    $global:IsFallback = $true
                                                    $global:FallbackText = 'True-Show'
                                                }
                                            }
                                        }
                                    }
                                }
                                if ($global:TMDBSeasonFallback -and $global:PosterWithText -and $global:EffectivePrimaryProvider -eq 'TMDB') {
                                    $global:posterurl = $global:TMDBSeasonFallback
                                    Write-Entry -Subtext "Taking Season Poster with text as fallback from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    $global:IsFallback = $true
                                }
                                if ($global:FANARTSeasonFallback -and $global:PosterWithText -and $global:EffectivePrimaryProvider -eq 'FANART') {
                                    $global:posterurl = $global:FANARTSeasonFallback
                                    Write-Entry -Subtext "Taking Season Poster with text as fallback from 'FANART'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    $global:IsFallback = $true
                                }
                                if ($global:TVDBSeasonFallback -and $global:PosterWithText -and $global:EffectivePrimaryProvider -eq 'TVDB') {
                                    $global:posterurl = $global:TVDBSeasonFallback
                                    Write-Entry -Subtext "Taking Season Poster with text as fallback from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                    $global:IsFallback = $true
                                }

                            }
                                }
                            if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                                $global:IsTruncated = $null
                                if ($global:ForceTextAssetRestoration -ne $null) {
                                    if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                        $global:PosterPreferTextless = $global:OriginalPreferTextless
                                        $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                            $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                            $global:OriginalPreferredLanguageOrder = $null
                                        }
                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                        $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                        $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                            $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                            $global:OriginalPreferredBackgroundLanguageOrder = $null
                                        }
                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                        $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                        $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                        if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                            $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                            Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                            $global:OriginalPreferredSeasonLanguageOrder = $null
                                        }
                                    }
                                    $global:ForceTextAssetRestoration = $null
                                }
                                if ($global:ImageProcessing -eq 'true') {
                                    if ($TakeLocal) {
                                        Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                            Copy-Item -LiteralPath $_.FullName -Destination $SeasonImage
                                        }
                                        if ($SkipLocalSeasonTextAdd -eq 'true' -and -not $UsingTemplate) {
                                            $SkippingText = 'true'
                                        }
                                        Write-Entry -Subtext "Copy local asset to: $SeasonImage" -Path $global:configLogging -Color Green -log Info
                                    }
                                    Else {
                                        try {
                                            if (!$global:PlexartworkDownloaded) {
                                                $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $SeasonImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                            }
                                        }
                                        catch {
                                            if ($_.Exception.Response) {
                                                $statusCode = $_.Exception.Response.StatusCode.value__
                                            }
                                            else {
                                                $statusCode = $_.Exception.Message
                                            }
                                            Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                        }
                                        Write-Entry -Subtext "Poster url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                        if ($global:posterurl -like 'https://image.tmdb.org*') {
                                            Write-Entry -Subtext "Downloading Poster from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($global:posterurl -like 'https://assets.fanart.tv*') {
                                            Write-Entry -Subtext "Downloading Poster from 'Fanart.tv'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:FANARTAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                            Write-Entry -Subtext "Downloading Poster from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                            Write-Entry -Subtext "Downloading Poster from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                            Write-Entry -Subtext "Downloading Poster from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Poster from 'IMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $PosterUnknownCount++
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if (Get-ChildItem -LiteralPath $SeasonImage -ErrorAction SilentlyContinue) {
                                        $CommentArguments = "`"$SeasonImage`" -set `"comment`" `"created with posterizarr`" `"$SeasonImage`""
                                        $CommentlogEntry = "`"$magick`" $CommentArguments"
                                        $CommentlogEntry | Write-MagickLog
                                        InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                        if ($global:ImageMagickError -ne 'true') {
                                            $settings = Get-OverlayAndBorderSettings -AddBorder $LocalAddBorder -AddOverlay $LocalAddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                                            $LocalAddBorder = $settings.Border
                                            $LocalAddOverlay = $settings.Overlay
                                            # Resize Image to 2000x3000 and apply Border and overlay
                                            if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                                $Arguments = "`"$SeasonImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Seasonoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$Seasonborderwidthsecond`"  -bordercolor `"$Seasonbordercolor`" -border `"$Seasonborderwidth`" `"$SeasonImage`""
                                                Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                            }
                                            elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                                $Arguments = "`"$SeasonImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" -shave `"$Seasonborderwidthsecond`"  -bordercolor `"$Seasonbordercolor`" -border `"$Seasonborderwidth`" `"$SeasonImage`""
                                                Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                                            }
                                            elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                                $Arguments = "`"$SeasonImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Seasonoverlay`" -gravity south -quality $global:outputQuality -composite `"$SeasonImage`""
                                                Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                            }
                                            else {
                                                $Arguments = "`"$SeasonImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$SeasonImage`""
                                                Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                                            }

                                            $logEntry = "`"$magick`" $Arguments"
                                            $logEntry | Write-MagickLog
                                            InvokeMagickCommand -Command $magick -Arguments $Arguments
                                            if ($SkippingText -ne 'true') {
                                                $SkippingText = Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText
                                            }
                                            if ($SkippingText -eq 'true') {
                                                Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                            }
                                            if ($AddSeasonText -eq 'true' -and $SkippingText -eq 'false') {
                                                $global:seasonTitle = $global:seasonTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                if ($ShowOnSeasonfontAllCaps -eq 'true') {
                                                    $global:ShowTitleOnSeason = $titletext.ToUpper() -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                }
                                                Else {
                                                    $global:ShowTitleOnSeason = $titletext -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                }
                                                # Loop through each symbol and replace it with a newline
                                                if ($NewLineOnSpecificSymbols -eq 'true') {
                                                    foreach ($symbol in $NewLineSymbols) {
                                                        # Replace the symbol with a newline
                                                        $replacementString = "`n"

                                                        # Check if the symbol should be kept
                                                        $keepThisSymbol = $false
                                                        if ($null -ne $SymbolsToKeepOnNewLine) {
                                                            # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                            foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                if ($symbol -like "*$k*") {
                                                                    $keepThisSymbol = $true
                                                                    break # Match found, no need to keep checking
                                                                }
                                                            }
                                                        }

                                                        # If it's a "keep" symbol, change the replacement string
                                                        if ($keepThisSymbol) {
                                                            # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                            $replacementString = $symbol + "`n"
                                                        }
                                                        $global:seasonTitle = $global:seasonTitle -replace [regex]::Escape($symbol), $replacementString
                                                        if ($AddShowTitletoSeason -eq 'true') {
                                                            $global:ShowTitleOnSeason = $global:ShowTitleOnSeason -replace [regex]::Escape($symbol), $replacementString
                                                        }
                                                    }
                                                }
                                                if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                    $properties = $NewLineWords.PSObject.Properties.Name

                                                    # Check if properties exist and the list is not empty
                                                    if ($null -ne $properties -and $properties.Count -gt 0) {
                                                        foreach ($wordKey in $properties) {
                                                            $replacementValue = $NewLineWords.$wordKey

                                                            # Using [regex]::Escape handles any special characters in the word keys
                                                            $global:seasonTitle = $global:seasonTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                            if ($AddShowTitletoSeason -eq 'true') {
                                                                $global:ShowTitleOnSeason = $global:ShowTitleOnSeason -replace [regex]::Escape($wordKey), $replacementValue
                                                            }
                                                        }
                                                    }
                                                }
                                                $joinedTitlePointSize = $global:seasonTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                $joinedShowTitlePointSize = $global:ShowTitleOnSeason -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                $hasSeasonTitle = -not [string]::IsNullOrWhiteSpace($global:seasonTitle)
                                                if (-not $hasSeasonTitle) {
                                                    Write-Entry -Subtext "Skipping season title text because the season title is empty." -Path $global:configLogging -Color Yellow -log Warning
                                                }
                                                if ($AddShowTitletoSeason -eq 'true') {
                                                    $optimalFontSize = if ($hasSeasonTitle) { Get-OptimalPointSize -text $joinedTitlePointSize -font $fontImagemagick -box_width $SeasonMaxWidth  -box_height $SeasonMaxHeight -min_pointsize $SeasonminPointSize -max_pointsize $SeasonmaxPointSize -lineSpacing $SeasonlineSpacing -strokeWidth $(if ($AddSeasonTextStroke -eq 'true') { $Seasonstrokewidth } else { 0 }) } else { $null }
                                                    $ShowoptimalFontSize = Get-OptimalPointSize -text $joinedShowTitlePointSize -font $fontImagemagick -box_width $ShowOnSeasonMaxWidth  -box_height $ShowOnSeasonMaxHeight -min_pointsize $ShowOnSeasonminPointSize -max_pointsize $ShowOnSeasonmaxPointSize -lineSpacing $ShowOnSeasonlineSpacing -strokeWidth $(if ($AddShowOnSeasonTextStroke -eq 'true') { $ShowOnSeasonstrokewidth } else { 0 })

                                                    if ($global:IsTruncated -ne $true) {
                                                        Write-Entry -Subtext ("Optimal Season font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                        Write-Entry -Subtext ("Optimal Show font size set to: '{0}' [{1}]" -f $showoptimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info

                                                        # Season Text Part
                                                        $cleanTitle = $global:seasonTitle -replace 'Â³', '' -replace 'Â²', ''
                                                        $supChar = if ($global:seasonTitle -match 'Â³') { "3" } elseif ($global:seasonTitle -match 'Â²') { "2" } else { "" }

                                                        $superSize = [int]($optimalFontSize * 0.55)
                                                        $yNudge = [int]($optimalFontSize * 0.3)
                                                        $gap = 20

                                                        if ($supChar -ne "" -and $AddSeasonTextStroke -eq 'true') {
                                                            $SeasonArguments = "`"$SeasonImage`" ( -background none " +
                                                            "( ( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$Seasonstrokecolor`" -stroke `"$Seasonstrokecolor`" -strokewidth `"$Seasonstrokewidth`" label:`"$cleanTitle`" ) " +
                                                            "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$Seasonstrokecolor`" -stroke `"$Seasonstrokecolor`" -strokewidth `"$Seasonstrokewidth`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                            "( ( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$Seasonfontcolor`" -stroke none label:`"$cleanTitle`" ) " +
                                                            "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$Seasonfontcolor`" -stroke none label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap ) " +
                                                            "-gravity center -composite ) -gravity south -geometry +0`"$Seasontext_offset`" -composite `"$SeasonImage`""
                                                        }
                                                        elseif ($supChar -ne "") {
                                                            $SeasonArguments = "`"$SeasonImage`" ( -background none " +
                                                            "( -font `"$fontImagemagick`" -pointsize $optimalFontSize -fill `"$Seasonfontcolor`" label:`"$cleanTitle`" ) " +
                                                            "( -font `"$fontImagemagick`" -pointsize $superSize -fill `"$Seasonfontcolor`" label:`"$supChar`" -repage +0-$yNudge ) +smush +$gap " +
                                                            ") -gravity south -geometry +0`"$Seasontext_offset`" -composite `"$SeasonImage`""
                                                        }
                                                        else {
                                                            if ($AddSeasonTextStroke -eq 'true') {
                                                                $SeasonArguments = "`"$SeasonImage`" -gravity center -background None -layers Flatten `( -size `"$Seasonboxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonstrokecolor`" -stroke `"$Seasonstrokecolor`" -strokewidth `"$Seasonstrokewidth`" -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$global:seasonTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonfontcolor`" -stroke none -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$global:seasonTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Seasonboxsize`" `) -gravity south -geometry +0`"$Seasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                            }
                                                            Else {
                                                                $SeasonArguments = "`"$SeasonImage`" -gravity center -background None -layers Flatten `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonfontcolor`" -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$global:seasonTitle`" -trim +repage -extent `"$Seasonboxsize`" `) -gravity south -geometry +0`"$Seasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                            }
                                                        }

                                                        if ($hasSeasonTitle) {
                                                            Write-Entry -Subtext "Applying seasonTitle text: `"$global:seasonTitle`"" -Path $global:configLogging -Color White -log Info
                                                            $logEntry = "`"$magick`" $SeasonArguments"
                                                            $logEntry | Write-MagickLog
                                                            InvokeMagickCommand -Command $magick -Arguments $SeasonArguments
                                                        }

                                                        # Show Part (Logo vs Text)
                                                        $ApplyTextInsteadOfLogo = $null

                                                        if ($UseLogo -eq 'true' -and ($global:UseClearlogo -eq 'true' -or $global:UseClearart -eq 'true')) {
                                                            $global:LogoUrl = $null
                                                            $global:LogoLanguage = $null
                                                            $allProviders = @('TMDB', 'FANART', 'TVDB')
                                                            $searchOrder = $global:ProviderOrder

                                                            foreach ($provider in $searchOrder) {
                                                                if (-not [string]::IsNullOrEmpty($global:LogoUrl)) { break }
                                                                switch ($provider) {
                                                                    'TMDB' { if ($entry.tmdbid) { $global:LogoUrl = GetTMDBLogo -Type tv } }
                                                                    'FANART' { $global:LogoUrl = GetFanartLogo -Type tv }
                                                                    'TVDB' { if ($entry.tvdbid) { $global:LogoUrl = GetTVDBLogo -Type series } }
                                                                }
                                                            }

                                                            if (-not [string]::IsNullOrEmpty($global:LogoUrl)) {
                                                                $global:IsFallback = $false
                                                                switch ($global:EffectivePrimaryProvider) {
                                                                    'TMDB' { if (-not ($global:LogoUrl.StartsWith("https://image.tmdb.org"))) { $global:IsFallback = $true } }
                                                                    'TVDB' { if (-not ($global:LogoUrl.StartsWith("https://artworks.thetvdb.com"))) { $global:IsFallback = $true } }
                                                                    'FANART' { if (-not ($global:LogoUrl.StartsWith("https://assets.fanart.tv"))) { $global:IsFallback = $true } }
                                                                }
                                                                if ($global:IsFallback) {
                                                                    Write-Entry -Subtext "Logo Source: Fallback (URL did not match $global:EffectivePrimaryProvider)" -Path $global:configLogging -Color Yellow -log Debug
                                                                }
                                                            }

                                                            if ([string]::IsNullOrEmpty($global:LogoUrl)) {
                                                                Write-Entry -Subtext "Could not find a logo on any provider (Tried: $($searchOrder -join ', '))" -Path $global:configLogging -Color Yellow -log Warning
                                                            }

                                                            if (!$global:LogoUrl -and $TextFallback -eq 'true') {
                                                                $ApplyTextInsteadOfLogo = 'true'
                                                                Write-Entry -Subtext "Falling back to text as no logo was found." -Path $global:configLogging -Color Yellow -log Warning
                                                                $global:IsFallback = $true
                                                            }
                                                            ElseIf ($global:LogoUrl) {
                                                                $urlExtension = [System.IO.Path]::GetExtension($global:LogoUrl).Split('?')[0]
                                                                if ([string]::IsNullOrWhiteSpace($urlExtension)) { $urlExtension = ".png" }
                                                                                                                                $LogoImage = Join-Path $TempPath ("$($entry.RootFoldername)_logo" + $urlExtension); Write-Entry -Message "Logo Used: $global:LogoUrl" -Path $global:configLogging -Color Cyan -log Debug

                                                                try {
                                                                    $response = Invoke-WebRequest -Uri $global:LogoUrl -OutFile $LogoImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                                }
                                                                catch {
                                                                    if ($_.Exception.Response) {
                                                                        $statusCode = $_.Exception.Response.StatusCode.value__
                                                                    }
                                                                    else {
                                                                        $statusCode = $_.Exception.Message
                                                                    }
                                                                    Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                                    $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                                }

                                                                $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                                                                $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo

                                                                if ($urlExtension -match "(?i)\.svg") {
                                                                    Write-Entry -Subtext "Detected SVG. Applying High-Res settings for Season Show Logo." -Path $global:configLogging -Color Cyan -log Info
                                                                    $ShowOnSeasonArguments = "`"$SeasonImage`" -colorspace sRGB ( -background none -density 300 `"$LogoImage`" $colorEffect -resize `"$ShowOnSeasonboxsize`" `) -gravity `"$ShowOnSeasontextgravity`" -geometry +0+`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                                }
                                                                else {
                                                                    $ShowOnSeasonArguments = "`"$SeasonImage`" -colorspace sRGB ( -background none `"$LogoImage`" $colorEffect -resize `"$ShowOnSeasonboxsize`" `) -gravity `"$ShowOnSeasontextgravity`" -geometry +0+`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                                }

                                                                Write-Entry -Subtext "Applying Show Logo to Season..." -Path $global:configLogging -Color White -log Info
                                                                $logEntry = "`"$magick`" $ShowOnSeasonArguments"
                                                                $logEntry | Write-MagickLog
                                                                InvokeMagickCommand -Command $magick -Arguments $ShowOnSeasonArguments

                                                                Remove-Item -LiteralPath $LogoImage -Force -ErrorAction SilentlyContinue | out-null
                                                            }
                                                        }

                                                        # Fallback Text Logic
                                                        if ($ApplyTextInsteadOfLogo -eq 'true' -or $UseLogo -eq 'false') {
                                                            if ($AddShowOnSeasonTextStroke -eq 'true') {
                                                                $ShowOnSeasonArguments = "`"$SeasonImage`" -gravity center -background None -layers Flatten `( -size `"$ShowOnSeasonboxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$ShowoptimalFontSize`" -fill `"$ShowOnSeasonstrokecolor`" -stroke `"$ShowOnSeasonstrokecolor`" -strokewidth `"$ShowOnSeasonstrokewidth`" -size `"$ShowOnSeasonboxsize`" -background none -interline-spacing `"$ShowOnSeasonlineSpacing`" -gravity `"$ShowOnSeasontextgravity`" caption:`"$global:ShowTitleOnSeason`" `) `( -font `"$fontImagemagick`" -pointsize `"$ShowoptimalFontSize`" -fill `"$ShowOnSeasonfontcolor`" -stroke none -size `"$ShowOnSeasonboxsize`" -background none -interline-spacing `"$ShowOnSeasonlineSpacing`" -gravity `"$ShowOnSeasontextgravity`" caption:`"$global:ShowTitleOnSeason`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$ShowOnSeasonboxsize`" `) -gravity south -geometry +0`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                            }
                                                            Else {
                                                                $ShowOnSeasonArguments = "`"$SeasonImage`" -gravity center -background None -layers Flatten `( -font `"$fontImagemagick`" -pointsize `"$ShowoptimalFontSize`" -fill `"$ShowOnSeasonfontcolor`" -size `"$ShowOnSeasonboxsize`" -background none -interline-spacing `"$ShowOnSeasonlineSpacing`" -gravity `"$ShowOnSeasontextgravity`" caption:`"$global:ShowTitleOnSeason`" -trim +repage -extent `"$ShowOnSeasonboxsize`" `) -gravity south -geometry +0`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                            }

                                                            Write-Entry -Subtext "Applying showTitle text: `"$global:ShowTitleOnSeason`"" -Path $global:configLogging -Color White -log Info
                                                            $logEntry = "`"$magick`" $ShowOnSeasonArguments"
                                                            $logEntry | Write-MagickLog
                                                            InvokeMagickCommand -Command $magick -Arguments $ShowOnSeasonArguments
                                                        }
                                                    }
                                                }
                                                ElseIf ($hasSeasonTitle) {
                                                    $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $fontImagemagick -box_width $SeasonMaxWidth  -box_height $SeasonMaxHeight -min_pointsize $SeasonminPointSize -max_pointsize $SeasonmaxPointSize -lineSpacing $SeasonlineSpacing -strokeWidth $(if ($AddSeasonTextStroke -eq 'true') { $Seasonstrokewidth } else { 0 })
                                                    if ($global:IsTruncated -ne $true) {
                                                        Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                        # Add Stroke
                                                        if ($AddSeasonTextStroke -eq 'true') {
                                                            $Arguments = "`"$SeasonImage`" -gravity center -background None -layers Flatten `( -size `"$Seasonboxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonstrokecolor`" -stroke `"$Seasonstrokecolor`" -strokewidth `"$Seasonstrokewidth`" -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$global:seasonTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonfontcolor`" -stroke none -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$global:seasonTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Seasonboxsize`" `) -gravity south -geometry +0`"$Seasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                        }
                                                        Else {
                                                            $Arguments = "`"$SeasonImage`" -gravity center -background None -layers Flatten `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonfontcolor`" -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$global:seasonTitle`" -trim +repage -extent `"$Seasonboxsize`" `) -gravity south -geometry +0`"$Seasontext_offset`" -quality $global:outputQuality -composite `"$SeasonImage`""
                                                        }

                                                        Write-Entry -Subtext "Applying seasonTitle text: `"$global:seasonTitle`"" -Path $global:configLogging -Color White -log Info
                                                        $logEntry = "`"$magick`" $Arguments"
                                                        $logEntry | Write-MagickLog
                                                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                                Else {
                                    if ($TakeLocal) {
                                        Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                            Copy-Item -LiteralPath $_.FullName -Destination $SeasonImage
                                        }
                                        if ($SkipLocalSeasonTextAdd -eq 'true' -and -not $UsingTemplate) {
                                            $SkippingText = 'true'
                                        }
                                        Write-Entry -Subtext "Copy local asset to: $SeasonImage" -Path $global:configLogging -Color Green -log Info
                                    }
                                    Else {
                                        try {
                                            if (!$global:PlexartworkDownloaded) {
                                                $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $SeasonImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                            }
                                        }
                                        catch {
                                            if ($_.Exception.Response) {
                                                $statusCode = $_.Exception.Response.StatusCode.value__
                                            }
                                            else {
                                                $statusCode = $_.Exception.Message
                                            }
                                            Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                        }
                                        Write-Entry -Subtext "Poster url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                        if ($global:posterurl -like 'https://image.tmdb.org*') {
                                            Write-Entry -Subtext "Downloading Poster from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($global:posterurl -like 'https://assets.fanart.tv*') {
                                            Write-Entry -Subtext "Downloading Poster from 'Fanart.tv'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:FANARTAssetTextLang
                                            $PosterUnknownCount++
                                            if ($global:EffectivePrimaryProvider -ne 'FANART') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                            Write-Entry -Subtext "Downloading Poster from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                            Write-Entry -Subtext "Downloading Poster from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        elseif ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                            Write-Entry -Subtext "Downloading Poster from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        Else {
                                            Write-Entry -Subtext "Downloading Poster from 'IMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $PosterUnknownCount++
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if (Get-ChildItem -LiteralPath $SeasonImage -ErrorAction SilentlyContinue) {
                                        # Resize Image to 2000x3000
                                        $Resizeargument = "`"$SeasonImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$SeasonImage`""
                                        Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                        $logEntry = "`"$magick`" $Resizeargument"
                                        $logEntry | Write-MagickLog
                                        InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                                    }
                                }
                                if ($global:ImageMagickError -ne 'true') {
                                    if (Get-ChildItem -LiteralPath $SeasonImage -ErrorAction SilentlyContinue) {
                                        # Move file back to original naming with Brackets.
                                        if ($global:IsTruncated -ne $true) {
                                            if ($UseOtherMediaServer -eq 'true' -and $global:SeasonRatingKey) {
                                                Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($global:SeasonRatingKey)" -Path $global:configLogging -Color Cyan -log Debug
                                                UploadOtherMediaServerArtwork -itemId $global:SeasonRatingKey -imageType "Primary" -imagePath $SeasonImage
                                            }
                                            if ($Upload2Plex -eq 'true') {
                                                try {
                                                    Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                    # Verify variables before uploading
                                                    Write-Entry -Subtext "SeasonImage: $SeasonImage" -Path $global:configLogging -Color Cyan -log Debug
                                                    Write-Entry -Subtext "RatingKey: $($global:SeasonRatingKey)" -Path $global:configLogging -Color Cyan -log Debug
                                                    Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                    $uri = "$PlexUrl/library/metadata/$($global:SeasonRatingKey)/posters"
                                                    Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                    # Try uploading, capturing the response in detail
                                                    $Upload = Invoke-WebRequest -Uri $uri `
                                                        -Method Post `
                                                        -Headers $extraPlexHeaders `
                                                        -InFile ([Management.Automation.WildcardPattern]::Escape($SeasonImage)) `
-ContentType 'image/jpeg' `
                                                        -SkipHttpErrorCheck `
                                                        -ErrorAction Stop

                                                    if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                        Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                        Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                    }
                                                    else {
                                                        Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                        Write-Entry -Subtext "$Titletext | Season Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                        $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                                    }
                                                }
                                                catch {
                                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                                    Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                }
                                            }
                                            try {
                                                $SeasonTargetDir = Split-Path -Path $SeasonImageoriginal -Parent
                                                if ($SeasonTargetDir -and -not (Test-Path -LiteralPath $SeasonTargetDir)) {
                                                    New-Item -ItemType Directory -Path $SeasonTargetDir -Force | Out-Null
                                                }
                                                # Attempt to move the item
                                                Move-Item -LiteralPath $SeasonImage -Destination $SeasonImageoriginal -Force -ErrorAction Stop

                                                # Log success if move was successful
                                                Write-Entry -Subtext "Added: $SeasonImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                            }
                                            catch {
                                                # Log the error if the move operation fails
                                                Write-Entry -Subtext "Failed to move $SeasonImage to $SeasonImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                                Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                            }
                                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                            $global:SeasonCount = Increment-GlobalStat 'SeasonCount'
                                            $global:posterCount = Increment-GlobalStat 'posterCount'
                                        }
                                        Else {
                                            Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        $seasontemp = New-Object psobject
                                        $loggedSeasonTitle = if (-not [string]::IsNullOrWhiteSpace($global:seasonTitle)) { $global:seasonTitle } else { "Season " + $global:SeasonNumber }
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($Titletext + " | " + $loggedSeasonTitle)
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Season'
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback) { 'true' } else { 'false' })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $SeasonImage } Else { $global:posterurl })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                        $seasontemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                        switch -Wildcard ($global:EffectivePrimaryProvider) {
                                            'TMDB' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                            'FANART' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                            'TVDB' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                            'MEDIUX' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                            Default { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                        }
                                        # Export the array to a CSV file
                                        $seasontemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                        if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $seasontemp.Type -title $seasontemp.Title -Lib $seasontemp.LibraryName -DLSource $seasontemp.'Download Source' -lang $seasontemp.Language -favurl $seasontemp.'Fav Provider Link' -fallback $seasontemp.Fallback -Truncated $seasontemp.TextTruncated -ImagePath $(if ($SeasonImageoriginal -and (Test-Path -LiteralPath $SeasonImageoriginal -PathType Leaf)) { $SeasonImageoriginal } else { $SeasonImage }) }
                                    }
                                }
                            }
                            Elseif ($LocalAssetMissing -eq 'true') {
                                Write-Entry -Subtext "Skipping [$Titletext] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                            }
                            Else {
                                Write-Entry -Subtext "Missing season $global:SeasonNumber poster URL for: $($entry.title)" -Path $global:configLogging  -Color Red -log Error
                                Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                $seasontemp = New-Object psobject
                                $loggedSeasonTitle = if (-not [string]::IsNullOrWhiteSpace($global:seasonTitle)) { $global:seasonTitle } else { "Season " + $global:SeasonNumber }
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($Titletext + " | " + $loggedSeasonTitle)
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Season'
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($entry.RootFoldername)
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($entry.'Library Name')
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($entry.tmdbid) { $entry.tmdbid } Else { "false" })
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($entry.tvdbid) { $entry.tvdbid } Else { "false" })
                                $seasontemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($entry.imdbid) { $entry.imdbid } Else { "false" })
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                    'FANART' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                    'TVDB' { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Season' -TmdbId $entry.tmdbid -TvdbId $entry.tvdbid -SeasonNumber $global:SeasonNumber) }
                                    Default { $seasontemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                }

                                # Export the array to a CSV file
                                $seasontemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $seasontemp.Type -title $seasontemp.Title -Lib $seasontemp.LibraryName -DLSource $seasontemp.'Download Source' -lang $seasontemp.Language -favurl $seasontemp.'Fav Provider Link' -fallback $seasontemp.Fallback -Truncated $seasontemp.TextTruncated }
                            }
                        }
                        else {
                            if ($global:UploadExistingAssets -eq 'true') {
                                if ($global:PlexSeasonUrl -like "/library/*") {
                                    $Arturl = $plexurl + $global:PlexSeasonUrl
                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                    try {
                                        GetPlexArtwork -Type " $Titletext | $global:seasontmp Artwork."  -ArtUrl $Arturl -TempImage $SeasonImage
                                        if ($global:PlexartworkDownloaded -eq 'true') {
                                            Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                            # Verify variables before uploading
                                            Write-Entry -Subtext "SeasonImage: $SeasonImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                            Write-Entry -Subtext "RatingKey: $($global:SeasonRatingKey)" -Path $global:configLogging -Color Cyan -log Debug
                                            Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                            $uri = "$PlexUrl/library/metadata/$($global:SeasonRatingKey)/posters"
                                            Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                            # Try uploading, capturing the response in detail
                                            $Upload = Invoke-WebRequest -Uri $uri `
                                                -Method Post `
                                                -Headers $extraPlexHeaders `
                                                -InFile ([Management.Automation.WildcardPattern]::Escape($SeasonImageoriginal)) `
-ContentType 'image/jpeg' `
                                                -SkipHttpErrorCheck `
                                                -ErrorAction Stop

                                            if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                            else {
                                                Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                Write-Entry -Subtext "$Titletext | Season Poster successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                            }
                                            $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                        }
                                    }
                                    catch {
                                        Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                        $global:errorCount = Increment-GlobalStat 'errorCount'
                                        Write-Entry -Subtext "[ERROR-HERE] Season $global:SeasonNumber poster for '$($entry.title)' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                    }
                                }
                                elseif ($UseOtherMediaServer -eq 'true' -and $global:SeasonRatingKey) {
                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                    Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                    UploadOtherMediaServerArtwork -itemId $global:SeasonRatingKey -imageType "Primary" -imagePath $SeasonImageoriginal
                                }
                                if (Test-Path $SeasonImage -ErrorAction SilentlyContinue) {
                                    Remove-Item -LiteralPath $SeasonImage | Out-Null
                                    Write-Entry -Message "Deleting Temp Image: $SeasonImage" -Path $global:configLogging -Color White -log Info
                                }
                            }
                            Else {
                                if ($show_skipped -eq 'true' ) {
                                    Write-Entry -Subtext "Already exists: $SeasonImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                                }
                            }
                        }
                    }
                }
            }
        }
        Else {
            Write-Entry -Message "Rootfolder value: $($entry.RootFoldername)" -Path $global:configLogging -Color Cyan -log Debug
            Write-Entry -Message "Path value: $($entry.Path)" -Path $global:configLogging -Color Cyan -log Debug
            Write-Entry -Message "Missing RootFolder for: $($entry.title) - you have to manually create the poster for it..." -Path $global:configLogging -Color Red -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Show for '$($entry.title)' - missing root folder. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

        }

}
function Invoke-TitleCardCreation {
    param (
        $episode
    )
        if ($null -eq $episode) { return }
        Set-LibraryLanguageOverride -LibraryName $episode.'Library Name' -MediaType 'Show'

    try {
        $SkippingText = 'false'
        $global:AssetTextLang = $null
        $global:TMDBAssetTextLang = $null
        $global:FANARTAssetTextLang = $null
        $global:TVDBAssetTextLang = $null
        $global:MediuxAssetTextLang = $null
        $global:TMDBAssetChangeUrl = $null
        $global:FANARTAssetChangeUrl = $null
        $global:TVDBAssetChangeUrl = $null
        $global:MediuxAssetChangeUrl = $null
        $global:PosterWithText = $null
        $global:TempImagecopied = $false
        $EpisodeTempImage = $null
        $global:ImageMagickError = $null
        $global:season_number = $null
        $Episodepostersearchtext = $null
        $global:show_name = $null
        $global:episodenumber = $null
        $global:episode_numbers = $null
        $global:titles = $null
        $global:posterurl = $null
        $global:FileNaming = $null
        $EpisodeImageoriginal = $null
        $EpisodeImage = $null
        $global:Fallback = $null
        $global:IsFallback = $null
        $global:FallbackText = $null
        $global:TextlessPoster = $null
        $global:EPResolutions = $null
        $global:show_name = $episode."Show Name"
        $global:season_number = $episode."Season Number"
        $global:tmdbid = $episode.tmdbid
        $global:tvdbid = $episode.tvdbid
        if ([string]::IsNullOrWhiteSpace([string]$episode.RootFoldername)) {
            if (-not [string]::IsNullOrWhiteSpace([string]$global:show_name)) {
                $episode | Add-Member -MemberType NoteProperty -Name "RootFoldername" -Value ([string]$global:show_name) -Force
            }
            elseif (-not [string]::IsNullOrWhiteSpace([string]$episode.ShowID)) {
                $episode | Add-Member -MemberType NoteProperty -Name "RootFoldername" -Value ("show_" + [string]$episode.ShowID) -Force
            }
            else {
                $episode | Add-Member -MemberType NoteProperty -Name "RootFoldername" -Value "unknown_show" -Force
            }
        }
        $LibraryName = $episode.'Library Name'
        if ($LibraryFolders -eq 'true') {
            if ($episode.extraFolder) {
                $EntryDir = "$AssetPath\$LibraryName\$($episode.extraFolder)\$($episode.RootFoldername)"
                $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($episode.extraFolder)\$($episode.RootFoldername)"
            }
            Else {
                $EntryDir = "$AssetPath\$LibraryName\$($episode.RootFoldername)"
                $ManualEntryDir = "$ManualAssetPath\$LibraryName\$($episode.RootFoldername)"
            }
        }
        Else {
            if ($episode.extraFolder) {
                $EntryDir = "$AssetPath\$($episode.extraFolder)\$($episode.RootFoldername)"
                $ManualEntryDir = "$ManualAssetPath\$($episode.extraFolder)\$($episode.RootFoldername)"
            }
            Else {
                $EntryDir = "$AssetPath\$($episode.RootFoldername)"
                $ManualEntryDir = "$ManualAssetPath\$($episode.RootFoldername)"
            }
        }
        if ($null -ne $episode."Resolutions") { $global:EPResolutions = $episode."Resolutions".Split(",") } else { $global:EPResolutions = @() }
        if ($null -ne $episode."Episodes") { $global:episode_numbers = $episode."Episodes".Split(",") } else { $global:episode_numbers = @() }
        if ($null -ne $episode."RatingKeys") { $global:episode_ratingkeys = $episode."RatingKeys".Split(",") } else { $global:episode_ratingkeys = @() }
        if ($null -ne $episode."EpisodeIds") { $global:episode_ids = $episode."EpisodeIds".Split(",") } else { $global:episode_ids = @() }
        if ($null -ne $episode."Title") { $global:titles = $episode."Title".Split(";") } else { $global:titles = @() }
        if ($null -ne $episode."PlexTitleCardUrls") { $global:PlexTitleCardUrls = $episode."PlexTitleCardUrls".Split(",") } else { $global:PlexTitleCardUrls = @() }
        if ($null -ne $episode."OtherMediaServerTitleCardUrls") { $global:OtherMediaServerTitleCardUrls = $episode."OtherMediaServerTitleCardUrls".Split(",") } else { $global:OtherMediaServerTitleCardUrls = @() }
        $applyTitleCardSpoilerBlur = Test-TitleCardSpoilerBlur -EnableSpoilerBlur $EnableTitleCardSpoilerBlur -ItemLabels $episode.Labels -SpoilerBlurTags $TitleCardSpoilerBlurTags
        $hideTitleCardSpoilerEPTitle = ($applyTitleCardSpoilerBlur -and $TitleCardSpoilerBlurHideTitleText -eq 'true')
        $titleCardSpoilerBlurSignature = Get-TitleCardSpoilerBlurSignature -ApplySpoilerBlur $applyTitleCardSpoilerBlur -BlurStrength $TitleCardSpoilerBlurStrength -Grayscale $TitleCardSpoilerBlurGrayscale -HideTitleText $TitleCardSpoilerBlurHideTitleText
        $titleCardComment = if ($titleCardSpoilerBlurSignature) { "created with posterizarr | spoiler_blur:$titleCardSpoilerBlurSignature" } else { 'created with posterizarr' }
        $titleCardCommentArg = if ($titleCardSpoilerBlurSignature) { " -set `"comment`" `"$titleCardComment`"" } else { '' }
        $shouldInspectExistingForSpoilerBlur = ($EnableTitleCardSpoilerBlur -eq 'true' -or $HasSpoilerBlurFlag)
        $titleCardSpoilerBlurSegment = ''
        $titleCardSpoilerBlurLog = ''
        if ($applyTitleCardSpoilerBlur) {
            $blurArgs = Get-TitleCardSpoilerBlurArgs -BlurStrength $TitleCardSpoilerBlurStrength -Grayscale $TitleCardSpoilerBlurGrayscale -TargetSize $BackgroundSize
            if (-not [string]::IsNullOrWhiteSpace($blurArgs)) {
                $titleCardSpoilerBlurSegment = " $blurArgs"
                $titleCardSpoilerBlurLog = if ($TitleCardSpoilerBlurGrayscale -eq 'true') { ' | Applying Spoiler Blur + Grayscale' } else { ' | Applying Spoiler Blur' }
                Write-Entry -Subtext "Spoiler blur active for '$global:show_name' (matched show label/tag; strength: $TitleCardSpoilerBlurStrength, grayscale: $TitleCardSpoilerBlurGrayscale, hideTitle: $TitleCardSpoilerBlurHideTitleText)" -Path $global:configLogging -Color Cyan -log Info
            }
        }
        if ($UseBackgroundAsTitleCard -eq 'true') {
            $global:ImageMagickError = $null
            for ($i = 0; $i -lt $global:episode_numbers.Count; $i++) {
                $SkippingText = 'false'
                $global:AssetTextLang = $null
                $global:TMDBAssetTextLang = $null
                $global:FANARTAssetTextLang = $null
                $global:TVDBAssetTextLang = $null
                $global:MediuxAssetTextLang = $null
                $global:TMDBAssetChangeUrl = $null
                $global:FANARTAssetChangeUrl = $null
                $global:TVDBAssetChangeUrl = $null
                $global:MediuxAssetChangeUrl = $null
                $global:PosterWithText = $null
                $global:Fallback = $null
                $global:IsFallback = $null
                $global:posterurl = $null
                $Episodepostersearchtext = $null
                $ExifFound = $null
                $global:PlexartworkDownloaded = $null
                $value = $null
                $magickcommand = $null
                $Arturl = $null
                $TakeLocal = $null
                $LocalAssetMissing = $null
                $LocalAddOverlay = $AddTitleCardOverlay
                $LocalAddBorder = $AddTitleCardBorder
                $global:PlexTitleCardUrl = $episode.PlexBackgroundUrl
                if ($global:episode_ratingkeys.Count -gt $i -and $null -ne $global:episode_ratingkeys[$i]) { $global:episode_ratingkey = $($global:episode_ratingkeys[$i].Trim()) } else { $global:episode_ratingkey = $null }
                if ($global:episode_ids.Count -gt $i -and $null -ne $global:episode_ids[$i]) { $global:episodeid = $($global:episode_ids[$i].Trim()) } else { $global:episodeid = $null }
                if ($global:titles.Count -gt $i -and $null -ne $global:titles[$i]) { $global:EPTitle = $($global:titles[$i].Trim()) } else { $global:EPTitle = $null }
                if ($global:EPResolutions.Count -gt $i -and $null -ne $global:EPResolutions[$i]) { $global:EPResolution = $($global:EPResolutions[$i].Trim()) } else { $global:EPResolution = $null }
                if ($global:episode_numbers.Count -gt $i -and $null -ne $global:episode_numbers[$i]) { $global:episodenumber = $($global:episode_numbers[$i].Trim()) } else { $global:episodenumber = $null }
                $seasonNumberTrimmed = [string]$global:season_number
                if ([string]::IsNullOrWhiteSpace($seasonNumberTrimmed) -or [string]::IsNullOrWhiteSpace([string]$global:episodenumber)) {
                    Write-Entry -Subtext "Skipping title card for '$global:show_name' at index $i because season or episode number is empty." -Path $global:configLogging -Color Yellow -log Warning
                    continue
                }
                $seasonNumberTrimmed = $seasonNumberTrimmed.Trim()
                $global:FileNaming = "S" + $seasonNumberTrimmed.PadLeft(2, '0') + "E" + "$global:episodenumber".PadLeft(2, '0')
                $bullet = [char]0x2022
                $global:SeasonEPNumber = "$SeasonTCText $global:season_number $bullet $EpisodeTCText $global:episodenumber"
                $Titletext = "$global:show_name ($global:FileNaming)"

                if ($LibraryFolders -eq 'true') {
                    $EpisodeImageoriginal = "$EntryDir\$global:FileNaming.jpg"
                    $TestPath = $EntryDir
                    $ManualTestDir = $ManualEntryDir
                    $Testfile = "$global:FileNaming"
                    $TestfileTemplate = "EpisodeTemplate"
                }
                Else {
                    if ($episode.extraFolder) {
                        $EpisodeImageoriginal = "$AssetPath\$($episode.extraFolder)\$($episode.RootFoldername)_$global:FileNaming.jpg"
                    }
                    Else {
                        $EpisodeImageoriginal = "$AssetPath\$($episode.RootFoldername)_$global:FileNaming.jpg"
                    }
                    $TestPath = $AssetPath
                    $ManualTestDir = $ManualPath
                    $Testfile = "$($episode.RootFoldername)_$global:FileNaming"
                    $TestfileTemplate = "$($episode.RootFoldername)_EpisodeTemplate"
                }

                if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                    $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    $EpisodeImageoriginal = ($EpisodeImageoriginal).Replace('\', '/').Replace('./', '/')
                    $Manualtestpath = ($ManualTestDir + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    $Templatetestpath = ($ManualTestDir + "/" + $TestfileTemplate).Replace('\', '/').Replace('./', '/')
                }
                else {
                    $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                    $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestDir -ErrorAction SilentlyContinue
                    if ($fullTestPath) {
                        $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                    }
                    Else {
                        $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                    }
                    if ($fullManualTestPath) {
                        $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                        $Templatetestpath = ($fullManualTestPath.ProviderPath + "\" + $TestfileTemplate).Replace('/', '\')
                    }
                    Else {
                        $Manualtestpath = ($ManualTestDir + "\" + $Testfile).Replace('/', '\')
                        $Templatetestpath = ($ManualTestDir + "\" + $TestfileTemplate).Replace('/', '\')
                    }
                }
                $ManualTestPath = $Manualtestpath

                Write-Entry -Message "Test Path is: $TestPath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Test File is: $Testfile" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved Full Test Path is: $fullTestPath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved hash Test Path is: $hashtestpath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Manual Test Path is: $ManualTestDir" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved Manual Test Path is: $Manualtestpath" -Path $global:configLogging -Color Cyan -log Debug
                Write-Entry -Message "Resolved Manual Full Test Path is: $fullManualTestPath" -Path $global:configLogging -Color Cyan -log Debug

                $EpisodeImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($episode.ShowRatingKey)_$($episode.RootFoldername)_$global:FileNaming.jpg"
                $EpisodeImage = $EpisodeImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')

                $EpisodeTempImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($episode.ShowRatingKey)_$($episode.RootFoldername)_S$($episode."Season Number")_temp.jpg"
                $cjkTitlePattern = '[\p{IsHiragana}\p{IsKatakana}\p{IsCJKUnifiedIdeographs}\p{IsThai}]'

                # Pre-check the title against skipwords
                $matchedWord = $null
                $matchedText = $null
                foreach ($word in $SkipWords) {
                    if ($word -match '^/(.+)/$') {
                        if ($global:EPTitle -match $matches[1]) {
                            $matchedWord = $word
                            $matchedText = $matches[0]
                            break # Stop checking once we find a match
                        }
                    } else {
                        if ($global:EPTitle -match "^$([regex]::Escape($word))") {
                            $matchedWord = $word
                            $matchedText = $matches[0]
                            break # Stop checking once we find a match
                        }
                    }
                }

                if ($SkipTBA -eq 'true' -and $matchedWord) {
                    Write-Entry -Subtext "Skipping $global:FileNaming of $global:show_name because Title matches '$matchedText'" -Path $global:configLogging -Color Yellow -log Warning
                    $global:SkipTBACount = Increment-GlobalStat 'SkipTBACount'
                }
                Elseif ($SkipJapTitle -eq 'true' -and $global:EPTitle -match $cjkTitlePattern) {
                    Write-Entry -Subtext "Skipping $global:FileNaming of $global:show_name because Title contains Jap/Chinese Chars" -Path $global:configLogging -Color Yellow -log Warning
                    $global:SkipJapTitleCount = Increment-GlobalStat 'SkipJapTitleCount'
                }
                Else {
                    $checkedItems.Add($hashtestpath)
                    $needsSpoilerBlurRebuild = $false
                    $existingTcAssetPath = $null
                    if ($directoryHashtable.ContainsKey("$hashtestpath") -and $shouldInspectExistingForSpoilerBlur) {
                        $existingTcAssetPath = Resolve-ExistingTitleCardAssetPath -BasePathWithoutExt $hashtestpath -DefaultPath $EpisodeImageoriginal
                        $needsSpoilerBlurRebuild = Test-TitleCardNeedsSpoilerBlurRebuild -ExistingPath $existingTcAssetPath -DesiredSignature $titleCardSpoilerBlurSignature -ShouldInspect $true
                        if ($needsSpoilerBlurRebuild) {
                            if ($applyTitleCardSpoilerBlur) {
                                Write-Entry -Subtext "Rebuilding TitleCard for $global:show_name ($global:FileNaming): Spoiler blur tag or settings changed." -Path $global:configLogging -Color Cyan -log Info
                            }
                            else {
                                Write-Entry -Subtext "Rebuilding TitleCard for $global:show_name ($global:FileNaming): Spoiler blur tag removed or disabled — restoring unblurred TitleCard." -Path $global:configLogging -Color Cyan -log Info
                            }
                        }
                    }

                    if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath")) -or $needsSpoilerBlurRebuild) {
                        $Arturl = $null
                        if ($global:PlexTitleCardUrl -like "/library/*") {
                            $Arturl = $plexurl + $global:PlexTitleCardUrl
                        }
                        elseif ($global:OtherMediaServerTitleCardUrls.Count -gt $i -and $global:OtherMediaServerTitleCardUrls[$i]) {
                            $Arturl = $global:OtherMediaServerTitleCardUrls[$i]
                        }
                        elseif ($episode.OtherMediaServerBackgroundUrl) {
                            $Arturl = if ($UseSilo -eq 'true') { ($episode.OtherMediaServerBackgroundUrl -split ',')[0] } else { "$OtherMediaServerUrl/items/$($episode.ShowId)/images/backdrop/" }
                        }
                        foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                            $manualFile = "$Manualtestpath$ext"
                            $templateFile = "$Templatetestpath$ext"
                            $filePath = $null

                            if (Test-Path -LiteralPath $manualFile) {
                                $filePath = $manualFile
                            }
                            elseif (Test-Path -LiteralPath $templateFile) {
                                $filePath = $templateFile
                            }

                            if ($filePath) {
                                Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                $posterext = $ext
                                break
                            }
                        }
                        $UsingTemplate = $false
                        if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                            Write-Entry -Message "Found Manual Title Card for: $global:show_name - $global:SeasonEPNumber" -Path $global:configLogging -Color White -log Info
                            $ManualTestPath = $Manualtestpath
                            $TakeLocal = $true
                            $Episodepostersearchtext = $true
                        }
                        elseif ((Test-Path -LiteralPath "$($Templatetestpath)$posterext") -and $Templatetestpath -ne '\') {
                            Write-Entry -Message "Found Template Poster..." -Path $global:configLogging -Color White -log Info
                            $ManualTestPath = $Templatetestpath
                            $TakeLocal = $true
                            $UsingTemplate = $true
                        }
                        Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineTitleCardFetch -eq 'true') {
                            $LocalAssetMissing = 'true'
                        }
                        Else {
                            if (!$Episodepostersearchtext) {
                                Write-Entry -Message "Start Title Card Search for: $global:show_name - $global:SeasonEPNumber" -Path $global:configLogging -Color White -log Info
                                $global:IsFallback = $false
                                $global:FallbackText = $null
                                $Episodepostersearchtext = $true
                            }
                            if ($global:TempImagecopied -ne 'true') {
                                $global:IsFallback = $false
                                $global:FallbackText = $null
                                # now search for TitleCards
                            if ($global:UseCustomProviderOrder) {
                                foreach ($provider in $global:ProviderOrder) {
                                    if ($global:posterurl -or $global:PlexartworkDownloaded) { break }
                                    switch -Wildcard ($provider) {
                                        'TMDB' { if ($episode.tmdbid) { $global:posterurl = GetTMDBTitleCard } }
                                        'TVDB' { if ($episode.tvdbid) { $global:posterurl = GetTVDBTitleCard } }
                                        'MEDIUX' { if ($episode.tmdbid) { $global:posterurl = GetMediuxTitleCard } }
                                        'PLEX' { if ($ArtUrl) { GetPlexArtwork -Type ": `$global:show_name 'Season `$global:season_number - Episode `$global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage } }
                                    }
                                    if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                        Write-Entry -Subtext "Took image from custom provider loop: $provider" -Path $global:configLogging -Color Cyan -log Info
                                        if ($provider -ne $global:ProviderOrder[0]) {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                            }
                            Else {
                                if ($global:EffectivePrimaryProvider -eq 'MEDIUX') {
                                    if ($episode.tmdbid) {
                                        $global:posterurl = GetMediuxTitleCard
                                    }
                                    if (!$global:posterurl -and $episode.tmdbid) {
                                        $global:posterurl = GetTMDBShowBackground
                                    }
                                    if (!$global:posterurl) {
                                        $global:posterurl = GetTVDBShowBackground
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartShowBackground
                                        }
                                    }
                                    if (!$global:posterurl) {
                                        $global:IsFallback = $true
                                        if ($ArtUrl) {
                                            GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                        }
                                        Else {
                                            Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                        }
                                        if ($global:tmdbfallbackposterurl) {
                                            $global:posterurl = $global:tmdbfallbackposterurl
                                        }
                                        if (!$global:posterurl) {
                                            Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                            $global:IsFallback = $false
                                        }
                                    }
                                }
                                Elseif ($global:EffectivePrimaryProvider -eq 'TMDB') {
                                    if ($episode.tmdbid) {
                                        $global:posterurl = GetTMDBShowBackground
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetTVDBShowBackground
                                            if (!$global:posterurl) {
                                                $global:posterurl = GetFanartShowBackground
                                            }
                                        }
                                        if (!$global:posterurl) {
                                            $global:IsFallback = $true
                                            if ($ArtUrl) {
                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                            }
                                            Else {
                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            if ($global:tmdbfallbackposterurl) {
                                                $global:posterurl = $global:tmdbfallbackposterurl
                                            }
                                            if (!$global:posterurl) {
                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                $global:IsFallback = $false
                                            }
                                        }
                                    }
                                    else {
                                        Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning
                                        $global:posterurl = GetTVDBShowBackground
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartShowBackground
                                        }
                                        if (!$global:posterurl) {
                                            $global:IsFallback = $true
                                            if ($ArtUrl) {
                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                            }
                                            Else {
                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            if (!$global:posterurl) {
                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                $global:IsFallback = $false
                                            }
                                        }
                                    }
                                }
                                Else {
                                    if ($episode.tvdbid) {
                                        $global:posterurl = GetTVDBShowBackground
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetTMDBShowBackground
                                            if (!$global:posterurl) {
                                                $global:posterurl = GetFanartShowBackground
                                            }
                                        }
                                        if (!$global:posterurl) {
                                            $global:IsFallback = $true
                                            if ($ArtUrl) {
                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                            }
                                            Else {
                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            if (!$global:posterurl) {
                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                $global:IsFallback = $false
                                            }
                                        }
                                    }
                                    else {
                                        Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning
                                        $global:posterurl = GetTMDBShowBackground
                                        if (!$global:posterurl) {
                                            $global:posterurl = GetFanartShowBackground
                                        }
                                        if (!$global:posterurl) {
                                            $global:IsFallback = $true
                                            if ($ArtUrl) {
                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                            }
                                            Else {
                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            if (!$global:posterurl) {
                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                $global:IsFallback = $false
                                            }
                                        }
                                    }
                                }
                            }
                        }
                        if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal -or $global:TempImagecopied -eq 'true') {
                            $global:IsTruncated = $null
                            if ($global:ForceTextAssetRestoration -ne $null) {
                                if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                    $global:PosterPreferTextless = $global:OriginalPreferTextless
                                    $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                        $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                        $global:OriginalPreferredLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                    $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                    $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                        $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                        $global:OriginalPreferredBackgroundLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                    $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                    $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                        $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                        $global:OriginalPreferredSeasonLanguageOrder = $null
                                    }
                                }
                                $global:ForceTextAssetRestoration = $null
                            }
                            if ($global:ImageProcessing -eq 'true') {
                                if ($TakeLocal) {
                                    Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                        Copy-Item -LiteralPath $_.FullName -Destination $EpisodeImage | Out-Null
                                    }
                                    if ($global:TempImagecopied -ne 'true') {
                                        Copy-Item -LiteralPath $EpisodeImage -destination $EpisodeTempImage | Out-Null
                                    }
                                    if ($SkipLocalTCTextAdd -eq 'true' -and -not $UsingTemplate) {
                                        $SkippingText = 'true'
                                    }
                                    Write-Entry -Subtext "Copy local asset to: $EpisodeImage" -Path $global:configLogging -Color Green -log Info
                                }
                                Else {
                                    try {
                                        if (!$global:PlexartworkDownloaded -and $global:TempImagecopied -ne 'true') {
                                            $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $EpisodeImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                            Copy-Item -LiteralPath $EpisodeImage -destination $EpisodeTempImage | Out-Null
                                        }
                                    }
                                    catch {
                                        if ($_.Exception.Response) {
                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                        }
                                        else {
                                            $statusCode = $_.Exception.Message
                                        }
                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                    }
                                    if ($global:TempImagecopied -ne 'true') {
                                        Write-Entry -Subtext "Title Card url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                        if ($global:posterurl -like 'https://image.tmdb.org*') {
                                            Write-Entry -Subtext "Downloading Title Card from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        if ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                            Write-Entry -Subtext "Downloading Title Card from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                            Write-Entry -Subtext "Downloading Title Card from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                            if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                        if ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                            Write-Entry -Subtext "Downloading Title Card from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                            if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                    }
                                    Else {
                                        Write-Entry -Subtext "Taking temp image..." -Path $global:configLogging -Color Green -log Info
                                        Copy-Item -LiteralPath $EpisodeTempImage -destination $EpisodeImage | Out-Null
                                    }
                                }
                                $global:TempImagecopied = $true
                                # Check temp image
                                if ((Get-ChildItem -LiteralPath $EpisodeTempImage -ErrorAction SilentlyContinue).length -eq '0') {
                                    Write-Entry -Subtext "Temp image is corrupt, cannot proceed" -Path $global:configLogging -Color Red -log Error
                                    $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - corrupt temporary image. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                }
                                Else {
                                    if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                        $CommentArguments = "`"$EpisodeImage`" -set `"comment`" `"$titleCardComment`" `"$EpisodeImage`""
                                        $CommentlogEntry = "`"$magick`" $CommentArguments"
                                        $CommentlogEntry | Write-MagickLog
                                        InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                        if ($global:ImageMagickError -ne 'true') {
                                            if ($UseTCResolutionOverlays -eq 'true') {
                                                switch -Regex ($global:EPResolution) {
                                                    '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $TitleCardoverlay = $4KDoViHDR10TC; break }
                                                    '(4K|2160).*(DoVi|Dolby)'                          { $TitleCardoverlay = $4KDoViTC; break }
                                                    '(4K|2160).*HDR'                                   { $TitleCardoverlay = $4KHDR10TC; break }
                                                    '4K|2160'                                          { $TitleCardoverlay = $4kTC; break }
                                                    '1080'                                             { $TitleCardoverlay = $1080pTC; break }
                                                    Default                                            { $TitleCardoverlay = $DefaultTitleCardoverlay }
                                                }
                                                Write-Entry -Subtext "  Matched Resolution [$($global:EPResolution)] -> TitleCard overlay: [$([System.IO.Path]::GetFileName("$TitleCardoverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                            }
                                            Else {
                                                $TitleCardoverlay = $DefaultTitleCardoverlay
                                            }
                                            $settings = Get-OverlayAndBorderSettings -AddBorder $LocalAddBorder -AddOverlay $LocalAddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                                            $LocalAddBorder = $settings.Border
                                            $LocalAddOverlay = $settings.Overlay
                                            # Resize Image to 2000x3000 and apply Border and overlay
                                            if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment `"$TitleCardoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`"$titleCardCommentArg `"$EpisodeImage`""
                                                Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                            }
                                            elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`"$titleCardCommentArg `"$EpisodeImage`""
                                                Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog | Adding Borders" -Path $global:configLogging -Color White -log Info
                                            }
                                            elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment `"$TitleCardoverlay`" -gravity south -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                            }
                                            else {
                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment$titleCardCommentArg `"$EpisodeImage`""
                                                Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog" -Path $global:configLogging -Color White -log Info
                                            }
                                            $logEntry = "`"$magick`" $Arguments"
                                            $logEntry | Write-MagickLog
                                            InvokeMagickCommand -Command $magick -Arguments $Arguments
                                            if ($SkippingText -ne 'true') {
                                                $SkippingText = Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText
                                            }
                                            if ($SkippingText -eq 'true') {
                                                Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                            }
                                            if ($AddTitleCardEPTitleText -eq 'true' -and $SkippingText -eq 'false' -and -not $hideTitleCardSpoilerEPTitle) {
                                                if ($TitleCardEPTitlefontAllCaps -eq 'true') {
                                                    $global:EPTitle = $global:EPTitle.ToUpper()
                                                }
                                                $global:EPTitle = $global:EPTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''

                                                if ($global:direction -eq "RTL") {
                                                    $TitleCardfontImagemagick = $RTLfontImagemagick
                                                }
                                                # Loop through each symbol and replace it with a newline
                                                if ($NewLineOnSpecificSymbols -eq 'true') {
                                                    foreach ($symbol in $NewLineSymbols) {
                                                        # Replace the symbol with a newline
                                                        $replacementString = "`n"

                                                        # Check if the symbol should be kept
                                                        $keepThisSymbol = $false
                                                        if ($null -ne $SymbolsToKeepOnNewLine) {
                                                            # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                            foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                if ($symbol -like "*$k*") {
                                                                    $keepThisSymbol = $true
                                                                    break # Match found, no need to keep checking
                                                                }
                                                            }
                                                        }

                                                        # If it's a "keep" symbol, change the replacement string
                                                        if ($keepThisSymbol) {
                                                            # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                            $replacementString = $symbol + "`n"
                                                        }
                                                        $global:EPTitle = $global:EPTitle -replace [regex]::Escape($symbol), $replacementString
                                                    }
                                                }
                                                if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                    $properties = $NewLineWords.PSObject.Properties.Name

                                                    # Check if properties exist and the list is not empty
                                                    if ($null -ne $properties -and $properties.Count -gt 0) {
                                                        foreach ($wordKey in $properties) {
                                                            $replacementValue = $NewLineWords.$wordKey

                                                            # Using [regex]::Escape handles any special characters in the word keys
                                                            $global:EPTitle = $global:EPTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                        }
                                                    }
                                                }
                                                $joinedTitlePointSize = $global:EPTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPTitleMaxWidth  -box_height $TitleCardEPTitleMaxHeight -min_pointsize $TitleCardEPTitleminPointSize -max_pointsize $TitleCardEPTitlemaxPointSize -lineSpacing $TitleCardEPTitlelineSpacing -strokeWidth $(if ($AddTitleCardEPTitleTextStroke -eq 'true') { $TitleCardEPTitlestrokewidth } else { 0 })
                                                if ($global:IsTruncated -ne $true) {
                                                    Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                    # Add Stroke
                                                    if ($AddTitleCardEPTitleTextStroke -eq 'true') {
                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPTitleboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlestrokecolor`" -stroke `"$TitleCardEPTitlestrokecolor`" -strokewidth `"$TitleCardEPTitlestrokewidth`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -stroke none -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                    }
                                                    Else {
                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                    }
                                                    Write-Entry -Subtext "Applying EPTitle text: `"$global:EPTitle`"" -Path $global:configLogging -Color White -log Info
                                                    $logEntry = "`"$magick`" $Arguments"
                                                    $logEntry | Write-MagickLog
                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                }
                                            }
                                            elseif ($AddTitleCardEPTitleText -eq 'true' -and $SkippingText -eq 'false' -and $hideTitleCardSpoilerEPTitle) {
                                                Write-Entry -Subtext "Skipping episode title text because Spoiler Blur Hide Title Text is enabled." -Path $global:configLogging -Color Cyan -log Info
                                            }
                                            if ($AddTitleCardEPText -eq 'true' -and $SkippingText -eq 'false') {
                                                if ($TitleCardEPfontAllCaps -eq 'true') {
                                                    $global:SeasonEPNumber = $global:SeasonEPNumber.ToUpper()
                                                }
                                                $global:SeasonEPNumber = $global:SeasonEPNumber -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                                $joinedTitlePointSize = $global:SeasonEPNumber -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                                $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPMaxWidth  -box_height $TitleCardEPMaxHeight -min_pointsize $TitleCardEPminPointSize -max_pointsize $TitleCardEPmaxPointSize -lineSpacing $TitleCardEPlineSpacing -strokeWidth $(if ($AddTitleCardTextStroke -eq 'true') { $TitleCardstrokewidth } else { 0 })
                                                if ($global:IsTruncated -ne $true) {
                                                    Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                    # Add Stroke
                                                    if ($AddTitleCardTextStroke -eq 'true') {
                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardstrokecolor`" -stroke `"$TitleCardstrokecolor`" -strokewidth `"$TitleCardstrokewidth`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPfontcolor`" -stroke none -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                    }
                                                    Else {
                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPfontcolor`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                    }

                                                    Write-Entry -Subtext "Applying SeasonEPNumber text: `"$global:SeasonEPNumber`"" -Path $global:configLogging -Color White -log Info
                                                    $logEntry = "`"$magick`" $Arguments"
                                                    $logEntry | Write-MagickLog
                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            Else {
                                if ($TakeLocal) {
                                    Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                        Copy-Item -LiteralPath $_.FullName -Destination $EpisodeImage
                                    }
                                    if ($SkipLocalTCTextAdd -eq 'true' -and -not $UsingTemplate) {
                                        $SkippingText = 'true'
                                    }
                                    Write-Entry -Subtext "Copy local asset to: $EpisodeImage" -Path $global:configLogging -Color Green -log Info
                                }
                                Else {
                                    try {
                                        if (!$global:PlexartworkDownloaded) {
                                            $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $EpisodeImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                        }
                                    }
                                    catch {
                                        if ($_.Exception.Response) {
                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                        }
                                        else {
                                            $statusCode = $_.Exception.Message
                                        }
                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                    }
                                    Write-Entry -Subtext "Title Card url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                    if ($global:posterurl -like 'https://image.tmdb.org*') {
                                        Write-Entry -Subtext "Downloading Title Card from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                        Write-Entry -Subtext "Downloading Title Card from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                        Write-Entry -Subtext "Downloading Title Card from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                        Write-Entry -Subtext "Downloading Title Card from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                    # Resize Image to 2000x3000
                                    $Resizeargument = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$EpisodeImage`""
                                    Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                    $logEntry = "`"$magick`" $Resizeargument"
                                    $logEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                                }
                            }
                            if ($global:ImageMagickError -ne 'true') {
                                if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                    # Move file back to original naming with Brackets.
                                    if ($global:IsTruncated -ne $true) {
                                        if ($UseOtherMediaServer -eq 'true' -and $global:episodeid) {
                                            Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($global:episodeid)" -Path $global:configLogging -Color Cyan -log Debug
                                            UploadOtherMediaServerArtwork -itemId $global:episodeid -imageType "Primary" -imagePath $EpisodeImage
                                        }
                                        if ($Upload2Plex -eq 'true') {
                                            try {
                                                Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                # Verify variables before uploading
                                                Write-Entry -Subtext "EpisodeImage: $EpisodeImage" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "RatingKey: $($global:episode_ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                $uri = "$PlexUrl/library/metadata/$($global:episode_ratingkey)/posters"
                                                Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                # Try uploading, capturing the response in detail
                                                $Upload = Invoke-WebRequest -Uri $uri `
                                                    -Method Post `
                                                    -Headers $extraPlexHeaders `
                                                    -InFile ([Management.Automation.WildcardPattern]::Escape($EpisodeImage)) `
-ContentType 'image/jpeg' `
                                                    -SkipHttpErrorCheck `
                                                    -ErrorAction Stop

                                                if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                    Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                    Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                }
                                                else {
                                                    Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                    Write-Entry -Subtext "$Titletext | TitleCard successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                    $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                                }
                                            }
                                            catch {
                                                Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                $global:errorCount = Increment-GlobalStat 'errorCount'
                                                Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                            }
                                        }
                                        try {
                                            $EpisodeTargetDir = Split-Path -Path $EpisodeImageoriginal -Parent
                                            if ($EpisodeTargetDir -and -not (Test-Path -LiteralPath $EpisodeTargetDir)) {
                                                New-Item -ItemType Directory -Path $EpisodeTargetDir -Force | Out-Null
                                            }
                                            # Attempt to move the item
                                            Move-Item -LiteralPath $EpisodeImage -Destination $EpisodeImageoriginal -Force -ErrorAction Stop
                                            if ($needsSpoilerBlurRebuild -and $existingTcAssetPath -and -not [string]::Equals($existingTcAssetPath, $EpisodeImageoriginal, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $existingTcAssetPath)) {
                                                Remove-Item -LiteralPath $existingTcAssetPath -Force -ErrorAction SilentlyContinue
                                            }
                                            if ($applyTitleCardSpoilerBlur -and $SpoilerBlurFlagPath -and -not (Test-Path -LiteralPath $SpoilerBlurFlagPath)) {
                                                $flagParent = Split-Path -Path $SpoilerBlurFlagPath -Parent
                                                if ($flagParent -and -not (Test-Path -LiteralPath $flagParent)) {
                                                    New-Item -ItemType Directory -Path $flagParent -Force -ErrorAction SilentlyContinue | Out-Null
                                                }
                                                New-Item -ItemType File -Path $SpoilerBlurFlagPath -Force -ErrorAction SilentlyContinue | Out-Null
                                            }

                                            # Log success if move was successful
                                            Write-Entry -Subtext "Added: $EpisodeImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                        }
                                        catch {
                                            # Log the error if the move operation fails
                                            Write-Entry -Subtext "Failed to move $EpisodeImage to $EpisodeImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                            Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                        }
                                        Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                        $global:EpisodeCount = Increment-GlobalStat 'EpisodeCount'
                                        $global:posterCount = Increment-GlobalStat 'posterCount'
                                    }
                                    Else {
                                        Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                    $episodetemp = New-Object psobject
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($global:FileNaming + " | " + $global:EPTitle)
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Episode'
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($episode.RootFoldername)
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($episode.'Library Name')
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback -and $global:FallbackText) { $global:FallbackText } elseif ($global:IsFallback -and !$global:FallbackText) { 'true' } Else { 'false' })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $EpisodeImage } Else { $global:posterurl })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($episode.tmdbid) { $episode.tmdbid } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($episode.tvdbid) { $episode.tvdbid } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($episode.imdbid) { $episode.imdbid } Else { "false" })
                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                        'TMDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        'FANART' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        'TVDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        'MEDIUX' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        Default { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                    }
                                    # Export the array to a CSV file
                                    $episodetemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                    if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $episodetemp.Type -title $($global:show_name + " | " + $episodetemp.Title) -Lib $episodetemp.LibraryName -DLSource $episodetemp.'Download Source' -lang $episodetemp.Language -favurl $episodetemp.'Fav Provider Link' -fallback $episodetemp.Fallback -Truncated $episodetemp.TextTruncated -ImagePath $(if ($EpisodeImageoriginal -and (Test-Path -LiteralPath $EpisodeImageoriginal -PathType Leaf)) { $EpisodeImageoriginal } else { $EpisodeImage }) }
                                }
                            }
                        }
                        Elseif ($LocalAssetMissing -eq 'true') {
                            Write-Entry -Subtext "Skipping [$global:show_name - $global:SeasonEPNumber] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                        }
                        Else {
                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                            if ($global:BackgroundOnlyTextless) {
                                $episodetemp = New-Object psobject
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($global:FileNaming + " | " + $global:EPTitle)
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Episode'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($episode.RootFoldername)
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($episode.'Library Name')
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($episode.tmdbid) { $episode.tmdbid } Else { "false" })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($episode.tvdbid) { $episode.tvdbid } Else { "false" })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($episode.imdbid) { $episode.imdbid } Else { "false" })
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    'FANART' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    'TVDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    'MEDIUX' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    Default { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                }

                                # Export the array to a CSV file
                                $episodetemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $episodetemp.Type -title $($global:show_name + " | " + $episodetemp.Title) -Lib $episodetemp.LibraryName -DLSource $episodetemp.'Download Source' -lang $episodetemp.Language -favurl $episodetemp.'Fav Provider Link' -fallback $episodetemp.Fallback -Truncated $episodetemp.TextTruncated }
                            }

                        }

                    }
                    } else {
                        if ($global:UploadExistingAssets -eq 'true') {
                            if ($global:PlexTitleCardUrl -like "/library/*") {
                                $Arturl = $plexurl + $global:PlexTitleCardUrl
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                try {
                                    GetPlexArtwork -Type " $Titletext | $global:FileNaming Artwork." -ArtUrl $Arturl -TempImage $EpisodeImage
                                    if ($global:PlexartworkDownloaded -eq 'true') {
                                        Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                        # Verify variables before uploading
                                        Write-Entry -Subtext "EpisodeImage: $EpisodeImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "RatingKey: $($global:episode_ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                        $uri = "$PlexUrl/library/metadata/$($global:episode_ratingkey)/posters"
                                        Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                        # Try uploading, capturing the response in detail
                                        $Upload = Invoke-WebRequest -Uri $uri `
                                            -Method Post `
                                            -Headers $extraPlexHeaders `
                                            -InFile ([Management.Automation.WildcardPattern]::Escape($EpisodeImageoriginal)) `
-ContentType 'image/jpeg' `
                                            -SkipHttpErrorCheck `
                                            -ErrorAction Stop

                                        if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                            Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                            Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        else {
                                            Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                            Write-Entry -Subtext "$Titletext | TitleCard successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                            $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                        }
                                        $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                    }
                                }
                                catch {
                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                    Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                }
                            }
                            elseif ($global:episodeid) {
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                UploadOtherMediaServerArtwork -itemId $global:episodeid -imageType "Primary" -imagePath $EpisodeImageoriginal
                            }
                            if (Test-Path $EpisodeImage -ErrorAction SilentlyContinue) {
                                Remove-Item -LiteralPath $EpisodeImage | Out-Null
                                Write-Entry -Message "Deleting Temp Image: $EpisodeImage" -Path $global:configLogging -Color White -log Info
                            }
                        }
                        Else {
                            if ($show_skipped -eq 'true' ) {
                                Write-Entry -Subtext "Already exists: $EpisodeImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                            }
                        }
                    }
                }
            }
            if (Test-Path $EpisodeTempImage -ErrorAction SilentlyContinue) {
                Remove-Item -LiteralPath $EpisodeTempImage | Out-Null
                Write-Entry -Message "Deleting EpisodeTempImage: $EpisodeTempImage" -Path $global:configLogging -Color White -log Info
            }
        }
        Else {
            for ($i = 0; $i -lt $global:episode_numbers.Count; $i++) {
                $SkippingText = 'false'

                $global:AssetTextLang = $null
                $global:TMDBAssetTextLang = $null
                $global:FANARTAssetTextLang = $null
                $global:TVDBAssetTextLang = $null
                $global:MediuxAssetTextLang = $null
                $global:TMDBAssetChangeUrl = $null
                $global:FANARTAssetChangeUrl = $null
                $global:TVDBAssetChangeUrl = $null
                $global:MediuxAssetChangeUrl = $null
                $global:PosterWithText = $null
                $global:Fallback = $null
                $global:IsFallback = $null
                $global:FallbackText = $null
                $global:ImageMagickError = $null
                $global:TextlessPoster = $null
                $global:posterurl = $null
                $Episodepostersearchtext = $null
                $ExifFound = $null
                $global:PlexartworkDownloaded = $null
                $value = $null
                $magickcommand = $null
                $Arturl = $null
                $TakeLocal = $null
                $LocalAssetMissing = $null
                $LocalAddOverlay = $AddTitleCardOverlay
                $LocalAddBorder = $AddTitleCardBorder
                if ($global:PlexTitleCardUrls.Count -gt $i -and $null -ne $global:PlexTitleCardUrls[$i]) { $global:PlexTitleCardUrl = $($global:PlexTitleCardUrls[$i].Trim()) } else { $global:PlexTitleCardUrl = $null }
                if ($global:episode_ratingkeys.Count -gt $i -and $null -ne $global:episode_ratingkeys[$i]) { $global:episode_ratingkey = $($global:episode_ratingkeys[$i].Trim()) } else { $global:episode_ratingkey = $null }
                if ($global:episode_ids.Count -gt $i -and $null -ne $global:episode_ids[$i]) { $global:episodeid = $($global:episode_ids[$i].Trim()) } else { $global:episodeid = $null }
                if ($global:titles.Count -gt $i -and $null -ne $global:titles[$i]) { $global:EPTitle = $($global:titles[$i].Trim()) } else { $global:EPTitle = $null }
                if ($global:EPResolutions.Count -gt $i -and $null -ne $global:EPResolutions[$i]) { $global:EPResolution = $($global:EPResolutions[$i].Trim()) } else { $global:EPResolution = $null }
                if ($global:episode_numbers.Count -gt $i -and $null -ne $global:episode_numbers[$i]) { $global:episodenumber = $($global:episode_numbers[$i].Trim()) } else { $global:episodenumber = $null }
                $seasonNumberTrimmed = [string]$global:season_number
                if ([string]::IsNullOrWhiteSpace($seasonNumberTrimmed) -or [string]::IsNullOrWhiteSpace([string]$global:episodenumber)) {
                    Write-Entry -Subtext "Skipping title card for '$global:show_name' at index $i because season or episode number is empty." -Path $global:configLogging -Color Yellow -log Warning
                    continue
                }
                $seasonNumberTrimmed = $seasonNumberTrimmed.Trim()
                $global:FileNaming = "S" + $seasonNumberTrimmed.PadLeft(2, '0') + "E" + "$global:episodenumber".PadLeft(2, '0')
                $bullet = [char]0x2022
                $global:SeasonEPNumber = "$SeasonTCText $global:season_number $bullet $EpisodeTCText $global:episodenumber"

                if ($LibraryFolders -eq 'true') {
                    $EpisodeImageoriginal = "$EntryDir\$global:FileNaming.jpg"
                    $TestPath = $EntryDir
                    $ManualTestDir = $ManualEntryDir
                    $Testfile = "$global:FileNaming"
                    $TestfileTemplate = "EpisodeTemplate"
                }
                Else {
                    if ($episode.extraFolder) {
                        $EpisodeImageoriginal = "$AssetPath\$($episode.extraFolder)\$($episode.RootFoldername)_$global:FileNaming.jpg"
                    }
                    Else {
                        $EpisodeImageoriginal = "$AssetPath\$($episode.RootFoldername)_$global:FileNaming.jpg"
                    }
                    $TestPath = $AssetPath
                    $ManualTestDir = $ManualPath
                    $Testfile = "$($episode.RootFoldername)_$global:FileNaming"
                    $TestfileTemplate = "$($episode.RootFoldername)_EpisodeTemplate"
                }

                if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                    $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    $EpisodeImageoriginal = ($EpisodeImageoriginal).Replace('\', '/').Replace('./', '/')
                    $Manualtestpath = ($ManualTestDir + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                    $Templatetestpath = ($ManualTestDir + "/" + $TestfileTemplate).Replace('\', '/').Replace('./', '/')
                }
                else {
                    $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                    $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestDir -ErrorAction SilentlyContinue
                    if ($fullTestPath) {
                        $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                    }
                    Else {
                        $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                    }
                    if ($fullManualTestPath) {
                        $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                        $Templatetestpath = ($fullManualTestPath.ProviderPath + "\" + $TestfileTemplate).Replace('/', '\')
                    }
                    Else {
                        $Manualtestpath = ($ManualTestDir + "\" + $Testfile).Replace('/', '\')
                        $Templatetestpath = ($ManualTestDir + "\" + $TestfileTemplate).Replace('/', '\')
                    }
                }
                $ManualTestPath = $Manualtestpath

                $EpisodeImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($episode.ShowRatingKey)_$($episode.RootFoldername)_$global:FileNaming.jpg"
                $EpisodeImage = $EpisodeImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')
                $cjkTitlePattern = '[\p{IsHiragana}\p{IsKatakana}\p{IsCJKUnifiedIdeographs}\p{IsThai}]'

                # Pre-check the title against skipwords
                $matchedWord = $null
                $matchedText = $null
                foreach ($word in $SkipWords) {
                    if ($word -match '^/(.+)/$') {
                        if ($global:EPTitle -match $matches[1]) {
                            $matchedWord = $word
                            $matchedText = $matches[0]
                            break # Stop checking once we find a match
                        }
                    } else {
                        if ($global:EPTitle -match "^$([regex]::Escape($word))") {
                            $matchedWord = $word
                            $matchedText = $matches[0]
                            break # Stop checking once we find a match
                        }
                    }
                }

                if ($SkipTBA -eq 'true' -and $matchedWord) {
                    Write-Entry -Subtext "Skipping $global:FileNaming of $global:show_name because Title matches '$matchedText'" -Path $global:configLogging -Color Yellow -log Warning
                    $global:SkipTBACount = Increment-GlobalStat 'SkipTBACount'
                }
                Elseif ($SkipJapTitle -eq 'true' -and $global:EPTitle -match $cjkTitlePattern) {
                    Write-Entry -Subtext "Skipping $global:FileNaming of $global:show_name because Title contains Jap/Chinese Chars" -Path $global:configLogging -Color Yellow -log Warning
                    $global:SkipJapTitleCount = Increment-GlobalStat 'SkipJapTitleCount'
                }
                Else {
                    $checkedItems.Add($hashtestpath)
                    $needsSpoilerBlurRebuild = $false
                    $existingTcAssetPath = $null
                    if ($directoryHashtable.ContainsKey("$hashtestpath") -and $shouldInspectExistingForSpoilerBlur) {
                        $existingTcAssetPath = Resolve-ExistingTitleCardAssetPath -BasePathWithoutExt $hashtestpath -DefaultPath $EpisodeImageoriginal
                        $needsSpoilerBlurRebuild = Test-TitleCardNeedsSpoilerBlurRebuild -ExistingPath $existingTcAssetPath -DesiredSignature $titleCardSpoilerBlurSignature -ShouldInspect $true
                        if ($needsSpoilerBlurRebuild) {
                            if ($applyTitleCardSpoilerBlur) {
                                Write-Entry -Subtext "Rebuilding TitleCard for $global:show_name ($global:FileNaming): Spoiler blur tag or settings changed." -Path $global:configLogging -Color Cyan -log Info
                            }
                            else {
                                Write-Entry -Subtext "Rebuilding TitleCard for $global:show_name ($global:FileNaming): Spoiler blur tag removed or disabled — restoring unblurred TitleCard." -Path $global:configLogging -Color Cyan -log Info
                            }
                        }
                    }
                    if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath")) -or $needsSpoilerBlurRebuild) {
                        $Arturl = $null
                        if ($global:PlexTitleCardUrl -like "/library/*") {
                            $Arturl = $plexurl + $global:PlexTitleCardUrl
                        }
                        elseif ($global:OtherMediaServerTitleCardUrls.Count -gt $i -and $global:OtherMediaServerTitleCardUrls[$i]) {
                            $Arturl = $global:OtherMediaServerTitleCardUrls[$i]
                        }
                        elseif ($episode.OtherMediaServerBackgroundUrl) {
                            $Arturl = if ($UseSilo -eq 'true') { ($episode.OtherMediaServerBackgroundUrl -split ',')[0] } else { "$OtherMediaServerUrl/items/$($episode.ShowId)/images/backdrop/" }
                        }
                        foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                            $manualFile = "$Manualtestpath$ext"
                            $templateFile = "$Templatetestpath$ext"
                            $filePath = $null

                            if (Test-Path -LiteralPath $manualFile) {
                                $filePath = $manualFile
                            }
                            elseif (Test-Path -LiteralPath $templateFile) {
                                $filePath = $templateFile
                            }

                            if ($filePath) {
                                Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                $posterext = $ext
                                break
                            }
                        }
                        $UsingTemplate = $false
                        if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                            Write-Entry -Message "Found Manual Title Card for: $global:show_name - $global:SeasonEPNumber" -Path $global:configLogging -Color White -log Info
                            $ManualTestPath = $Manualtestpath
                            $TakeLocal = $true
                        }
                        elseif ((Test-Path -LiteralPath "$($Templatetestpath)$posterext") -and $Templatetestpath -ne '\') {
                            Write-Entry -Message "Found Template Poster..." -Path $global:configLogging -Color White -log Info
                            $ManualTestPath = $Templatetestpath
                            $TakeLocal = $true
                            $UsingTemplate = $true
                        }
                        Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineTitleCardFetch -eq 'true') {
                            $LocalAssetMissing = 'true'
                        }
                        Else {
                            $global:IsFallback = $false
                            $global:FallbackText = $null
                            $global:posterurl = $null
                            if (!$Episodepostersearchtext) {
                                Write-Entry -Message "Start Title Card Search for: $global:show_name - $global:SeasonEPNumber" -Path $global:configLogging -Color White -log Info
                                $Episodepostersearchtext = $true
                            }
                            # now search for TitleCards
                            foreach ($provider in $global:ProviderOrder) {
                                switch ($provider) {
                                    'TMDB' {
                                        if ($episode.tmdbid -and !$global:posterurl -and !$global:PlexartworkDownloaded) {
                                            $global:posterurl = GetTMDBTitleCard
                                            if ($global:posterurl -and $global:EffectivePrimaryProvider -ne 'TMDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                    }
                                    'TVDB' {
                                        if ($episode.tvdbid -and !$global:posterurl -and !$global:PlexartworkDownloaded) {
                                            $global:posterurl = GetTVDBTitleCard
                                            if ($global:posterurl -and $global:EffectivePrimaryProvider -ne 'TVDB') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                    }
                                    'MEDIUX' {
                                        if ($episode.tmdbid -and !$global:posterurl -and !$global:PlexartworkDownloaded) {
                                            $global:posterurl = GetMediuxTitleCard
                                            if ($global:posterurl -and $global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                    }
                                    'PLEX' {
                                        if ($ArtUrl -and !$global:posterurl -and !$global:PlexartworkDownloaded) {
                                            GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                            if ($global:PlexartworkDownloaded -eq $true -and $global:EffectivePrimaryProvider -ne 'PLEX') {
                                                $global:IsFallback = $true
                                            }
                                        }
                                    }
                                }
                                if ($global:posterurl -or $global:PlexartworkDownloaded) {
                                    break
                                }
                            }

                            if (!$global:posterurl -and !$global:PlexartworkDownloaded) {
                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                if ($BackgroundFallback -eq 'true') {
                                    Write-Entry -Subtext "Fallback to Show Background..." -Path $global:configLogging -Color DarkMagenta -log Info
                                    foreach ($provider in $global:ProviderOrder) {
                                        switch ($provider) {
                                            'TMDB' {
                                                if ($episode.tmdbid -and !$global:posterurl) {
                                                    $global:posterurl = GetTMDBShowBackground
                                                    if ($global:posterurl) {
                                                        Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                        $global:IsFallback = $true
                                                        $global:FallbackText = 'True-Background'
                                                    }
                                                }
                                            }
                                            'TVDB' {
                                                if ($episode.tvdbid -and !$global:posterurl) {
                                                    $global:posterurl = GetTVDBShowBackground
                                                    if ($global:posterurl) {
                                                        Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                        $global:IsFallback = $true
                                                        $global:FallbackText = 'True-Background'
                                                    }
                                                }
                                            }
                                            'MEDIUX' {
                                                if ($episode.tmdbid -and !$global:posterurl) {
                                                    $global:posterurl = GetMediuxShowBackground
                                                    if ($global:posterurl) {
                                                        Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                        $global:IsFallback = $true
                                                        $global:FallbackText = 'True-Background'
                                                    }
                                                }
                                            }
                                        }
                                        if ($global:posterurl) {
                                            break
                                        }
                                    }
                                }
                            }
                        }
                        if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                            $global:IsTruncated = $null
                            if ($global:ForceTextAssetRestoration -ne $null) {
                                if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                    $global:PosterPreferTextless = $global:OriginalPreferTextless
                                    $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                        $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                        $global:OriginalPreferredLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                    $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                    $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                        $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                        $global:OriginalPreferredBackgroundLanguageOrder = $null
                                    }
                                } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                    $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                    $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                    if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                        $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                        Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                        $global:OriginalPreferredSeasonLanguageOrder = $null
                                    }
                                }
                                $global:ForceTextAssetRestoration = $null
                            }
                            if ($global:ImageProcessing -eq 'true') {
                                if ($TakeLocal) {
                                    Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                        Copy-Item -LiteralPath $_.FullName -Destination $EpisodeImage | Out-Null
                                    }
                                    if ($SkipLocalTCTextAdd -eq 'true' -and -not $UsingTemplate) {
                                        $SkippingText = 'true'
                                    }
                                    Write-Entry -Subtext "Copy local asset to: $EpisodeImage" -Path $global:configLogging -Color Green -log Info
                                }
                                Else {
                                    try {
                                        if (!$global:PlexartworkDownloaded) {
                                            $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $EpisodeImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                        }
                                    }
                                    catch {
                                        if ($_.Exception.Response) {
                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                        }
                                        else {
                                            $statusCode = $_.Exception.Message
                                        }
                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                    }
                                    Write-Entry -Subtext "Title Card url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                    if ($global:posterurl -like 'https://image.tmdb.org*') {
                                        Write-Entry -Subtext "Downloading Title Card from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                        Write-Entry -Subtext "Downloading Title Card from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                        Write-Entry -Subtext "Downloading Title Card from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                        Write-Entry -Subtext "Downloading Title Card from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                    $CommentArguments = "`"$EpisodeImage`" -set `"comment`" `"$titleCardComment`" `"$EpisodeImage`""
                                    $CommentlogEntry = "`"$magick`" $CommentArguments"
                                    $CommentlogEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                    if ($global:ImageMagickError -ne 'true') {
                                        if ($UseTCResolutionOverlays -eq 'true') {
                                            switch -Regex ($global:EPResolution) {
                                                '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $TitleCardoverlay = $4KDoViHDR10TC; break }
                                                '(4K|2160).*(DoVi|Dolby)'                          { $TitleCardoverlay = $4KDoViTC; break }
                                                '(4K|2160).*HDR'                                   { $TitleCardoverlay = $4KHDR10TC; break }
                                                '4K|2160'                                          { $TitleCardoverlay = $4kTC; break }
                                                '1080'                                             { $TitleCardoverlay = $1080pTC; break }
                                                Default                                            { $TitleCardoverlay = $DefaultTitleCardoverlay }
                                            }
                                            Write-Entry -Subtext "  Matched Resolution [$($global:EPResolution)] -> TitleCard overlay: [$([System.IO.Path]::GetFileName("$TitleCardoverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        Else {
                                            $TitleCardoverlay = $DefaultTitleCardoverlay
                                        }
                                        $settings = Get-OverlayAndBorderSettings -AddBorder $LocalAddBorder -AddOverlay $LocalAddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                                        $LocalAddBorder = $settings.Border
                                        $LocalAddOverlay = $settings.Overlay
                                        # Resize Image to 2000x3000 and apply Border and overlay
                                        if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                            $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment `"$TitleCardoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`"$titleCardCommentArg `"$EpisodeImage`""
                                            Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                        }
                                        elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                            $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`"$titleCardCommentArg `"$EpisodeImage`""
                                            Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog | Adding Borders" -Path $global:configLogging -Color White -log Info
                                        }
                                        elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                            $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment `"$TitleCardoverlay`" -gravity south -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                            Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                        }
                                        else {
                                            $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`"$titleCardSpoilerBlurSegment$titleCardCommentArg `"$EpisodeImage`""
                                            Write-Entry -Subtext "Resizing it$titleCardSpoilerBlurLog" -Path $global:configLogging -Color White -log Info
                                        }
                                        $logEntry = "`"$magick`" $Arguments"
                                        $logEntry | Write-MagickLog
                                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                                        if ($SkippingText -ne 'true') {
                                            $SkippingText = Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText
                                        }
                                        if ($SkippingText -eq 'true') {
                                            Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                        }
                                        if ($AddTitleCardEPTitleText -eq 'true' -and $SkippingText -eq 'false' -and -not $hideTitleCardSpoilerEPTitle) {
                                            if ($TitleCardEPTitlefontAllCaps -eq 'true') {
                                                $global:EPTitle = $global:EPTitle.ToUpper()
                                            }
                                            $global:EPTitle = $global:EPTitle -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                            if ($global:direction -eq "RTL") {
                                                $TitleCardfontImagemagick = $RTLfontImagemagick
                                            }
                                            # Loop through each symbol and replace it with a newline
                                            if ($NewLineOnSpecificSymbols -eq 'true') {
                                                foreach ($symbol in $NewLineSymbols) {
                                                    # Replace the symbol with a newline
                                                    $replacementString = "`n"

                                                    # Check if the symbol should be kept
                                                    $keepThisSymbol = $false
                                                    if ($null -ne $SymbolsToKeepOnNewLine) {
                                                        # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                        foreach ($k in $SymbolsToKeepOnNewLine) {
                                                            # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                            if ($symbol -like "*$k*") {
                                                                $keepThisSymbol = $true
                                                                break # Match found, no need to keep checking
                                                            }
                                                        }
                                                    }

                                                    # If it's a "keep" symbol, change the replacement string
                                                    if ($keepThisSymbol) {
                                                        # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                        $replacementString = $symbol + "`n"
                                                    }
                                                    $global:EPTitle = $global:EPTitle -replace [regex]::Escape($symbol), $replacementString
                                                }
                                            }
                                            if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                $properties = $NewLineWords.PSObject.Properties.Name

                                                # Check if properties exist and the list is not empty
                                                if ($null -ne $properties -and $properties.Count -gt 0) {
                                                    foreach ($wordKey in $properties) {
                                                        $replacementValue = $NewLineWords.$wordKey

                                                        # Using [regex]::Escape handles any special characters in the word keys
                                                        $global:EPTitle = $global:EPTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                    }
                                                }
                                            }
                                            $joinedTitlePointSize = $global:EPTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                            $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPTitleMaxWidth  -box_height $TitleCardEPTitleMaxHeight -min_pointsize $TitleCardEPTitleminPointSize -max_pointsize $TitleCardEPTitlemaxPointSize -lineSpacing $TitleCardEPTitlelineSpacing -strokeWidth $(if ($AddTitleCardEPTitleTextStroke -eq 'true') { $TitleCardEPTitlestrokewidth } else { 0 })
                                            if ($global:IsTruncated -ne $true) {
                                                Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                # Add Stroke
                                                if ($AddTitleCardEPTitleTextStroke -eq 'true') {
                                                    $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPTitleboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlestrokecolor`" -stroke `"$TitleCardEPTitlestrokecolor`" -strokewidth `"$TitleCardEPTitlestrokewidth`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -stroke none -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                }
                                                Else {
                                                    $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                }

                                                Write-Entry -Subtext "Applying EPTitle text: `"$global:EPTitle`"" -Path $global:configLogging -Color White -log Info
                                                $logEntry = "`"$magick`" $Arguments"
                                                $logEntry | Write-MagickLog
                                                InvokeMagickCommand -Command $magick -Arguments $Arguments
                                            }
                                        }
                                        elseif ($AddTitleCardEPTitleText -eq 'true' -and $SkippingText -eq 'false' -and $hideTitleCardSpoilerEPTitle) {
                                            Write-Entry -Subtext "Skipping episode title text because Spoiler Blur Hide Title Text is enabled." -Path $global:configLogging -Color Cyan -log Info
                                        }
                                        if ($AddTitleCardEPText -eq 'true' -and $SkippingText -eq 'false') {
                                            if ($TitleCardEPfontAllCaps -eq 'true') {
                                                $global:SeasonEPNumber = $global:SeasonEPNumber.ToUpper()
                                            }
                                            $global:SeasonEPNumber = $global:SeasonEPNumber -replace 'â€ž', '''' -replace 'â€', '"' -replace 'â€œ', '''' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                                            $joinedTitlePointSize = $global:SeasonEPNumber -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                                            $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPMaxWidth  -box_height $TitleCardEPMaxHeight -min_pointsize $TitleCardEPminPointSize -max_pointsize $TitleCardEPmaxPointSize -lineSpacing $TitleCardEPlineSpacing -strokeWidth $(if ($AddTitleCardTextStroke -eq 'true') { $TitleCardstrokewidth } else { 0 })
                                            if ($global:IsTruncated -ne $true) {
                                                Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                # Add Stroke
                                                if ($AddTitleCardTextStroke -eq 'true') {
                                                    $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardstrokecolor`" -stroke `"$TitleCardstrokecolor`" -strokewidth `"$TitleCardstrokewidth`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPfontcolor`" -stroke none -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                }
                                                Else {
                                                    $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPfontcolor`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite$titleCardCommentArg `"$EpisodeImage`""
                                                }

                                                Write-Entry -Subtext "Applying SeasonEPNumber text: `"$global:SeasonEPNumber`"" -Path $global:configLogging -Color White -log Info
                                                $logEntry = "`"$magick`" $Arguments"
                                                $logEntry | Write-MagickLog
                                                InvokeMagickCommand -Command $magick -Arguments $Arguments
                                            }
                                        }
                                    }
                                }
                            }
                            Else {
                                if ($TakeLocal) {
                                    Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                        Copy-Item -LiteralPath $_.FullName -Destination $EpisodeImage | Out-Null
                                    }
                                    if ($SkipLocalTCTextAdd -eq 'true' -and -not $UsingTemplate) {
                                        $SkippingText = 'true'
                                    }
                                    Write-Entry -Subtext "Copy local asset to: $EpisodeImage" -Path $global:configLogging -Color Green -log Info
                                }
                                Else {
                                    try {
                                        if (!$global:PlexartworkDownloaded) {
                                            $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $EpisodeImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                        }
                                    }
                                    catch {
                                        if ($_.Exception.Response) {
                                            $statusCode = $_.Exception.Response.StatusCode.value__
                                        }
                                        else {
                                            $statusCode = $_.Exception.Message
                                        }
                                        Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - download failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                    }
                                    Write-Entry -Subtext "Title Card url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                    if ($global:posterurl -like 'https://image.tmdb.org*') {
                                        Write-Entry -Subtext "Downloading Title Card from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TMDBAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                        Write-Entry -Subtext "Downloading Title Card from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:TVDBAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                        Write-Entry -Subtext "Downloading Title Card from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        $global:AssetTextLang = $global:MediuxAssetTextLang
                                        if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                    if ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                        Write-Entry -Subtext "Downloading Title Card from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                        if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                            $global:IsFallback = $true
                                        }
                                    }
                                }
                                if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                    # Resize Image to 2000x3000
                                    $Resizeargument = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$EpisodeImage`""
                                    Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                    $logEntry = "`"$magick`" $Resizeargument"
                                    $logEntry | Write-MagickLog
                                    InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                                }
                            }
                            if ($global:ImageMagickError -ne 'true') {
                                if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                    # Move file back to original naming with Brackets.
                                    if ($global:IsTruncated -ne $true) {
                                        if ($UseOtherMediaServer -eq 'true' -and $global:episodeid) {
                                            Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($global:episodeid)" -Path $global:configLogging -Color Cyan -log Debug
                                            UploadOtherMediaServerArtwork -itemId $global:episodeid -imageType "Primary" -imagePath $EpisodeImage
                                        }
                                        if ($Upload2Plex -eq 'true') {
                                            try {
                                                Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                # Verify variables before uploading
                                                Write-Entry -Subtext "EpisodeImage: $EpisodeImage" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "RatingKey: $($global:episode_ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                $uri = "$PlexUrl/library/metadata/$($global:episode_ratingkey)/posters"
                                                Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                # Try uploading, capturing the response in detail
                                                $Upload = Invoke-WebRequest -Uri $uri `
                                                    -Method Post `
                                                    -Headers $extraPlexHeaders `
                                                    -InFile ([Management.Automation.WildcardPattern]::Escape($EpisodeImage)) `
-ContentType 'image/jpeg' `
                                                    -SkipHttpErrorCheck `
                                                    -ErrorAction Stop

                                                if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                    Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                    Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                }
                                                else {
                                                    Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                    Write-Entry -Subtext "$Titletext | TitleCard successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                    $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                                }
                                            }
                                            catch {
                                                Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                $global:errorCount = Increment-GlobalStat 'errorCount'
                                                Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                            }
                                        }
                                        try {
                                            $EpisodeTargetDir = Split-Path -Path $EpisodeImageoriginal -Parent
                                            if ($EpisodeTargetDir -and -not (Test-Path -LiteralPath $EpisodeTargetDir)) {
                                                New-Item -ItemType Directory -Path $EpisodeTargetDir -Force | Out-Null
                                            }
                                            # Attempt to move the item
                                            Move-Item -LiteralPath $EpisodeImage -Destination $EpisodeImageoriginal -Force -ErrorAction Stop
                                            if ($needsSpoilerBlurRebuild -and $existingTcAssetPath -and -not [string]::Equals($existingTcAssetPath, $EpisodeImageoriginal, [System.StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $existingTcAssetPath)) {
                                                Remove-Item -LiteralPath $existingTcAssetPath -Force -ErrorAction SilentlyContinue
                                            }
                                            if ($applyTitleCardSpoilerBlur -and $SpoilerBlurFlagPath -and -not (Test-Path -LiteralPath $SpoilerBlurFlagPath)) {
                                                $flagParent = Split-Path -Path $SpoilerBlurFlagPath -Parent
                                                if ($flagParent -and -not (Test-Path -LiteralPath $flagParent)) {
                                                    New-Item -ItemType Directory -Path $flagParent -Force -ErrorAction SilentlyContinue | Out-Null
                                                }
                                                New-Item -ItemType File -Path $SpoilerBlurFlagPath -Force -ErrorAction SilentlyContinue | Out-Null
                                            }

                                            # Log success if move was successful
                                            Write-Entry -Subtext "Added: $EpisodeImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                        }
                                        catch {
                                            # Log the error if the move operation fails
                                            Write-Entry -Subtext "Failed to move $EpisodeImage to $EpisodeImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                            Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - failed to move file. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                        }
                                        Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                        $global:EpisodeCount = Increment-GlobalStat 'EpisodeCount'
                                        $global:posterCount = Increment-GlobalStat 'posterCount'
                                    }
                                    Else {
                                        Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                    }
                                    $episodetemp = New-Object psobject
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($global:FileNaming + " | " + $global:EPTitle)
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Episode'
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($episode.RootFoldername)
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($episode.'Library Name')
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback -and $global:FallbackText) { $global:FallbackText } elseif ($global:IsFallback -and !$global:FallbackText) { 'true' } Else { 'false' })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $EpisodeImage } Else { $global:posterurl })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($episode.tmdbid) { $episode.tmdbid } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($episode.tvdbid) { $episode.tvdbid } Else { "false" })
                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($episode.imdbid) { $episode.imdbid } Else { "false" })
                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                        'TMDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        'FANART' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        'TVDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        'MEDIUX' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                        Default { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                    }
                                    # Export the array to a CSV file
                                    $episodetemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                    if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $episodetemp.Type -title $($global:show_name + " | " + $episodetemp.Title) -Lib $episodetemp.LibraryName -DLSource $episodetemp.'Download Source' -lang $episodetemp.Language -favurl $episodetemp.'Fav Provider Link' -fallback $episodetemp.Fallback -Truncated $episodetemp.TextTruncated -ImagePath $(if ($EpisodeImageoriginal -and (Test-Path -LiteralPath $EpisodeImageoriginal -PathType Leaf)) { $EpisodeImageoriginal } else { $EpisodeImage }) }
                                }
                            }
                        }
                        Elseif ($LocalAssetMissing -eq 'true') {
                            Write-Entry -Subtext "Skipping [$global:show_name - $global:SeasonEPNumber] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                        }
                        Else {
                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - no artwork URL. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                            if ($global:BackgroundOnlyTextless) {
                                $episodetemp = New-Object psobject
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($global:FileNaming + " | " + $global:EPTitle)
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Episode'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($episode.RootFoldername)
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($episode.'Library Name')
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($episode.tmdbid) { $episode.tmdbid } Else { "false" })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($episode.tvdbid) { $episode.tvdbid } Else { "false" })
                                $episodetemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($episode.imdbid) { $episode.imdbid } Else { "false" })
                                switch -Wildcard ($global:EffectivePrimaryProvider) {
                                    'TMDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    'FANART' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    'TVDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    'MEDIUX' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                    Default { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                }

                                # Export the array to a CSV file
                                $episodetemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $episodetemp.Type -title $($global:show_name + " | " + $episodetemp.Title) -Lib $episodetemp.LibraryName -DLSource $episodetemp.'Download Source' -lang $episodetemp.Language -favurl $episodetemp.'Fav Provider Link' -fallback $episodetemp.Fallback -Truncated $episodetemp.TextTruncated }
                            }

                        }

                    } else {
                        if ($global:UploadExistingAssets -eq 'true') {
                            if ($global:PlexTitleCardUrl -like "/library/*") {
                                $Arturl = $plexurl + $global:PlexTitleCardUrl
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                try {
                                    GetPlexArtwork -Type " $Titletext | $global:FileNaming Artwork." -ArtUrl $Arturl -TempImage $EpisodeImage
                                    if ($global:PlexartworkDownloaded -eq 'true') {
                                        Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                        # Verify variables before uploading
                                        Write-Entry -Subtext "EpisodeImage: $EpisodeImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "RatingKey: $($global:episode_ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                        Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                        $uri = "$PlexUrl/library/metadata/$($global:episode_ratingkey)/posters"
                                        Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                        # Try uploading, capturing the response in detail
                                        $Upload = Invoke-WebRequest -Uri $uri `
                                            -Method Post `
                                            -Headers $extraPlexHeaders `
                                            -InFile ([Management.Automation.WildcardPattern]::Escape($EpisodeImageoriginal)) `
-ContentType 'image/jpeg' `
                                            -SkipHttpErrorCheck `
                                            -ErrorAction Stop

                                        if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                            Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                            Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                        }
                                        else {
                                            Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                            Write-Entry -Subtext "$Titletext | TitleCard successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                            $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                        }
                                        $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                    }
                                }
                                catch {
                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                    Write-Entry -Subtext "[ERROR-HERE] Title card for '$($episode.'Show Name') S$global:season_number E$global:episodenumber' - upload failed. errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                }
                            }
                            elseif ($global:episodeid) {
                                Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                UploadOtherMediaServerArtwork -itemId $global:episodeid -imageType "Primary" -imagePath $EpisodeImageoriginal
                            }
                            if (Test-Path $EpisodeImage -ErrorAction SilentlyContinue) {
                                Remove-Item -LiteralPath $EpisodeImage | Out-Null
                                Write-Entry -Message "Deleting Temp Image: $EpisodeImage" -Path $global:configLogging -Color White -log Info
                            }
                        }
                        Else {
                            if ($show_skipped -eq 'true' ) {
                                Write-Entry -Subtext "Already exists: $EpisodeImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                            }
                        }
                    }
                }
            }
        }
                            if ($false) {
                                for ($i = 0; $i -lt $global:episode_numbers.Count; $i++) {
                                    $SkippingText = 'false'

                                    $global:AssetTextLang = $null
                                    $global:TMDBAssetTextLang = $null
                                    $global:FANARTAssetTextLang = $null
                                    $global:TVDBAssetTextLang = $null
                                    $global:TMDBAssetChangeUrl = $null
                                    $global:FANARTAssetChangeUrl = $null
                                    $global:TVDBAssetChangeUrl = $null
                                    $global:PosterWithText = $null
                                    $global:Fallback = $null
                                    $global:IsFallback = $null
                                    $global:FallbackText = $null
                                    $global:ImageMagickError = $null
                                    $global:TextlessPoster = $null
                                    $global:posterurl = $null
                                    $Episodepostersearchtext = $null
                                    $ExifFound = $null
                                    $global:PlexartworkDownloaded = $null
                                    $value = $null
                                    $magickcommand = $null
                                    $Arturl = $null
                                    $TakeLocal = $null
                                    $LocalAssetMissing = $null
                                    $LocalAddOverlay = $AddTitleCardOverlay
                                    $LocalAddBorder = $AddTitleCardBorder
                                    if ($global:PlexTitleCardUrls.Count -gt $i -and $null -ne $global:PlexTitleCardUrls[$i]) { $global:PlexTitleCardUrl = $($global:PlexTitleCardUrls[$i].Trim()) } else { $global:PlexTitleCardUrl = $null }
                                    if ($global:episode_ratingkeys.Count -gt $i -and $null -ne $global:episode_ratingkeys[$i]) { $global:episode_ratingkey = $($global:episode_ratingkeys[$i].Trim()) } else { $global:episode_ratingkey = $null }
                                    if ($global:episode_ids.Count -gt $i -and $null -ne $global:episode_ids[$i]) { $global:episodeid = $($global:episode_ids[$i].Trim()) } else { $global:episodeid = $null }
                                    if ($global:episode_ids.Count -gt $i -and $null -ne $global:episode_ids[$i]) { $global:episodeid = $($global:episode_ids[$i].Trim()) } else { $global:episodeid = $null }
                                    if ($global:titles.Count -gt $i -and $null -ne $global:titles[$i]) { $global:EPTitle = $($global:titles[$i].Trim()) } else { $global:EPTitle = $null }
                                    if ($global:EPResolutions.Count -gt $i -and $null -ne $global:EPResolutions[$i]) { $global:EPResolution = $($global:EPResolutions[$i].Trim()) } else { $global:EPResolution = $null }
                                    if ($global:episode_numbers.Count -gt $i -and $null -ne $global:episode_numbers[$i]) { $global:episodenumber = $($global:episode_numbers[$i].Trim()) } else { $global:episodenumber = $null }
                                    if ([string]::IsNullOrWhiteSpace($global:episodenumber)) {
                                        Write-Entry -Subtext "Skipping title card entry at index [$i] because episode number is missing." -Path $global:configLogging -Color Yellow -log Warning
                                        continue
                                    }
                                    $seasonNumberText = [string]$global:season_number
                                    $episodeNumberText = [string]$global:episodenumber
                                    $global:FileNaming = "S" + $seasonNumberText.PadLeft(2, '0') + "E" + $episodeNumberText.PadLeft(2, '0')
                                    $bullet = [char]0x2022
                                    $global:SeasonEPNumber = "$SeasonTCText $global:season_number $bullet $EpisodeTCText $global:episodenumber"

                                    if ($LibraryFolders -eq 'true') {
                                        $EpisodeImageoriginal = "$EntryDir\$global:FileNaming.jpg"
                                        $TestPath = $EntryDir
                                        $ManualTestDir = $ManualEntryDir
                                        $Testfile = "$global:FileNaming"
                                        $TestfileTemplate = "EpisodeTemplate"
                                    }
                                    Else {
                                        if ($episode.extraFolder) {
                                            $EpisodeImageoriginal = "$AssetPath\$($episode.extraFolder)\$($episode.RootFoldername)_$global:FileNaming.jpg"
                                        }
                                        Else {
                                            $EpisodeImageoriginal = "$AssetPath\$($episode.RootFoldername)_$global:FileNaming.jpg"
                                        }
                                        $TestPath = $AssetPath
                                        $ManualTestDir = $ManualPath
                                        $Testfile = "$($episode.RootFoldername)_$global:FileNaming"
                                        $TestfileTemplate = "$($episode.RootFoldername)_EpisodeTemplate"
                                    }

                                    if ($Platform -eq 'Docker' -or $Platform -eq 'Linux' -or $Platform -eq 'macOS') {
                                        $hashtestpath = ($TestPath + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                                        $EpisodeImageoriginal = ($EpisodeImageoriginal).Replace('\', '/').Replace('./', '/')
                                        $Manualtestpath = ($ManualTestDir + "/" + $Testfile).Replace('\', '/').Replace('./', '/')
                                        $Templatetestpath = ($ManualTestDir + "/" + $TestfileTemplate).Replace('\', '/').Replace('./', '/')
                                    }
                                    else {
                                        $fullTestPath = Resolve-Path -LiteralPath $TestPath -ErrorAction SilentlyContinue
                                        $fullManualTestPath = Resolve-Path -LiteralPath $ManualTestDir -ErrorAction SilentlyContinue
                                        if ($fullTestPath) {
                                            $hashtestpath = ($fullTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                                        }
                                        Else {
                                            $hashtestpath = ($TestPath + "\" + $Testfile).Replace('/', '\')
                                        }
                                        if ($fullManualTestPath) {
                                            $Manualtestpath = ($fullManualTestPath.ProviderPath + "\" + $Testfile).Replace('/', '\')
                                            $Templatetestpath = ($fullManualTestPath.ProviderPath + "\" + $TestfileTemplate).Replace('/', '\')
                                        }
                                        Else {
                                            $Manualtestpath = ($ManualTestDir + "\" + $Testfile).Replace('/', '\')
                                            $Templatetestpath = ($ManualTestDir + "\" + $TestfileTemplate).Replace('/', '\')
                                        }
                                    }
                                    $ManualTestPath = $Manualtestpath

                                    $EpisodeImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$($episode.RootFoldername)_$global:FileNaming.jpg"
                                    $EpisodeImage = $EpisodeImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')
                                    $cjkTitlePattern = '[\p{IsHiragana}\p{IsKatakana}\p{IsCJKUnifiedIdeographs}\p{IsThai}]'

                                    # Pre-check the title against skipwords
                                    $matchedWord = $null
                                    $matchedText = $null
                                    foreach ($word in $SkipWords) {
                                        if ($word -match '^/(.+)/$') {
                                            if ($global:EPTitle -match $matches[1]) {
                                                $matchedWord = $word
                                                $matchedText = $matches[0]
                                                break # Stop checking once we find a match
                                            }
                                        } else {
                                            if ($global:EPTitle -match "^$([regex]::Escape($word))") {
                                                $matchedWord = $word
                                                $matchedText = $matches[0]
                                                break # Stop checking once we find a match
                                            }
                                        }
                                    }

                                    if ($SkipTBA -eq 'true' -and $matchedWord) {
                                        Write-Entry -Subtext "Skipping $global:FileNaming of $global:show_name because Title matches '$matchedText'" -Path $global:configLogging -Color Yellow -log Warning
                                        $global:SkipTBACount = Increment-GlobalStat 'SkipTBACount'
                                    }
                                    Elseif ($SkipJapTitle -eq 'true' -and $global:EPTitle -match $cjkTitlePattern) {
                                        Write-Entry -Subtext "Skipping $global:FileNaming of $global:show_name because Title contains Jap/Chinese Chars" -Path $global:configLogging -Color Yellow -log Warning
                                        $global:SkipJapTitleCount = Increment-GlobalStat 'SkipJapTitleCount'
                                    }
                                    Else {
                                        $checkedItems.Add($hashtestpath)

                                        if ((($Mode -in @('tautulli', 'arr') -or $global:Mode -in @('tautulli', 'arr')) -and "$FileTestOnTrigger".ToLower() -eq 'false') -or (-not $directoryHashtable.ContainsKey("$hashtestpath"))) {
                                            $Arturl = $null
                                            if ($global:PlexTitleCardUrl -like "/library/*") {
                                                $Arturl = $plexurl + $global:PlexTitleCardUrl
                                            }
                                            foreach ($ext in @('.jpg', '.jpeg', '.png', '.webp', '.bmp')) {
                                                $manualFile = "$Manualtestpath$ext"
                                                $templateFile = "$Templatetestpath$ext"
                                                $filePath = $null

                                                if (Test-Path -LiteralPath $manualFile) {
                                                    $filePath = $manualFile
                                                }
                                                elseif (Test-Path -LiteralPath $templateFile) {
                                                    $filePath = $templateFile
                                                }

                                                if ($filePath) {
                                                    Write-Entry -Message "Local file exists: $filePath" -Path $global:configLogging -Color Cyan -log Debug
                                                    $posterext = $ext
                                                    break
                                                }
                                            }
                                            $UsingTemplate = $false
                                            if ((Test-Path -LiteralPath "$($Manualtestpath)$posterext") -and $Manualtestpath -ne '\') {
                                                Write-Entry -Message "Found Manual Title Card for: $global:show_name - $global:SeasonEPNumber" -Path $global:configLogging -Color White -log Info
                                                $ManualTestPath = $Manualtestpath
                                                $TakeLocal = $true
                                            }
                                            elseif ((Test-Path -LiteralPath "$($Templatetestpath)$posterext") -and $Templatetestpath -ne '\') {
                                                Write-Entry -Message "Found Template Poster..." -Path $global:configLogging -Color White -log Info
                                                $ManualTestPath = $Templatetestpath
                                                $TakeLocal = $true
                                                $UsingTemplate = $true
                                            }
                                            Elseif ($global:DisableOnlineAssetFetch -eq 'true' -or $global:DisableOnlineTitleCardFetch -eq 'true') {
                                                $LocalAssetMissing = 'true'
                                            }
                                            Else {
                                                if (!$Episodepostersearchtext) {
                                                    Write-Entry -Message "Start Title Card Search for: $global:show_name - $global:SeasonEPNumber" -Path $global:configLogging -Color White -log Info
                                                    $global:IsFallback = $false
                                                    $global:FallbackText = $null
                                                    $Episodepostersearchtext = $true
                                                }
                                                $global:IsFallback = $false
                                                $global:FallbackText = $null
                                                # now search for TitleCards
                                                if ($global:EffectivePrimaryProvider -eq 'TMDB') {
                                                    if ($episode.tmdbid) {
                                                        $global:posterurl = GetTMDBTitleCard
                                                        if (!$global:posterurl) {
                                                            $global:IsFallback = $true
                                                            $global:posterurl = GetTVDBTitleCard
                                                            if ($global:posterurl) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if (!$global:posterurl) {
                                                            $global:IsFallback = $true
                                                            if ($ArtUrl) {
                                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                                            }
                                                            Else {
                                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                                            }
                                                            if (!$global:posterurl) {
                                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                            }
                                                        }
                                                        if (!$global:posterurl -and $BackgroundFallback -eq 'true') {
                                                            # Lets just try to grab a background poster.
                                                            Write-Entry -Subtext "Fallback to Show Background..." -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:posterurl = GetTMDBShowBackground
                                                            if ($global:posterurl) {
                                                                Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                                $global:IsFallback = $true
                                                                $global:FallbackText = 'True-Background'
                                                            }
                                                            Else {
                                                                # Lets just try to grab a background poster.
                                                                $global:posterurl = GetTVDBShowBackground
                                                                if ($global:posterurl) {
                                                                    Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                                    $global:IsFallback = $true
                                                                    $global:FallbackText = 'True-Background'
                                                                }
                                                            }
                                                        }
                                                    }
                                                    else {
                                                        Write-Entry -Subtext "Can't search on TMDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning
                                                        $global:posterurl = GetTVDBTitleCard
                                                        if (!$global:posterurl) {
                                                            $global:IsFallback = $true
                                                            if ($ArtUrl) {
                                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                                            }
                                                            Else {
                                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                                            }
                                                            if (!$global:posterurl) {
                                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                            }
                                                        }
                                                        if (!$global:posterurl -and $BackgroundFallback -eq 'true') {
                                                            Write-Entry -Subtext "No Title Cards for this Episode on TVDB or TMDB..." -Path $global:configLogging -Color Red -log Error
                                                            # Lets just try to grab a background poster.
                                                            Write-Entry -Subtext "Fallback to Show Background..." -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:posterurl = GetTVDBShowBackground
                                                            if ($global:posterurl) {
                                                                Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                                $global:IsFallback = $true
                                                                $global:FallbackText = 'True-Background'
                                                            }
                                                        }
                                                    }
                                                }
                                                Else {
                                                    if ($episode.tvdbid) {
                                                        $global:posterurl = GetTVDBTitleCard
                                                        if (!$global:posterurl -or $global:Fallback -eq "TMDB") {
                                                            $global:posterurl = GetTMDBTitleCard
                                                            if ($global:EffectivePrimaryProvider -ne 'TMDB' -and $global:posterurl) {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if (!$global:posterurl) {
                                                            $global:IsFallback = $true
                                                            if ($ArtUrl) {
                                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                                            }
                                                            Else {
                                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                                            }
                                                            if (!$global:posterurl) {
                                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                            }
                                                        }
                                                        if (!$global:posterurl -and $BackgroundFallback -eq 'true') {
                                                            # Lets just try to grab a background poster.
                                                            Write-Entry -Subtext "Fallback to Show Background..." -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:posterurl = GetTVDBShowBackground
                                                            if ($global:posterurl) {
                                                                Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                                $global:IsFallback = $true
                                                                $global:FallbackText = 'True-Background'
                                                            }
                                                            Else {
                                                                # Lets just try to grab a background poster.
                                                                $global:posterurl = GetTMDBShowBackground
                                                                if ($global:posterurl) {
                                                                    Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                                    $global:IsFallback = $true
                                                                    $global:FallbackText = 'True-Background'
                                                                }
                                                            }
                                                        }
                                                    }
                                                    else {
                                                        Write-Entry -Subtext "Can't search on TVDB, missing ID..." -Path $global:configLogging -Color Yellow -log Warning
                                                        $global:posterurl = GetTMDBTitleCard
                                                        if ($global:EffectivePrimaryProvider -ne 'TMDB' -and $global:posterurl) {
                                                            $global:IsFallback = $true
                                                        }
                                                        if (!$global:posterurl) {
                                                            $global:IsFallback = $true
                                                            if ($ArtUrl) {
                                                                GetPlexArtwork -Type ": $global:show_name 'Season $global:season_number - Episode $global:episodenumber' Title Card" -ArtUrl $ArtUrl -TempImage $EpisodeImage
                                                            }
                                                            Else {
                                                                Write-Entry -Subtext "Plex TitleCard Url empty, cannot search on plex, likely there is no artwork on plex..." -Path $global:configLogging -Color Yellow -log Warning
                                                            }
                                                            if (!$global:posterurl) {
                                                                Write-Entry -Subtext "Could not find a TitleCard on any site" -Path $global:configLogging -Color Red -log Error
                                                            }
                                                        }
                                                        if (!$global:posterurl -and $BackgroundFallback -eq 'true') {
                                                            # Lets just try to grab a background poster.
                                                            Write-Entry -Subtext "Fallback to Show Background..." -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:posterurl = GetTMDBShowBackground
                                                            if ($global:posterurl) {
                                                                Write-Entry -Subtext "Using the Show Background Poster as TitleCard Fallback..." -Path $global:configLogging -Color Yellow -log Warning
                                                                $global:IsFallback = $true
                                                                $global:FallbackText = 'True-Background'
                                                            }
                                                        }
                                                    }
                                                }
                                            }
                                            if ($global:posterurl -or $global:PlexartworkDownloaded -or $TakeLocal) {
                                                $global:IsTruncated = $null
                                                if ($global:ForceTextAssetRestoration -ne $null) {
                                                    if ($global:ForceTextAssetRestoration -eq '$global:PosterPreferTextless') {
                                                        $global:PosterPreferTextless = $global:OriginalPreferTextless
                                                        $global:PosterOnlyTextless = $global:OriginalOnlyTextless
                                                        if ($null -ne $global:OriginalPreferredLanguageOrder) {
                                                            $global:PreferredLanguageOrder = $global:OriginalPreferredLanguageOrder
                                                            Initialize-LanguageSettings -SettingName "PreferredLanguageOrder" -Label "Poster" -Default $global:OriginalPreferredLanguageOrder
                                                            $global:OriginalPreferredLanguageOrder = $null
                                                        }
                                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:BackgroundPreferTextless') {
                                                        $global:BackgroundPreferTextless = $global:OriginalPreferTextless
                                                        $global:BackgroundOnlyTextless = $global:OriginalOnlyTextless
                                                        if ($null -ne $global:OriginalPreferredBackgroundLanguageOrder) {
                                                            $global:PreferredBackgroundLanguageOrder = $global:OriginalPreferredBackgroundLanguageOrder
                                                            Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background" -Default $global:OriginalPreferredBackgroundLanguageOrder
                                                            $global:OriginalPreferredBackgroundLanguageOrder = $null
                                                        }
                                                    } elseif ($global:ForceTextAssetRestoration -eq '$global:SeasonPosterPreferTextless') {
                                                        $global:SeasonPosterPreferTextless = $global:OriginalPreferTextless
                                                        $global:SeasonPosterOnlyTextless = $global:OriginalOnlyTextless
                                                        if ($null -ne $global:OriginalPreferredSeasonLanguageOrder) {
                                                            $global:PreferredSeasonLanguageOrder = $global:OriginalPreferredSeasonLanguageOrder
                                                            Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder" -Label "SeasonPoster" -Default $global:OriginalPreferredSeasonLanguageOrder
                                                            $global:OriginalPreferredSeasonLanguageOrder = $null
                                                        }
                                                    }
                                                    $global:ForceTextAssetRestoration = $null
                                                }
                                                if ($global:ImageProcessing -eq 'true') {
                                                    if ($TakeLocal) {
                                                        Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                                            Copy-Item -LiteralPath $_.FullName -Destination $EpisodeImage | Out-Null
                                                        }
                                                        if ($SkipLocalTCTextAdd -eq 'true' -and -not $UsingTemplate) {
                                                            $SkippingText = 'true'
                                                        }
                                                        Write-Entry -Subtext "Copy local asset to: $EpisodeImage" -Path $global:configLogging -Color Green -log Info
                                                    }
                                                    Else {
                                                        try {
                                                            if (!$global:PlexartworkDownloaded) {
                                                                $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $EpisodeImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                            }
                                                        }
                                                        catch {
                                                            if ($_.Exception.Response) {
                                                                $statusCode = $_.Exception.Response.StatusCode.value__
                                                            }
                                                            else {
                                                                $statusCode = $_.Exception.Message
                                                            }
                                                            Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                                        }
                                                        Write-Entry -Subtext "Title Card url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                                        if ($global:posterurl -like 'https://image.tmdb.org*') {
                                                            Write-Entry -Subtext "Downloading Title Card from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                                            if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                                            Write-Entry -Subtext "Downloading Title Card from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                                            Write-Entry -Subtext "Downloading Title Card from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                                            if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                                            Write-Entry -Subtext "Downloading Title Card from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                    }
                                                    if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                                        $CommentArguments = "`"$EpisodeImage`" -set `"comment`" `"created with posterizarr`" `"$EpisodeImage`""
                                                        $CommentlogEntry = "`"$magick`" $CommentArguments"
                                                        $CommentlogEntry | Write-MagickLog
                                                        InvokeMagickCommand -Command $magick -Arguments $CommentArguments
                                                        if ($global:ImageMagickError -ne 'true') {
                                                            if ($UseTCResolutionOverlays -eq 'true') {
                                                                switch -Regex ($global:EPResolution) {
                                                                    '(4K|2160).*((DoVi|Dolby).*HDR|HDR.*(DoVi|Dolby))' { $TitleCardoverlay = $4KDoViHDR10TC; break }
                                                                    '(4K|2160).*(DoVi|Dolby)'                          { $TitleCardoverlay = $4KDoViTC; break }
                                                                    '(4K|2160).*HDR'                                   { $TitleCardoverlay = $4KHDR10TC; break }
                                                                    '4K|2160'                                          { $TitleCardoverlay = $4kTC; break }
                                                                    '1080'                                             { $TitleCardoverlay = $1080pTC; break }
                                                                    Default                                            { $TitleCardoverlay = $DefaultTitleCardoverlay }
                                                                }
                                                                Write-Entry -Subtext "  Matched Resolution [$($global:EPResolution)] -> TitleCard overlay: [$([System.IO.Path]::GetFileName("$TitleCardoverlay"))]" -Path $global:configLogging -Color Cyan -log Debug
                                                            }
                                                            Else {
                                                                $TitleCardoverlay = $DefaultTitleCardoverlay
                                                            }
                                                            $settings = Get-OverlayAndBorderSettings -AddBorder $LocalAddBorder -AddOverlay $LocalAddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                                                            $LocalAddBorder = $settings.Border
                                                            $LocalAddOverlay = $settings.Overlay
                                                            # Resize Image to 2000x3000 and apply Border and overlay
                                                            if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$TitleCardoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`" `"$EpisodeImage`""
                                                                Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                                            }
                                                            elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`" `"$EpisodeImage`""
                                                                Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                                                            }
                                                            elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$TitleCardoverlay`" -gravity south -quality $global:outputQuality -composite `"$EpisodeImage`""
                                                                Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                                                            }
                                                            else {
                                                                $Arguments = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$EpisodeImage`""
                                                                Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                                                            }
                                                            $logEntry = "`"$magick`" $Arguments"
                                                            $logEntry | Write-MagickLog
                                                            InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                            if ($SkippingText -ne 'true') {
                                                                $SkippingText = Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText
                                                            }
                                                            if ($SkippingText -eq 'true') {
                                                                Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
                                                            }
                                                            if ($AddTitleCardEPTitleText -eq 'true' -and $SkippingText -eq 'false') {
                                                                if ($TitleCardEPTitlefontAllCaps -eq 'true') {
                                                                    $global:EPTitle = $global:EPTitle.ToUpper()
                                                                }
                                                                $global:EPTitle = $global:EPTitle -replace 'â€ž', '"' -replace 'â€', '"' -replace 'â€œ', '"' -replace '"', '""' -replace '`', ''
                                                                if ($global:direction -eq "RTL") {
                                                                    $TitleCardfontImagemagick = $RTLfontImagemagick
                                                                }
                                                                # Loop through each symbol and replace it with a newline
                                                                if ($NewLineOnSpecificSymbols -eq 'true') {
                                                                    foreach ($symbol in $NewLineSymbols) {
                                                                        # Replace the symbol with a newline
                                                                        $replacementString = "`n"

                                                                        # Check if the symbol should be kept
                                                                        $keepThisSymbol = $false
                                                                        if ($null -ne $SymbolsToKeepOnNewLine) {
                                                                            # Loop through all items in $SymbolsToKeepOnNewLine (in case it's an array like [':', '!'])
                                                                            foreach ($k in $SymbolsToKeepOnNewLine) {
                                                                                # Check if the $symbol (e.g., ": ") contains the $k character (e.g., ":")
                                                                                if ($symbol -like "*$k*") {
                                                                                    $keepThisSymbol = $true
                                                                                    break # Match found, no need to keep checking
                                                                                }
                                                                            }
                                                                        }

                                                                        # If it's a "keep" symbol, change the replacement string
                                                                        if ($keepThisSymbol) {
                                                                            # Replace ": " with ": \n" (keeps the symbol, adds newline after)
                                                                            $replacementString = $symbol + "`n"
                                                                        }
                                                                        $global:EPTitle = $global:EPTitle -replace [regex]::Escape($symbol), $replacementString
                                                                    }
                                                                }
                                                                if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                                                                    $properties = $NewLineWords.PSObject.Properties.Name

                                                                    # Check if properties exist and the list is not empty
                                                                    if ($null -ne $properties -and $properties.Count -gt 0) {
                                                                        foreach ($wordKey in $properties) {
                                                                            $replacementValue = $NewLineWords.$wordKey

                                                                            # Using [regex]::Escape handles any special characters in the word keys
                                                                            $global:EPTitle = $global:EPTitle -replace [regex]::Escape($wordKey), $replacementValue
                                                                        }
                                                                    }
                                                                }
                                                                $joinedTitlePointSize = $global:EPTitle -replace '""', '""""' -replace '`', ''
                                                                $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPTitleMaxWidth  -box_height $TitleCardEPTitleMaxHeight -min_pointsize $TitleCardEPTitleminPointSize -max_pointsize $TitleCardEPTitlemaxPointSize -lineSpacing $TitleCardEPTitlelineSpacing -strokeWidth $(if ($AddTitleCardEPTitleTextStroke -eq 'true') { $TitleCardEPTitlestrokewidth } else { 0 })
                                                                if ($global:IsTruncated -ne $true) {
                                                                    Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                                    # Add Stroke
                                                                    if ($AddTitleCardEPTitleTextStroke -eq 'true') {
                                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPTitleboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlestrokecolor`" -stroke `"$TitleCardEPTitlestrokecolor`" -strokewidth `"$TitleCardEPTitlestrokewidth`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -stroke none -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite `"$EpisodeImage`""
                                                                    }
                                                                    Else {
                                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$global:EPTitle`" -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite `"$EpisodeImage`""
                                                                    }

                                                                    Write-Entry -Subtext "Applying EPTitle text: `"$global:EPTitle`"" -Path $global:configLogging -Color White -log Info
                                                                    $logEntry = "`"$magick`" $Arguments"
                                                                    $logEntry | Write-MagickLog
                                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                                }
                                                            }
                                                            if ($AddTitleCardEPText -eq 'true' -and $SkippingText -eq 'false') {
                                                                if ($TitleCardEPfontAllCaps -eq 'true') {
                                                                    $global:SeasonEPNumber = $global:SeasonEPNumber.ToUpper()
                                                                }
                                                                $global:SeasonEPNumber = $global:SeasonEPNumber -replace 'â€ž', '"' -replace 'â€', '"' -replace 'â€œ', '"' -replace '"', '""' -replace '`', ''
                                                                $joinedTitlePointSize = $global:SeasonEPNumber -replace '""', '""""'
                                                                $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPMaxWidth  -box_height $TitleCardEPMaxHeight -min_pointsize $TitleCardEPminPointSize -max_pointsize $TitleCardEPmaxPointSize -lineSpacing $TitleCardEPlineSpacing -strokeWidth $(if ($AddTitleCardTextStroke -eq 'true') { $TitleCardstrokewidth } else { 0 })
                                                                if ($global:IsTruncated -ne $true) {
                                                                    Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                                                                    # Add Stroke
                                                                    if ($AddTitleCardTextStroke -eq 'true') {
                                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardstrokecolor`" -stroke `"$TitleCardstrokecolor`" -strokewidth `"$TitleCardstrokewidth`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPfontcolor`" -stroke none -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite `"$EpisodeImage`""
                                                                    }
                                                                    Else {
                                                                        $Arguments = "`"$EpisodeImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPfontcolor`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$global:SeasonEPNumber`" -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite `"$EpisodeImage`""
                                                                    }

                                                                    Write-Entry -Subtext "Applying SeasonEPNumber text: `"$global:SeasonEPNumber`"" -Path $global:configLogging -Color White -log Info
                                                                    $logEntry = "`"$magick`" $Arguments"
                                                                    $logEntry | Write-MagickLog
                                                                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                                                                }
                                                            }
                                                        }
                                                    }
                                                }
                                                Else {
                                                    if ($TakeLocal) {
                                                        Get-ChildItem -LiteralPath "$($ManualTestPath)$posterext" | ForEach-Object {
                                                            Copy-Item -LiteralPath $_.FullName -Destination $EpisodeImage | Out-Null
                                                        }
                                                        if ($SkipLocalTCTextAdd -eq 'true' -and -not $UsingTemplate) {
                                                            $SkippingText = 'true'
                                                        }
                                                        Write-Entry -Subtext "Copy local asset to: $EpisodeImage" -Path $global:configLogging -Color Green -log Info
                                                    }
                                                    Else {
                                                        try {
                                                            if (!$global:PlexartworkDownloaded) {
                                                                $response = Invoke-WebRequest -Uri $global:posterurl -OutFile $EpisodeImage -TimeoutSec 30 -Headers $extraPlexHeaders -ErrorAction Stop
                                                            }
                                                        }
                                                        catch {
                                                            if ($_.Exception.Response) {
                                                                $statusCode = $_.Exception.Response.StatusCode.value__
                                                            }
                                                            else {
                                                                $statusCode = $_.Exception.Message
                                                            }
                                                            Write-Entry -Subtext "An error occurred while downloading the artwork: $statusCode" -Path $global:configLogging -Color Red -log Error
                                                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                                        }
                                                        Write-Entry -Subtext "Title Card url: $(RedactMediaServerUrl -url $global:posterurl)" -Path $global:configLogging -Color White -log Info
                                                        if ($global:posterurl -like 'https://image.tmdb.org*') {
                                                            Write-Entry -Subtext "Downloading Title Card from 'TMDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:AssetTextLang = $global:TMDBAssetTextLang
                                                            if ($global:EffectivePrimaryProvider -ne 'TMDB') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if ($global:posterurl -like 'https://artworks.thetvdb.com*') {
                                                            Write-Entry -Subtext "Downloading Title Card from 'TVDB'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:AssetTextLang = $global:TVDBAssetTextLang
                                                            if ($global:EffectivePrimaryProvider -ne 'TVDB') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if ($global:posterurl -match '^https://(img|images|api)\.mediux\.(io|pro)/') {
                                                            Write-Entry -Subtext "Downloading Title Card from 'MediUX'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            $global:AssetTextLang = $global:MediuxAssetTextLang
                                                            if ($global:EffectivePrimaryProvider -ne 'MEDIUX') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                        if ($PlexUrl -and $global:posterurl -like "$PlexUrl*") {
                                                            Write-Entry -Subtext "Downloading Title Card from 'Plex'" -Path $global:configLogging -Color DarkMagenta -log Info
                                                            if ($global:EffectivePrimaryProvider -ne 'PLEX') {
                                                                $global:IsFallback = $true
                                                            }
                                                        }
                                                    }
                                                    if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                                        # Resize Image to 2000x3000
                                                        $Resizeargument = "`"$EpisodeImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$EpisodeImage`""
                                                        Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
                                                        $logEntry = "`"$magick`" $Resizeargument"
                                                        $logEntry | Write-MagickLog
                                                        InvokeMagickCommand -Command $magick -Arguments $Resizeargument
                                                    }
                                                }
                                                if ($global:ImageMagickError -ne 'true') {
                                                    if (Get-ChildItem -LiteralPath $EpisodeImage -ErrorAction SilentlyContinue) {
                                                        # Move file back to original naming with Brackets.
                                                        if ($global:IsTruncated -ne $true) {
                                                            if ($UseOtherMediaServer -eq 'true' -and $global:episodeid) {
                                                                Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $($global:episodeid)" -Path $global:configLogging -Color Cyan -log Debug
                                                                UploadOtherMediaServerArtwork -itemId $global:episodeid -imageType "Primary" -imagePath $EpisodeImage
                                                            }
                                                            if ($Upload2Plex -eq 'true') {
                                                                try {
                                                                    Write-Entry -Subtext "Uploading Artwork to Plex..." -Path $global:configLogging -Color DarkMagenta -log Info

                                                                    # Verify variables before uploading
                                                                    Write-Entry -Subtext "EpisodeImage: $EpisodeImage" -Path $global:configLogging -Color Cyan -log Debug
                                                                    Write-Entry -Subtext "RatingKey: $($global:episode_ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                                    Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                                    $uri = "$PlexUrl/library/metadata/$($global:episode_ratingkey)/posters"
                                                                    Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                                    # Try uploading, capturing the response in detail
                                                                    $Upload = Invoke-WebRequest -Uri $uri `
                                                                        -Method Post `
                                                                        -Headers $extraPlexHeaders `
                                                                        -InFile ([Management.Automation.WildcardPattern]::Escape($EpisodeImage)) `
-ContentType 'image/jpeg' `
                                                                        -SkipHttpErrorCheck `
                                                                        -ErrorAction Stop

                                                                    if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                                        Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                                        Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                                    }
                                                                    else {
                                                                        Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                                        Write-Entry -Subtext "$Titletext | TitleCard successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                                        $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                                                    }
                                                                }
                                                                catch {
                                                                    Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                                    $global:errorCount = Increment-GlobalStat 'errorCount'
                                                                    Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                                }
                                                            }
                                                            try {
                                                                $EpisodeTargetDir = Split-Path -Path $EpisodeImageoriginal -Parent
                                                                if ($EpisodeTargetDir -and -not (Test-Path -LiteralPath $EpisodeTargetDir)) {
                                                                    New-Item -ItemType Directory -Path $EpisodeTargetDir -Force | Out-Null
                                                                }
                                                                # Attempt to move the item
                                                                Move-Item -LiteralPath $EpisodeImage -Destination $EpisodeImageoriginal -Force -ErrorAction Stop

                                                                # Log success if move was successful
                                                                Write-Entry -Subtext "Added: $EpisodeImageoriginal" -Path $global:configLogging -Color Green -Log Info
                                                            }
                                                            catch {
                                                                # Log the error if the move operation fails
                                                                Write-Entry -Subtext "Failed to move $EpisodeImage to $EpisodeImageoriginal." -Path $global:configLogging -Color Red -Log Error
                                                                Write-Entry -Subtext "Error: $_" -Path $global:configLogging -Color Red -Log Error
                                                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                                                            }
                                                            Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                                            $global:EpisodeCount = Increment-GlobalStat 'EpisodeCount'
                                                            $global:posterCount = Increment-GlobalStat 'posterCount'
                                                        }
                                                        Else {
                                                            Write-Entry -Subtext "Skipping asset move because text is truncated..." -Path $global:configLogging -Color Yellow -log Warning
                                                        }
                                                        $episodetemp = New-Object psobject
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($global:FileNaming + " | " + $global:EPTitle)
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Episode'
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($episode.RootFoldername)
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($episode.'Library Name')
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($TakeLocal) { "false" } Else { if (!$global:AssetTextLang) { "Textless" }Else { $global:AssetTextLang } })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value  $(if ($global:LogoUrl) { $global:LogoUrl } Else { "false" })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo Language" -Value $(if ($global:LogoLanguage) { $global:LogoLanguage } Else { "false" })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Logo TextFallback" -Value $(if ($ApplyTextInsteadOfLogo) { $ApplyTextInsteadOfLogo } Else { "false" })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value $(if ($global:IsFallback -and $global:FallbackText) { $global:FallbackText } elseif ($global:IsFallback -and !$global:FallbackText) { 'true' } Else { 'false' })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $(if ($TakeLocal) { $EpisodeImage } Else { $global:posterurl })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($episode.tmdbid) { $episode.tmdbid } Else { "false" })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($episode.tvdbid) { $episode.tvdbid } Else { "false" })
                                                        $episodetemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($episode.imdbid) { $episode.imdbid } Else { "false" })
                                                        switch -Wildcard ($global:EffectivePrimaryProvider) {
                                                            'TMDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                            'FANART' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                            'TVDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                            'MEDIUX' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                            Default { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                                        }
                                                        # Export the array to a CSV file
                                                        $episodetemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                                        if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $episodetemp.Type -title $($global:show_name + " | " + $episodetemp.Title) -Lib $episodetemp.LibraryName -DLSource $episodetemp.'Download Source' -lang $episodetemp.Language -favurl $episodetemp.'Fav Provider Link' -fallback $episodetemp.Fallback -Truncated $episodetemp.TextTruncated -ImagePath $(if ($EpisodeImageoriginal -and (Test-Path -LiteralPath $EpisodeImageoriginal -PathType Leaf)) { $EpisodeImageoriginal } else { $EpisodeImage }) }
                                                    }
                                                }
                                            }
                                            Elseif ($LocalAssetMissing -eq 'true') {
                                                Write-Entry -Subtext "Skipping [$global:show_name - $global:SeasonEPNumber] - local asset missing and online fetch is disabled." -Path $global:configLogging -Color Yellow -log Warning
                                            }
                                            Else {
                                                Write-Entry -Subtext "--------------------------------------------------------------------------------" -Path $global:configLogging  -Color White -log Info
                                                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                if ($global:BackgroundOnlyTextless) {
                                                    $episodetemp = New-Object psobject
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $($global:FileNaming + " | " + $global:EPTitle)
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Type" -Value 'Episode'
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $($episode.RootFoldername)
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $($episode.'Library Name')
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Language" -Value 'false'
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value 'false'
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value $(if ($TakeLocal) { "true" } Else { "false" })
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value $(if ($episode.tmdbid) { $episode.tmdbid } Else { "false" })
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value $(if ($episode.tvdbid) { $episode.tvdbid } Else { "false" })
                                                    $episodetemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value $(if ($episode.imdbid) { $episode.imdbid } Else { "false" })
                                                    switch -Wildcard ($global:EffectivePrimaryProvider) {
                                                        'TMDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TMDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                        'FANART' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'FANART' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                        'TVDB' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'TVDB' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                        'MEDIUX' { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value (Get-FavProviderUrl -Provider 'MEDIUX' -Type 'Episode' -TmdbId $episode.tmdbid -TvdbId $episode.tvdbid -SeasonNumber $global:season_number -EpisodeNumber $global:episodenumber) }
                                                        Default { $episodetemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false' }
                                                    }

                                                    # Export the array to a CSV file
                                                    $episodetemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append
                                                    if ($Mode -in @('tautulli', 'arr')) { SendMessage -type $episodetemp.Type -title $($global:show_name + " | " + $episodetemp.Title) -Lib $episodetemp.LibraryName -DLSource $episodetemp.'Download Source' -lang $episodetemp.Language -favurl $episodetemp.'Fav Provider Link' -fallback $episodetemp.Fallback -Truncated $episodetemp.TextTruncated }
                                                }

                                            }

                                        } else {
                                            if ($global:UploadExistingAssets -eq 'true') {
                                                if ($global:PlexTitleCardUrl -like "/library/*") {
                                                    $Arturl = $plexurl + $global:PlexTitleCardUrl
                                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                                    try {
                                                        GetPlexArtwork -Type " $Titletext | $global:FileNaming Artwork." -ArtUrl $Arturl -TempImage $EpisodeImage
                                                        if ($global:PlexartworkDownloaded -eq 'true') {
                                                            Write-Entry -Subtext "Uploading Existing Artwork for: $Titletext" -Path $global:configLogging -Color White -log Info

                                                            # Verify variables before uploading
                                                            Write-Entry -Subtext "EpisodeImage: $EpisodeImageoriginal" -Path $global:configLogging -Color Cyan -log Debug
                                                            Write-Entry -Subtext "RatingKey: $($global:episode_ratingkey)" -Path $global:configLogging -Color Cyan -log Debug
                                                            Write-Entry -Subtext "File size: $($fileContent.Length) bytes" -Path $global:configLogging -Color Cyan -log Debug

                                                            $uri = "$PlexUrl/library/metadata/$($global:episode_ratingkey)/posters"
                                                            Write-Entry -Subtext "Upload URI: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug
                                                            # Try uploading, capturing the response in detail
                                                            $Upload = Invoke-WebRequest -Uri $uri `
                                                                -Method Post `
                                                                -Headers $extraPlexHeaders `
                                                                -InFile ([Management.Automation.WildcardPattern]::Escape($EpisodeImageoriginal)) `
-ContentType 'image/jpeg' `
                                                                -SkipHttpErrorCheck `
                                                                -ErrorAction Stop

                                                            if ($Upload.StatusCode -ne 200 -and $Upload.StatusCode -ne 201) {
                                                                Write-Entry -Subtext "Upload failed: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color Red -log Error
                                                                Write-Entry -Subtext "Response body:`n$($Upload.Content)" -Path $global:configLogging -Color Cyan -log Debug
                                                            }
                                                            else {
                                                                Write-Entry -Subtext "Upload OK: HTTP $($Upload.StatusCode)" -Path $global:configLogging -Color White -log Debug
                                                                Write-Entry -Subtext "$Titletext | TitleCard successfully uploaded..." -Path $global:configLogging -Color Green -log Info
                                                                $null = Increment-GlobalStat 'PlexChildArtworkUploads'
                                                            }
                                                            $global:UploadCount = Increment-GlobalStat 'UploadCount'
                                                        }
                                                    }
                                                    catch {
                                                        Write-Entry -Subtext "Invoke-WebRequest failed at transport level: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error

                                                        $global:errorCount = Increment-GlobalStat 'errorCount'
                                                        Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                                                    }
                                                }
                                                elseif ($global:episodeid) {
                                                    Write-Entry -Message "Starting Existing Asset Upload..." -Path $global:configLogging -Color Green -log Info
                                                    Write-Entry -Subtext "Searching for $Titletext Artwork on Media Server." -Path $global:configLogging -Color Cyan -log Info
                                                    UploadOtherMediaServerArtwork -itemId $global:episodeid -imageType "Primary" -imagePath $EpisodeImageoriginal
                                                }
                                                if (Test-Path $EpisodeImage -ErrorAction SilentlyContinue) {
                                                    Remove-Item -LiteralPath $EpisodeImage | Out-Null
                                                    Write-Entry -Message "Deleting Temp Image: $EpisodeImage" -Path $global:configLogging -Color White -log Info
                                                }
                                            }
                                            Else {
                                                if ($show_skipped -eq 'true' ) {
                                                    Write-Entry -Subtext "Already exists: $EpisodeImageoriginal" -Path $global:configLogging -Color Cyan -log Info
                                                }
                                            }
                                        }
                                    }
                                }
                            }
    }
    catch {
        Write-Entry -Subtext "Error in TitleCard creation for $($episode.'Show Name') S$($episode.'Season Number') at line $($_.InvocationInfo.ScriptLineNumber): $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
        $global:errorCount = Increment-GlobalStat 'errorCount'
    }
}




