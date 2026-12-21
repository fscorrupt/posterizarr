function Get-DefaultPlexPosterKey {
    param (
        [array]$Photos
    )

    if (-not $Photos -or $Photos.Count -eq 0) {
        return $null
    }

    $selected = $null
    foreach ($photo in $Photos) {
        if ($photo.ratingKey -match '^metadata://' -or $photo.ratingKey -match '^https?://') {
            $selected = $photo.ratingKey
            break
        }
    }

    if (-not $selected) {
        $selected = $Photos[0].ratingKey
    }

    if (-not $selected) {
        return $null
    }

    return ($selected -replace '^metadata://posters/', '')
}

function Reset-PlexLibraryPictures {
    param (
        [Parameter(Mandatory = $true)]
        [string]$LibraryName,
        [string]$PlexUrl = $PlexUrl,
        [string]$PlexToken = $PlexToken,
        [string[]]$ExcludeLibraries = @()
    )

    $PlexUrl = "$PlexUrl".Trim().TrimEnd('/')
    $PlexHeaders = @{
        'X-Plex-Container-Size' = '1000'
    }
    if (-not [string]::IsNullOrWhiteSpace($PlexToken)) {
        $PlexHeaders['X-Plex-Token'] = $PlexToken
    }

    # Fetch the sections of the Plex library
    try {
        $sections = Invoke-RestMethod -Uri "$PlexUrl/library/sections" -Headers $PlexHeaders
    }
    catch {
        Write-Entry -Subtext "Error fetching sections: $_" -Path "$global:configLogging" -Color Red -log Error
        return
    }

    $allSections = @($sections.MediaContainer.Directory | Where-Object { $_ })
    $excludeLookup = @(
        $ExcludeLibraries |
            Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
            ForEach-Object { $_.Trim().ToLowerInvariant() }
    )

    if ($LibraryName -eq 'All') {
        $targetSections = @(
            $allSections | Where-Object {
                $_.type -in @('movie', 'show') -and ($_.title.Trim().ToLowerInvariant() -notin $excludeLookup)
            }
        )
        if ($targetSections.Count -eq 0) {
            Write-Entry -Subtext "No matching Movie/Show libraries found to reset." -Path "$global:configLogging" -Color Yellow -log Warning
            return
        }
        Write-Entry -Subtext "Resetting $($targetSections.Count) Plex library/libraries: $($targetSections.title -join ', ')" -Path "$global:configLogging" -Color Cyan -log Info
    }
    else {
        $targetSections = @($allSections | Where-Object { $_.title -eq $LibraryName })
        if ($targetSections.Count -eq 0) {
            $available = ($allSections | Where-Object { $_.type -in @('movie', 'show') } | ForEach-Object { $_.title }) -join ', '
            Write-Entry -Subtext "Library not found: $LibraryName (Available Movie/Show libraries: $available)" -Path "$global:configLogging" -Color Red -log Error
            return
        }
    }

    foreach ($section in $targetSections) {
        Write-Entry -Message "Processing library: $($section.title) [$($section.type)]" -Path "$global:configLogging" -Color Cyan -log Info

        # Determine if the library is a show or not
        $IsShow = ($section.type -eq "show")
        $ContainerUrl = if ($IsShow) { "directory" } else { "video" }

        # Fetch all items in the library with pagination
        $pageSize = 1000
        $start = 0
        $allSectionItems = [System.Collections.Generic.List[object]]::new()
        try {
            do {
                $url = "$PlexUrl/library/sections/$($section.key)/all?X-Plex-Container-Start=$start&X-Plex-Container-Size=$pageSize"
                $itemsPage = Invoke-RestMethod -Uri $url -Headers $PlexHeaders
                $pageItems = @($itemsPage.MediaContainer.$ContainerUrl | Where-Object { $_ })
                foreach ($it in $pageItems) {
                    $allSectionItems.Add($it)
                }
                $start += $pageItems.Count
            } while ($pageItems.Count -ge $pageSize)
        }
        catch {
            Write-Entry -Subtext "Error fetching library items for '$($section.title)': $_" -Path "$global:configLogging" -Color Red -log Error
            continue
        }

        foreach ($item in $allSectionItems) {
            $title = $item.title
            $ratingKey = $item.ratingKey
            Write-Entry -Message "Current Show/Movie: $title [$ratingKey]" -Path "$global:configLogging" -Color Cyan -log Debug

            # If the item is a show, handle seasons and episodes
            if ($IsShow) {
                try {
                    $SeasondataUrl = "$PlexUrl/library/metadata/$ratingKey/children?"
                    $Seasondata = Invoke-RestMethod -Uri $SeasondataUrl -Headers $PlexHeaders
                }
                catch {
                    Write-Entry -Subtext "Error fetching season data for show [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                    continue
                }

                foreach ($season in @($Seasondata.MediaContainer.Directory | Where-Object { $_ })) {
                    $SeasonratingKey = $season.ratingKey
                    Write-Entry -Subtext "Season $($season.index): $($season.title) [$SeasonratingKey]" -Path "$global:configLogging" -Color Cyan -log Debug

                    # Get posters for the season
                    try {
                        $seasonposterUrls = "$PlexUrl/library/metadata/$SeasonratingKey/posters?"
                        $seasonposters = Invoke-RestMethod -Uri $seasonposterUrls -Headers $PlexHeaders
                    }
                    catch {
                        Write-Entry -Subtext "Error fetching season posters for [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                        continue
                    }

                    $firstPosterKey = Get-DefaultPlexPosterKey -Photos @($seasonposters.MediaContainer.Photo | Where-Object { $_ })
                    if ($firstPosterKey) {
                        $encodedPosterKey = [System.Uri]::EscapeDataString($firstPosterKey)
                        $setPosterUrl = "$PlexUrl/library/metadata/$SeasonratingKey/poster?url=$encodedPosterKey"

                        try {
                            $null = Invoke-RestMethod -Uri $setPosterUrl -Method PUT -Headers $PlexHeaders
                            Write-Entry -Subtext "Poster was reset for: $title (Season $($season.index))" -Path "$global:configLogging" -Color Green -log Info
                        }
                        catch {
                            Write-Entry -Subtext "Error setting Season poster for [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                        }
                    }
                    else {
                        Write-Entry -Subtext "No Season posters found for: $title" -Path "$global:configLogging" -Color Yellow -log Warning
                    }

                    # Fetch episodes for the season
                    try {
                        $EpisodedataUrl = "$PlexUrl/library/metadata/$SeasonratingKey/children?"
                        $Episodedata = Invoke-RestMethod -Uri $EpisodedataUrl -Headers $PlexHeaders
                    }
                    catch {
                        Write-Entry -Subtext "Error fetching episode data for season [$SeasonratingKey]: $_" -Path "$global:configLogging" -Color Red -log Error
                        continue
                    }

                    foreach ($episode in @($Episodedata.MediaContainer.Video | Where-Object { $_ })) {
                        $EpisodeRatingKey = $episode.ratingKey
                        Write-Entry -Subtext "Season $($season.index) - Episode $($episode.index): $($episode.title) [$EpisodeRatingKey]" -Path "$global:configLogging" -Color Cyan -log Debug

                        # Get posters for the episode
                        try {
                            $EpisodeposterUrls = "$PlexUrl/library/metadata/$EpisodeRatingKey/posters?"
                            $EpisodePosters = Invoke-RestMethod -Uri $EpisodeposterUrls -Headers $PlexHeaders
                        }
                        catch {
                            Write-Entry -Subtext "Error fetching episode posters for [$($episode.title)]: $_" -Path "$global:configLogging" -Color Red -log Error
                            continue
                        }

                        $firstEpPosterKey = Get-DefaultPlexPosterKey -Photos @($EpisodePosters.MediaContainer.Photo | Where-Object { $_ })
                        if ($firstEpPosterKey) {
                            $encodedEpPosterKey = [System.Uri]::EscapeDataString($firstEpPosterKey)
                            $setPosterUrl = "$PlexUrl/library/metadata/$EpisodeRatingKey/poster?url=$encodedEpPosterKey"

                            try {
                                $null = Invoke-RestMethod -Uri $setPosterUrl -Method PUT -Headers $PlexHeaders
                                Write-Entry -Subtext "Poster was reset for: $title (Season $($season.index) - Episode $($episode.index))" -Path "$global:configLogging" -Color Green -log Info
                            }
                            catch {
                                Write-Entry -Subtext "Error setting Episode poster for [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                            }
                        }
                        else {
                            Write-Entry -Subtext "No Episode posters found for: $title" -Path "$global:configLogging" -Color Yellow -log Warning
                        }
                    }
                }
            }

            # Get posters for the main show/movie
            try {
                $postersUrl = "$PlexUrl/library/metadata/$ratingKey/posters?"
                $posters = Invoke-RestMethod -Uri $postersUrl -Headers $PlexHeaders
            }
            catch {
                Write-Entry -Subtext "Error fetching posters for main show/movie [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                continue
            }

            $firstMainPosterKey = Get-DefaultPlexPosterKey -Photos @($posters.MediaContainer.Photo | Where-Object { $_ })
            if ($firstMainPosterKey) {
                $encodedMainPosterKey = [System.Uri]::EscapeDataString($firstMainPosterKey)
                $setPosterUrl = "$PlexUrl/library/metadata/$ratingKey/poster?url=$encodedMainPosterKey"

                try {
                    $null = Invoke-RestMethod -Uri $setPosterUrl -Method PUT -Headers $PlexHeaders
                    Write-Entry -Subtext "Poster was reset for: $title" -Path "$global:configLogging" -Color Green -log Info
                }
                catch {
                    Write-Entry -Subtext "Error setting poster for [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                }
            }
            else {
                Write-Entry -Subtext "No posters found for: $title" -Path "$global:configLogging" -Color Yellow -log Warning
            }

            Start-Sleep -Seconds 1  # Avoid hammering server
        }
    }
}
function Reset-PlexLibraryLogos {
    param (
        [string]$LibraryName
    )

    # Fetch the sections of the Plex library
    try {
        $sections = Invoke-RestMethod -Uri "$PlexUrl/library/sections" -Headers $PlexHeaders
    }
    catch {
        Write-Entry -Subtext "Error fetching sections: $_" -Path "$global:configLogging" -Color Red -log Error
        return
    }

    $section = $sections.MediaContainer.Directory | Where-Object { $_.title -eq $LibraryName }

    if (-not $section) {
        Write-Entry -Subtext "Library not found: $LibraryName" -Path "$global:configLogging" -Color Red -log Error
        return
    }

    # Determine Container URL
    if ($section.type -eq "show") {
        $ContainerUrl = "directory"
    }
    Else {
        $ContainerUrl = "video"
    }

    $PlexHeaders = @{}
    $PlexHeaders['X-Plex-Container-Size'] = '1000'
    if ($PlexToken) { $PlexHeaders['X-Plex-Token'] = $PlexToken }

    # Fetch all items in the library
    try {
        $url = "$PlexUrl/library/sections/$($section.key)/all"
        $items = Invoke-RestMethod -Uri $url -Headers $PlexHeaders
    }
    catch {
        Write-Entry -Subtext "Error fetching library items: $_" -Path "$global:configLogging" -Color Red -log Error
        return
    }

    foreach ($item in $items.MediaContainer.$ContainerUrl) {
        $title = $item.title
        $ratingKey = $item.ratingKey
        Write-Entry -Message "Current Show/Movie: $title [$ratingKey]" -Path "$global:configLogging" -Color Cyan -log Debug
        # Get logos for the main show/movie
        try {
            $logosUrl = "$PlexUrl/library/metadata/$ratingKey/clearLogos?"
            $logos = Invoke-RestMethod -Uri $logosUrl -Headers $PlexHeaders
        }
        catch {
            Write-Entry -Subtext "Error fetching logos for [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
            continue
        }

        if ($logos.MediaContainer.Photo.Count -gt 0) {

            $defaultLogoKey = $null

            # Find the first official metadata/http logo (avoids re-selecting an upload:// logo)
            foreach ($logo in $logos.MediaContainer.Photo) {
                if ($logo.ratingKey -match "^metadata://" -or $logo.ratingKey -match "^https?://") {
                    # Strip the prefix just like the poster script does
                    $defaultLogoKey = $logo.ratingKey -replace "^metadata://clearLogos/", ""
                    break
                }
            }

            if ($defaultLogoKey) {
                # Note: The PUT endpoint uses the singular "clearLogo", not "clearLogos"
                $setLogoUrl = "$PlexUrl/library/metadata/$ratingKey/clearLogo?url=$defaultLogoKey"

                try {
                    $response = Invoke-RestMethod -Uri $setLogoUrl -Method PUT -Headers $PlexHeaders
                    Write-Entry -Subtext "Logo was reset for: $title" -Path "$global:configLogging" -Color Green -log Info
                }
                catch {
                    Write-Entry -Subtext "Error setting logo for [$title]: $_" -Path "$global:configLogging" -Color Red -log Error
                }
            }
            else {
                Write-Entry -Subtext "No default fallback logo found for: $title" -Path "$global:configLogging" -Color Yellow -log Warning
            }
        }
        else {
            Write-Entry -Subtext "No logos exist at all for: $title" -Path "$global:configLogging" -Color Yellow -log Warning
        }

        Start-Sleep -Seconds 1  # Avoid hammering server
    }
}
