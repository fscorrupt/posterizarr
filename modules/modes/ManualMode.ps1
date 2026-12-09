#region Manual Mode
    $global:posterCount = 0
    if ($global:runspaceStats) { $global:runspaceStats['posterCount'] = 0 }
    $global:BackgroundCount = 0
    if ($global:runspaceStats) { $global:runspaceStats['BackgroundCount'] = 0 }
    $global:EpisodeCount = 0
    if ($global:runspaceStats) { $global:runspaceStats['EpisodeCount'] = 0 }
    $global:SeasonCount = 0
    if ($global:runspaceStats) { $global:runspaceStats['SeasonCount'] = 0 }
    $global:collectionCount = 0
    if ($global:runspaceStats) { $global:runspaceStats['collectionCount'] = 0 }
    $Mode = "manual"
    $global:Mode = "manual"

    Write-Entry -Message "Manual Poster Creation Started" -Path $global:configLogging -Color DarkMagenta -log Info

    if ($global:PosterWithText) {
        Write-Entry -Message "Source asset language detection: Has Text" -Path $global:configLogging -Color Cyan -log Info
    } else {
        Write-Entry -Message "Source asset language detection: Textless" -Path $global:configLogging -Color Cyan -log Info
    }
    # Regex to find a positive number (1 or greater) at the end of the string
    $seasonNumberPattern = '([1-9]\d*)$'

    # Regex to extract title excluding "Season X" patterns
    $ExtractedTitleRegex = '^\s*(?:Season\s*\d+\s*\|\s*)?(.*?)(?:\s*\|\s*Season\s*\d+)?\s*$'

    # Regex to find "Specials" keywords or the numbers 0/00
    $specialsPattern = '^(?:Specials|Extras|Spéciaux|[Ss]pezial.*|0{1,2}|[Ss]eason ?0{1,2})$' # Add any other language keywords here

    # Reset per-run season parsing globals
    $global:ExtractedTitle = $null
    $global:HasExplicitCustomSeasonTitle = $false
    $global:IsSpecialsSeason = $false
    $global:SeasonNumber = $null
    $global:seasontmp = $null

    function Resolve-ManualSeasonInput {
        <#
        .SYNOPSIS
        Parses a manual season poster name (including pipe-delimited custom titles) into season number, specials flag, and display text.
        #>
        param(
            [string]$InputName,
            [string]$FallbackPicturePath = "",
            [string]$SeasonOverridePrefix = "",
            [string]$SpecialOverrideLabel = ""
        )

        $normalizeSeasonNum = {
            param([string]$RawDigits)
            $n = $RawDigits.TrimStart('0')
            if ($n -eq '') { '0' } else { $n }
        }

        $specialsKeywordRegex = '^(?:Specials|Extras|Sp[eé]ciaux|Spezial.*|Sonderfolgen|Especiales|Speciali|Especiais)$'
        $escapedSpecialLabel = if (-not [string]::IsNullOrWhiteSpace($SpecialOverrideLabel)) {
            [regex]::Escape($SpecialOverrideLabel.Trim())
        } else {
            $null
        }
        $escapedSeasonPrefix = if (-not [string]::IsNullOrWhiteSpace($SeasonOverridePrefix)) {
            [regex]::Escape($SeasonOverridePrefix.Trim())
        } else {
            $null
        }
        $tier2PrefixPattern = if ($escapedSeasonPrefix) {
            "^(?:Staffel|Saison|Stagione|Temporada|$escapedSeasonPrefix)[\s_-]*(\d+)$"
        } else {
            '^(?:Staffel|Saison|Stagione|Temporada)[\s_-]*(\d+)$'
        }
        $leadingPrefixPattern = if ($escapedSeasonPrefix) {
            "^(?:Season|Staffel|Saison|Stagione|Temporada|$escapedSeasonPrefix)[\s_-]*(\d+)\b"
        } else {
            '^(?:Season|Staffel|Saison|Stagione|Temporada)[\s_-]*(\d+)\b'
        }

        $classifyToken = {
            param([string]$Token)
            $t = if ($null -eq $Token) { '' } else { $Token.Trim() }
            if ($t -eq '') { return $null }

            # Tier 1: Explicit Season / S prefix or Specials keyword / override label
            if ($t -match '^(?:Season|S)[\s_-]*(\d+)$') {
                $num = & $normalizeSeasonNum $Matches[1]
                return [PSCustomObject]@{ Tier = 1; SeasonNumber = $num; IsSpecials = ($num -eq '0') }
            }
            if ($t -match $specialsKeywordRegex -or ($escapedSpecialLabel -and $t -match "^$escapedSpecialLabel$")) {
                return [PSCustomObject]@{ Tier = 1; SeasonNumber = '0'; IsSpecials = $true }
            }

            # Tier 2: Localized season prefixes or configured SeasonOverrideText
            if ($t -match $tier2PrefixPattern) {
                $num = & $normalizeSeasonNum $Matches[1]
                return [PSCustomObject]@{ Tier = 2; SeasonNumber = $num; IsSpecials = ($num -eq '0') }
            }

            # Tier 3: Bare digits
            if ($t -match '^(\d+)$') {
                $num = & $normalizeSeasonNum $Matches[1]
                return [PSCustomObject]@{ Tier = 3; SeasonNumber = $num; IsSpecials = ($num -eq '0') }
            }

            return $null
        }

        $trimmed = if ($null -eq $InputName) { '' } else { $InputName.Trim() }

        # Case 1: Pipe-delimited input (supports both "Season X | Custom" and "Custom | Season X")
        if ($trimmed -like '*|*') {
            $parts = $trimmed -split '\|'
            $firstPart = $parts[0].Trim()
            $restAfterFirst = ($parts[1..($parts.Length - 1)] -join '|').Trim()
            $lastPart = $parts[$parts.Length - 1].Trim()
            $restBeforeLast = ($parts[0..($parts.Length - 2)] -join '|').Trim()

            $firstMatch = & $classifyToken $firstPart
            $lastMatch = & $classifyToken $lastPart

            $chosenSide = $null
            $chosenMatch = $null

            if ($firstMatch -and $lastMatch) {
                if ($firstMatch.Tier -le $lastMatch.Tier) {
                    $chosenSide = 'first'
                    $chosenMatch = $firstMatch
                } else {
                    $chosenSide = 'last'
                    $chosenMatch = $lastMatch
                }
            }
            elseif ($firstMatch) {
                $chosenSide = 'first'
                $chosenMatch = $firstMatch
            }
            elseif ($lastMatch) {
                $chosenSide = 'last'
                $chosenMatch = $lastMatch
            }
            else {
                if ($firstPart -match '(\d+)$') {
                    $num = & $normalizeSeasonNum $Matches[1]
                    $chosenSide = 'first'
                    $chosenMatch = [PSCustomObject]@{ Tier = 4; SeasonNumber = $num; IsSpecials = ($num -eq '0') }
                }
                elseif ($lastPart -match '(\d+)$') {
                    $num = & $normalizeSeasonNum $Matches[1]
                    $chosenSide = 'last'
                    $chosenMatch = [PSCustomObject]@{ Tier = 4; SeasonNumber = $num; IsSpecials = ($num -eq '0') }
                }
            }

            if ($chosenMatch) {
                if ($chosenSide -eq 'first') {
                    $customTitle = $restAfterFirst
                    $chosenTokenText = $firstPart
                } else {
                    $customTitle = $restBeforeLast
                    $chosenTokenText = $lastPart
                }

                $hasCustom = -not [string]::IsNullOrWhiteSpace($customTitle)
                return [PSCustomObject]@{
                    Matched                = $true
                    SeasonNumber           = $chosenMatch.SeasonNumber
                    IsSpecials             = $chosenMatch.IsSpecials
                    ExtractedTitle         = if ($hasCustom) { $customTitle } else { $chosenTokenText }
                    HasExplicitCustomTitle = $hasCustom
                }
            }
        }

        # Case 2: Non-pipe input (or pipe input with no season token on either side)
        if ($trimmed -ne '') {
            if ($trimmed -match $specialsKeywordRegex -or ($escapedSpecialLabel -and $trimmed -match "^$escapedSpecialLabel$") -or $trimmed -match '(?<!\d)0{1,2}$') {
                return [PSCustomObject]@{
                    Matched                = $true
                    SeasonNumber           = '0'
                    IsSpecials             = $true
                    ExtractedTitle         = $trimmed
                    HasExplicitCustomTitle = $false
                }
            }
            if ($trimmed -match '(\d+)$') {
                $num = & $normalizeSeasonNum $Matches[1]
                return [PSCustomObject]@{
                    Matched                = $true
                    SeasonNumber           = $num
                    IsSpecials             = ($num -eq '0')
                    ExtractedTitle         = $trimmed
                    HasExplicitCustomTitle = $false
                }
            }
            if ($trimmed -match $leadingPrefixPattern) {
                $num = & $normalizeSeasonNum $Matches[1]
                return [PSCustomObject]@{
                    Matched                = $true
                    SeasonNumber           = $num
                    IsSpecials             = ($num -eq '0')
                    ExtractedTitle         = $trimmed
                    HasExplicitCustomTitle = $true
                }
            }
        }

        # Case 3: Local season filename fallback (e.g. AssetReplacer replacing Season02.jpg with pure custom text)
        if (-not [string]::IsNullOrWhiteSpace($FallbackPicturePath) -and $FallbackPicturePath -notmatch '^(?i)https?://') {
            $baseName = [System.IO.Path]::GetFileName($FallbackPicturePath)
            if ($baseName -match '(?i)^(?:.+_)?Season(\d+)\.(?:jpg|jpeg|png|webp)$') {
                $num = & $normalizeSeasonNum $Matches[1]
                return [PSCustomObject]@{
                    Matched                = $true
                    SeasonNumber           = $num
                    IsSpecials             = ($num -eq '0')
                    ExtractedTitle         = $trimmed
                    HasExplicitCustomTitle = (-not [string]::IsNullOrWhiteSpace($trimmed))
                }
            }
        }

        return [PSCustomObject]@{
            Matched                = $false
            SeasonNumber           = $null
            IsSpecials             = $false
            ExtractedTitle         = $trimmed
            HasExplicitCustomTitle = $false
        }
    }

    if ([string]::IsNullOrEmpty($PicturePath)) {
        $TriggeredViaCli = 'true'
        $PicturePath = Read-Host "Enter local path or url to source picture"

        # 1. Define all poster-related parameters
        $posterParams = @(
            'SeasonPoster', 'MoviePosterCard', 'ShowPosterCard',
            'TitleCard', 'CollectionCard', 'BackgroundCard'
        )

        # 2. Check if *any* of them were provided when the script was run
        $anyPosterParamBound = $posterParams.Where({ $MainPSBoundParameters.ContainsKey($_) }).Count -gt 0

        # 3. Only ask questions if *none* were provided
        if (-not $anyPosterParamBound) {
            Write-Host "No poster types specified. Please select which to create."

            # Define the variable names and their prompts
            $posterPrompts = [Ordered]@{
                'SeasonPoster'    = "Create Season Poster?"
                'MoviePosterCard' = "Create Movie Poster?"
                'ShowPosterCard'  = "Create Show Poster?"
                'TitleCard'       = "Create TitleCard?"
                'CollectionCard'  = "Create Collection?"
                'BackgroundCard'  = "Create Background?"
            }

            # Loop through each and ask the user
            foreach ($item in $posterPrompts.GetEnumerator()) {
                $response = Read-Host "$($item.Value) (y/n)"
                if ($response.ToLower() -eq 'y') {
                    # This sets the variable (e.g., $SeasonPoster) to $true
                    Set-Variable -Name $item.Key -Value $true
                }
            }
        }

        # Error handling for missing selection (CORRECTED to check all types)
        if (-not ($SeasonPoster -or $MoviePosterCard -or $ShowPosterCard -or $TitleCard -or $CollectionCard -or $BackgroundCard)) {
            Write-Entry -Message "No poster type selected. Please select at least one type." -Path $global:configLogging -Color Red -log Error

            HandleScriptExit -Message "No poster type selected"
        }
    }

    # Error handling for missing picture path
    if ([string]::IsNullOrEmpty($PicturePath)) {
        Write-Entry -Message "No picture path provided. A source picture is required." -Path $global:configLogging -Color Red -log Error
        HandleScriptExit -Message "Missing picture path"
    }

    # Starting to gather more info
    if ($CollectionCard) {
        if ([string]::IsNullOrEmpty($Titletext)) {
            $Titletext = Read-Host "Enter Movie/Show/Collection Title"
        }
        if ([string]::IsNullOrEmpty($FolderName)) {
            $FolderName = Read-Host "Enter Asset Foldername"
        }
    }
    else {
        if ([string]::IsNullOrEmpty($FolderName)) {
            $FolderName = Read-Host "Enter Media Foldername (how plex sees it)"
        }
        # Only prompt if the parameter was NOT passed at all
        if (-not $MainPSBoundParameters.ContainsKey('Titletext')) {
            $Titletext = Read-Host "Enter Movie/Show/Background Title"
        }
    }

    if ($PicturePath -like 'http*') {
        $isWebPic = 'true'
        $PicturePath = $PicturePath.replace('"', '')
    }
    Else {
        $PicturePath = $PicturePath.replace('"', '')
    }
    $FolderName = $FolderName.replace('"', '')
    $Titletext = $Titletext.replace('"', '')
    $SafeFolderName = $FolderName -replace '[\\/:*?"<>|\[\]{}]', '_'
    if ($MoviePosterCard) {
        $PosterType = "Movie"
    }
    Elseif ($ShowPosterCard) {
        $PosterType = "Show"
    }
    Else {
        $PosterType = "Poster"
    }
    if ($LibraryFolders -eq 'true') {
        if ([string]::IsNullOrEmpty($LibraryName)) {
            $LibraryName = Read-Host "Enter Plex Library Name"
        }
        $LibraryName = $LibraryName.replace('"', '')

        $PosterImageoriginal = "$AssetPath\$LibraryName\$FolderName\poster.jpg"

        # Create Folder if Missing
        if (-not $collectionCard) {
            $TargetFolder = Join-Path -Path "$AssetPath\$LibraryName" -ChildPath $FolderName
            New-Item -ItemType Directory -Path $TargetFolder -Force | Out-Null
        }
        if ($SeasonPoster) {
            $PosterType = "Season"
            if ([string]::IsNullOrEmpty($SeasonPosterName)) {
                $SeasonPosterName = Read-Host "Enter Season Name"
            }
            $seasonParse = Resolve-ManualSeasonInput -InputName $SeasonPosterName -FallbackPicturePath $PicturePath -SeasonOverridePrefix $SeasonOverrideText -SpecialOverrideLabel $SpecialSeasonOverrideText
            if ($seasonParse.Matched) {
                $global:SeasonNumber = $seasonParse.SeasonNumber
                $global:seasontmp = "Season" + $global:SeasonNumber.PadLeft(2, '0')
                $global:ExtractedTitle = $seasonParse.ExtractedTitle
                $global:HasExplicitCustomSeasonTitle = $seasonParse.HasExplicitCustomTitle
                $global:IsSpecialsSeason = $seasonParse.IsSpecials
            }
            Else {
                Write-Entry -Subtext "Could not match Season name..." -Path $global:configLogging -Color Yellow -log Warning
                if ($TriggeredViaCli -eq 'true') {
                    $seasontemp = Read-Host "Please enter Season Name for the local file (eq. Season 0 or Season 1....)"
                }
                $fallbackParse = Resolve-ManualSeasonInput -InputName $seasontemp -SeasonOverridePrefix $SeasonOverrideText -SpecialOverrideLabel $SpecialSeasonOverrideText
                if ($fallbackParse.Matched) {
                    $global:SeasonNumber = $fallbackParse.SeasonNumber
                    $global:seasontmp = "Season" + $global:SeasonNumber.PadLeft(2, '0')
                    $global:IsSpecialsSeason = $fallbackParse.IsSpecials
                    if (-not [string]::IsNullOrWhiteSpace($SeasonPosterName)) {
                        $global:ExtractedTitle = $SeasonPosterName.Trim()
                        $global:HasExplicitCustomSeasonTitle = $true
                    }
                }
                else {
                    Write-Entry -Subtext "Invalid season format. Please enter something like Season00 or Season01." -Path $global:configLogging -Color Yellow -log Warning
                    if (Test-Path $CurrentlyRunning) {
                        try {
                            Remove-Item -LiteralPath $CurrentlyRunning -ErrorAction Stop | Out-Null
                        }
                        catch {
                            Write-Entry -Message "Failed to delete '$CurrentlyRunning'." -Path $global:configLogging -Color Red -log Error
                            Write-Entry -Subtext "Reason: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Error
                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                        }
                    }
                    $global:ExitRequested = $true; Exit
                }
            }
            $PosterImageoriginal = "$AssetPath\$LibraryName\$FolderName\$global:seasontmp.jpg"
            # Create Folder if Missing
            $TargetFolder = Join-Path -Path "$AssetPath\$LibraryName" -ChildPath $FolderName
            New-Item -ItemType Directory -Path $TargetFolder -Force | Out-Null
        }
        Elseif ($CollectionCard) {
            $PosterType = "Collection"
            $PosterImageoriginal = "$AssetPath\Collections\$LibraryName\$SafeFolderName\poster.jpg"
            $CollectionPath = "$AssetPath\Collections\$LibraryName\$SafeFolderName"
            # Ensure the Collection directory exists
            if (!(Test-Path $CollectionPath)) {
                try {
                    New-Item -ItemType Directory -Path $CollectionPath -Force | Out-Null
                    Write-Entry -Subtext "Created Collection directory: $CollectionPath" -Path $global:configLogging -Color Green -log Info
                }
                catch {
                    Write-Entry -Subtext "Failed to create Collection directory: $CollectionPath - Error: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
                    return
                }
            }
        }
        Elseif ($TitleCard) {
            $PosterType = "Episode"
            if ($EPTitleName -eq $null) { $EPTitleName = Read-Host "Enter Episode Title Name" }
            if ([string]::IsNullOrEmpty($EpisodeNumber)) { $EpisodeNumber = Read-Host "Enter Episode Number (eq. 1)" }
            if ([string]::IsNullOrEmpty($SeasonPosterName)) { $SeasonPosterName = Read-Host "Enter Season Number (eq. 1)" }
            $titleCardSeasonParse = Resolve-ManualSeasonInput -InputName $SeasonPosterName -SeasonOverridePrefix $SeasonOverrideText -SpecialOverrideLabel $SpecialSeasonOverrideText
            if ($titleCardSeasonParse.Matched) {
                $global:SeasonNumber = $titleCardSeasonParse.SeasonNumber
                $global:seasontmp = "S" + $global:SeasonNumber.PadLeft(2, '0')
            }
            if ($EpisodeNumber -match '(\d+)') {
                $global:EpisodeNumber = $Matches[1]
                $global:episode = "E" + $global:EpisodeNumber.PadLeft(2, '0')
            }
            $PosterImageoriginal = "$AssetPath\$LibraryName\$FolderName\$global:seasontmp$global:episode.jpg"
            # Create Folder if Missing
            $TargetFolder = Join-Path -Path "$AssetPath\$LibraryName" -ChildPath $FolderName
            New-Item -ItemType Directory -Path $TargetFolder -Force | Out-Null
        }
        Elseif ($BackgroundCard) {
            if ($MoviePosterCard) {
                $PosterType = "Movie Background"
            }
            Elseif ($ShowPosterCard) {
                $PosterType = "Show Background"
            }
            else {
                $PosterType = "Background"
            }

            $PosterImageoriginal = "$AssetPath\$LibraryName\$FolderName\background.jpg"

            # Create Folder if Missing
            $TargetFolder = Join-Path -Path "$AssetPath\$LibraryName" -ChildPath $FolderName
            New-Item -ItemType Directory -Path $TargetFolder -Force | Out-Null
        }
    }
    Else {
        if ($SeasonPoster) {
            $PosterType = "Season"
            if ([string]::IsNullOrEmpty($SeasonPosterName)) {
                $SeasonPosterName = Read-Host "Enter Season Name"
            }
            $seasonParse = Resolve-ManualSeasonInput -InputName $SeasonPosterName -FallbackPicturePath $PicturePath -SeasonOverridePrefix $SeasonOverrideText -SpecialOverrideLabel $SpecialSeasonOverrideText
            if ($seasonParse.Matched) {
                $global:SeasonNumber = $seasonParse.SeasonNumber
                $global:seasontmp = "Season" + $global:SeasonNumber.PadLeft(2, '0')
                $global:ExtractedTitle = $seasonParse.ExtractedTitle
                $global:HasExplicitCustomSeasonTitle = $seasonParse.HasExplicitCustomTitle
                $global:IsSpecialsSeason = $seasonParse.IsSpecials
            }
            Else {
                Write-Entry -Subtext "Could not match Season name..." -Path $global:configLogging -Color Yellow -log Warning
                if ($TriggeredViaCli -eq 'true') {
                    $seasontemp = Read-Host "Please enter Season Name for the local file (eq. Season 0 or Season 1....)"
                }
                $fallbackParse = Resolve-ManualSeasonInput -InputName $seasontemp -SeasonOverridePrefix $SeasonOverrideText -SpecialOverrideLabel $SpecialSeasonOverrideText
                if ($fallbackParse.Matched) {
                    $global:SeasonNumber = $fallbackParse.SeasonNumber
                    $global:seasontmp = "Season" + $global:SeasonNumber.PadLeft(2, '0')
                    $global:IsSpecialsSeason = $fallbackParse.IsSpecials
                    if (-not [string]::IsNullOrWhiteSpace($SeasonPosterName)) {
                        $global:ExtractedTitle = $SeasonPosterName.Trim()
                        $global:HasExplicitCustomSeasonTitle = $true
                    }
                }
                else {
                    Write-Entry -Subtext "Invalid season format. Please enter something like Season00 or Season01." -Path $global:configLogging -Color Yellow -log Warning
                    if (Test-Path $CurrentlyRunning) {
                        try {
                            Remove-Item -LiteralPath $CurrentlyRunning -ErrorAction Stop | Out-Null
                        }
                        catch {
                            Write-Entry -Message "Failed to delete '$CurrentlyRunning'." -Path $global:configLogging -Color Red -log Error
                            Write-Entry -Subtext "Reason: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Error
                            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
                        }
                    }
                    $global:ExitRequested = $true; Exit
                }
            }
            $PosterImageoriginal = "$AssetPath\$($FolderName)_$global:seasontmp.jpg"
        }
        Elseif ($CollectionCard) {
            $PosterType = "Collection"
            $PosterImageoriginal = "$AssetPath\Collections\$($SafeFolderName)_poster.jpg"
            $CollectionPath = "$AssetPath\Collections"
            # Ensure the Collection directory exists
            if (!(Test-Path $CollectionPath)) {
                try {
                    New-Item -ItemType Directory -Path $CollectionPath -Force | Out-Null
                    Write-Entry -Subtext "Created Collection directory: $CollectionPath" -Path $global:configLogging -Color Green -log Info
                }
                catch {
                    Write-Entry -Subtext "Failed to create Collection directory: $CollectionPath - Error: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
                    return
                }
            }
        }
        Elseif ($TitleCard) {
            $PosterType = "Episode"
            if ($EPTitleName -eq $null) { $EPTitleName = Read-Host "Enter Episode Title Name" }
            if ([string]::IsNullOrEmpty($EpisodeNumber)) { $EpisodeNumber = Read-Host "Enter Episode Number (eq. 1)" }
            if ([string]::IsNullOrEmpty($SeasonPosterName)) { $SeasonPosterName = Read-Host "Enter Season Number (eq. 1)" }
            $titleCardSeasonParse = Resolve-ManualSeasonInput -InputName $SeasonPosterName -SeasonOverridePrefix $SeasonOverrideText -SpecialOverrideLabel $SpecialSeasonOverrideText
            if ($titleCardSeasonParse.Matched) {
                $global:SeasonNumber = $titleCardSeasonParse.SeasonNumber
                $global:seasontmp = "S" + $global:SeasonNumber.PadLeft(2, '0')
            }
            if ($EpisodeNumber -match '(\d+)') {
                $global:EpisodeNumber = $Matches[1]
                $global:episode = "E" + $global:EpisodeNumber.PadLeft(2, '0')
            }
            $PosterImageoriginal = "$AssetPath\$($FolderName)_$global:seasontmp$global:episode.jpg"
        }
        Elseif ($BackgroundCard) {
            if ($MoviePosterCard) {
                $PosterType = "Movie Background"
            }
            Elseif ($ShowPosterCard) {
                $PosterType = "Show Background"
            }
            else {
                $PosterType = "Background"
            }
            $PosterImageoriginal = "$AssetPath\$($FolderName)_background.jpg"
        }
    }

    if ($CollectionCard) {
        $PosterImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$SafeFolderName.jpg"
    }
    Else {
        $PosterImage = Join-Path -Path $global:ScriptRoot -ChildPath "temp\$FolderName.jpg"
    }
    $PosterImage = $PosterImage.Replace('[', '_').Replace(']', '_').Replace('{', '_').Replace('}', '_')
    $global:IsTruncated = $null
    if ($isWebPic -eq 'true') {
        Write-Entry -Subtext "Downloading Image from: $PicturePath" -Path $global:configLogging -Color White -log Info
        Invoke-WebRequest -Uri $PicturePath -OutFile $PosterImage
    }
    Else {
        Move-Item -LiteralPath $PicturePath -destination $PosterImage -Force -ErrorAction SilentlyContinue
    }
    if ($global:AutoCreateSeasonTemplate -eq 'true' -and ($PosterType -eq 'Show' -or ($PosterType -eq 'Poster' -and -not $MoviePosterCard -and -not $SeasonPoster -and -not $TitleCard -and -not $CollectionCard -and -not $BackgroundCard))) {
        $manualTemplateDir = if ($LibraryFolders -eq 'true') { Join-Path -Path $ManualAssetPath -ChildPath "$LibraryName\$FolderName" } else { $ManualAssetPath }
        $manualTemplateFile = if ($LibraryFolders -eq 'true') { Join-Path -Path $manualTemplateDir -ChildPath "SeasonTemplate.jpg" } else { Join-Path -Path $manualTemplateDir -ChildPath "$($FolderName)_SeasonTemplate.jpg" }
        try {
            if (-not (Test-Path -LiteralPath $manualTemplateDir)) {
                New-Item -ItemType Directory -Path $manualTemplateDir -Force | Out-Null
            }
            Copy-Item -LiteralPath $PosterImage -Destination $manualTemplateFile -Force -ErrorAction Stop
            Write-Entry -Subtext "Auto-updated Season Template in ManualAssets: $manualTemplateFile" -Path $global:configLogging -Color Cyan -log Info
        }
        catch {
            Write-Entry -Subtext "Failed to update Season Template in ManualAssets: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
        }
    }
    if ($global:ImageProcessing -eq 'true') {
        if ($SeasonPoster) {
            # Determine Season Number and whether this is a specials season
            $seasonNum = if ($null -ne $global:SeasonNumber -and $global:SeasonNumber -ne "") {
                [string]$global:SeasonNumber
            } elseif ($SeasonPosterName -match '(\d+)') {
                $rawNum = $Matches[1].TrimStart('0')
                if ($rawNum -eq '') { '0' } else { $rawNum }
            } else {
                $null
            }
            $isSpecials = ($seasonNum -eq '0' -or $seasonNum -eq '00' -or $global:IsSpecialsSeason -eq $true)

            if ($isSpecials) {
                $global:SeasonNumber = "0"
                $global:seasontmp = "Season00"
            }

            # Determine base season title text
            if ($global:HasExplicitCustomSeasonTitle -and -not [string]::IsNullOrWhiteSpace($global:ExtractedTitle)) {
                $computedSeasonTitle = $global:ExtractedTitle
            }
            elseif ($isSpecials) {
                $computedSeasonTitle = if (-not [string]::IsNullOrWhiteSpace($SpecialSeasonOverrideText)) {
                    $SpecialSeasonOverrideText
                } else {
                    "Specials"
                }
            }
            elseif ($OverrideSeasonName -eq 'true' -or $OverrideSeasonName -eq $true -or [string]::IsNullOrWhiteSpace($SeasonPosterName) -or $SeasonPosterName -match '^\d+$') {
                $prefix = if (-not [string]::IsNullOrWhiteSpace($SeasonOverrideText)) {
                    $SeasonOverrideText
                } else {
                    "Season"
                }
                if ($null -ne $seasonNum) {
                    $computedSeasonTitle = "$prefix $seasonNum"
                } else {
                    $computedSeasonTitle = $prefix
                }
            }
            elseif ($global:ExtractedTitle -and $global:ExtractedTitle -notmatch '^\d+$') {
                $computedSeasonTitle = $global:ExtractedTitle
            }
            elseif (-not [string]::IsNullOrWhiteSpace($SeasonPosterName)) {
                $computedSeasonTitle = $SeasonPosterName
            }
            else {
                $computedSeasonTitle = if ($null -ne $seasonNum) { "Season $seasonNum" } else { "Season" }
            }

            # Handle Season Text vs Show Title on Season
            if ($MainPSBoundParameters.ContainsKey('Titletext') -and [string]::IsNullOrWhiteSpace($Titletext)) {
                Write-Entry -Subtext "Skipping Season Poster text because Titletext was explicitly left blank/empty." -Path $global:configLogging -Color Yellow -log Info
                $computedSeasonTitle = ""
                $joinedTitle = ""
                $ShowjoinedTitle = ""
            }
            elseif ($MainPSBoundParameters.ContainsKey('Titletext') -and -not [string]::IsNullOrWhiteSpace($Titletext) -and $AddShowTitletoSeason -ne 'true' -and -not $global:HasExplicitCustomSeasonTitle) {
                $computedSeasonTitle = $Titletext
                if ($SeasonfontAllCaps -eq 'true' -or ($SeasonfontAllCaps -ne 'false' -and $fontAllCaps -eq 'true')) {
                    $joinedTitle = $computedSeasonTitle.ToUpper()
                }
                else {
                    $joinedTitle = $computedSeasonTitle
                }
                $ShowjoinedTitle = ""
            }
            else {
                if ($SeasonfontAllCaps -eq 'true' -or ($SeasonfontAllCaps -ne 'false' -and $fontAllCaps -eq 'true')) {
                    $joinedTitle = $computedSeasonTitle.ToUpper()
                }
                else {
                    $joinedTitle = $computedSeasonTitle
                }

                if ($AddShowTitletoSeason -eq 'true') {
                    if ($ShowOnSeasonfontAllCaps -eq 'true') {
                        $ShowjoinedTitle = $titletext.ToUpper()
                    }
                    else {
                        $ShowjoinedTitle = $titletext
                    }
                }
                else {
                    $ShowjoinedTitle = ""
                }
            }
        }
        elseif ($CollectionCard) {
            if ($AddCollectionTitle -eq 'true') {
                if ($CollectionTitleAllCaps -eq 'true') {
                    $CollectionjoinedTitle = $CollectionTitle.ToUpper()
                }
                Else {
                    $CollectionjoinedTitle = $CollectionTitle
                }

                if ($CollectionAllCaps -eq 'true') {
                    $joinedTitle = $titletext.ToUpper()
                }
                Else {
                    $joinedTitle = $titletext
                }
            }
            Else {
                if ($fontAllCaps -eq 'true') {
                    $joinedTitle = $titletext.ToUpper()
                }
                Else {
                    $joinedTitle = $titletext
                }
            }
        }
        elseif ($TitleCard) {
            if ($AddTitleCardEPTitleText -eq 'true') {
                if ($TitleCardEPTitlefontAllCaps -eq 'true') {
                    $joinedTitle = $EPTitleName.ToUpper()
                }
                Else {
                    $joinedTitle = $EPTitleName
                }
            }
            if ($AddTitleCardEPText -eq 'true') {
                $bullet = [char]0x2022
                $global:SeasonEPNumber = "$SeasonTCText $global:SeasonNumber $bullet $EpisodeTCText $global:EpisodeNumber"

                if ($TitleCardEPfontAllCaps -eq 'true') {
                    $EPNumberTitle = $global:SeasonEPNumber.ToUpper()
                }
                Else {
                    $EPNumberTitle = $global:SeasonEPNumber
                }
            }
        }
        elseif ($BackgroundCard) {
            if ($AddBackgroundText -eq 'true') {
                if ($BackgroundfontAllCaps -eq 'true') {
                    $joinedTitle = $Titletext.ToUpper()
                }
                Else {
                    $joinedTitle = $Titletext
                }
            }
        }
        Else {
            if ($fontAllCaps -eq 'true') {
                $joinedTitle = $Titletext.ToUpper()
            }
            Else {
                $joinedTitle = $Titletext
            }
        }
        if ($SeasonPoster) {
            if ([string]::IsNullOrWhiteSpace($joinedTitle)) {
                Write-Entry -Subtext "Processing Season Poster (Textless)" -Path $global:configLogging -Color White -log Info
            } else {
                Write-Entry -Subtext "Processing Season Poster for: `"$Titletext | $joinedTitle`"" -Path $global:configLogging -Color White -log Info
            }
        }
        elseif ($Titletext -match '^(http|https)://' -or $Titletext -match '\.(png|jpg|jpeg|webp)$') {
            Write-Entry -Subtext "Processing Poster/Logo for: `"$FolderName`"" -Path $global:configLogging -Color White -log Info
        }
        Else {
            Write-Entry -Subtext "Processing Poster for: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
        }

        $CommentArguments = "`"$PosterImage`" -set `"comment`" `"created with posterizarr`" `"$PosterImage`""
        $CommentlogEntry = "`"$magick`" $CommentArguments"
        $CommentlogEntry | Write-MagickLog
        InvokeMagickCommand -Command $magick -Arguments $CommentArguments
        if ($global:ImageMagickError -ne 'true') {
            if ($SeasonPoster) {
                $settings = Get-OverlayAndBorderSettings -AddBorder $AddSeasonBorder -AddOverlay $AddSeasonOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                $LocalAddBorder = $settings.Border
                $LocalAddOverlay = $settings.Overlay

                if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Seasonoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$Seasonborderwidthsecond`"  -bordercolor `"$Seasonbordercolor`" -border `"$Seasonborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" -shave `"$Seasonborderwidthsecond`"  -bordercolor `"$Seasonbordercolor`" -border `"$Seasonborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Seasonoverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                else {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                }
                $global:SeasonCount = Increment-GlobalStat 'SeasonCount'
            }
            elseif ($CollectionCard) {
                $settings = Get-OverlayAndBorderSettings -AddBorder $AddCollectionBorder -AddOverlay $AddCollectionOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                $LocalAddBorder = $settings.Border
                $LocalAddOverlay = $settings.Overlay

                if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Collectionoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$Collectionborderwidthsecond`"  -bordercolor `"$Collectionbordercolor`" -border `"$Collectionborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" -shave `"$Collectionborderwidthsecond`"  -bordercolor `"$Collectionbordercolor`" -border `"$Collectionborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$Collectionoverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                else {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                }
                $global:collectionCount = Increment-GlobalStat 'collectionCount'
            }
            elseif ($TitleCard) {
                $settings = Get-OverlayAndBorderSettings -AddBorder $AddTitleCardBorder -AddOverlay $AddTitleCardOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                $LocalAddBorder = $settings.Border
                $LocalAddOverlay = $settings.Overlay

                if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$Defaulttitlecardoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" -shave `"$TitleCardborderwidthsecond`"  -bordercolor `"$TitleCardbordercolor`" -border `"$TitleCardborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$Defaulttitlecardoverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                else {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                }
                $global:EpisodeCount = Increment-GlobalStat 'EpisodeCount'
            }
            elseif ($BackgroundCard) {
                $settings = Get-OverlayAndBorderSettings -AddBorder $AddBackgroundBorder -AddOverlay $AddBackgroundOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                $LocalAddBorder = $settings.Border
                $LocalAddOverlay = $settings.Overlay

                # Resize Image to 2000x3000 and apply Border and overlay
                if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$DefaultBackgroundoverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$Backgroundborderwidthsecond`"  -bordercolor `"$Backgroundbordercolor`" -border `"$Backgroundborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" -shave `"$Backgroundborderwidthsecond`"  -bordercolor `"$Backgroundbordercolor`" -border `"$Backgroundborderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$DefaultBackgroundoverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                else {
                    $Arguments = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                }
                $global:BackgroundCount = Increment-GlobalStat 'BackgroundCount'
            }
            Else {
                $settings = Get-OverlayAndBorderSettings -AddBorder $AddBorder -AddOverlay $AddOverlay -SkipAddTextAndOverlay $SkipAddTextAndOverlay -SkipAddTextAndBorder $SkipAddTextAndBorder -PosterWithText $global:PosterWithText
                $LocalAddBorder = $settings.Border
                $LocalAddOverlay = $settings.Overlay

                # Resize Image to 2000x3000 and apply Border and overlay
                if ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$DefaultPosteroverlay`" -gravity south -quality $global:outputQuality -composite -shave `"$borderwidthsecond`"  -bordercolor `"$bordercolor`" -border `"$borderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'true' -and $LocalAddOverlay -eq 'false') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" -shave `"$borderwidthsecond`"  -bordercolor `"$bordercolor`" -border `"$borderwidth`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Borders" -Path $global:configLogging -Color White -log Info
                }
                elseif ($LocalAddBorder -eq 'false' -and $LocalAddOverlay -eq 'true') {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$DefaultPosteroverlay`" -gravity south -quality $global:outputQuality -composite `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it | Adding Overlay" -Path $global:configLogging -Color White -log Info
                }
                else {
                    $Arguments = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
                    Write-Entry -Subtext "Resizing it" -Path $global:configLogging -Color White -log Info
                }
                $global:posterCount = Increment-GlobalStat 'posterCount'
            }
            $logEntry = "`"$magick`" $Arguments"
            $logEntry | Write-MagickLog
            InvokeMagickCommand -Command $magick -Arguments $Arguments
            # ==============================================================================
            # LOGO DETECTION LOGIC (MANUAL MODE)
            # ==============================================================================
            $isLogo = $false
            $TempLogoPath = Join-Path -Path $global:ScriptRoot -ChildPath "temp\manual_logo.png"

            # Check if Titletext looks like a URL (http) or a local file (png/jpg/webp)
            if ($Titletext -match '^(http|https)://' -or $Titletext -match '\.(png|jpg|jpeg|webp|svg)$') {

                Write-Entry -Subtext "Input detected as Image/URL. Switching to Logo Mode." -Path $global:configLogging -Color Cyan -log Info
                $isLogo = $true

                if ($Titletext -match '^(http|https)://') {
                    try {
                        Write-Entry -Subtext "Downloading logo from URL..." -Path $global:configLogging -Color White -log Info
                        Invoke-WebRequest -Uri $Titletext -OutFile $TempLogoPath -ErrorAction Stop
                        $LogoSource = $TempLogoPath
                    }
                    catch {
                        Write-Entry -Subtext "Failed to download logo. Falling back to Text. Error: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
                        $isLogo = $false
                    }
                }
                elseif (Test-Path $Titletext) {
                    $LogoSource = $Titletext
                }
                else {
                    Write-Entry -Subtext "Local Logo file not found. Falling back to Text." -Path $global:configLogging -Color Red -log Error
                    $isLogo = $false
                }
            }
            $SkippingText = Get-SkipTextSetting -SkipAddText $SkipAddText -SkipAddTextAndOverlay $SkipAddTextAndOverlay -PosterWithText $global:PosterWithText
            if ($SkippingText -eq 'true') {
                Write-Entry -Subtext "Skipping 'AddText' because poster already has text." -Path $global:configLogging -Color Yellow -log Info
            }

            if ($SkippingText -eq 'false' -and ($isLogo -or $AddText -eq 'true' -or $AddSeasonText -eq 'true' -or $AddTitleCardEPTitleText -eq 'true' -or $AddTitleCardEPText -eq 'true' -or $AddCollectionText -eq 'true' -or $AddBackgroundText -eq 'true') -and -not [string]::IsNullOrWhiteSpace($joinedTitle)) {
                $joinedTitle = $joinedTitle -replace '„', '"' -replace '”', '"' -replace '“', '"' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                if ($AddShowTitletoSeason -eq 'true' -and $SeasonPoster -and -not $isLogo) {
                    $ShowjoinedTitle = $ShowjoinedTitle -replace '„', '"' -replace '”', '"' -replace '“', '"' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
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
                            $ShowjoinedTitle = $ShowjoinedTitle -replace [regex]::Escape($symbol), $replacementString
                        }
                    }
                    if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                        $properties = $NewLineWords.PSObject.Properties.Name

                        # Check if properties exist and the list is not empty
                        if ($null -ne $properties -and $properties.Count -gt 0) {
                            foreach ($wordKey in $properties) {
                                $replacementValue = $NewLineWords.$wordKey

                                # Using [regex]::Escape handles any special characters in the word keys
                                $ShowjoinedTitle = $ShowjoinedTitle -replace [regex]::Escape($wordKey), $replacementValue
                            }
                        }
                    }
                    $ShowjoinedTitlePointSize = $ShowjoinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                    $showoptimalFontSize = Get-OptimalPointSize -text $ShowjoinedTitlePointSize -font $fontImagemagick -box_width $ShowOnSeasonMaxWidth  -box_height $ShowOnSeasonMaxHeight -min_pointsize $ShowOnSeasonminPointSize -max_pointsize $ShowOnSeasonmaxPointSize -lineSpacing $ShowOnSeasonlineSpacing -strokeWidth $(if ($AddShowOnSeasonTextStroke -eq 'true') { $ShowOnSeasonstrokewidth } else { 0 })
                    Write-Entry -Subtext ("Optimal Show font size set to: '{0}' [{1}]" -f $showoptimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info

                }
                if ($AddCollectionTitle -eq 'true' -and $CollectionCard) {
                    $CollectionjoinedTitle = $CollectionjoinedTitle -replace '„', '"' -replace '”', '"' -replace '“', '"' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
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
                            $CollectionjoinedTitle = $CollectionjoinedTitle -replace [regex]::Escape($symbol), $replacementString
                        }
                    }
                    if ($NewLineOnSpecificWords -eq 'true' -and $null -ne $NewLineWords) {
                        $properties = $NewLineWords.PSObject.Properties.Name

                        # Check if properties exist and the list is not empty
                        if ($null -ne $properties -and $properties.Count -gt 0) {
                            foreach ($wordKey in $properties) {
                                $replacementValue = $NewLineWords.$wordKey

                                # Using [regex]::Escape handles any special characters in the word keys
                                $CollectionjoinedTitle = $CollectionjoinedTitle -replace [regex]::Escape($wordKey), $replacementValue
                            }
                        }
                    }
                    $CollectionjoinedTitlePointSize = $CollectionjoinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                    $CollectionTitleoptimalFontSize = Get-OptimalPointSize -text $CollectionjoinedTitlePointSize -font $CollectionfontImagemagick -box_width $CollectionTitleMaxWidth  -box_height $CollectionTitleMaxHeight -min_pointsize $CollectionTitleminPointSize -max_pointsize $CollectionTitlemaxPointSize -lineSpacing $CollectionTitlelineSpacing -strokeWidth $(if ($AddCollectionTitleTextStroke -eq 'true') { $CollectionTitlestrokewidth } else { 0 })
                    Write-Entry -Subtext ("Optimal Collection Title font size set to: '{0}' [{1}]" -f $CollectionTitleoptimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info

                }
                if ($AddTitleCardEPText -eq 'true' -and $TitleCard) {
                    $EPNumberjoinedTitle = $EPNumberTitle -replace '„', '"' -replace '”', '"' -replace '“', '"' -replace '"', '''' -replace '“', '''' -replace '”', '''' -replace '„', '''' -replace '`', ''
                    $EPNumberjoinedTitlePointSize = $EPNumberjoinedTitle -replace '""', '""""' -replace '“', '''' -replace '”', '''' -replace '„', ''''
                    $EPNumberoptimalFontSize = Get-OptimalPointSize -text $EPNumberjoinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPMaxWidth  -box_height $TitleCardEPMaxHeight -min_pointsize $TitleCardEPminPointSize -max_pointsize $TitleCardEPmaxPointSize -lineSpacing $TitleCardEPlineSpacing -strokeWidth $(if ($AddTitleCardTextStroke -eq 'true') { $TitleCardstrokewidth } else { 0 })
                    Write-Entry -Subtext ("Optimal EP Number font size set to: '{0}' [{1}]" -f $EPNumberoptimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info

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

                if ($SeasonPoster -and ($AddSeasonText -eq 'true' -or $AddShowTitletoSeason -eq 'true')) {
                    if ($AddSeasonText -eq 'true' -and -not [string]::IsNullOrWhiteSpace($joinedTitle)) {
                        $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $fontImagemagick -box_width $SeasonMaxWidth  -box_height $SeasonMaxHeight -min_pointsize $SeasonminPointSize -max_pointsize $SeasonmaxPointSize -lineSpacing $SeasonlineSpacing -strokeWidth $(if ($AddSeasonTextStroke -eq 'true') { $Seasonstrokewidth } else { 0 })
                        Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info

                        # Add Stroke for Season Text
                        if ($AddSeasonTextStroke -eq 'true') {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$Seasonboxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonstrokecolor`" -stroke `"$Seasonstrokecolor`" -strokewidth `"$Seasonstrokewidth`" -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$joinedTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonfontcolor`" -stroke none -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Seasonboxsize`" `) -gravity south -geometry +0`"$Seasontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Else {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Seasonfontcolor`" -size `"$Seasonboxsize`" -background none -interline-spacing `"$SeasonlineSpacing`" -gravity `"$Seasontextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$Seasonboxsize`" `) -gravity south -geometry +0`"$Seasontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }

                        # Execute Season Text Command
                        Write-Entry -Subtext "    Applying Season Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                        $logEntry = "`"$magick`" $Arguments"
                        $logEntry | Write-MagickLog
                        InvokeMagickCommand -Command $magick -Arguments $Arguments
                    }
                    elseif ($AddSeasonText -eq 'true') {
                        Write-Entry -Subtext "    Skipping Season Poster text: no text specified (empty/blank)." -Path $global:configLogging -Color Yellow -log Info
                    }

                    # Add Show Title / Logo to Season
                    if ($AddShowTitletoSeason -eq 'true') {
                        if ($isLogo) {
                            # Logo Logic
                            $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                            $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                            if ($Titletext -match "(?i)\.svg") {
                                Write-Entry -Subtext "Detected SVG. Applying High-Res settings for Show Logo on Season." -Path $global:configLogging -Color Cyan -log Info
                                $ShowOnSeasonArguments = "`"$PosterImage`" -colorspace sRGB ( -background none -density 300 `"$LogoSource`" $colorEffect -resize `"$ShowOnSeasonboxsize`" `) -gravity `"$ShowOnSeasontextgravity`" -geometry +0+`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                            }
                            else {
                                $ShowOnSeasonArguments = "`"$PosterImage`" -colorspace sRGB ( -background none `"$LogoSource`" $colorEffect -resize `"$ShowOnSeasonboxsize`" `) -gravity `"$ShowOnSeasontextgravity`" -geometry +0+`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                            }
                        }
                        else {
                            # Text Logic
                            if ($AddShowOnSeasonTextStroke -eq 'true') {
                                $ShowOnSeasonArguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$ShowOnSeasonboxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$showoptimalFontSize`" -fill `"$ShowOnSeasonstrokecolor`" -stroke `"$ShowOnSeasonstrokecolor`" -strokewidth `"$ShowOnSeasonstrokewidth`" -size `"$ShowOnSeasonboxsize`" -background none -interline-spacing `"$ShowOnSeasonlineSpacing`" -gravity `"$ShowOnSeasontextgravity`" caption:`"$ShowjoinedTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$showoptimalFontSize`" -fill `"$ShowOnSeasonfontcolor`" -stroke none -size `"$ShowOnSeasonboxsize`" -background none -interline-spacing `"$ShowOnSeasonlineSpacing`" -gravity `"$ShowOnSeasontextgravity`" caption:`"$ShowjoinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$ShowOnSeasonboxsize`" `) -gravity south -geometry +0`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                            }
                            Else {
                                $ShowOnSeasonArguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$fontImagemagick`" -pointsize `"$showoptimalFontSize`" -fill `"$ShowOnSeasonfontcolor`" -size `"$ShowOnSeasonboxsize`" -background none -interline-spacing `"$ShowOnSeasonlineSpacing`" -gravity `"$ShowOnSeasontextgravity`" caption:`"$ShowjoinedTitle`" -trim +repage -extent `"$ShowOnSeasonboxsize`" `) -gravity south -geometry +0`"$ShowOnSeasontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                            }
                        }

                        # Execute Show Title / Logo Command
                        if ($isLogo) {
                            Write-Entry -Subtext "    Applying showTitle logo..." -Path $global:configLogging -Color White -log Info
                        } else {
                            Write-Entry -Subtext "    Applying showTitle text: `"$ShowjoinedTitle`"" -Path $global:configLogging -Color White -log Info
                        }
                        $logEntry = "`"$magick`" $ShowOnSeasonArguments"
                        $logEntry | Write-MagickLog
                        InvokeMagickCommand -Command $magick -Arguments $ShowOnSeasonArguments
                    }
                }
                elseif ($CollectionCard -and ($AddCollectionText -eq 'true' -or $isLogo)) {
                    if ($isLogo) {
                        $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                        $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                        if ($Titletext -match "(?i)\.svg") {
                            Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                            $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none -density 300 `"$LogoSource`" $colorEffect -resize `"$Collectionboxsize`" `) -gravity `"$Collectiontextgravity`" -geometry +0+`"$Collectiontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        else {
                            $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none `"$LogoSource`" $colorEffect -resize `"$Collectionboxsize`" `) -gravity `"$Collectiontextgravity`" -geometry +0+`"$Collectiontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                    } else {
                        $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $CollectionfontImagemagick -box_width $CollectionMaxWidth  -box_height $CollectionMaxHeight -min_pointsize $CollectionminPointSize -max_pointsize $CollectionmaxPointSize -lineSpacing $CollectionlineSpacing -strokeWidth $(if ($AddCollectionTextStroke -eq 'true') { $Collectionstrokewidth } else { 0 })

                        # Add Stroke
                        if ($AddCollectionTextStroke -eq 'true') {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$Collectionboxsize`" -background none `( -font `"$CollectionfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Collectionstrokecolor`" -stroke `"$Collectionstrokecolor`" -strokewidth `"$Collectionstrokewidth`" -size `"$Collectionboxsize`" -background none -interline-spacing `"$CollectionlineSpacing`" -gravity `"$Collectiontextgravity`" caption:`"$joinedTitle`" `) `( -font `"$CollectionfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Collectionfontcolor`" -stroke none -size `"$Collectionboxsize`" -background none -interline-spacing `"$CollectionlineSpacing`" -gravity `"$Collectiontextgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Collectionboxsize`" `) -gravity south -geometry +0`"$Collectiontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Else {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$CollectionfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Collectionfontcolor`" -size `"$Collectionboxsize`" -background none -interline-spacing `"$CollectionlineSpacing`" -gravity `"$Collectiontextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$Collectionboxsize`" `) -gravity south -geometry +0`"$Collectiontext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                    }
                    if ($AddCollectionTitle -eq 'true') {
                        # Show Part
                        # Add Stroke
                        if ($AddCollectionTitleTextStroke -eq 'true') {
                            $CollectionTitleArguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$CollectionTitleboxsize`" -background none `( -font `"$CollectionfontImagemagick`" -pointsize `"$CollectionTitleoptimalFontSize`" -fill `"$CollectionTitlestrokecolor`" -stroke `"$CollectionTitlestrokecolor`" -strokewidth `"$CollectionTitlestrokewidth`" -size `"$CollectionTitleboxsize`" -background none -interline-spacing `"$CollectionTitlelineSpacing`" -gravity `"$CollectionTitletextgravity`" caption:`"$CollectionjoinedTitle`" `) `( -font `"$CollectionfontImagemagick`" -pointsize `"$CollectionTitleoptimalFontSize`" -fill `"$CollectionTitlefontcolor`" -stroke none -size `"$CollectionTitleboxsize`" -background none -interline-spacing `"$CollectionTitlelineSpacing`" -gravity `"$CollectionTitletextgravity`" caption:`"$CollectionjoinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$CollectionTitleboxsize`" `) -gravity south -geometry +0`"$CollectionTitletext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Else {
                            $CollectionTitleArguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$CollectionfontImagemagick`" -pointsize `"$CollectionTitleoptimalFontSize`" -fill `"$CollectionTitlefontcolor`" -size `"$CollectionTitleboxsize`" -background none -interline-spacing `"$CollectionTitlelineSpacing`" -gravity `"$CollectionTitletextgravity`" caption:`"$CollectionjoinedTitle`" -trim +repage -extent `"$CollectionTitleboxsize`" `) -gravity south -geometry +0`"$CollectionTitletext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                    }
                    if ($isLogo) {
                        Write-Entry -Subtext "    Applying Collection Poster logo..." -Path $global:configLogging -Color White -log Info
                    } else {
                        Write-Entry -Subtext "    Applying Collection Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                    }
                    $logEntry = "`"$magick`" $Arguments"
                    $logEntry | Write-MagickLog
                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                    if ($AddCollectionTitle -eq 'true') {
                        Write-Entry -Subtext "    Applying collectionTitle text: `"$CollectionjoinedTitle`"" -Path $global:configLogging -Color White -log Info
                        $logEntry = "`"$magick`" $CollectionTitleArguments"
                        $logEntry | Write-MagickLog
                        InvokeMagickCommand -Command $magick -Arguments $CollectionTitleArguments
                    }
                }
                Elseif ($TitleCard -and ($AddTitleCardEPTitleText -eq 'true' -or $AddTitleCardEPText -eq 'true')) {
                    $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $TitleCardfontImagemagick -box_width $TitleCardEPTitleMaxWidth  -box_height $TitleCardEPTitleMaxHeight -min_pointsize $TitleCardEPTitleminPointSize -max_pointsize $TitleCardEPTitlemaxPointSize -lineSpacing $TitleCardEPTitlelineSpacing -strokeWidth $(if ($AddTitleCardEPTitleTextStroke -eq 'true') { $TitleCardEPTitlestrokewidth } else { 0 })
                    # Add Stroke
                    if ($AddTitleCardEPTitleTextStroke -eq 'true') {
                        $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPTitleboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlestrokecolor`" -stroke `"$TitleCardEPTitlestrokecolor`" -strokewidth `"$TitleCardEPTitlestrokewidth`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$joinedTitle`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -stroke none -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                    }
                    Else {
                        $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$TitleCardEPTitlefontcolor`" -size `"$TitleCardEPTitleboxsize`" -background none -interline-spacing `"$TitleCardEPTitlelineSpacing`" -gravity `"$TitleCardEPTitletextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$TitleCardEPTitleboxsize`" `) -gravity south -geometry +0`"$TitleCardEPTitletext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                    }
                    if ($AddTitleCardEPText -eq 'true') {
                        # EP Number Part
                        # Add Stroke
                        if ($AddTitleCardTextStroke -eq 'true') {
                            $EPNumberArguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$TitleCardEPboxsize`" -background none `( -font `"$TitleCardfontImagemagick`" -pointsize `"$EPNumberoptimalFontSize`" -fill `"$TitleCardstrokecolor`" -stroke `"$TitleCardstrokecolor`" -strokewidth `"$TitleCardstrokewidth`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$EPNumberjoinedTitle`" `) `( -font `"$TitleCardfontImagemagick`" -pointsize `"$EPNumberoptimalFontSize`" -fill `"$TitleCardEPfontcolor`" -stroke none -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$EPNumberjoinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Else {
                            $EPNumberArguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$TitleCardfontImagemagick`" -pointsize `"$EPNumberoptimalFontSize`" -fill `"$TitleCardEPfontcolor`" -size `"$TitleCardEPboxsize`" -background none -interline-spacing `"$TitleCardEPlineSpacing`" -gravity `"$TitleCardEPtextgravity`" caption:`"$EPNumberjoinedTitle`" -trim +repage -extent `"$TitleCardEPboxsize`" `) -gravity south -geometry +0`"$TitleCardEPtext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                    }
                    Write-Entry -Subtext "    Applying TitleCard Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                    $logEntry = "`"$magick`" $Arguments"
                    $logEntry | Write-MagickLog
                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                    if ($AddTitleCardEPText -eq 'true') {
                        Write-Entry -Subtext "    Applying Season + EP text: `"$EPNumberjoinedTitle`"" -Path $global:configLogging -Color White -log Info
                        $logEntry = "`"$magick`" $EPNumberArguments"
                        $logEntry | Write-MagickLog
                        InvokeMagickCommand -Command $magick -Arguments $EPNumberArguments
                    }
                }
                Elseif ($BackgroundCard -and $AddBackgroundText -eq 'true') {
                    if ($isLogo) {
                        $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                        $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                        if ($Titletext -match "(?i)\.svg") {
                            Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                            $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none -density 300 `"$LogoSource`" $colorEffect -resize `"$Backgroundboxsize`" `) -gravity `"$Backgroundtextgravity`" -geometry +0+`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        else {
                            $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none `"$LogoSource`" $colorEffect -resize `"$Backgroundboxsize`" `) -gravity `"$Backgroundtextgravity`" -geometry +0+`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }

                        Write-Entry -Subtext "    Applying logo..." -Path $global:configLogging -Color White -log Info
                    }
                    Else {
                        $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $backgroundfontImagemagick -box_width $BackgroundMaxWidth  -box_height $BackgroundMaxHeight -min_pointsize $BackgroundminPointSize -max_pointsize $BackgroundmaxPointSize -lineSpacing $BackgroundlineSpacing -strokeWidth $(if ($AddBackgroundTextStroke -eq 'true') { $Backgroundstrokewidth } else { 0 })
                        Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                        # Add Stroke
                        if ($AddBackgroundTextStroke -eq 'true') {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$Backgroundboxsize`" -background none `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundstrokecolor`" -stroke `"$Backgroundstrokecolor`" -strokewidth `"$Backgroundstrokewidth`" -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" `) `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundfontcolor`" -stroke none -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$Backgroundboxsize`" `) -gravity south -geometry +0`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Else {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$backgroundfontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$Backgroundfontcolor`" -size `"$Backgroundboxsize`" -background none -interline-spacing `"$BackgroundlineSpacing`" -gravity `"$Backgroundtextgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$Backgroundboxsize`" `) -gravity south -geometry +0`"$Backgroundtext_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Write-Entry -Subtext "    Applying Background Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                    }
                    $logEntry = "`"$magick`" $Arguments"
                    $logEntry | Write-MagickLog
                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                }
                Elseif ($AddText -eq 'true' -or $isLogo) {
                    if ($isLogo) {
                        $_chkLogo = if ($LogoImage -and (Test-Path $LogoImage)) { $LogoImage } elseif ($LogoSource -and (Test-Path $LogoSource)) { $LogoSource } else { $null }
                        $colorEffect = Get-LogoColorEffect -ImagePath $_chkLogo
                        if ($Titletext -match "(?i)\.svg") {
                            Write-Entry -Subtext "Detected SVG. Applying High-Res settings." -Path $global:configLogging -Color Cyan -log Info
                            $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none -density 300 `"$LogoSource`" $colorEffect -resize `"$boxsize`" `) -gravity `"$textgravity`" -geometry +0+`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        else {
                            $Arguments = "`"$PosterImage`" -colorspace sRGB ( -background none `"$LogoSource`" $colorEffect -resize `"$boxsize`" `) -gravity `"$textgravity`" -geometry +0+`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Write-Entry -Subtext "    Applying logo..." -Path $global:configLogging -Color White -log Info
                    }
                    Else {
                        $optimalFontSize = Get-OptimalPointSize -text $joinedTitlePointSize -font $fontImagemagick -box_width $MaxWidth  -box_height $MaxHeight -min_pointsize $minPointSize -max_pointsize $maxPointSize -lineSpacing $lineSpacing -strokeWidth $(if ($AddTextStroke -eq 'true') { $strokewidth } else { 0 })
                        Write-Entry -Subtext ("Optimal font size set to: '{0}' [{1}]" -f $optimalFontSize, $(if ($null -eq $script:CurrentTextSizeSource) { 'calculated' } else { $script:CurrentTextSizeSource })) -Path $global:configLogging -Color White -log Info
                        # Add Stroke
                        if ($AddTextStroke -eq 'true') {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -size `"$boxsize`" -background none `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$strokecolor`" -stroke `"$strokecolor`" -strokewidth `"$strokewidth`" -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" `) `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$fontcolor`" -stroke none -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" `) -gravity `"$ShowOnSeasontextgravity`" -composite -trim +repage -extent `"$boxsize`" `) -gravity south -geometry +0`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Else {
                            $Arguments = "`"$PosterImage`" -gravity center -background None -layers Flatten `( -font `"$fontImagemagick`" -pointsize `"$optimalFontSize`" -fill `"$fontcolor`" -size `"$boxsize`" -background none -interline-spacing `"$lineSpacing`" -gravity `"$textgravity`" caption:`"$joinedTitle`" -trim +repage -extent `"$boxsize`" `) -gravity south -geometry +0`"$text_offset`" -quality $global:outputQuality -composite `"$PosterImage`""
                        }
                        Write-Entry -Subtext "    Applying Poster text: `"$joinedTitle`"" -Path $global:configLogging -Color White -log Info
                    }
                    $logEntry = "`"$magick`" $Arguments"
                    $logEntry | Write-MagickLog
                    InvokeMagickCommand -Command $magick -Arguments $Arguments
                }
            }
        }
    }
    Else {
        if ($TitleCard) {
            $Resizeargument = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$PosterImage`""
            $global:EpisodeCount = Increment-GlobalStat 'EpisodeCount'
        }
        Elseif ($BackgroundCard) {
            $Resizeargument = "`"$PosterImage`" -resize `"$BackgroundSize^`" -gravity center -extent `"$BackgroundSize`" `"$PosterImage`""
            $global:BackgroundCount = Increment-GlobalStat 'BackgroundCount'
        }
        Elseif ($SeasonPoster) {
            $Resizeargument = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
            $global:SeasonCount = Increment-GlobalStat 'SeasonCount'
        }
        Elseif ($CollectionCard) {
            $Resizeargument = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
            $global:collectionCount = Increment-GlobalStat 'collectionCount'
        }
        Else {
            $Resizeargument = "`"$PosterImage`" -resize `"$PosterSize^`" -gravity center -extent `"$PosterSize`" `"$PosterImage`""
            $global:posterCount = Increment-GlobalStat 'posterCount'
        }
        Write-Entry -Subtext "Resizing it... " -Path $global:configLogging -Color White -log Info
        $logEntry = "`"$magick`" $Resizeargument"
        $logEntry | Write-MagickLog
        InvokeMagickCommand -Command $magick -Arguments $Resizeargument
    }
    if ($global:ImageMagickError -ne 'true') {

        # Only attempt media server update if ImageMagick processing succeeded
        # This prevents potential issues where a failed image processing might still update the media server with an incomplete or corrupted image
        # The media server update logic is also wrapped in a check for $UpdateMediaServer to allow users to opt-out of automatic updates if they prefer to handle it manually or through another process
        # This design choice prioritizes data integrity and gives users control over when and how their media server metadata is updated, especially in scenarios where image processing might be complex or prone to errors
        # By ensuring that media server updates only occur after successful image processing, we can maintain a more reliable and consistent user experience, reducing the likelihood of issues caused by failed image manipulations while still providing the convenience of automatic updates when desired.
        # Additionally, the media server update logic is designed to be flexible and adaptable to different server types (Plex, Emby, Jellyfin) and various asset types (movies, shows, seasons, episodes), allowing for a wide range of use cases and configurations while still maintaining a clear and structured approach to updating media metadata based on the processed images.
        if ($env:POSTERIZARR_SKIP_MEDIA_SERVER_UPLOAD -eq '1') {
            Write-Entry -Subtext "Direct media server upload skipped (asset folder only mode)." -Path $global:configLogging -Color Cyan -log Info
        }
        elseif ($global:DynamicOverlaysEnabled -eq $true -or $DynamicOverlaysEnabled -eq $true) {
            Write-Entry -Subtext "Dynamic Overlays enabled: Suppressing direct media server upload in Manual Mode. Finalized overlaid artwork will be pushed by overlay service." -Path $global:configLogging -Color DarkMagenta -log Info
        }
        elseif ($UseSilo -eq 'true' -and $CollectionCard) {
            $collectionTitle = (($FolderName -replace '\\', '/').TrimEnd('/') -split '/')[-1]
            $libraryIds = @($global:SiloLibraries | Where-Object { $_.Name -eq $LibraryName -and $_.Name -notin $LibstoExclude } | ForEach-Object ItemId)
            $collections = @(Get-SiloCollection -Path '/admin/collections' -Query @{ limit = 200 } | Where-Object {
                $_.title -eq $collectionTitle -and @(@($_.library_id) + @($_.library_ids) | Where-Object { $_ -in $libraryIds }).Count -gt 0
            })
            if ($collections.Count -eq 1) {
                Send-SiloCollectionArtwork -CollectionId $collections[0].id -ImagePath $PosterImage
            } else {
                Write-Entry -Message 'Silo collection upload skipped: no unique collection in the selected library.' -Path $global:configLogging -Color Yellow -log Warning
            }
        }
        elseif ($Upload2Plex -eq 'true' -or $UseJellyfin -eq 'true' -or $UseEmby -eq 'true' -or $UseSilo -eq 'true') {
            Write-Entry -Message "Manual Mode: Updating Media Server artwork..." -Path $global:configLogging -Color Cyan -log Info

            $FinalTargetID = $null
            $FinalImageType = if ($BackgroundCard) { "Backdrop" } else { "Primary" }

            Write-Entry -Subtext "Target Image Type: $FinalImageType | PosterType: $PosterType" -Path $global:configLogging -Color Cyan -log Debug

            $SearchTerm = $Titletext
            if ([string]::IsNullOrWhiteSpace($SearchTerm) -or $SeasonPoster -or $TitleCard) {
                # Titletext is the poster text, not the show name (or it's empty). Derive show name from FolderName.
                if ($FolderName -match "^(.+?)\s*\(\d{4}\)") {
                    $SearchTerm = $Matches[1].Trim()
                } else {
                    $SearchTerm = ($FolderName -replace '\s*[\{\[][^\}\]]*[\}\]]', '').Trim()
                }
                Write-Entry -Subtext "Derived Media Server Search Term from FolderName: '$SearchTerm' (Titletext was '$Titletext')" -Path $global:configLogging -Color Cyan -log Debug
            }

            if ($UsePlex -eq 'true') {
                $baseItem = $null

                # Resolve by folder name (titles can differ from Arr-sanitized folder names)
                try {
                    $baseItem = Resolve-PlexItemByFolder -LibraryName $LibraryName -FolderName $FolderName
                }
                catch {
                    Write-Entry -Subtext "Plex folder path lookup failed: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                    $baseItem = $null
                }

                if (-not $baseItem) {
                    Write-Entry -Subtext "Falling back to Plex title search..." -Path $global:configLogging -Color Yellow -log Info
                    $searchUrl = "$PlexUrl/search?query=$([uri]::EscapeDataString($SearchTerm))"

                    Write-Entry -Subtext "Plex Search URI: $(RedactMediaServerUrl -url $searchUrl)" -Path $global:configLogging -Color Cyan -log Debug

                    [xml]$searchXml = (Invoke-PlexWebRequest -Uri $searchUrl -Headers $extraPlexHeaders).content

                    if ($MoviePosterCard -or ($BackgroundCard -and $PosterType -eq "Movie Background")) {
                        $baseItem = $searchXml.MediaContainer.video | Where-Object { $_.type -eq 'movie' -and $_.librarySectionTitle -eq $LibraryName }
                    }
                    else {
                        $baseItem = $searchXml.MediaContainer.directory | Where-Object { $_.type -eq 'show' -and $_.librarySectionTitle -eq $LibraryName }
                    }

                    if (-not $baseItem -and -not ($MoviePosterCard)) {
                        Write-Entry -Subtext "Plex match failed for Show '$SearchTerm'. Retrying search as 'movie' type..." -Path $global:configLogging -Color Yellow -log Info
                        $baseItem = $searchXml.MediaContainer.video | Where-Object { $_.type -eq 'movie' -and $_.librarySectionTitle -eq $LibraryName }
                    }

                    if (@($baseItem).Count -gt 1) {
                        Write-Entry -Message "Plex title search for '$SearchTerm' returned $(@($baseItem).Count) items in library '$LibraryName'. Aborting upload to avoid applying artwork to the wrong item." -Path $global:configLogging -Color Red -log Error
                        $baseItem = $null
                    }
                }

                if ($baseItem) {
                    $FinalTargetID = $baseItem.ratingKey
                    Write-Entry -Subtext "Base Item Found: $($baseItem.title) (RatingKey: $FinalTargetID)" -Path $global:configLogging -Color Cyan -log Debug
                }
                else {
                    Write-Entry -Message "No Plex match found for '$SearchTerm' in library '$LibraryName'." -Path $global:configLogging -Color Red -log Error
                    if ($FolderName -notmatch '[\{\[](tvdb|tmdb|imdb)(id)?-') {
                        Write-Entry -Subtext "Action required: Folder '$FolderName' has no {tvdb-...}/{tmdb-...}/{imdb-...} tag and its name does not match the Plex title. Add an ID tag (and year) to the folder name in Sonarr/Radarr, then rerun to upload." -Path $global:configLogging -Color Yellow -log Warning
                    }
                    else {
                        Write-Entry -Subtext "Action required: Folder '$FolderName' could not be matched to a Plex item in '$LibraryName'. Check that Plex has scanned this folder and that its ID tag matches the Plex metadata, then rerun to upload." -Path $global:configLogging -Color Yellow -log Warning
                    }
                    $FinalTargetID = $null
                }
            }
            elseif ($UseJellyfin -eq 'true' -or $UseEmby -eq 'true' -or $UseSilo -eq 'true') {
                $SearchType = if ($MoviePosterCard -or ($BackgroundCard -and $PosterType -eq "Movie Background")) { "Movie" } else { "Series" }
                # Series Path is the show folder, Movie Path is the video file inside the movie folder
                $folderMatches = {
                    param($item)
                    $p = ("$($item.Path)" -replace '\\', '/').TrimEnd('/')
                    if (-not $p) { return $false }
                    $leafName = ($p -split '/')[-1]
                    $parentName = (($p -replace '/[^/]*$', '') -split '/')[-1]
                    return ($leafName -eq $FolderName) -or ($item.Type -eq 'Movie' -and $parentName -eq $FolderName)
                }

                if ($UseSilo -eq 'true') {
                    $baseItem = @($global:SiloItems.Values | Where-Object { $_.Type -in @('Movie', 'Series') -and $_.SiloLibraryName -eq $LibraryName -and (& $folderMatches $_) })
                }
                else {
                    # The same folder name can exist in several libraries (e.g. 'TV Shows' and '4K TV Shows')
                    $libraryFilter = ''
                    try {
                        $virtualFolders = Invoke-RestMethod -Uri "$OtherMediaServerUrl/Library/VirtualFolders" -Headers $global:OtherMediaServerHeaders
                        $libraryId = ($virtualFolders | Where-Object { $_.Name -eq $LibraryName } | Select-Object -First 1).ItemId
                        if ($libraryId) { $libraryFilter = "&ParentId=$libraryId" }
                    }
                    catch {
                        Write-Entry -Subtext "Could not resolve library '$LibraryName' on media server: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                    }

                    $searchUri = "$OtherMediaServerUrl/Items?IncludeItemTypes=Series,Movie&Fields=ProviderIds,SeasonUserData,OriginalTitle,Path,Overview,ProductionYear,Tags,Width,Height,MediaStreams&Recursive=true&SearchTerm=$([uri]::EscapeDataString($SearchTerm))&CollapseBoxSetItems=false$libraryFilter"
                    Write-Entry -Subtext "JF/Emby Search URI: $(RedactMediaServerUrl -url $searchUri)" -Path $global:configLogging -Color Cyan -log Debug
                    $results = Invoke-RestMethod -Uri $searchUri -Headers $global:OtherMediaServerHeaders
                    $baseItem = @($results.Items | Where-Object { & $folderMatches $_ })

                    if ($baseItem.Count -eq 0) {
                        Write-Entry -Subtext "Title search did not return folder '$FolderName'. Scanning all Series/Movies by path..." -Path $global:configLogging -Color Yellow -log Info
                        $allUri = "$OtherMediaServerUrl/Items?IncludeItemTypes=Series,Movie&Fields=Path&Recursive=true&CollapseBoxSetItems=false$libraryFilter"
                        $allResults = Invoke-RestMethod -Uri $allUri -Headers $global:OtherMediaServerHeaders
                        $baseItem = @($allResults.Items | Where-Object { & $folderMatches $_ })
                    }
                }

                if ($baseItem.Count -eq 1) {
                    $baseItem = $baseItem[0]
                    if ($baseItem.Type -ne $SearchType) {
                        Write-Entry -Subtext "Folder '$FolderName' resolved to a $($baseItem.Type) instead of a $SearchType." -Path $global:configLogging -Color Yellow -log Info
                        $SearchType = $baseItem.Type
                    }
                    $FinalTargetID = $baseItem.Id
                    Write-Entry -Subtext "Base Item Found: $($baseItem.Name) (ID: $FinalTargetID)" -Path $global:configLogging -Color Cyan -log Debug
                }
                else {
                    if ($baseItem.Count -gt 1) {
                        Write-Entry -Message "Folder '$FolderName' matched $($baseItem.Count) items on the media server." -Path $global:configLogging -Color Red -log Error
                    }
                    else {
                        Write-Entry -Message "No precise path match found for '$FolderName' as Series or Movie." -Path $global:configLogging -Color Red -log Error
                    }
                    Write-Entry -Subtext "Action required: Make sure the media server has scanned folder '$FolderName' (in library '$LibraryName') and that only one item points to it, then rerun to upload." -Path $global:configLogging -Color Yellow -log Warning
                    $FinalTargetID = $null
                }
            }

            if ($null -ne $FinalTargetID) {
                if ($SeasonPoster) {
                    Write-Entry -Subtext "Drilling down to Season $global:SeasonNumber" -Path $global:configLogging -Color Cyan -log Debug
                    if ($UsePlex -eq 'true') {
                        $drillUri = "$PlexUrl/library/metadata/$FinalTargetID/children"
                        [xml]$children = (Invoke-PlexWebRequest -Uri $drillUri -Headers $extraPlexHeaders).content
                        $FinalTargetID = ($children.MediaContainer.Directory | Where-Object { [int]$_.index -eq [int]$global:SeasonNumber }).ratingKey
                    }
                    elseif ($UseSilo -eq 'true') {
                        $FinalTargetID = $global:SiloSeasons["$($FinalTargetID):$([int]$global:SeasonNumber)"].content_id
                    }
                    else {
                        $drillUri = "$OtherMediaServerUrl/Items?ParentId=$FinalTargetID&IncludeItemTypes=Season&IsMissing=false&Fields=ProviderIds,SeasonUserData,OriginalTitle,Path,Overview,ProductionYear,Tags,Width,Height,MediaStreams"
                        $seasons = Invoke-RestMethod -Uri $drillUri -Headers $global:OtherMediaServerHeaders
                        $FinalTargetID = ($seasons.Items | Where-Object { [int]$_.IndexNumber -eq [int]$global:SeasonNumber }).Id
                    }
                    Write-Entry -Subtext "Resolved Season ID: $FinalTargetID" -Path $global:configLogging -Color Cyan -log Debug
                }
                elseif ($TitleCard) {
                    Write-Entry -Subtext "Drilling down to Episode S$($global:SeasonNumber)E$($global:EpisodeNumber)" -Path $global:configLogging -Color Cyan -log Debug
                    if ($UsePlex -eq 'true') {
                        [xml]$seasonsXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/metadata/$FinalTargetID/children" -Headers $extraPlexHeaders).content
                        $seasonKey = ($seasonsXml.MediaContainer.Directory | Where-Object { [int]$_.index -eq [int]$global:SeasonNumber }).ratingKey

                        [xml]$epsXml = (Invoke-PlexWebRequest -Uri "$PlexUrl/library/metadata/$seasonKey/children" -Headers $extraPlexHeaders).content
                        $FinalTargetID = ($epsXml.MediaContainer.video | Where-Object { [int]$_.index -eq [int]$global:EpisodeNumber }).ratingKey
                    }
                    elseif ($UseSilo -eq 'true') {
                        $FinalTargetID = ($global:SiloItems.Values | Where-Object {
                            $_.Type -eq 'Episode' -and $_.SeriesId -eq $FinalTargetID -and
                            $_.SiloLibraryName -eq $LibraryName -and
                            [int]$_.ParentIndexNumber -eq [int]$global:SeasonNumber -and
                            [int]$_.IndexNumber -eq [int]$global:EpisodeNumber
                        } | Select-Object -First 1).Id
                    }
                    else {
                        $epsUri = "$OtherMediaServerUrl/Items?ParentId=$FinalTargetID&Fields=ProviderIds,SeasonUserData,OriginalTitle,Path,Overview,ProductionYear,Tags,Width,Height,MediaStreams&Recursive=true&IncludeItemTypes=Episode&IsMissing=false&ExcludeLocationTypes=Virtual"
                        $eps = Invoke-RestMethod -Uri $epsUri -Headers $global:OtherMediaServerHeaders
                        $FinalTargetID = ($eps.Items | Where-Object { $_.LocationType -ne 'Virtual' -and $_.IsVirtualItem -ne $true -and [int]$_.ParentIndexNumber -eq [int]$global:SeasonNumber -and [int]$_.IndexNumber -eq [int]$global:EpisodeNumber }).Id
                    }
                    Write-Entry -Subtext "Resolved Episode ID: $FinalTargetID" -Path $global:configLogging -Color Cyan -log Debug
                }

                if ($null -ne $FinalTargetID) {
                    if ($UsePlex -eq 'true') {
                        try {
                            $plexTargetType = if ($BackgroundCard) { "arts" } else { "posters" }
                            $uri = "$PlexUrl/library/metadata/$FinalTargetID/$($plexTargetType)"

                            Write-Entry -Subtext "Attempting Plex Post to: $(RedactMediaServerUrl -url $uri)" -Path $global:configLogging -Color Cyan -log Debug

                            # Using -InFile instead of -Body with ReadAllBytes to prevent "Error while copying content to a stream"
                            $Upload = Invoke-WebRequest -Uri $uri -Method Post -Headers $extraPlexHeaders -InFile ([Management.Automation.WildcardPattern]::Escape($PosterImage)) -ContentType 'image/jpeg' -ErrorAction Stop

                            Write-Entry -Subtext "Manual Plex Upload Success: $PosterImage" -Path $global:configLogging -Color Green -log Info
                            $global:UploadCount = Increment-GlobalStat 'UploadCount'
                        }
                        catch {
                            Write-Entry -Subtext "Manual Plex Upload Failed: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
                        }
                    }
                    else {
                        Write-Entry -Subtext "Calling UploadOtherMediaServerArtwork for ID $FinalTargetID" -Path $global:configLogging -Color Cyan -log Debug
                        try {
                            UploadOtherMediaServerArtwork -itemId $FinalTargetID -imageType $FinalImageType -imagePath $PosterImage -SkipExifCheck
                        }
                        catch {
                            Write-Entry -Subtext "Manual media server upload failed: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
                        }
                    }
                }
            }
            else {
                Write-Entry -Subtext "Could not resolve ID on server for $Titletext" -Path $global:configLogging -Color Red -log Error
            }
        }

        # Move file back to original naming with Brackets.
        Move-Item -LiteralPath $PosterImage -destination $PosterImageoriginal -Force -ErrorAction SilentlyContinue
        Write-Entry -Subtext "Poster created and moved to: $PosterImageoriginal" -Path $global:configLogging -Color Green -log Info

        $endTime = Get-Date
        $executionTime = New-TimeSpan -Start $startTime -End $endTime
        # Format the execution time
        $hours = [math]::Floor($executionTime.TotalHours)
        $minutes = $executionTime.Minutes
        $seconds = $executionTime.Seconds
        $FormattedTimespawn = $hours.ToString() + "h " + $minutes.ToString() + "m " + $seconds.ToString() + "s "

        $csvTitleBase = if ($isLogo) { ($FolderName -replace '\s*\(\d{4}\).*$', '').Trim() } else { $Titletext }
        $CSVtemp = New-Object psobject
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Title" -Value $(if ($SeasonPoster) { "$csvTitleBase | Season $global:SeasonNumber" } Elseif ($TitleCard) { "S$($global:SeasonNumber.PadLeft(2, '0'))E$($global:EpisodeNumber.PadLeft(2, '0')) | $csvTitleBase" } Else { $csvTitleBase })
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Type" -Value $PosterType
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Rootfolder" -Value $FolderName
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "LibraryName" -Value $LibraryName
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Language" -Value $(if ($env:POSTERIZARR_TITLE_REGENERATION -eq '1') { 'Textless' } else { 'false' })
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Logo Source" -Value $(if ($isLogo) { $Titletext } else { 'false' })
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Fallback" -Value 'false'
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "TextTruncated" -Value $(if ($global:IsTruncated) { 'true' } else { 'false' })
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Download Source" -Value $PicturePath
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Fav Provider Link" -Value 'false'
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "Manual" -Value "true"
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "tmdbid" -Value "false"
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "tvdbid" -Value "false"
        $CSVtemp | Add-Member -MemberType NoteProperty -Name "imdbid" -Value "false"
        # Export the array to a CSV file
        $CSVtemp | Export-Csv -Path "$global:ScriptRoot\Logs\ImageChoices.csv" -NoTypeInformation -Delimiter ';' -Encoding UTF8 -Force -Append

        if ((Test-Path $global:ScriptRoot\Logs\ImageChoices.csv)) {
            # Calculate Summary
            $SummaryCount = Import-Csv -LiteralPath "$global:ScriptRoot\Logs\ImageChoices.csv" -Delimiter ';'
            $FallbackCount = @($SummaryCount | Where-Object Fallback -eq 'true')
            $TextlessCount = @($SummaryCount | Where-Object Language -eq 'Textless')
            $TextTruncatedCount = @($SummaryCount | Where-Object TextTruncated -eq 'true')
            $TextCount = @($SummaryCount | Where-Object Textless -eq 'false')
        }

        # Export json
        $jsonObject = [PSCustomObject]@{
            Posters              = if ($posterCount) { $posterCount } Else { 0 }
            Backgrounds          = if ($BackgroundCount) { $BackgroundCount } Else { 0 }
            Titlecards           = if ($EpisodeCount) { $EpisodeCount } Else { 0 }
            Seasons              = if ($SeasonCount) { $SeasonCount } Else { 0 }
            Collections          = if ($collectionCount) { $collectionCount } Else { 0 }
            Mode                 = $Mode
            "Title regeneration" = ($env:POSTERIZARR_TITLE_REGENERATION -eq '1')
            "Managed ImageChoices SHA256" = $(if ($env:POSTERIZARR_TITLE_REGENERATION -eq '1' -and (Test-Path -LiteralPath "$global:ScriptRoot\Logs\ImageChoices.csv")) { (Get-FileHash -LiteralPath "$global:ScriptRoot\Logs\ImageChoices.csv" -Algorithm SHA256).Hash } else { "" })
            Runtime              = $($hours.ToString() + ":" + $minutes.ToString() + ":" + $seconds.ToString())
            Errors               = if ($errorCount) { $errorCount } Else { 0 }
            Fallbacks            = if ($FallbackCount) { $FallbackCount } Else { 0 }
            Textless             = if ($TextlessCount) { $TextlessCount } Else { 0 }
            Truncated            = if ($TextTruncatedCount) { $TextTruncatedCount } Else { 0 }
            Text                 = if ($TextCount) { $TextCount } Else { 0 }
            "TBA Skipped"        = if ($SkipTBACount) { $SkipTBACount } Else { 0 }
            "Jap/Chines Skipped" = if ($SkipJapTitleCount) { $SkipJapTitleCount } Else { 0 }
            "Notification Sent"  = if ($global:SendNotification -eq 'true') { $global:SendNotification } Else { "false" }
            "Uptime Kuma"        = if ($global:UptimeKumaUrl) { "true" } Else { "false" }
            "Images cleared"     = if ($ImagesCleared) { $ImagesCleared } Else { 0 }
            "Folders Cleared"    = if ($PathsCleared) { $PathsCleared } Else { 0 }
            "Space saved"        = if ($savedsizestring) { $savedsizestring } Else { 0 }
            "Script Version"     = $CurrentScriptVersion
            "IM Version"         = $global:CurrentImagemagickversion
            "Start time"         = $startTime.ToString('dd.MM.yyyy HH:mm:ss')
            "End Time"           = $endTime.ToString('dd.MM.yyyy HH:mm:ss')
        }

        $jsonOutput = $jsonObject | ConvertTo-Json
        try { $jsonOutput | Out-File -FilePath "$global:ScriptRoot\Logs\$Mode.json" -Encoding utf8 -ErrorAction Stop } catch {}
    }

    # Clear Running File
    if (Test-Path $CurrentlyRunning) {
        try {
            Remove-Item -LiteralPath $CurrentlyRunning -ErrorAction Stop | Out-Null
        }
        catch {
            Write-Entry -Message "Failed to delete '$CurrentlyRunning'." -Path $global:configLogging -Color Red -log Error
            Write-Entry -Subtext "Reason: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
        }
    }
    if ($global:UptimeKumaUrl) {
        Send-UptimeKumaWebhook -status "up" -ping $executionTime.TotalMilliseconds
    }

    # Notify Dynamic Overlays service to composite and push newly created artwork
    if (($posterCount -gt 0) -and ($DynamicOverlaysEnabled -or $global:DynamicOverlaysEnabled) -and $env:POSTERIZARR_TITLE_REGENERATION -ne '1') {
        try {
            $uiPort = if ($env:APP_PORT) { $env:APP_PORT } else { "8000" }
            $syncUrl = "http://127.0.0.1:$uiPort/api/dynamic-overlays/sync"
            $body = @{
                target_server = "all"
                scope = "incremental"
                library = "all"
            } | ConvertTo-Json
            Invoke-RestMethod -Uri $syncUrl -Method Post -Body $body -ContentType "application/json" -TimeoutSec 5 -ErrorAction SilentlyContinue | Out-Null
            Write-Entry -Subtext "Notified Dynamic Overlays service to composite and push new artwork." -Path $global:configLogging -Color DarkMagenta -log Info
        } catch {}
    }


