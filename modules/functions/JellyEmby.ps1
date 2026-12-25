function CheckJellyfinAccess {
    param (
        [string]$JellyfinUrl,
        [string]$JellyfinAPI
    )

    if ($JellyfinAPI) {
        Write-Entry -Message "Checking Jellyfin access now..." -Path $global:configLogging -Color White -log Info
        try {
            $response = Invoke-RestMethod -Method Get -Uri "$JellyfinUrl/System/Info" -ErrorAction Stop -Headers @{ "Authorization" = "MediaBrowser Token=`"$JellyfinAPI`"" }
            if ($response.version) {
                Write-Entry -Subtext "Jellyfin access is working..." -Path $global:configLogging -Color Green -log Info
                $global:OtherMediaServerHeaders = @{ "Authorization" = "MediaBrowser Token=`"$JellyfinAPI`"" }
            }
            else {
                Write-Entry -Message "Could not access Jellyfin" -Path $global:configLogging -Color Red -Log Error
                Write-Entry -Subtext "Please check token and url..." -Path $global:configLogging -Color Red -log Error
                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                # Clear Running File
                HandleScriptExit -Message "Cloud not access jellyfin"
            }
        }
        catch {
            Write-Entry -Subtext "Could not access Jellyfin" -Path $global:configLogging -Color Red -Log Error
            Write-Entry -Subtext "Error occurred while accessing Jellyfin server: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
            # Clear Running File
            HandleScriptExit -Message "Cloud not access jellyfin"
        }
    }
}
function CheckEmbyAccess {
    param (
        [string]$EmbyUrl,
        [string]$EmbyAPI
    )

    if ($EmbyAPI) {
        Write-Entry -Message "Checking Emby access now..." -Path $global:configLogging -Color White -log Info
        try {
            $response = Invoke-RestMethod -Method Get -Uri "$EmbyUrl/System/Info" -ErrorAction Stop -Headers @{ "Authorization" = "MediaBrowser Token=`"$EmbyAPI`"" }
            if ($response.version) {
                Write-Entry -Subtext "Emby access is working..." -Path $global:configLogging -Color Green -log Info
                $global:OtherMediaServerHeaders = @{ "Authorization" = "MediaBrowser Token=`"$EmbyAPI`"" }
            }
            else {
                Write-Entry -Message "Could not access Emby" -Path $global:configLogging -Color Red -Log Error
                Write-Entry -Subtext "Please check token and url..." -Path $global:configLogging -Color Red -log Error
                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

                # Clear Running File
                HandleScriptExit -Message "Cloud not access emby"
            }
        }
        catch {
            Write-Entry -Subtext "Could not access Emby" -Path $global:configLogging -Color Red -Log Error
            Write-Entry -Subtext "Error occurred while accessing Emby server: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
            # Clear Running File
            HandleScriptExit -Message "Cloud not access emby"
        }
    }
}
function Find-OtherMediaServerItemsByProviderIds {
    <#
        Looks up Jellyfin/Emby items by the provider IDs an Arr trigger sends (TMDb/IMDb/TVDB)
        instead of by title. A title search misses items whose server-side name differs from
        the Arr title (e.g. a library with a non-English metadata language, where Jellyfin shows
        "Il buono, il brutto, il cattivo" and Radarr sends "The Good, the Bad and the Ugly"),
        and items whose year differs between Arr and the media server.
        Returns the matching items with the requested fields, or an empty array.
    #>
    param (
        [Parameter(Mandatory)][ValidateSet('Movie', 'Series')][string]$ItemType,
        [Parameter(Mandatory)][hashtable]$ProviderIds,
        [string]$Fields = "ProviderIds,Path"
    )

    $wantedIds = @{}
    foreach ($provider in $ProviderIds.Keys) {
        $value = ([string]$ProviderIds[$provider]).Trim()
        if (-not [string]::IsNullOrWhiteSpace($value) -and $value -ne '0') {
            $wantedIds[$provider] = $value
        }
    }
    if ($wantedIds.Count -eq 0) {
        return @()
    }

    $serverUrl = $OtherMediaServerUrl.TrimEnd('/')
    try {
        $allItems = Invoke-RestMethod -Uri "$serverUrl/Items?IncludeItemTypes=$ItemType&Recursive=true&Fields=ProviderIds&EnableImages=false&EnableUserData=false&CollapseBoxSetItems=false" -Headers $global:OtherMediaServerHeaders -ErrorAction Stop
    }
    catch {
        Write-Entry -Subtext "Could not query $ItemType items by provider ID: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
        return @()
    }

    $matchedIds = [System.Collections.Generic.List[string]]::new()
    foreach ($item in $allItems.Items) {
        if (-not $item.ProviderIds) { continue }
        foreach ($provider in $wantedIds.Keys) {
            # Provider keys differ in case between servers/plugins (Tmdb, IMDB, ...)
            $serverValue = $item.ProviderIds.PSObject.Properties | Where-Object { $_.Name -ieq $provider } | Select-Object -First 1 -ExpandProperty Value
            if ($serverValue -and ([string]$serverValue).Trim() -ieq $wantedIds[$provider]) {
                if (-not $matchedIds.Contains($item.Id)) { $matchedIds.Add($item.Id) }
                break
            }
        }
    }
    if ($matchedIds.Count -eq 0) {
        return @()
    }

    try {
        $fullItems = Invoke-RestMethod -Uri "$serverUrl/Items?Ids=$($matchedIds -join ',')&Fields=$Fields&CollapseBoxSetItems=false" -Headers $global:OtherMediaServerHeaders -ErrorAction Stop
        if (-not $fullItems.Items) {
            return @()
        }
        return @($fullItems.Items | Where-Object { $null -ne $_ })
    }
    catch {
        Write-Entry -Subtext "Could not load $ItemType items matched by provider ID: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
        return @()
    }
}