#region Posterreset Mode
    if ($UseSilo -eq 'true' -and -not [string]::IsNullOrWhiteSpace($LibraryToReset)) {
        foreach ($item in $global:SiloItems.Values) {
            if (($LibraryToReset -eq 'All' -or $item.SiloLibraryName -eq $LibraryToReset) -and $item.SiloLibraryName -notin $LibstoExclude -and $item.Type -in @('Movie', 'Series')) {
                Reset-SiloArtwork -ItemId $item.Id -Type poster
            }
        }
    }
    elseif ($UsePlex -eq 'true' -and -not [string]::IsNullOrWhiteSpace($LibraryToReset)) {
        $resetTargetDisplay = if ($LibraryToReset -eq 'All') { "ALL Plex libraries" } else { $LibraryToReset }
        Write-Entry -Message "Poster reset requested for: $resetTargetDisplay" -Path "$global:configLogging" -Color Yellow -log Warning
        Write-Entry -Subtext "This action will reset all posters and cannot be undone." -Path "$global:configLogging" -Color Red -log Warning
        if ($NoWait) {
            Write-Entry -Subtext "Skipping 20-second countdown (-NoWait specified)." -Path "$global:configLogging" -Color Cyan -log Info
        }
        else {
            Write-Entry -Subtext "Starting in 20 seconds... Press Ctrl+C to cancel." -Path "$global:configLogging" -Color Cyan -log Info
            Start-Sleep -Seconds 20
        }

        Write-Entry -Subtext "Resetting posters for: $resetTargetDisplay" -Path "$global:configLogging" -Color Green -log Info
        Reset-PlexLibraryPictures -LibraryName $LibraryToReset -PlexUrl $PlexUrl -PlexToken $PlexToken -ExcludeLibraries @($LibstoExclude)
    }
    Else {
        Write-Entry -Message "This only works for plex servers..." -Path "$global:configLogging" -Color Red -log Error
    }
    if ($CurrentlyRunning -and (Test-Path -LiteralPath $CurrentlyRunning)) {
        try {
            Remove-Item -LiteralPath $CurrentlyRunning -ErrorAction Stop | Out-Null
        }
        catch {
            Write-Entry -Message "Failed to delete '$CurrentlyRunning'." -Path $global:configLogging -Color Red -log Error
            Write-Entry -Subtext "Reason: $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
        }
    }
