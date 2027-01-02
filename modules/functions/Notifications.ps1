function Test-AppriseAvailable {
    return ($env:POWERSHELL_DISTRIBUTION_CHANNEL -like 'PSDocker*') -or [bool](Get-Command apprise -ErrorAction SilentlyContinue)
}

function Test-AppriseCliV2 {
    if ($null -ne $script:AppriseCliMajorVersion) {
        return ($script:AppriseCliMajorVersion -ge 2)
    }
    $script:AppriseCliMajorVersion = 0
    if (-not (Get-Command apprise -ErrorAction SilentlyContinue)) {
        return $false
    }
    try {
        $verOut = (& apprise --version 2>&1 | Out-String).Trim()
        if ($verOut -match '(\d+)\.\d+') {
            $script:AppriseCliMajorVersion = [int]$Matches[1]
        }
    }
    catch {
        $script:AppriseCliMajorVersion = 0
    }
    return ($script:AppriseCliMajorVersion -ge 2)
}

function Test-DiscordNotifyUrl {
    param([string]$NotifyUrl)
    if ([string]::IsNullOrWhiteSpace($NotifyUrl)) {
        return $false
    }
    $trimmed = $NotifyUrl.Trim()
    if ($trimmed -match '\s') {
        return $false
    }
    return ($trimmed -match '(?i)^(https?://(?:canary\.|ptb\.)?(?:discord|discordapp)\.com/api/webhooks/|discord://)')
}

function Get-PosterProviderName {
    param([string]$DLSource)
    $providerName = "Local / Plex"
    if (-not [string]::IsNullOrWhiteSpace($DLSource) -and $DLSource -ne 'false') {
        if ($DLSource -match 'tmdb\.org') { $providerName = "TMDB" }
        elseif ($DLSource -match 'thetvdb\.com') { $providerName = "TVDB" }
        elseif ($DLSource -match 'fanart\.tv') { $providerName = "Fanart" }
        elseif ($DLSource -match 'theposterdb\.com') { $providerName = "TPDb" }
        elseif ($DLSource -match 'mediux\.(pro|io)') { $providerName = "MediUX" }
        elseif ($DLSource -match 'imdb\.com') { $providerName = "IMDb" }
    }
    return $providerName
}

function Escape-AppriseMarkdown {
    param([string]$Text)
    if ([string]::IsNullOrEmpty($Text)) {
        return ""
    }
    return [regex]::Replace($Text, '([\\*_`\[\]])', '\$1')
}

function Send-AppriseNotification {
    [CmdletBinding()]
    param(
        [string]$Title = "Posterizarr",
        [Parameter(Mandatory)][string]$Body,
        [ValidateSet('info', 'success', 'warning', 'failure')]
        [string]$NotificationType = 'success',
        [string]$AttachPath,
        [string]$InputFormat = 'markdown'
    )

    if (-not (Get-Command apprise -ErrorAction SilentlyContinue)) {
        Write-Entry -Subtext "Apprise CLI not found; skipping Apprise notification." -Path $global:configLogging -Color Yellow -log Warning
        return $false
    }

    if ([string]::IsNullOrWhiteSpace($global:NotifyUrl)) {
        return $false
    }

    $urls = @($global:NotifyUrl.Trim() -split '\s+' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($urls.Count -eq 0) {
        return $false
    }

    $resolvedAttach = $null
    if (-not [string]::IsNullOrWhiteSpace($AttachPath) -and $AttachPath -ne 'false') {
        if ($AttachPath -match '^https?://') {
            $resolvedAttach = $AttachPath
        }
        elseif (Test-Path -LiteralPath $AttachPath -PathType Leaf) {
            $fileSize = (Get-Item -LiteralPath $AttachPath).Length
            if ($fileSize -le 9961472) {
                $resolvedAttach = $AttachPath
            }
            else {
                Write-Entry -Subtext "Apprise attachment skipped (file exceeds 9.5 MB limit): $AttachPath" -Path $global:configLogging -Color Cyan -log Debug
            }
        }
    }

    $invokeApprise = {
        param([string]$Attach)
        $appriseArgs = @(
            "--notification-type=$NotificationType"
            "--input-format=$InputFormat"
            "--title=$Title"
            "--body=$Body"
        )
        if (Test-AppriseCliV2) {
            $appriseArgs += "--limit=30"
            $appriseArgs += "--service-limit=15"
        }
        if (-not [string]::IsNullOrWhiteSpace($Attach)) {
            $appriseArgs += "--attach=$Attach"
        }
        $appriseArgs += $urls

        $global:LASTEXITCODE = 0
        $rawOut = & apprise @appriseArgs 2>&1 | Out-String
        $code = if ($null -ne $LASTEXITCODE) { [int]$LASTEXITCODE } else { 0 }
        return [PSCustomObject]@{
            ExitCode = $code
            Output   = $rawOut.Trim()
        }
    }

    $sanitizeOutput = {
        param([string]$Text)
        if ([string]::IsNullOrWhiteSpace($Text)) { return "No details returned by apprise." }
        $safe = $Text
        foreach ($u in $urls) {
            if (-not [string]::IsNullOrWhiteSpace($u)) {
                $safe = $safe.Replace($u, '[REDACTED_URL]')
            }
        }
        return $safe
    }

    $result = & $invokeApprise $resolvedAttach
    if ($result.ExitCode -eq 1 -and -not [string]::IsNullOrWhiteSpace($resolvedAttach)) {
        $sanitizedWarn = & $sanitizeOutput $result.Output
        Write-Entry -Subtext "Apprise notification with attachment failed (exit code $($result.ExitCode)); retrying without attachment: $sanitizedWarn" -Path $global:configLogging -Color Yellow -log Warning
        $result = & $invokeApprise $null
    }

    if ($result.ExitCode -eq 0) {
        Write-Entry -Subtext "Apprise notification sent successfully." -Path $global:configLogging -Color Green -log Info
        return $true
    }

    $sanitizedOut = & $sanitizeOutput $result.Output
    switch ($result.ExitCode) {
        3 {
            Write-Entry -Subtext "Apprise notification matched no configured services (exit code 3): $sanitizedOut" -Path $global:configLogging -Color Yellow -log Warning
        }
        4 {
            Write-Entry -Subtext "Apprise notification partially succeeded (exit code 4): $sanitizedOut" -Path $global:configLogging -Color Yellow -log Warning
        }
        5 {
            Write-Entry -Message "Apprise notification timed out (exit code 5): $sanitizedOut" -Path $global:configLogging -Color Red -log Error
        }
        default {
            Write-Entry -Message "Unable to send Apprise notification (exit code $($result.ExitCode)): $sanitizedOut" -Path $global:configLogging -Color Red -log Error
        }
    }
    return $false
}

function SendMessage {
    param(
        [string]$type,
        [string]$title,
        [string]$Lib,
        [string]$DLSource,
        [string]$lang,
        [string]$favurl,
        [string]$fallback,
        [string]$truncated,
        [string]$ImagePath
    )
    function Build-DiscordPayload {
        $style = if ($global:DiscordNotificationStyle -eq 'compact') { 'compact' } else { 'detailed' }
        $providerName = Get-PosterProviderName -DLSource $DLSource

        # Create a list for the fields
        $fieldList = [System.Collections.Generic.List[object]]::new()

        if ($style -eq 'detailed') {
            # Add all common fields
            $fieldList.Add([PSCustomObject]@{ name = "__ZWSP__"; value = ":bar_chart:"; inline = $false })
            $fieldList.Add([PSCustomObject]@{ name = "Type"; value = $type; inline = $false })
            $fieldList.Add([PSCustomObject]@{ name = "Fallback"; value = $fallback; inline = $true })
            $fieldList.Add([PSCustomObject]@{ name = "Language"; value = $lang; inline = $true })
            $fieldList.Add([PSCustomObject]@{ name = "Truncated"; value = $truncated; inline = $true })

            # Add remaining fields
            $fieldList.Add([PSCustomObject]@{ name = "__ZWSP__"; value = ":frame_photo:"; inline = $false })
            $fieldList.Add([PSCustomObject]@{ name = "Title"; value = $title; inline = $false })
            $fieldList.Add([PSCustomObject]@{ name = "Library"; value = $Lib; inline = $true })
            $fieldList.Add([PSCustomObject]@{ name = "Provider Source"; value = $providerName; inline = $true })
            $fieldList.Add([PSCustomObject]@{ name = "Fav Url"; value = $favurl; inline = $true })

            $embedDesc = "Recently Added`n`n"
        }
        else {
            $embedDesc = "Recently Added`n**$title**"
            $fieldList.Add([PSCustomObject]@{ name = "Type"; value = $type; inline = $true })
            $fieldList.Add([PSCustomObject]@{ name = "Library"; value = $Lib; inline = $true })
            $providerDisplay = if ($favurl -match '^https?://') { "[$providerName]($favurl)" } else { $providerName }
            $fieldList.Add([PSCustomObject]@{ name = "Provider"; value = $providerDisplay; inline = $true })
            if (-not [string]::IsNullOrWhiteSpace($lang) -and $lang -ne 'N/A') {
                $fieldList.Add([PSCustomObject]@{ name = "Language"; value = $lang; inline = $true })
            }
            $flags = [System.Collections.Generic.List[string]]::new()
            if ($fallback -eq 'true') { $flags.Add('Fallback') }
            if ($truncated -eq 'true') { $flags.Add('Truncated') }
            if ($flags.Count -gt 0) {
                $fieldList.Add([PSCustomObject]@{ name = "Note"; value = ($flags -join ' | '); inline = $false })
            }
        }

        $isLocalUrl = $true
        if ($DLSource -match 'tmdb\.org|thetvdb\.com|fanart\.tv|theposterdb\.com|mediux\.(pro|io)|imdb\.com') {
            $isLocalUrl = $false
        }

        $embed = [PSCustomObject]@{
            author      = @{
                name = "Posterizarr @Github"
                url  = "https://github.com/fscorrupt/posterizarr"
            }
            description = $embedDesc
            timestamp   = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
            color       = $(if ($errorCount -ge '1') { 16711680 } Elseif ($global:IsFallback -eq 'true' -or $global:IsTruncated -eq 'true') { 15120384 } Else { 5763719 })
            fields      = $fieldList
            footer      = @{
                text = "$Platform  | vCurr: $CurrentScriptVersion | vNext: $LatestScriptVersion | IM vCurr: $global:CurrentImagemagickversion | IM vNext: $global:LatestImagemagickversion"
            }
        }

        if (-not [string]::IsNullOrWhiteSpace($DLSource) -and -not $isLocalUrl) {
            $embed | Add-Member -MemberType NoteProperty -Name "thumbnail" -Value @{ url = $DLSource }
        }

        # Build the final payload object
        $payloadObject = [PSCustomObject]@{
            username   = $(if ([string]::IsNullOrWhiteSpace($global:DiscordUserName)) { "Posterizarr" } else { $global:DiscordUserName })
            avatar_url = "https://github.com/fscorrupt/posterizarr/raw/$($Branch)/docs/images/webhook.png"
            # content    = ""
            embeds     = @($embed)
        }

        # Convert the entire object to a JSON string safely
        # -Depth 6 is needed to make sure it nests everything (payload->embeds->fields)
        return ($payloadObject | ConvertTo-Json -Depth 6) -replace '__ZWSP__', '\u200b'
    }

    if ($global:NotifyUrl -and $global:SendNotification -eq 'true') {
        if ($global:RecentlyAddedNotification -eq 'summary') {
            return
        }

        # Handle Discord notifications
        if (Test-DiscordNotifyUrl -NotifyUrl $global:NotifyUrl) {
            $jsonPayload = Build-DiscordPayload
            $webhookUrl = $global:NotifyUrl -replace '(?i)^discord://(?:[^@/]+@)?(.*)$', 'https://discord.com/api/webhooks/$1'
            Push-ObjectToDiscord -strDiscordWebhook $webhookUrl -objPayload $jsonPayload
        }

        # Handle Apprise notifications
        Elseif (Test-AppriseAvailable) {
            $isItemError = ([string]::IsNullOrWhiteSpace($DLSource) -or $DLSource -eq 'false')
            $isWarn = ($fallback -eq 'true' -or $truncated -eq 'true')
            $notifType = if ($isItemError) { 'failure' } elseif ($isWarn) { 'warning' } else { 'success' }
            $appriseTitle = if ($isItemError) { "Posterizarr — Recently Added (Error)" } else { "Posterizarr — Recently Added" }
            $providerName = Get-PosterProviderName -DLSource $DLSource
            $style = if ($global:NotificationStyle -eq 'detailed') { 'detailed' } else { 'compact' }

            $bodyLines = [System.Collections.Generic.List[string]]::new()
            if ($style -eq 'detailed') {
                $bodyLines.Add("**Title:** $(Escape-AppriseMarkdown $title)")
                $bodyLines.Add("**Type:** $(Escape-AppriseMarkdown $type)")
                $bodyLines.Add("**Library:** $(Escape-AppriseMarkdown $Lib)")
                $bodyLines.Add("**Provider:** $(Escape-AppriseMarkdown $providerName)")
                $bodyLines.Add("**Language:** $(Escape-AppriseMarkdown $lang)")
                $bodyLines.Add("**Fallback:** $(Escape-AppriseMarkdown $fallback) | **Truncated:** $(Escape-AppriseMarkdown $truncated)")
                if ($favurl -match '^https?://') {
                    $bodyLines.Add("**Source:** [Open on Provider]($favurl)")
                }
            }
            else {
                $bodyLines.Add("**$(Escape-AppriseMarkdown $title)**")
                $metaParts = @(
                    $type
                    $Lib
                    $providerName
                    $lang
                ) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) -and $_ -ne 'N/A' } | ForEach-Object { Escape-AppriseMarkdown $_ }
                if ($metaParts.Count -gt 0) {
                    $bodyLines.Add(($metaParts -join ' • '))
                }
                $flags = [System.Collections.Generic.List[string]]::new()
                if ($fallback -eq 'true') { $flags.Add('Fallback') }
                if ($truncated -eq 'true') { $flags.Add('Truncated') }
                if ($flags.Count -gt 0) {
                    $bodyLines.Add("**Note:** $($flags -join ' | ')")
                }
            }
            if ($isItemError) {
                $bodyLines.Add("**Status:** Missing artwork or processing error — please check log.")
            }

            $attachCandidate = $null
            if ($global:AppriseAttachImage -ne 'false' -and -not $isItemError) {
                if (-not [string]::IsNullOrWhiteSpace($ImagePath) -and (Test-Path -LiteralPath $ImagePath -PathType Leaf) -and (Get-Item -LiteralPath $ImagePath).Length -le 9961472) {
                    $attachCandidate = $ImagePath
                }
                elseif ($DLSource -match '^https?://') {
                    $attachCandidate = $DLSource
                }
            }

            Send-AppriseNotification -Title $appriseTitle -Body ($bodyLines -join "`n") -NotificationType $notifType -AttachPath $attachCandidate | Out-Null
        }
    }
}
function Push-ObjectToDiscord {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$strDiscordWebhook,

        [Parameter(Mandatory)]
        [ValidateNotNullOrEmpty()]
        [string]$objPayload
    )

    try {
        $response = Invoke-RestMethod -Method Post -Uri $strDiscordWebhook -Body $objPayload -ContentType 'Application/Json' -ResponseHeadersVariable "resHeaders"

        Write-Entry -Subtext "Discord webhook sent successfully." -Path $global:configLogging -Color Green -log Info

        # Smart Rate Limiting: Discord returns 'x-ratelimit-reset-after' in seconds
        if ($resHeaders.'x-ratelimit-remaining' -eq 0) {
            $waitTime = $resHeaders.'x-ratelimit-reset-after'
            Write-Verbose "Rate limit reached. Sleeping for $waitTime seconds."
            Start-Sleep -Seconds [math]::Ceiling($waitTime)
        }
        else {
            # Default safety gap
            Start-Sleep -Milliseconds 500
        }
    }
    catch {
        $errorMessage = "Unable to send to Discord."
        $discordErrorBody = "N/A"
        $statusCode = "N/A"

        # Check if we have a response object
        if ($_.Exception.Response) {
            $response = $_.Exception.Response
            $statusCode = $response.StatusCode

            if ($statusCode -eq 'NotFound') {
                $errorMessage = "Unable to send to Discord. Status: $statusCode. Reason: Wrong Webhook Url"
            }
            else {
                # Handle PowerShell 7+ (HttpResponseMessage)
                if ($_.ErrorDetails) {
                    $discordErrorBody = $_.ErrorDetails.Message
                }
                elseif ($response.GetType().Name -eq 'HttpResponseMessage') {
                    try {
                        $task = $response.Content.ReadAsStringAsync()
                        $discordErrorBody = $task.Result
                    } catch {
                        $discordErrorBody = "Could not read disposed response"
                    }
                }
                # Handle Windows PowerShell 5.1 (HttpWebResponse)
                elseif ($response.GetResponseStream) {
                    $stream = $response.GetResponseStream()
                    $reader = New-Object System.IO.StreamReader($stream)
                    $discordErrorBody = $reader.ReadToEnd()
                    $reader.Close()
                }
                $errorMessage = "Unable to send to Discord. Status: $statusCode. Reason: $discordErrorBody"
            }
        }
        else {
            $errorMessage = "Network/DNS Error: $($_.Exception.Message)"
        }

        # Logging to Posterizarr globals
        Write-Entry -Message $errorMessage -Path $global:configLogging -Color Red -log Error
        Write-Entry -Message "Failing Payload: $objPayload" -Path $global:configLogging -Color Red -log Error
    }
}
function Send-PosterizarrTelemetry {
    # Immediately return/exit if the config's telemetry toggle is set to false.
    if ("$($config.PrerequisitePart.telemetry)".Trim().ToLowerInvariant() -eq 'false') {
        return
    }

    $isTruthy = {
        param($Value)
        return ("$Value".Trim().ToLowerInvariant() -in @('true', '1'))
    }

    $stateFile = Join-Path $global:ScriptRoot 'database' 'telemetry.state.json'
    $legacyCacheFile = Join-Path $global:ScriptRoot 'Cache' 'telemetry.cache.json'

    $cache = $null
    if (Test-Path -LiteralPath $stateFile) {
        try {
            $cache = Get-Content -LiteralPath $stateFile -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        }
        catch {
            $cache = $null
        }
    }
    elseif (Test-Path -LiteralPath $legacyCacheFile) {
        try {
            $cache = Get-Content -LiteralPath $legacyCacheFile -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
        }
        catch {
            $cache = $null
        }
    }

    $instanceId = $null
    if ($cache -and -not [string]::IsNullOrWhiteSpace([string]$cache.InstanceId)) {
        $instanceId = ([string]$cache.InstanceId).Trim()
    }
    else {
        $instanceId = [guid]::NewGuid().ToString()
    }

    $firstSeenMonth = ([datetimeoffset]::UtcNow).ToString('yyyy-MM')
    if ($cache -and ([string]$cache.FirstSeenMonth -match '^\d{4}-\d{2}$')) {
        $firstSeenMonth = [string]$cache.FirstSeenMonth
    }

    # Writability guard: persist InstanceId/FirstSeenMonth before sending any telemetry.
    # Read-only or ephemeral broken mounts return here instead of flooding KV with new IDs.
    try {
        $stateDir = Split-Path -Parent $stateFile
        if ($stateDir -and -not (Test-Path -LiteralPath $stateDir)) {
            New-Item -ItemType Directory -Path $stateDir -Force -ErrorAction Stop | Out-Null
        }
        if (-not (Test-Path -LiteralPath $stateFile)) {
            $initialState = @{
                InstanceId     = $instanceId
                FirstSeenMonth = $firstSeenMonth
                AppVersion     = if ($cache -and $cache.AppVersion) { [string]$cache.AppVersion } else { '' }
                OS             = if ($cache -and $cache.OS) { [string]$cache.OS } else { '' }
                Distribution   = if ($cache -and $cache.Distribution) { [string]$cache.Distribution } else { '' }
                Architecture   = if ($cache -and $cache.Architecture) { [string]$cache.Architecture } else { '' }
                Target         = if ($cache -and $cache.Target) { [string]$cache.Target } else { '' }
                PayloadHash    = if ($cache -and $cache.PayloadHash) { [string]$cache.PayloadHash } else { '' }
                LastPingAt     = if ($cache -and $cache.LastPingAt) { [string]$cache.LastPingAt } else { '' }
            }
            $initialState | ConvertTo-Json -Compress | Set-Content -LiteralPath $stateFile -Force -ErrorAction Stop
        }
    }
    catch {
        Write-Verbose "Telemetry skipped: state file not writable ($($_.Exception.Message))"
        return
    }

    $osName = [string]$Platform
    $isDocker = $env:POWERSHELL_DISTRIBUTION_CHANNEL -like 'PSDocker*' -or
        (Test-Path -LiteralPath '/.dockerenv')
    if ($isDocker) {
        $osName = 'Docker'
    }
    elseif ($osName -notin @('Windows', 'Linux', 'macOS')) {
        if ($IsWindows) {
            $osName = 'Windows'
        }
        elseif ($IsLinux) {
            $osName = 'Linux'
        }
        elseif ($IsMacOS) {
            $osName = 'macOS'
        }
        else {
            $osName = 'Unknown'
        }
    }

    $distribution = 'NotApplicable'
    if ($osName -in @('Linux', 'Docker')) {
        $distribution = 'Unknown'
        try {
            if ($osName -eq 'Docker') {
                $kernelRelease = ''
                if (Test-Path -LiteralPath '/proc/sys/kernel/osrelease') {
                    $kernelRelease = (Get-Content -LiteralPath '/proc/sys/kernel/osrelease' -Raw -ErrorAction SilentlyContinue).Trim()
                }
                $hostOsEnv = [string]$env:HOST_OS
                if ($kernelRelease -match '(?i)unraid' -or $hostOsEnv -match '(?i)unraid') {
                    $distribution = 'unraid'
                }
                elseif ($kernelRelease -match '(?i)-pve\b') {
                    $distribution = 'proxmox'
                }
                elseif ($kernelRelease -match '(?i)synology') {
                    $distribution = 'synology'
                }
                elseif ($kernelRelease -match '(?i)truenas') {
                    $distribution = 'truenas'
                }
                elseif ($kernelRelease -match '(?i)qnap') {
                    $distribution = 'qnap'
                }
            }
            if ($distribution -eq 'Unknown' -and (Test-Path -LiteralPath '/etc/os-release')) {
                $osRelease = Get-Content -LiteralPath '/etc/os-release' -Raw -ErrorAction Stop
                $distributionMatch = [regex]::Match($osRelease, '(?m)^ID=(.+)$')
                if ($distributionMatch.Success) {
                    $distribution = $distributionMatch.Groups[1].Value.Trim().Trim('"').Trim("'").ToLowerInvariant()
                }
            }
        }
        catch {}
    }

    $architecture = 'Unknown'
    try {
        $architecture = ([string][System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture).ToLowerInvariant()
    }
    catch {
        if ($env:PROCESSOR_ARCHITECTURE) {
            $architecture = $env:PROCESSOR_ARCHITECTURE.ToLowerInvariant()
        }
    }

    $serverOptions = @(
        [pscustomobject]@{ Name = 'Plex'; Enabled = $config.PlexPart.UsePlex },
        [pscustomobject]@{ Name = 'Jellyfin'; Enabled = $config.JellyfinPart.UseJellyfin },
        [pscustomobject]@{ Name = 'Emby'; Enabled = $config.EmbyPart.UseEmby },
        [pscustomobject]@{ Name = 'Silo'; Enabled = $config.SiloPart.UseSilo }
    )
    $enabledTargets = @()
    foreach ($serverOption in $serverOptions) {
        if (& $isTruthy $serverOption.Enabled) {
            $enabledTargets += $serverOption.Name
        }
    }
    $target = if ($enabledTargets.Count -gt 0) { $enabledTargets -join '+' } else { 'NotConfigured' }

    # Strictly anonymous product/runtime signals (booleans/enums only, zero PII/URLs/keys)
    $runMode = 'cli'
    if ($osName -eq 'Docker') {
        if ("$($env:DISABLE_UI)".Trim().ToLowerInvariant() -eq 'true') {
            $runMode = 'headless'
        }
        else {
            $runMode = 'webui'
        }
    }
    else {
        $webuiSettingsPath = Join-Path $global:ScriptRoot 'UILogs' 'webui_settings.json'
        if ($UISchedule -or ("$($env:POSTERIZARR_WEBUI)".Trim().ToLowerInvariant() -eq 'true') -or (Test-Path -LiteralPath $webuiSettingsPath)) {
            $runMode = 'webui'
        }
    }

    $psVersion = "$($PSVersionTable.PSVersion.Major).$($PSVersionTable.PSVersion.Minor)"

    $enabledAssets = @()
    if (& $isTruthy $config.PrerequisitePart.Posters) { $enabledAssets += 'posters' }
    if (& $isTruthy $config.PrerequisitePart.SeasonPosters) { $enabledAssets += 'seasons' }
    if (& $isTruthy $config.PrerequisitePart.BackgroundPosters) { $enabledAssets += 'backgrounds' }
    if (& $isTruthy $config.PrerequisitePart.TitleCards) { $enabledAssets += 'titlecards' }
    $assets = if ($enabledAssets.Count -gt 0) { $enabledAssets -join '+' } else { 'none' }

    $enabledFeatures = @()
    $ratingSources = ''
    if ((& $isTruthy $config.PrerequisitePart.UseLogo) -or (& $isTruthy $config.PrerequisitePart.UseBGLogo) -or (& $isTruthy $config.PrerequisitePart.UseClearlogo)) {
        $enabledFeatures += 'logo'
    }
    if ((& $isTruthy $config.PosterOverlayPart.AddOverlay) -or (& $isTruthy $config.SeasonPosterOverlayPart.AddOverlay)) {
        $enabledFeatures += 'overlay'
    }
    if ((& $isTruthy $config.PrerequisitePart.UsePosterResolutionOverlays) -or (& $isTruthy $config.PrerequisitePart.UseBackgroundResolutionOverlays) -or (& $isTruthy $config.PrerequisitePart.UseTCResolutionOverlays)) {
        $enabledFeatures += 'resoverlay'
    }
    try {
        $dynOverlayPath = Join-Path $global:ScriptRoot 'dynamic_overlays' 'dynamic_overlays_settings.json'
        if (Test-Path -LiteralPath $dynOverlayPath) {
            $dynOverlayCfg = Get-Content -LiteralPath $dynOverlayPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
            if ($dynOverlayCfg -and ($dynOverlayCfg.enabled -eq $true -or (& $isTruthy $dynOverlayCfg.enabled))) {
                $enabledFeatures += 'dynoverlay'
                if ($dynOverlayCfg.backdrop_overlays_enabled -eq $true -or (& $isTruthy $dynOverlayCfg.backdrop_overlays_enabled)) {
                    $enabledFeatures += 'dynbackdrop'
                }
                $canonicalRatingOrder = @('imdb', 'tmdb', 'tomatoes', 'tomatoesaudience', 'mdblist', 'omdb', 'trakt', 'mal')
                $rawSources = @($dynOverlayCfg.rating_sources | ForEach-Object { "$_".Trim().ToLowerInvariant() } | Where-Object { $_ })
                $selectedSources = @($canonicalRatingOrder | Where-Object { $_ -in $rawSources })
                $ratingSources = if ($selectedSources.Count -gt 0) { $selectedSources -join '+' } else { 'none' }
            }
        }
    }
    catch {}
    try {
        $animetaPath = Join-Path $global:ScriptRoot 'dynamic_overlays' 'animetafill_config.json'
        if (-not (Test-Path -LiteralPath $animetaPath)) {
            $animetaPath = Join-Path $global:ScriptRoot 'animetafill_config.json'
        }
        if (Test-Path -LiteralPath $animetaPath) {
            $animetaCfg = Get-Content -LiteralPath $animetaPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
            if ($animetaCfg -and ($animetaCfg.enabled -eq $true -or (& $isTruthy $animetaCfg.enabled))) {
                $enabledFeatures += 'animetafill'
            }
        }
    }
    catch {}
    try {
        $schedPath = Join-Path $global:ScriptRoot 'scheduler.json'
        if (Test-Path -LiteralPath $schedPath) {
            $schedCfg = Get-Content -LiteralPath $schedPath -Raw -ErrorAction Stop | ConvertFrom-Json -ErrorAction Stop
            if ($schedCfg) {
                $schedules = @($schedCfg.schedules | Where-Object { $_ })
                if (($schedCfg.enabled -eq $true -or (& $isTruthy $schedCfg.enabled)) -and $schedules.Count -gt 0) {
                    $enabledFeatures += 'uischeduler'
                }
                $hasCleanup = $schedules | Where-Object { ("$($_.mode)" -match 'pleximagecleanup') -and ($_.enabled -ne $false) } | Select-Object -First 1
                if ($hasCleanup) {
                    $enabledFeatures += 'plexcleanup'
                }
            }
        }
    }
    catch {}
    try {
        $overrideObj = $config.ApiPart.LibraryLanguageOverrides
        if ($overrideObj -and $overrideObj.PSObject) {
            $realOverrides = @($overrideObj.PSObject.Properties | Where-Object { $_.Name -and $_.Name -ne 'Beispiel-Bibliothek' })
            if ($realOverrides.Count -gt 0) {
                $enabledFeatures += 'liboverrides'
            }
        }
    }
    catch {}
    if ($config.WebUI -and (& $isTruthy $config.WebUI.basicAuthEnabled)) {
        $enabledFeatures += 'webuiauth'
    }
    if ("$($config.OverlayPart.ImageProcessing)".Trim().ToLowerInvariant() -eq 'false') {
        $enabledFeatures += 'rawonly'
    }
    if (& $isTruthy $config.PrerequisitePart.UseOriginalTitle) {
        $enabledFeatures += 'origtitle'
    }
    if (& $isTruthy $config.PrerequisitePart.AutoUpdatePosterizarr) {
        $enabledFeatures += 'autoupdate'
    }
    $features = if ($enabledFeatures.Count -gt 0) { $enabledFeatures -join '+' } else { 'none' }

    $hasDirectUpload = (& $isTruthy $config.PrerequisitePart.PlexUpload) -or
        (& $isTruthy $config.PlexPart.UploadExistingAssets) -or
        (& $isTruthy $config.JellyfinPart.UploadExistingAssets) -or
        (& $isTruthy $config.EmbyPart.UploadExistingAssets) -or
        (& $isTruthy $config.SiloPart.UploadExistingAssets)
    $hasLibraryFolders = & $isTruthy $config.PrerequisitePart.LibraryFolders
    $deliveryMode = if ($hasDirectUpload -and $hasLibraryFolders) {
        'upload+folders'
    }
    elseif ($hasDirectUpload) {
        'upload'
    }
    elseif ($hasLibraryFolders) {
        'folders'
    }
    else {
        'flat'
    }

    $allowedLangs = @('xx', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'ja', 'ko', 'zh', 'pl', 'ru', 'sv', 'da', 'no', 'fi')
    $rawFirstLang = ''
    try {
        $langOrder = @($config.ApiPart.PreferredLanguageOrder)
        if ($langOrder.Count -gt 0) {
            $rawFirstLang = "$($langOrder[0])".Trim().ToLowerInvariant()
        }
    }
    catch {}
    $primaryLang = if ([string]::IsNullOrWhiteSpace($rawFirstLang) -or $rawFirstLang -eq 'pleasefillme') {
        'unknown'
    }
    elseif ($rawFirstLang -in $allowedLangs) {
        $rawFirstLang
    }
    else {
        'other'
    }

    $parallelInt = 5
    if (-not [int]::TryParse("$($config.PrerequisitePart.ParallelJobs)".Trim(), [ref]$parallelInt)) {
        $parallelInt = 5
    }
    $parallelBucket = if ($parallelInt -le 1) {
        '1'
    }
    elseif ($parallelInt -le 4) {
        '2-4'
    }
    elseif ($parallelInt -le 8) {
        '5-8'
    }
    else {
        '9+'
    }

    $providerMode = if ("$($config.ApiPart.ProviderPriorityMode)".Trim().ToLowerInvariant() -eq 'advanced') { 'Advanced' } else { 'Simple' }
    $rawFavProvider = "$($config.ApiPart.FavProvider)".Trim().ToLowerInvariant()
    $favProvider = if ($rawFavProvider -in @('tmdb', 'tvdb', 'fanart', 'plex')) { $rawFavProvider } else { 'unknown' }

    $enabledIntegrations = @()
    if (& $isTruthy $config.Notification.SendNotification) {
        $discordVal = "$($config.Notification.Discord)".Trim()
        if (-not [string]::IsNullOrWhiteSpace($discordVal) -and ($discordVal -notlike '*{WebhookID}*')) {
            $enabledIntegrations += 'discord'
        }
        $appriseVal = "$($config.Notification.AppriseUrl)".Trim()
        if (-not [string]::IsNullOrWhiteSpace($appriseVal) -and ($appriseVal -notlike '*{WebhookID}*')) {
            $enabledIntegrations += 'apprise'
        }
    }
    if (& $isTruthy $config.Notification.UseUptimeKuma) { $enabledIntegrations += 'uptimekuma' }
    if (& $isTruthy $config.Notification.AgregarrTriggerEnabled) { $enabledIntegrations += 'agregarr' }
    $integrations = if ($enabledIntegrations.Count -gt 0) { $enabledIntegrations -join '+' } else { 'none' }

    $payloadFingerprint = "$CurrentScriptVersion|$osName|$distribution|$architecture|$target|$runMode|$psVersion|$assets|$features|$providerMode|$favProvider|$integrations|$deliveryMode|$primaryLang|$ratingSources|$parallelBucket|$firstSeenMonth"
    $cachedFingerprint = if ($cache -and $cache.PayloadHash) { [string]$cache.PayloadHash } else { '' }

    $withinHeartbeatWindow = $false
    if ($cache -and -not [string]::IsNullOrWhiteSpace([string]$cache.LastPingAt)) {
        try {
            $lastPingDto = [datetimeoffset]::Parse(
                [string]$cache.LastPingAt,
                [System.Globalization.CultureInfo]::InvariantCulture,
                [System.Globalization.DateTimeStyles]::AssumeUniversal
            )
            if (([datetimeoffset]::UtcNow - $lastPingDto) -lt [TimeSpan]::FromDays(14)) {
                $withinHeartbeatWindow = $true
            }
        }
        catch {
            $withinHeartbeatWindow = $false
        }
    }

    if ($cachedFingerprint -eq $payloadFingerprint -and $withinHeartbeatWindow) {
        return
    }

    $payload = @{
        InstanceId     = $instanceId
        os             = $osName
        distribution   = $distribution
        architecture   = $architecture
        target         = $target
        appVersion     = $CurrentScriptVersion
        runMode        = $runMode
        psVersion      = $psVersion
        assets         = $assets
        features       = $features
        providerMode   = $providerMode
        favProvider    = $favProvider
        integrations   = $integrations
        deliveryMode   = $deliveryMode
        primaryLang    = $primaryLang
        parallelBucket = $parallelBucket
        firstSeenMonth = $firstSeenMonth
    }
    if (-not [string]::IsNullOrWhiteSpace($ratingSources)) {
        $payload.ratingSources = $ratingSources
    }

    try {
        Invoke-RestMethod -Uri "https://telemetry.posterizarr-stats.workers.dev/" -Method Post -Body ($payload | ConvertTo-Json -Compress) -ContentType "application/json" -TimeoutSec 5 -ErrorAction Stop | Out-Null

        $newState = @{
            InstanceId     = $instanceId
            FirstSeenMonth = $firstSeenMonth
            LastPingAt     = ([datetimeoffset]::UtcNow).ToString('o')
            PayloadHash    = $payloadFingerprint
            AppVersion     = $CurrentScriptVersion
            OS             = $osName
            Distribution   = $distribution
            Architecture   = $architecture
            Target         = $target
            RunMode        = $runMode
            PsVersion      = $psVersion
            Assets         = $assets
            Features       = $features
            ProviderMode   = $providerMode
            FavProvider    = $favProvider
            Integrations   = $integrations
            DeliveryMode   = $deliveryMode
            PrimaryLang    = $primaryLang
            RatingSources  = $ratingSources
            ParallelBucket = $parallelBucket
        }
        $newState | ConvertTo-Json -Compress | Set-Content -LiteralPath $stateFile -Force -ErrorAction Stop
    }
    catch {
        Write-Verbose "Telemetry failed silently: $($_.Exception.Message)"
    }
}
function Send-UptimeKumaWebhook {
    param (
        [string]$status,
        [string]$msg = "OK",
        [int]$ping = 0
    )

    if ([string]::IsNullOrWhiteSpace($global:UptimeKumaUrl)) {
        return
    }

    $baseUrl = "$global:UptimeKumaUrl".Trim().Trim('"', "'")
    if ($baseUrl -match '\?') {
        $baseUrl = $baseUrl.Split('?')[0]
    }
    $baseUrl = $baseUrl.Trim().TrimEnd('/')
    $encodedMsg = [System.Uri]::EscapeDataString($msg)
    $uri = "$($baseUrl)?status=$status&msg=$encodedMsg&ping=$ping"
    try {
        $null = Invoke-RestMethod -Uri $uri
        Write-Entry -Message "Uptime Kuma webhook sent: Status=$status, Msg=$msg, Ping=$ping" -Path $global:configLogging -Color White -log Info
    }
    catch {
        Write-Entry -Message "Failed to send Uptime Kuma webhook: $_" -Path $global:configLogging -Color Red -log Error
    }
}
function Send-SummaryNotification {
    param (
        [string]$ScriptMode,
        [string]$FormattedTimespawn,
        [int]$ErrorCount,
        [int]$FallbackCount,
        [int]$TextlessCount,
        [int]$TruncatedCount,
        [int]$PosterUnknownCount,
        [int]$SkipTBACount,
        [int]$SkipJapTitleCount,
        [int]$PosterCount,
        [int]$BackgroundCount,
        [int]$SeasonCount,
        [int]$EpisodeCount,
        [int]$ImagesCleared,
        [int]$PathsCleared,
        [string]$SavedSizeString,
        [int]$UploadCount,
        [int]$MatchedCount,
        [string]$LibName
    )

    if (-not ($global:NotifyUrl -and $global:SendNotification -eq 'true')) {
        return # Do nothing if notifications are off
    }

    # 1. Handle Apprise (Docker or local CLI)
    if (-not (Test-DiscordNotifyUrl -NotifyUrl $global:NotifyUrl) -and (Test-AppriseAvailable)) {
        $appriseTitle = switch ($ScriptMode) {
            'backup' { "Posterizarr — Backup Run" }
            { $_ -in @('syncjelly', 'syncemby') } { "Posterizarr — Sync Run" }
            'testing' { "Posterizarr — Test Run" }
            { $_ -in @('tautulli', 'arr') } { "Posterizarr — Recently Added Run" }
            'logoupdater' { "Posterizarr — Logo Updater Run" }
            Default { "Posterizarr — Run Summary" }
        }

        $notifType = if ($ErrorCount -ge 1) {
            'failure'
        }
        elseif ($FallbackCount -gt 1 -or $PosterUnknownCount -ge 1 -or $TruncatedCount -gt 1) {
            'warning'
        }
        else {
            'success'
        }

        $style = if ($global:NotificationStyle -eq 'detailed') { 'detailed' } else { 'compact' }
        $runtimeText = if ([string]::IsNullOrWhiteSpace($FormattedTimespawn)) { 'N/A' } else { Escape-AppriseMarkdown $FormattedTimespawn }
        $bodyLines = [System.Collections.Generic.List[string]]::new()
        $bodyLines.Add("**Runtime:** $runtimeText")

        if ($ScriptMode -eq 'logoupdater' -and -not [string]::IsNullOrWhiteSpace($LibName)) {
            $bodyLines.Add("**Library:** $(Escape-AppriseMarkdown $LibName)")
        }

        if ($style -eq 'detailed') {
            if ($ScriptMode -eq 'backup') {
                $postersDownloaded = [Math]::Max(0, $PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                $bodyLines.Add("**Downloaded:** Posters: $postersDownloaded | Backgrounds: $BackgroundCount | Seasons: $SeasonCount | TitleCards: $EpisodeCount")
            }
            elseif ($ScriptMode -in @('syncjelly', 'syncemby')) {
                $postersUploaded = [Math]::Max(0, $UploadCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                $bodyLines.Add("**Uploaded:** Posters: $postersUploaded | Backgrounds: $BackgroundCount | Seasons: $SeasonCount | TitleCards: $EpisodeCount")
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                $bodyLines.Add("**Logos:** Matched: $MatchedCount | Updated: $UploadCount")
            }
            elseif ($ScriptMode -eq 'testing') {
                $testPosters = if ($null -ne $posterscount) { $posterscount } else { $PosterCount }
                $bodyLines.Add("**Assets:** Posters: $testPosters | Backgrounds: $BackgroundCount | Seasons: $SeasonCount | TitleCards: $EpisodeCount")
            }
            else {
                $postersCreated = [Math]::Max(0, $PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                $bodyLines.Add("**Created:** Posters: $postersCreated | Backgrounds: $BackgroundCount | Seasons: $SeasonCount | TitleCards: $EpisodeCount (Total: $PosterCount)")
            }

            if ($ScriptMode -eq 'testing') {
                $bodyLines.Add("**Truncated:** $TruncatedCount")
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                $bodyLines.Add("**Errors:** $ErrorCount")
            }
            else {
                $bodyLines.Add("**Stats:** Errors: $ErrorCount | Fallbacks: $FallbackCount | Textless: $TextlessCount | Truncated: $TruncatedCount | Unknown: $PosterUnknownCount")
                if (($SkipTBA -eq 'true' -or $SkipJapTitle -eq 'true') -and $ScriptMode -notin @('tautulli', 'arr')) {
                    $bodyLines.Add("**Skipped:** TBA: $SkipTBACount | Jap/Chinese: $SkipJapTitleCount")
                }
            }

            if ($AssetCleanup -eq 'true' -and $ScriptMode -notin @('testing', 'backup', 'syncjelly', 'syncemby', 'logoupdater')) {
                $bodyLines.Add("**Cleanup:** Images: $ImagesCleared | Folders: $PathsCleared | Saved: $(Escape-AppriseMarkdown "$SavedSizeString")")
            }

            if ($ErrorCount -ge 1) {
                $bodyLines.Add("During execution $ErrorCount error(s) occurred — please check log.")
            }

            if (-not [string]::IsNullOrWhiteSpace($CurrentScriptVersion)) {
                $bodyLines.Add("v$CurrentScriptVersion | IM $global:CurrentImagemagickversion")
            }
        }
        else {
            $formatBreakdown = {
                param([int]$Posters, [int]$Backgrounds, [int]$Seasons, [int]$TitleCards)
                $parts = [System.Collections.Generic.List[string]]::new()
                if ($Posters -gt 0) { $parts.Add("Posters: $Posters") }
                if ($Backgrounds -gt 0) { $parts.Add("Backgrounds: $Backgrounds") }
                if ($Seasons -gt 0) { $parts.Add("Seasons: $Seasons") }
                if ($TitleCards -gt 0) { $parts.Add("TitleCards: $TitleCards") }
                return ($parts -join ', ')
            }

            if ($ScriptMode -eq 'backup') {
                $postersDownloaded = [Math]::Max(0, $PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                $breakdown = & $formatBreakdown $postersDownloaded $BackgroundCount $SeasonCount $EpisodeCount
                $bodyLines.Add($(if ($breakdown) { "**Downloaded:** $PosterCount ($breakdown)" } else { "**Downloaded:** $PosterCount" }))
            }
            elseif ($ScriptMode -in @('syncjelly', 'syncemby')) {
                $postersUploaded = [Math]::Max(0, $UploadCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                $breakdown = & $formatBreakdown $postersUploaded $BackgroundCount $SeasonCount $EpisodeCount
                $bodyLines.Add($(if ($breakdown) { "**Uploaded:** $UploadCount ($breakdown)" } else { "**Uploaded:** $UploadCount" }))
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                $bodyLines.Add("**Logos:** Matched: $MatchedCount | Updated: $UploadCount")
            }
            elseif ($ScriptMode -eq 'testing') {
                $testPosters = if ($null -ne $posterscount) { [int]$posterscount } else { [int]$PosterCount }
                $testTotal = $testPosters + $BackgroundCount + $SeasonCount + $EpisodeCount
                $breakdown = & $formatBreakdown $testPosters $BackgroundCount $SeasonCount $EpisodeCount
                $bodyLines.Add($(if ($breakdown) { "**Assets:** $testTotal ($breakdown)" } else { "**Assets:** $testTotal" }))
            }
            else {
                $postersCreated = [Math]::Max(0, $PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                $breakdown = & $formatBreakdown $postersCreated $BackgroundCount $SeasonCount $EpisodeCount
                $bodyLines.Add($(if ($breakdown) { "**Created:** $PosterCount ($breakdown)" } else { "**Created:** $PosterCount" }))
            }

            if ($ScriptMode -eq 'testing') {
                if ($TruncatedCount -gt 0) {
                    $bodyLines.Add("**Truncated:** $TruncatedCount")
                }
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                if ($ErrorCount -gt 0) {
                    $bodyLines.Add("**Errors:** $ErrorCount")
                }
            }
            else {
                $issueParts = [System.Collections.Generic.List[string]]::new()
                if ($ErrorCount -gt 0) { $issueParts.Add("Errors: $ErrorCount") }
                if ($FallbackCount -gt 0) { $issueParts.Add("Fallbacks: $FallbackCount") }
                if ($TruncatedCount -gt 0) { $issueParts.Add("Truncated: $TruncatedCount") }
                if ($PosterUnknownCount -gt 0) { $issueParts.Add("Unknown: $PosterUnknownCount") }
                if ($issueParts.Count -gt 0) {
                    $bodyLines.Add("**Issues:** $($issueParts -join ' | ')")
                }
                if (($SkipTBA -eq 'true' -or $SkipJapTitle -eq 'true') -and $ScriptMode -notin @('tautulli', 'arr') -and ($SkipTBACount -gt 0 -or $SkipJapTitleCount -gt 0)) {
                    $skipParts = [System.Collections.Generic.List[string]]::new()
                    if ($SkipTBACount -gt 0) { $skipParts.Add("TBA: $SkipTBACount") }
                    if ($SkipJapTitleCount -gt 0) { $skipParts.Add("Jap/Chinese: $SkipJapTitleCount") }
                    $bodyLines.Add("**Skipped:** $($skipParts -join ' | ')")
                }
            }

            if ($AssetCleanup -eq 'true' -and $ScriptMode -notin @('testing', 'backup', 'syncjelly', 'syncemby', 'logoupdater') -and ($ImagesCleared -gt 0 -or $PathsCleared -gt 0)) {
                $bodyLines.Add("**Cleanup:** $ImagesCleared images | $PathsCleared folders | Saved: $(Escape-AppriseMarkdown "$SavedSizeString")")
            }

            if ($ErrorCount -ge 1) {
                $bodyLines.Add("During execution $ErrorCount error(s) occurred — please check log.")
            }
        }

        Send-AppriseNotification -Title $appriseTitle -Body ($bodyLines -join "`n") -NotificationType $notifType | Out-Null
        return
    }

    # 2. Handle Discord
    if (Test-DiscordNotifyUrl -NotifyUrl $global:NotifyUrl) {

        $desc = "Run took: $FormattedTimespawn"
        if ($ScriptMode -eq 'backup') {
            $desc = "Backup Run took: $FormattedTimespawn"
        }
        if ($ScriptMode -eq 'syncjelly' -or $ScriptMode -eq 'syncemby') {
            $desc = "Sync Run took: $FormattedTimespawn"
        }
        if ($ScriptMode -eq 'testing') {
            $desc = "Test run took: $FormattedTimespawn"
        }
        if ($ScriptMode -eq 'tautulli' -or $ScriptMode -eq 'arr') {
            $desc = "Recently added Run took: $FormattedTimespawn"
        }
        if ($ScriptMode -eq 'logoupdater') {
            $desc = "Logo Updater Run took: $FormattedTimespawn`nOn Lib - $LibName"
        }

        if ($ErrorCount -ge '1') {
            $desc += "`nDuring execution Errors occurred, please check log."
        }

        # Build Fields
        $style = if ($global:DiscordNotificationStyle -eq 'compact') { 'compact' } else { 'detailed' }
        $fieldList = [System.Collections.Generic.List[object]]::new()

        if ($style -eq 'detailed') {
            # Stats Section
            $fieldList.Add([PSCustomObject]@{ name = "__ZWSP__"; value = ":bar_chart:"; inline = $false })
            if ($ScriptMode -eq 'testing') {
                $fieldList.Add([PSCustomObject]@{ name = "Truncated"; value = $TruncatedCount; inline = $false })
            }
            else {
                if ($ScriptMode -eq 'logoupdater') {
                    $fieldList.Add([PSCustomObject]@{ name = "Errors"; value = $ErrorCount; inline = $false })
                }
                Else {
                    $fieldList.Add([PSCustomObject]@{ name = "Errors"; value = $ErrorCount; inline = $false })
                    $fieldList.Add([PSCustomObject]@{ name = "Fallbacks"; value = $FallbackCount; inline = $true })
                    $fieldList.Add([PSCustomObject]@{ name = "Textless"; value = $TextlessCount; inline = $true })
                    $fieldList.Add([PSCustomObject]@{ name = "Truncated"; value = $TruncatedCount; inline = $true })
                    $fieldList.Add([PSCustomObject]@{ name = "Unknown"; value = $PosterUnknownCount; inline = $true })
                    if (($SkipTBA -eq 'true' -or $SkipJapTitle -eq 'true') -and $ScriptMode -notin @('tautulli', 'arr')) {
                        $fieldList.Add([PSCustomObject]@{ name = "TBA Skipped"; value = $SkipTBACount; inline = $true })
                        $fieldList.Add([PSCustomObject]@{ name = "Jap/Chinese Skipped"; value = $SkipJapTitleCount; inline = $true })
                    }
                }
            }

            # Images / Logos Section
            $fieldList.Add([PSCustomObject]@{ name = "__ZWSP__"; value = ":frame_photo:"; inline = $false })
            if ($ScriptMode -eq 'backup') {
                $fieldList.Add([PSCustomObject]@{ name = "Posters Downloaded"; value = ($PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount); inline = $false })
                $fieldList.Add([PSCustomObject]@{ name = "Backgrounds Downloaded"; value = $BackgroundCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "Seasons Downloaded"; value = $SeasonCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "TitleCards Downloaded"; value = $EpisodeCount; inline = $true })
            }
            elseif ($ScriptMode -eq 'syncjelly' -or $ScriptMode -eq 'syncemby') {
                $fieldList.Add([PSCustomObject]@{ name = "Posters Uploaded"; value = ($UploadCount - $SeasonCount - $BackgroundCount - $EpisodeCount); inline = $false })
                $fieldList.Add([PSCustomObject]@{ name = "Backgrounds Uploaded"; value = $BackgroundCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "Seasons Uploaded"; value = $SeasonCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "TitleCards Uploaded"; value = $EpisodeCount; inline = $true })
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                $fieldList.Add([PSCustomObject]@{ name = "Logos Matched"; value = $MatchedCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "Logos Updated"; value = $UploadCount; inline = $true })
            }
            else {
                if ($ScriptMode -eq 'testing') {
                    $fieldList.Add([PSCustomObject]@{ name = "Posters"; value = $posterscount; inline = $false })
                }
                else {
                    # For Normal/Arr/Tautulli, $PosterCount IS the total, so subtraction is correct.
                    $fieldList.Add([PSCustomObject]@{ name = "Posters"; value = ($PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount); inline = $false })
                }
                $fieldList.Add([PSCustomObject]@{ name = "Backgrounds"; value = $BackgroundCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "Seasons"; value = $SeasonCount; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "TitleCards"; value = $EpisodeCount; inline = $true })
            }

            # Cleanup Section
            if ($AssetCleanup -eq 'true' -and $ScriptMode -ne 'testing' -and $ScriptMode -ne 'backup' -and $ScriptMode -ne 'syncjelly' -and $ScriptMode -ne 'syncemby' -and $ScriptMode -ne 'logoupdater') {
                $fieldList.Add([PSCustomObject]@{ name = "__ZWSP__"; value = ":recycle:"; inline = $false })
                $fieldList.Add([PSCustomObject]@{ name = "Images cleared"; value = $ImagesCleared; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "Folders Cleared"; value = $PathsCleared; inline = $true })
                $fieldList.Add([PSCustomObject]@{ name = "Space saved"; value = $SavedSizeString; inline = $true })
            }
        }
        else {
            # Compact mode: omit __ZWSP__ spacers and zero-value counters
            $addNonZeroAssetFields = {
                param([array]$Pairs, [string]$FallbackName)
                $added = 0
                foreach ($pair in $Pairs) {
                    if ([int]$pair.Value -gt 0) {
                        $fieldList.Add([PSCustomObject]@{ name = $pair.Name; value = [int]$pair.Value; inline = $true })
                        $added++
                    }
                }
                if ($added -eq 0) {
                    $fieldList.Add([PSCustomObject]@{ name = $FallbackName; value = 0; inline = $true })
                }
            }

            if ($ScriptMode -eq 'backup') {
                $postersDownloaded = [Math]::Max(0, $PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                & $addNonZeroAssetFields @(
                    @{ Name = "Posters Downloaded"; Value = $postersDownloaded }
                    @{ Name = "Backgrounds Downloaded"; Value = $BackgroundCount }
                    @{ Name = "Seasons Downloaded"; Value = $SeasonCount }
                    @{ Name = "TitleCards Downloaded"; Value = $EpisodeCount }
                ) "Downloaded"
            }
            elseif ($ScriptMode -eq 'syncjelly' -or $ScriptMode -eq 'syncemby') {
                $postersUploaded = [Math]::Max(0, $UploadCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                & $addNonZeroAssetFields @(
                    @{ Name = "Posters Uploaded"; Value = $postersUploaded }
                    @{ Name = "Backgrounds Uploaded"; Value = $BackgroundCount }
                    @{ Name = "Seasons Uploaded"; Value = $SeasonCount }
                    @{ Name = "TitleCards Uploaded"; Value = $EpisodeCount }
                ) "Uploaded"
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                & $addNonZeroAssetFields @(
                    @{ Name = "Logos Matched"; Value = $MatchedCount }
                    @{ Name = "Logos Updated"; Value = $UploadCount }
                ) "Logos Updated"
            }
            elseif ($ScriptMode -eq 'testing') {
                $testPosters = if ($null -ne $posterscount) { [int]$posterscount } else { [int]$PosterCount }
                & $addNonZeroAssetFields @(
                    @{ Name = "Posters"; Value = $testPosters }
                    @{ Name = "Backgrounds"; Value = $BackgroundCount }
                    @{ Name = "Seasons"; Value = $SeasonCount }
                    @{ Name = "TitleCards"; Value = $EpisodeCount }
                ) "Assets"
            }
            else {
                $postersCreated = [Math]::Max(0, $PosterCount - $SeasonCount - $BackgroundCount - $EpisodeCount)
                & $addNonZeroAssetFields @(
                    @{ Name = "Posters"; Value = $postersCreated }
                    @{ Name = "Backgrounds"; Value = $BackgroundCount }
                    @{ Name = "Seasons"; Value = $SeasonCount }
                    @{ Name = "TitleCards"; Value = $EpisodeCount }
                ) "Created"
            }

            if ($ScriptMode -eq 'testing') {
                if ($TruncatedCount -gt 0) {
                    $fieldList.Add([PSCustomObject]@{ name = "Truncated"; value = $TruncatedCount; inline = $true })
                }
            }
            elseif ($ScriptMode -eq 'logoupdater') {
                if ($ErrorCount -gt 0) {
                    $fieldList.Add([PSCustomObject]@{ name = "Errors"; value = $ErrorCount; inline = $true })
                }
            }
            else {
                if ($ErrorCount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "Errors"; value = $ErrorCount; inline = $true }) }
                if ($FallbackCount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "Fallbacks"; value = $FallbackCount; inline = $true }) }
                if ($TextlessCount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "Textless"; value = $TextlessCount; inline = $true }) }
                if ($TruncatedCount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "Truncated"; value = $TruncatedCount; inline = $true }) }
                if ($PosterUnknownCount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "Unknown"; value = $PosterUnknownCount; inline = $true }) }
                if (($SkipTBA -eq 'true' -or $SkipJapTitle -eq 'true') -and $ScriptMode -notin @('tautulli', 'arr')) {
                    if ($SkipTBACount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "TBA Skipped"; value = $SkipTBACount; inline = $true }) }
                    if ($SkipJapTitleCount -gt 0) { $fieldList.Add([PSCustomObject]@{ name = "Jap/Chinese Skipped"; value = $SkipJapTitleCount; inline = $true }) }
                }
            }

            if ($AssetCleanup -eq 'true' -and $ScriptMode -notin @('testing', 'backup', 'syncjelly', 'syncemby', 'logoupdater') -and ($ImagesCleared -gt 0 -or $PathsCleared -gt 0)) {
                $fieldList.Add([PSCustomObject]@{ name = ":recycle: Cleanup"; value = "$ImagesCleared images | $PathsCleared folders | $SavedSizeString"; inline = $false })
            }
        }

        # Build final payload
        $payloadObject = [PSCustomObject]@{
            username   = $(if ([string]::IsNullOrWhiteSpace($global:DiscordUserName)) { "Posterizarr" } else { $global:DiscordUserName })
            avatar_url = "https://github.com/fscorrupt/posterizarr/raw/$($Branch)/docs/images/webhook.png"
            content    = ""
            embeds     = @(
                [PSCustomObject]@{
                    author      = @{
                        name = "Posterizarr @Github"
                        url  = "https://github.com/fscorrupt/posterizarr"
                    }
                    description = $desc
                    timestamp   = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
                    color       = $(if ($ErrorCount -ge '1') { 16711680 } Elseif ($Testing) { 8388736 } Elseif ($FallbackCount -gt '1' -or $PosterUnknownCount -ge '1' -or $TruncatedCount -gt '1') { 15120384 } Else { 5763719 })
                    fields      = $fieldList
                    thumbnail   = @{
                        url = "https://github.com/fscorrupt/posterizarr/raw/$($Branch)/docs/images/webhook.png"
                    }
                    footer      = @{
                        text = "$Platform  | vCurr: $CurrentScriptVersion | vNext: $LatestScriptVersion | IM vCurr: $global:CurrentImagemagickversion | IM vNext: $global:LatestImagemagickversion"
                    }
                }
            )
        }

        $jsonPayload = ($payloadObject | ConvertTo-Json -Depth 6) -replace '__ZWSP__', '\u200b'
        $webhookUrl = $global:NotifyUrl -replace '(?i)^discord://(?:[^@/]+@)?(.*)$', 'https://discord.com/api/webhooks/$1'
        Push-ObjectToDiscord -strDiscordWebhook $webhookUrl -objPayload $jsonPayload
    }
}

function Get-AgregarrHttpStatusCode {
    param ([System.Management.Automation.ErrorRecord]$ErrorRecord)

    try {
        if ($null -ne $ErrorRecord.Exception.Response.StatusCode) {
            return [int]$ErrorRecord.Exception.Response.StatusCode
        }
    }
    catch {}

    return $null
}

function Get-AgregarrRetryDelaySeconds {
    param (
        [System.Management.Automation.ErrorRecord]$ErrorRecord,
        [int]$Attempt
    )

    try {
        $retryAfter = $ErrorRecord.Exception.Response.Headers.RetryAfter
        if ($null -ne $retryAfter -and $null -ne $retryAfter.Delta) {
            return [Math]::Max(1, [Math]::Ceiling($retryAfter.Delta.TotalSeconds))
        }
    }
    catch {}

    return [Math]::Min(60, 5 * [Math]::Pow(2, [Math]::Min($Attempt - 1, 4)))
}

function Send-AgregarrTrigger {
    param (
        [Parameter(Mandatory = $true)][string]$RatingKey,
        [Parameter(Mandatory = $true)][ValidateSet('movie', 'show')][string]$MediaType,
        [string]$Title,
        [Nullable[int]]$SeasonNumber,
        [Nullable[int]]$EpisodeNumber
    )

    if ($global:AgregarrTriggerEnabled -ne 'true') { return }

    if ([string]::IsNullOrWhiteSpace($global:AgregarrUrl) -or [string]::IsNullOrWhiteSpace($global:AgregarrApiKey)) {
        Write-Entry -Message "Agregarr trigger is enabled, but Url or ApiKey is missing." -Path $global:configLogging -Color Yellow -log Warning
        return
    }

    $triggerUrl = "$($global:AgregarrUrl)/api/v1/posterizarr/trigger"
    $headers = @{ 'X-Api-Key' = $global:AgregarrApiKey }
    $bodyObject = @{
        ratingKey = $RatingKey
        mediaType = $MediaType
        title = $Title
    }
    if ($null -ne $SeasonNumber) { $bodyObject['seasonNumber'] = $SeasonNumber }
    if ($null -ne $EpisodeNumber) { $bodyObject['episodeNumber'] = $EpisodeNumber }
    $body = $bodyObject | ConvertTo-Json -Compress

    $startedAt = [DateTime]::UtcNow
    $attempt = 0
    $maximumRetryWindowSeconds = 60
    if ($null -ne $global:AgregarrRetryTimeout -and [int]::TryParse([string]$global:AgregarrRetryTimeout, [ref]$null)) {
        $maximumRetryWindowSeconds = [int]$global:AgregarrRetryTimeout
    }

    while ($true) {
        $attempt++
        try {
            $response = Invoke-RestMethod -Method Post -Uri $triggerUrl -Headers $headers -Body $body -ContentType 'application/json' -TimeoutSec 15 -ErrorAction Stop
            Write-Entry -Message "Agregarr trigger accepted for '$Title' (Plex rating key $RatingKey)." -Path $global:configLogging -Color Green -log Info
            Write-Entry -Subtext "Queued: $($response.queued) | Deduplicated: $($response.deduplicated) | Attempts: $attempt" -Path $global:configLogging -Color Cyan -log Debug
            return
        }
        catch {
            $statusCode = Get-AgregarrHttpStatusCode -ErrorRecord $_
            $retryable = $statusCode -in @(408, 409, 429) -or ($statusCode -ge 500 -and $statusCode -le 599)
            $elapsedSeconds = ([DateTime]::UtcNow - $startedAt).TotalSeconds
            $retryDelaySeconds = [int](Get-AgregarrRetryDelaySeconds -ErrorRecord $_ -Attempt $attempt)

            if (
                -not $retryable -or
                ($elapsedSeconds + $retryDelaySeconds) -gt $maximumRetryWindowSeconds
            ) {
                # Artwork creation already succeeded. A downstream automation
                # outage is visible, but does not fail the Posterizarr run.
                $statusText = if ($null -ne $statusCode) { "HTTP $statusCode" } else { "connection error" }
                Write-Entry -Message "Agregarr trigger failed for '$Title' after $attempt attempt(s) ($statusText): $($_.Exception.Message)" -Path $global:configLogging -Color Yellow -log Warning
                return
            }

            Write-Entry -Message "Agregarr asked Posterizarr to retry '$Title' (HTTP $statusCode). Retrying in $retryDelaySeconds second(s)." -Path $global:configLogging -Color Yellow -log Warning
            Start-Sleep -Seconds $retryDelaySeconds
        }
    }
}
