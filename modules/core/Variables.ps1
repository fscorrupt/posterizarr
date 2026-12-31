#region Variables
# Set Branch
if ($dev -or $env:APP_VERSION -match '-dev') {
    $Branch = 'dev'
}
Else {
    $Branch = 'main'
}

# Set some global vars
Set-OSTypeAndScriptRoot
# Get platform
$Platform = Get-Platform
# Set Log Path

$LogsPath = Join-Path $global:ScriptRoot 'Logs'
$global:configLogging = Join-Path $LogsPath 'Scriptlog.log'

if ($Manual) {
    $global:configLogging = Join-Path $LogsPath 'Manuallog.log'
}
if ($Testing) {
    $global:configLogging = Join-Path $LogsPath 'Testinglog.log'
}
# Set ImageMagick Log Path
$magickLog = Join-Path $LogsPath 'ImageMagickCommands.log'

if ($GatherLogs) {
    # Check if Python is present
    if (-not (Get-Command "python" -ErrorAction SilentlyContinue)) {
        Write-Host "[Posterizarr] Error: Python is not installed or not found in PATH." -ForegroundColor Red
        Write-Host "[Posterizarr] Python is required to sanitize the database for the support zip." -ForegroundColor Red
        $global:ExitRequested = $true; exit 1
    }

    # Run the function
    try {
        Write-Host "[Posterizarr] Gathering logs and creating support zip..."
        $zip = New-PosterizarrSupportZip -BasePath $global:ScriptRoot
        Write-Host "[Posterizarr] Support zip created:" -ForegroundColor Green
        Write-Host "  $zip" -ForegroundColor Green
        exit 0
    }
    catch {
        Write-Host "[Posterizarr] Failed to create support zip: $($_.Exception.Message)" -ForegroundColor Red
        $global:ExitRequested = $true; exit 1
    }
}

if ($arrTriggers) {
    if ($null -ne $arrTriggers['ArrTrigger']) { $ArrTrigger = $arrTriggers['ArrTrigger'] }
    if ($null -ne $arrTriggers['LogoUpdater']) { $LogoUpdater = $arrTriggers['LogoUpdater'] }
    if ($null -ne $arrTriggers['LogoRevert']) { $LogoRevert = $arrTriggers['LogoRevert'] }
    if ($null -ne $arrTriggers['UISchedule']) { $UISchedule = $arrTriggers['UISchedule'] }
    if ($null -ne $arrTriggers['ContainerSchedule']) { $ContainerSchedule = $arrTriggers['ContainerSchedule'] }
    if ($null -ne $arrTriggers['Manual']) { $Manual = $arrTriggers['Manual'] }
    if ($null -ne $arrTriggers['Testing']) { $Testing = $arrTriggers['Testing'] }
    if ($null -ne $arrTriggers['Backup']) { $Backup = $arrTriggers['Backup'] }
    if ($null -ne $arrTriggers['SyncJelly']) { $SyncJelly = $arrTriggers['SyncJelly'] }
    if ($null -ne $arrTriggers['SyncEmby']) { $SyncEmby = $arrTriggers['SyncEmby'] }
    if ($null -ne $arrTriggers['PosterReset']) { $PosterReset = $arrTriggers['PosterReset'] }
    if ($null -ne $arrTriggers['Tautulli']) { $Tautulli = $arrTriggers['Tautulli'] }
    if ($null -ne $arrTriggers['LibraryName']) { $LibraryName = $arrTriggers['LibraryName'] }
    if ($null -ne $arrTriggers['ForceReplace']) { $ForceReplace = $arrTriggers['ForceReplace'] }
}

# Check if the environment variable exists and is not empty, otherwise use the default
if (-not [string]::IsNullOrEmpty($env:FONTCONFIG_CACHE_DIR)) {
    $IM_Font_Cache = $env:FONTCONFIG_CACHE_DIR
}
else {
    $IM_Font_Cache = "/var/cache/fontconfig"
}

$Font_Cache = "/usr/share/fonts/custom/"
# Rotate logs before doing anything!
$folderPattern = "Logs_*"
$global:RotationFolderName = $null
$global:logLevel = 2
RotateLogs -ScriptRoot $global:ScriptRoot
$TempPath = Join-Path $global:ScriptRoot 'temp'
$TestPath = Join-Path $global:ScriptRoot 'test'
$WatcherPath = Join-Path $global:ScriptRoot 'watcher'
$CurrentlyRunning = Join-Path $TempPath 'Posterizarr.Running'

# Get Latest Script Version
$LatestScriptVersion = (Get-LatestScriptVersion -split "`r?`n" | Select-Object -First 1).Trim()

##### START #####
$startTime = Get-Date

# Check for PWSH
if ($PSVersionTable.PSVersion.Major -lt 7) {
    Write-Entry -Message "This script requires PowerShell 7 (Core) or newer." -Path $global:configLogging -Color Red -log Error
    Write-Entry -Subtext "You are currently running version $($PSVersionTable.PSVersion.tostring()). Please upgrade and try again." -Path $global:configLogging -Color Red -log Error
    return
}

# Set Text Size Cache Path
if (-not $Global:TextSizeCachePath) {
    $Global:TextSizeCachePath = Join-Path $global:ScriptRoot 'Cache\text_size_cache.json'
}
try {
    $cacheDir = Split-Path -Parent $Global:TextSizeCachePath
    if ($cacheDir -and -not (Test-Path -LiteralPath $cacheDir)) { New-Item -ItemType Directory -Path $cacheDir -Force | Out-Null }
}
catch {}

$global:tsHitsBag = [System.Collections.Concurrent.ConcurrentBag[int]]::new()
$global:tsMissMsBag = [System.Collections.Concurrent.ConcurrentBag[long]]::new()

$global:runspaceStats = [hashtable]::Synchronized(@{
    errorCount = 0
    posterCount = 0
    PlexRootPosterUploads = 0
    PlexChildArtworkUploads = 0
    FallbackCount = 0
    PosterUnknownCount = 0
    TruncatedCount = 0
    BackgroundFallbackCount = 0
    TextlessImageCount = 0
    SquareArtCount = 0
})

Write-Entry -Message "Starting..." -Path $global:configLogging -Color Green -log Info
# Create directories if they don't exist
foreach ($path in $LogsPath, $TempPath, $TestPath, $WatcherPath) {
    if (!(Test-Path $path)) {
        New-Item -ItemType Directory -Path $path -Force | Out-Null
        Write-Entry -Message "Created missing directory: $path" -Path $global:configLogging -Color White -log Info
    }
}
# Check if Config file is present
CheckConfigFile -ScriptRoot $global:ScriptRoot
# Test Json if something is missing
CheckJson -jsonExampleUrl "https://github.com/fscorrupt/posterizarr/raw/$($Branch)/config.example.json" -jsonFilePath $(Join-Path $global:ScriptRoot 'config.json')

# Check if Script is Latest
if ($CurrentScriptVersion -eq $LatestScriptVersion) {
    Write-Entry -Message "You are Running Version - v$CurrentScriptVersion" -Path $global:configLogging -Color Green -log Info
}
Else {
    Write-Entry -Message "You are Running Version: v$CurrentScriptVersion - Latest Version is: v$LatestScriptVersion" -Path $global:configLogging -Color Yellow -log Warning
}
# load config file
if ($global:ConfigOverride -and (Test-Path $global:ConfigOverride)) {
    Write-Entry -Message "Loading blueprint config override: $($global:ConfigOverride)" -Path $global:configLogging -Color Cyan -log Info
    $config = Get-Content -Raw -Path $global:ConfigOverride | ConvertFrom-Json
    if ($config.ActiveBlueprintName) {
        Write-Entry -Message "Applied Blueprint: $($config.ActiveBlueprintName)" -Path $global:configLogging -Color DarkMagenta -log Info
    }
} else {
    $config = Get-Content -Raw -Path $(Join-Path $global:ScriptRoot 'config.json') | ConvertFrom-Json
}

# Replace Script with Latest
if ($Platform -ne 'Docker' -and "$($config.PrerequisitePart.AutoUpdatePosterizarr)".ToLower() -eq 'true' -and $CurrentScriptVersion -ne $LatestScriptVersion) {
    Write-Entry -Subtext "Posterizarr version upgrade started..." -Path $global:configLogging -Color White -log Info
    $CurrentScriptPath = $MyInvocation.MyCommand.Path

    # Backup the current script
    Write-Entry -Subtext "Backup current Script to: $CurrentScriptPath.bak" -Path $global:configLogging -Color White -log Info
    Copy-Item -Path $CurrentScriptPath -Destination "$CurrentScriptPath.bak" -Force
    try {
        Invoke-WebRequest -Uri "https://github.com/fscorrupt/posterizarr/raw/$($Branch)/Posterizarr.ps1" -OutFile $CurrentScriptPath -ErrorAction Stop
        Write-Entry -Subtext "Posterizarr script updated to v$LatestScriptVersion, please restart script..." -Path $global:configLogging -Color Green -log Info
    }
    catch {
        Write-Entry -Subtext "Failed to download the latest script, Error: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
    }
    HandleScriptExit -Message "Script download failed"
}

# Now is the earliest that you can set your logLevel other than 2
# Read logLevel value from config.json
$global:logLevel = [int]$config.PrerequisitePart.logLevel
# Check if the cast was successful
if ($null -eq $global:logLevel) {
    Write-Entry -Message "Value for logLevel was null. Setting it to 1. Adjust your config.json accordingly." -Path $global:configLogging -Color Yellow -log Warning
    $global:logLevel = 1
}
# Ensure $logLevel is at least 1
if ($global:logLevel -le 0) {
    Write-Entry -Message "Value for logLevel -le 0. Setting it to 1. Adjust your config.json accordingly." -Path $global:configLogging -Color Yellow -log Warning
    $global:logLevel = 1
}# Ensure $logLevel is le 3
if ($global:logLevel -gt 3) {
    Write-Entry -Message "Value for logLevel -gt 3. Setting it to 3. Adjust your config.json accordingly." -Path $global:configLogging -Color Yellow -log Warning
    $global:logLevel = 3
}
# Read naxLogs value from config.json
$maxLogs = [int]$config.PrerequisitePart.maxLogs  # Cast to integer
# Check if the cast was successful
if ($null -eq $maxLogs) {
    Write-Entry -Message "Value for maxLogs was null. Setting it to 1. Adjust your config.json accordingly." -Path $global:configLogging -Color Yellow -log Warning
    $maxLogs = 1
}
# Ensure $maxLogs is at least 1
if ($maxLogs -le 0) {
    Write-Entry -Message "Value for maxLogs -le 0. Setting it to 1. Adjust your config.json accordingly." -Path $global:configLogging -Color Yellow -log Warning
    $maxLogs = 1
}
# Delete excess log folders
$allFolders = Get-ChildItem -Path (Join-Path $global:ScriptRoot $global:RotationFolderName) -Directory |
Where-Object { $_.Name -match $folderPattern } |
Sort-Object CreationTime -Descending

$allFolders | Select-Object -Skip $maxLogs | ForEach-Object {
    $fldrName = $_.FullName
    Remove-Item -Path $fldrName -Recurse -Force
    Write-Entry -Message "Deleting excess folder: $fldrName" -Path $global:configLogging -Color White -log Info
}

# Send anonymous telemetry if enabled
Send-PosterizarrTelemetry

# Access variables from the config file
# Notification Part
$global:SendNotification = "$($config.Notification.SendNotification)".ToLower()
$global:UseUptimeKuma = "$($config.Notification.UseUptimeKuma)".ToLower()
$global:DiscordUserName = $config.Notification.DiscordUserName
$rawDiscordNotificationStyle = "$($config.Notification.DiscordNotificationStyle)".Trim().ToLowerInvariant()
$global:DiscordNotificationStyle = if ($rawDiscordNotificationStyle -in @('compact', 'detailed')) { $rawDiscordNotificationStyle } else { 'detailed' }
$rawNotificationStyle = "$($config.Notification.NotificationStyle)".Trim().ToLowerInvariant()
$global:NotificationStyle = if ($rawNotificationStyle -in @('compact', 'detailed')) { $rawNotificationStyle } else { 'compact' }
$rawAttachImage = "$($config.Notification.AppriseAttachImage)".Trim().ToLowerInvariant()
$global:AppriseAttachImage = if ($rawAttachImage -in @('true', 'false')) { $rawAttachImage } else { 'true' }
$rawRecentlyAddedNotification = "$($config.Notification.RecentlyAddedNotification)".Trim().ToLowerInvariant()
$global:RecentlyAddedNotification = if ($rawRecentlyAddedNotification -in @('per_item', 'summary', 'both')) { $rawRecentlyAddedNotification } else { 'per_item' }
$global:AgregarrTriggerEnabled = "$($config.Notification.AgregarrTriggerEnabled)".ToLower()
$global:AgregarrUrl = "$($config.Notification.AgregarrUrl)".TrimEnd('/')
$global:AgregarrApiKey = "$($config.Notification.AgregarrApiKey)"
$global:AgregarrRetryTimeout = 60
if ($null -ne $config.Notification.AgregarrRetryTimeout -and [int]::TryParse("$($config.Notification.AgregarrRetryTimeout)", [ref]$null)) {
    $global:AgregarrRetryTimeout = [int]$config.Notification.AgregarrRetryTimeout
}
if ($global:UseUptimeKuma -eq 'true') {
    $global:UptimeKumaUrl = "$($config.Notification.UptimeKumaUrl)".Trim().Trim('"', "'")
}

if (Test-AppriseAvailable) {
    $global:NotifyUrl = $config.Notification.AppriseUrl
    if ($global:NotifyUrl -eq 'discord://{WebhookID}/{WebhookToken}/' -and $global:SendNotification -eq 'true') {
        # Try the normal discord url
        $global:NotifyUrl = $config.Notification.Discord
        if ($global:NotifyUrl -eq 'https://discordapp.com/api/webhooks/{WebhookID}/{WebhookToken}' -and $global:SendNotification -eq 'true') {
            Write-Entry -Message "Found default Notification Url, please update url in config..." -Path $global:configLogging -Color Red -log Error
            # Clear Running File
            HandleScriptExit -Message "Default notify url in config"
        }
    }
    if (!$global:NotifyUrl -and $global:SendNotification -eq 'true') {
        $global:NotifyUrl = $config.Notification.Discord
    }
}
Else {
    $global:NotifyUrl = $config.Notification.Discord
    if ($global:NotifyUrl -eq 'https://discordapp.com/api/webhooks/{WebhookID}/{WebhookToken}' -and $global:SendNotification -eq 'true') {
        Write-Entry -Message "Found default Notification Url, please update url in config..." -Path $global:configLogging -Color Red -log Error
        # Clear Running File
        HandleScriptExit -Message "Default notify url in config"
    }
}

# API Part
$global:tvdbapi = $config.ApiPart.tvdbapi
if ($global:tvdbapi -match '#') {
    $global:tvdbpin = $global:tvdbapi.split('#')[1]
    $global:tvdbapi = $global:tvdbapi.split('#')[0]
}
$global:tmdbtoken = if ($config.ApiPart.tmdbtoken) { $config.ApiPart.tmdbtoken.Trim() } else { $null }
$FanartTvAPIKey = if ($config.ApiPart.FanartTvAPIKey) { $config.ApiPart.FanartTvAPIKey.Trim() } else { $null }
$global:MediuxAPIKey = if ($config.ApiPart.MediuxAPIKey) { $config.ApiPart.MediuxAPIKey.Trim() } else { $null }
$global:MediuxPreferredCreators = if ($null -ne $config.ApiPart.MediuxPreferredCreators) { @($config.ApiPart.MediuxPreferredCreators) } else { @() }
$global:MediuxPreferredCreatorsOnly = ("$($config.ApiPart.MediuxPreferredCreatorsOnly)".Trim().ToLower() -in @('true', '1', 'yes', 'on'))
$global:MediuxRunCache = [hashtable]::Synchronized(@{})
$global:MediuxSelectedSetCache = [hashtable]::Synchronized(@{})
$global:MediuxAssetTextLang = $null
$global:MediuxAssetChangeUrl = $null
$PlexToken = if ($config.ApiPart.PlexToken) { $config.ApiPart.PlexToken.Trim() } else { $null }
$JellyfinAPIKey = if ($config.ApiPart.JellyfinAPIKey) { $config.ApiPart.JellyfinAPIKey.Trim() } else { $null }
$EmbyAPIKey = if ($config.ApiPart.EmbyAPIKey) { $config.ApiPart.EmbyAPIKey.Trim() } else { $null }
$global:WidthHeightFilter = "$($config.ApiPart.WidthHeightFilter)".ToLower()
$global:PosterMinWidth = $config.ApiPart.PosterMinWidth
$global:PosterMinHeight = $config.ApiPart.PosterMinHeight
$global:BgTcMinWidth = $config.ApiPart.BgTcMinWidth
$global:BgTcMinHeight = $config.ApiPart.BgTcMinHeight
$global:FavProvider = if ($config.ApiPart.FavProvider) { $config.ApiPart.FavProvider.ToUpper() } else { "TMDB" }
$global:ProviderPriorityMode = if ($null -ne $config.ApiPart.ProviderPriorityMode) { $config.ApiPart.ProviderPriorityMode } else { "Simple" }

$global:ProviderOrder = if ($null -ne $config.ApiPart.ProviderOrder) { $config.ApiPart.ProviderOrder } else { @("TMDB", "TVDB", "Fanart", "Plex") }
if ($global:ProviderOrder) {
    $global:ProviderOrder = @($global:ProviderOrder | ForEach-Object { $_.ToUpper() })
}
$global:DefaultProviderOrder = $global:ProviderOrder

$global:MovieProviderOrder = if ($null -ne $config.ApiPart.MovieProviderOrder) { $config.ApiPart.MovieProviderOrder } else { @() }
if ($global:MovieProviderOrder) {
    $global:MovieProviderOrder = @($global:MovieProviderOrder | ForEach-Object { $_.ToUpper() })
}

$global:ShowProviderOrder = if ($null -ne $config.ApiPart.ShowProviderOrder) { $config.ApiPart.ShowProviderOrder } else { @() }
if ($global:ShowProviderOrder) {
    $global:ShowProviderOrder = @($global:ShowProviderOrder | ForEach-Object { $_.ToUpper() })
}
$global:UseCustomProviderOrder = ($global:ProviderPriorityMode -eq 'Global' -or $global:ProviderPriorityMode -eq 'PerMediaType')

$global:TMDBVoteSorting = "$($config.ApiPart.tmdb_vote_sorting)".ToLower()
if (!$global:TMDBVoteSorting) {
    Write-Entry -Message "TMDB Sorting option not set in config, setting it to 'vote_average' for you" -Path $global:configLogging -Color Yellow -log Warning
    $global:TMDBVoteSorting = "vote_average"
}

# 1. Load user-configured values
$global:PreferredLanguageOrder = $config.ApiPart.PreferredLanguageOrder
$global:PreferredSeasonLanguageOrder = $config.ApiPart.PreferredSeasonLanguageOrder
$global:PreferredTCLanguageOrder = $config.ApiPart.PreferredTCLanguageOrder
$global:PreferredBackgroundLanguageOrder = $config.ApiPart.PreferredBackgroundLanguageOrder
$global:PreferredSquareArtLanguageOrder = if ($config.ApiPart.PreferredSquareArtLanguageOrder) { $config.ApiPart.PreferredSquareArtLanguageOrder } else { @('PleaseFillMe') }
$global:PreferredThumbLanguageOrder = if ($config.ApiPart.PreferredThumbLanguageOrder) { $config.ApiPart.PreferredThumbLanguageOrder } else { @('PleaseFillMe') }
$global:LogoLanguageOrder = $config.ApiPart.LogoLanguageOrder
$global:TmdbLanguageMappings = $config.ApiPart.TmdbLanguageMappings

# Special handling: inherit poster language if set to "PleaseFillMe"
if ($global:PreferredBackgroundLanguageOrder -eq 'PleaseFillMe') {
    $global:PreferredBackgroundLanguageOrder = $global:PreferredLanguageOrder
}
if ($global:PreferredTCLanguageOrder -eq 'PleaseFillMe') {
    $global:PreferredTCLanguageOrder = $global:PreferredLanguageOrder
}
if ($global:PreferredSquareArtLanguageOrder -eq 'PleaseFillMe') {
    $global:PreferredSquareArtLanguageOrder = $global:PreferredLanguageOrder
}
if ($global:PreferredThumbLanguageOrder -eq 'PleaseFillMe') {
    $global:PreferredThumbLanguageOrder = $global:PreferredLanguageOrder
}
# Initialize all settings, function will validate and set defaults if needed
Initialize-LanguageSettings -SettingName "PreferredLanguageOrder"           -Label "Poster"
Initialize-LanguageSettings -SettingName "PreferredSeasonLanguageOrder"     -Label "Season"
Initialize-LanguageSettings -SettingName "PreferredTCLanguageOrder"         -Label "TC"
Initialize-LanguageSettings -SettingName "PreferredBackgroundLanguageOrder" -Label "Background"
Initialize-LanguageSettings -SettingName "PreferredSquareArtLanguageOrder"  -Label "SquareArt"
Initialize-LanguageSettings -SettingName "PreferredThumbLanguageOrder"      -Label "Thumb"
Initialize-LanguageSettings -SettingName "LogoLanguageOrder"                -Label "Logo"

# Library-specific language override support
$global:LibraryLanguageOverrides = $config.ApiPart.LibraryLanguageOverrides
if (-not $global:LibraryLanguageOverrides) { $global:LibraryLanguageOverrides = @{} }

$global:DefaultPreferredLanguageOrder = $global:PreferredLanguageOrder
$global:DefaultPreferredSeasonLanguageOrder = $global:PreferredSeasonLanguageOrder
$global:DefaultPreferredTCLanguageOrder = $global:PreferredTCLanguageOrder
$global:DefaultPreferredBackgroundLanguageOrder = $global:PreferredBackgroundLanguageOrder
$global:DefaultPreferredSquareArtLanguageOrder = $global:PreferredSquareArtLanguageOrder
$global:DefaultPreferredThumbLanguageOrder = $global:PreferredThumbLanguageOrder
$global:DefaultLogoLanguageOrder = $global:LogoLanguageOrder

# default to TMDB if favprovider missing
if (!$global:FavProvider) {
    Write-Entry -Message "FavProvider not set in config, setting it to 'TMDB' for you" -Path $global:configLogging -Color Yellow -log Warning
    $global:FavProvider = 'TMDB'
}

# Define the language direction hash table
$global:languageDirections = @{
    "af" = "LTR"; "am" = "LTR"; "ar" = "RTL"; "az" = "LTR"; "be" = "LTR";
    "bg" = "LTR"; "bn" = "LTR"; "bs" = "LTR"; "ca" = "LTR"; "cs" = "LTR";
    "cy" = "LTR"; "da" = "LTR"; "de" = "LTR"; "dv" = "RTL"; "el" = "LTR";
    "en" = "LTR"; "eo" = "LTR"; "es" = "LTR"; "et" = "LTR"; "eu" = "LTR";
    "fa" = "RTL"; "fi" = "LTR"; "fo" = "LTR"; "fr" = "LTR"; "ga" = "LTR";
    "gd" = "LTR"; "gl" = "LTR"; "gu" = "LTR"; "he" = "RTL"; "hi" = "LTR";
    "hr" = "LTR"; "hu" = "LTR"; "hy" = "LTR"; "id" = "LTR"; "is" = "LTR";
    "it" = "LTR"; "ja" = "LTR"; "ka" = "LTR"; "kk" = "LTR"; "km" = "LTR";
    "kn" = "LTR"; "ko" = "LTR"; "ku" = "LTR"; "ky" = "LTR"; "lo" = "LTR";
    "lt" = "LTR"; "lv" = "LTR"; "mg" = "LTR"; "mk" = "LTR"; "ml" = "LTR";
    "mn" = "LTR"; "mr" = "LTR"; "ms" = "LTR"; "mt" = "LTR"; "my" = "LTR";
    "nb" = "LTR"; "ne" = "LTR"; "nl" = "LTR"; "nn" = "LTR"; "no" = "LTR";
    "om" = "LTR"; "or" = "LTR"; "pa" = "LTR"; "pl" = "LTR"; "ps" = "RTL";
    "pt" = "LTR"; "ro" = "LTR"; "ru" = "LTR"; "sd" = "RTL"; "si" = "LTR";
    "sk" = "LTR"; "sl" = "LTR"; "sq" = "LTR"; "sr" = "LTR"; "sv" = "LTR";
    "sw" = "LTR"; "ta" = "LTR"; "te" = "LTR"; "th" = "LTR"; "tk" = "LTR";
    "tr" = "LTR"; "ug" = "RTL"; "uk" = "LTR"; "ur" = "RTL"; "uz" = "LTR";
    "vi" = "LTR"; "yo" = "LTR"; "zh" = "LTR"
}

# Plex Part
$PlexUrl = $config.PlexPart.PlexUrl
$UsePlex = "$($config.PlexPart.UsePlex)".ToLower()
if ($UsePlex -eq 'true') {
    $LibstoExclude = $config.PlexPart.LibstoExclude
    $global:UploadExistingAssets = "$($config.PlexPart.UploadExistingAssets)".ToLower()
}

# Jellyfin Part
$JellyfinUrl = $config.JellyfinPart.JellyfinUrl
$UseJellyfin = "$($config.JellyfinPart.UseJellyfin)".ToLower()
if ($UseJellyfin -eq 'true') {
    $LibstoExclude = $config.JellyfinPart.LibstoExclude
    $OtherMediaServerUrl = $JellyfinUrl
    $UseOtherMediaServer = $UseJellyfin
    $OtherMediaServerApiKey = $JellyfinAPIKey
    $global:UploadExistingAssets = "$($config.JellyfinPart.UploadExistingAssets)".ToLower()
    $global:ReplaceThumbwithBackdrop = "$($config.JellyfinPart.ReplaceThumbwithBackdrop)".tolower()
    $global:ReplaceThumbwithBackdropExclusively = if ($config.JellyfinPart.ReplaceThumbwithBackdropExclusively) { "$($config.JellyfinPart.ReplaceThumbwithBackdropExclusively)".tolower() } else { 'false' }
}

# Emby Part
$EmbyUrl = $config.EmbyPart.EmbyUrl
$UseEmby = "$($config.EmbyPart.UseEmby)".ToLower()
if ($UseEmby -eq 'true') {

    # Check and normalize Emby URL
    # Only modify if IP or localhost and missing /emby
    if ($EmbyUrl -match '^http[s]?://(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(:\d+)?(?!/emby)(/?$)') {
        # Append /emby if it's not already there
        $EmbyUrl = $EmbyUrl.TrimEnd('/') + '/emby'
        Write-Entry -Message "Your Emby URL is missing '/emby' at the end. It has been auto-corrected, but please update your config.json to avoid this message." -Path "$global:configLogging" -Color Yellow -log Warning
    }

    $LibstoExclude = $config.EmbyPart.LibstoExclude
    $OtherMediaServerUrl = $EmbyUrl
    $UseOtherMediaServer = $UseEmby
    $OtherMediaServerApiKey = $EmbyAPIKey
    $global:UploadExistingAssets = "$($config.EmbyPart.UploadExistingAssets)".ToLower()
    $global:ReplaceThumbwithBackdrop = "$($config.EmbyPart.ReplaceThumbwithBackdrop)".tolower()
    $global:ReplaceThumbwithBackdropExclusively = if ($config.EmbyPart.ReplaceThumbwithBackdropExclusively) { "$($config.EmbyPart.ReplaceThumbwithBackdropExclusively)".tolower() } else { 'false' }
}

$UseSilo = "$($config.SiloPart.UseSilo)".ToLower()
if ($UseSilo -eq 'true') {
    $OtherMediaServerUrl = $config.SiloPart.SiloUrl
    $OtherMediaServerApiKey = $config.ApiPart.SiloAPIKey
    $UseOtherMediaServer = 'true'
    $LibstoExclude = $config.SiloPart.LibstoExclude
    $global:SiloProfileId = $config.SiloPart.SiloProfileId
    $global:UploadExistingAssets = "$($config.SiloPart.UploadExistingAssets)".ToLower()
    $global:ReplaceThumbwithBackdrop = 'false'
    $global:ReplaceThumbwithBackdropExclusively = 'false'
}

$global:OtherMediaServerHeaders = @{}
if ($OtherMediaServerApiKey) {
    $global:OtherMediaServerHeaders["Authorization"] = if ($UseSilo -eq 'true') { "Bearer $OtherMediaServerApiKey" } else { "MediaBrowser Token=`"$OtherMediaServerApiKey`"" }
}

# Count how many media servers are enabled
$enabledServers = 0
if ($UseEmby -eq 'true') { $enabledServers++ }
if ($UseJellyfin -eq 'true') { $enabledServers++ }
if ($UsePlex -eq 'true') { $enabledServers++ }
if ($UseSilo -eq 'true') { $enabledServers++ }

# If more than one media server is enabled, exit with an error
if ($enabledServers -gt 1) {
    Write-Entry -Message "You have enabled more than one media server - Please use only one." -Path $global:configLogging -Color Red -log Error
    Write-Entry -Subtext "Exiting Posterizarr now..." -Path $global:configLogging -Color Red -log Error
    # Clear Running File
    HandleScriptExit -Message "Multiple media servers enabled"
}

# Prerequisites Part
$AutoUpdateIM = "$($config.PrerequisitePart.AutoUpdateIM)".ToLower()
$show_skipped = "$($config.PrerequisitePart.show_skipped)".ToLower()
$FileTestOnTrigger = "$($config.PrerequisitePart.FileTestOnTrigger)".ToLower()
$FollowSymlink = "$($config.PrerequisitePart.FollowSymlink)".ToLower()
$ForceRunningDeletion = "$($config.PrerequisitePart.ForceRunningDeletion)".ToLower()
$AssetPath = RemoveTrailingSlash $config.PrerequisitePart.AssetPath
$BackupPath = RemoveTrailingSlash $config.PrerequisitePart.BackupPath
$ManualAssetPath = RemoveTrailingSlash $config.PrerequisitePart.ManualAssetPath
$Upload2Plex = "$($config.PrerequisitePart.PlexUpload)".ToLower()

# Check if Dynamic Overlays is enabled
$global:DynamicOverlaysEnabled = Get-DynamicOverlaysEnabled
$DynamicOverlaysEnabled = $global:DynamicOverlaysEnabled
$global:DynamicOverlaysDryRun = $false

if ($global:DynamicOverlaysEnabled) {
    $Upload2Plex = 'false'
    $global:UploadExistingAssets = 'false'
    $dynOverlaySettings = Get-DynamicOverlaysSettings
    $global:DynamicOverlaysDryRun = [bool]($dynOverlaySettings -and $dynOverlaySettings.change_detection_dry_run -eq $true)
    if ($global:DynamicOverlaysDryRun) {
        Write-Entry -Subtext "Dynamic Overlays enabled in DRY RUN mode: Direct media server uploads are suppressed (Upload2Plex=false, UploadExistingAssets=false) AND the overlay service will NOT push artwork to Plex/Emby/Jellyfin/Silo until Dry Run is disabled." -Path $global:configLogging -Color Yellow -log Warning
    }
    else {
        Write-Entry -Subtext "Dynamic Overlays enabled: Suppressing direct media server uploads (Upload2Plex=false, UploadExistingAssets=false). Finalized overlaid artwork will be pushed to Plex/Emby/Jellyfin/Silo by overlay service." -Path $global:configLogging -Color DarkMagenta -log Info
    }
}
$SkipAddText = "$($config.PrerequisitePart.SkipAddText)".ToLower()
$SkipLocalPosterTextAdd = "$($config.PrerequisitePart.SkipLocalPosterTextAdd)".ToLower()
$SkipLocalBackgroundTextAdd = "$($config.PrerequisitePart.SkipLocalBackgroundTextAdd)".ToLower()
$SkipLocalSeasonTextAdd = "$($config.PrerequisitePart.SkipLocalSeasonTextAdd)".ToLower()
$SkipLocalTCTextAdd = "$($config.PrerequisitePart.SkipLocalTCTextAdd)".ToLower()
$SkipLocalSquareArtTextAdd = if ($config.PrerequisitePart.SkipLocalSquareArtTextAdd) { "$($config.PrerequisitePart.SkipLocalSquareArtTextAdd)".ToLower() } else { 'false' }
$SkipAddTextAndOverlay = "$($config.PrerequisitePart.SkipAddTextAndOverlay)".ToLower()
$SkipAddTextAndBorder = "$($config.PrerequisitePart.SkipAddTextAndBorder)".ToLower()
$DisableHashValidation = "$($config.PrerequisitePart.DisableHashValidation)".ToLower()
$global:DisableOnlineAssetFetch = "$($config.PrerequisitePart.DisableOnlineAssetFetch)".ToLower()
$global:DisableOnlineTitleCardFetch = "$($config.PrerequisitePart.DisableOnlineTitleCardFetch)".ToLower()
$global:DisableOnlinePosterFetch = "$($config.PrerequisitePart.DisableOnlinePosterFetch)".ToLower()
$global:DisableOnlineBackgroundFetch = "$($config.PrerequisitePart.DisableOnlineBackgroundFetch)".ToLower()
$global:DisableOnlineSeasonFetch = "$($config.PrerequisitePart.DisableOnlineSeasonFetch)".ToLower()
$global:DisableOnlineSquareArtFetch = if ($config.PrerequisitePart.DisableOnlineSquareArtFetch) { "$($config.PrerequisitePart.DisableOnlineSquareArtFetch)".ToLower() } else { 'false' }
$global:AutoCreateSeasonTemplate = if ($config.PrerequisitePart.AutoCreateSeasonTemplate) { "$($config.PrerequisitePart.AutoCreateSeasonTemplate)".ToLower() } elseif ($config.SeasonPosterOverlayPart.AutoCreateSeasonTemplate) { "$($config.SeasonPosterOverlayPart.AutoCreateSeasonTemplate)".ToLower() } else { "false" }
$global:AutoUpdateExistingSeasonPosters = if ($config.PrerequisitePart.AutoUpdateExistingSeasonPosters) { "$($config.PrerequisitePart.AutoUpdateExistingSeasonPosters)".ToLower() } elseif ($config.SeasonPosterOverlayPart.AutoUpdateExistingSeasonPosters) { "$($config.SeasonPosterOverlayPart.AutoUpdateExistingSeasonPosters)".ToLower() } else { "false" }
$UseLogo = "$($config.PrerequisitePart.UseLogo)".ToLower()
$ConvertLogoColor = "$($config.PrerequisitePart.ConvertLogoColor)".ToLower()
$LogoFlatColor = "$($config.PrerequisitePart.LogoFlatColor)".ToLower()
$PreserveMultiColorLogos = "$($config.PrerequisitePart.PreserveMultiColorLogos)".ToLower()
$UseOriginalTitle = "$($config.PrerequisitePart.UseOriginalTitle)".ToLower()
$UseBGLogo = "$($config.PrerequisitePart.UseBGLogo)".ToLower()
$global:UseSquareLogo = if ($config.PrerequisitePart.UseSquareLogo) { "$($config.PrerequisitePart.UseSquareLogo)".ToLower() } else { 'false' }
$TextFallback = "$($config.PrerequisitePart.LogoTextFallback)".ToLower()
$global:UseClearlogo = "$($config.PrerequisitePart.UseClearlogo)".ToLower()
$global:UseClearart = "$($config.PrerequisitePart.UseClearart)".ToLower()
# Logo mode needs a logo type. With neither Clearlogo nor Clearart set, no logo is searched and no
# title text is added either, so every poster/background would end up without a title.
if (($UseLogo -eq 'true' -or $UseBGLogo -eq 'true' -or $global:UseSquareLogo -eq 'true') -and $global:UseClearlogo -ne 'true' -and $global:UseClearart -ne 'true') {
    Write-Entry -Subtext "UseLogo/UseBGLogo/UseSquareLogo is enabled but neither UseClearlogo nor UseClearart is set - using Clearlogo." -Path $global:configLogging -Color Yellow -log Warning
    $global:UseClearlogo = 'true'
}
$TextlessPosterBypass = "$($config.PrerequisitePart.TextlessPosterBypass)".ToLower()
$global:LogoExifCheck = [bool]$(if ($LogoExifCheck -or ($MainPSBoundParameters -and $MainPSBoundParameters.ContainsKey('LogoExifCheck') -and $MainPSBoundParameters['LogoExifCheck'])) { $true } elseif ($config.PrerequisitePart.LogoExifCheck -and "$($config.PrerequisitePart.LogoExifCheck)".ToLower() -eq 'true') { $true } else { $false })

# Check if its a Network Share
if ($AssetPath.StartsWith("\")) {
    # add \ if it only Starts with one
    if (!$AssetPath.StartsWith("\\")) {
        $AssetPath = "\" + $AssetPath
    }
}

# Check if its a Network Share
if ($ManualAssetPath.StartsWith("\")) {
    # add \ if it only Starts with one
    if (!$ManualAssetPath.StartsWith("\\")) {
        $ManualAssetPath = "\" + $ManualAssetPath
    }
}
$ManualPath = $ManualAssetPath

# Check if its a Network Share
if ($BackupPath.StartsWith("\")) {
    # add \ if it only Starts with one
    if (!$BackupPath.StartsWith("\\")) {
        $BackupPath = "\" + $BackupPath
    }
}

# Construct cross-platform paths
if ($global:OSType -ne "Win32NT") {
    $joinsymbol = "/"
}
Else {
    $joinsymbol = "\"
}
$font = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.font -join $($joinsymbol))
$collectionfont = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.collectionfont -join $($joinsymbol))
$RTLFont = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.RTLFont -join $($joinsymbol))
$backgroundfont = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.backgroundfont -join $($joinsymbol))
$titlecardfont = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.titlecardfont -join $($joinsymbol))
$squareartFontName = if ($config.PrerequisitePart.squareartfont) { $config.PrerequisitePart.squareartfont } else { $config.PrerequisitePart.font }
$squareartfont = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $squareartFontName -join $($joinsymbol))
$DefaultPosteroverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.overlayfile -join $($joinsymbol))
if (-not $config.PrerequisitePart.showoverlayfile) {
    $DefaultShowPosteroverlay = $DefaultPosteroverlay
}
Else {
    $DefaultShowPosteroverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.showoverlayfile -join $($joinsymbol))
}
$Seasonoverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.seasonoverlayfile -join $($joinsymbol))
$collectionoverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.collectionoverlayfile -join $($joinsymbol))
$DefaultBackgroundoverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.backgroundoverlayfile -join $($joinsymbol))
if (-not $config.PrerequisitePart.showbackgroundoverlayfile) {
    $DefaultShowBackgroundoverlay = $DefaultBackgroundoverlay
}
Else {
    $DefaultShowBackgroundoverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.showbackgroundoverlayfile -join $($joinsymbol))
}
$Defaulttitlecardoverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.titlecardoverlayfile -join $($joinsymbol))
$DefaultSquareArtoverlay = if ($config.PrerequisitePart.squareartoverlayfile) { Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.squareartoverlayfile -join $($joinsymbol)) } else { $null }
if (-not $config.PrerequisitePart.showsquareartoverlayfile) {
    $DefaultShowSquareArtoverlay = $DefaultSquareArtoverlay
}
Else {
    $DefaultShowSquareArtoverlay = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.showsquareartoverlayfile -join $($joinsymbol))
}
$testimage = Join-Path -Path $global:ScriptRoot -ChildPath ('test', 'testimage.png' -join $($joinsymbol))
$backgroundtestimage = Join-Path -Path $global:ScriptRoot -ChildPath ('test', 'backgroundtestimage.png' -join $($joinsymbol))
$LibraryFolders = "$($config.PrerequisitePart.LibraryFolders)".ToLower()
$global:SeasonPosters = "$($config.PrerequisitePart.SeasonPosters)".ToLower()
$global:Posters = "$($config.PrerequisitePart.Posters)".ToLower()
$global:BackgroundPosters = "$($config.PrerequisitePart.BackgroundPosters)".ToLower()
$global:TitleCards = "$($config.PrerequisitePart.TitleCards)".ToLower()
$global:SquareArt = if ($config.PrerequisitePart.SquareArt) { "$($config.PrerequisitePart.SquareArt)".ToLower() } else { 'false' }
$global:SquareArtFileName = if ($config.PrerequisitePart.SquareArtFileName) { [string]$config.PrerequisitePart.SquareArtFileName } else { 'squareArt.jpg' }
$global:SquareArtSourceMode = if ($config.PrerequisitePart.SquareArtSourceMode) { [string]$config.PrerequisitePart.SquareArtSourceMode } else { 'NativeFirst' }
$global:SquareArtCount = 0
$global:LogoAssets = if ($config.PrerequisitePart.LogoAssets) { "$($config.PrerequisitePart.LogoAssets)".ToLower() } else { 'false' }
$global:ThumbAssets = if ($config.PrerequisitePart.ThumbAssets) { "$($config.PrerequisitePart.ThumbAssets)".ToLower() } else { 'false' }
$SkipTBA = "$($config.PrerequisitePart.SkipTBA)".ToLower()
$SkipJapTitle = "$($config.PrerequisitePart.SkipJapTitle)".ToLower()
$AssetCleanup = "$($config.PrerequisitePart.AssetCleanup)".ToLower()
$NewLineOnSpecificSymbols = "$($config.PrerequisitePart.NewLineOnSpecificSymbols)".ToLower()
$SymbolsToKeepOnNewLine = $config.PrerequisitePart.SymbolsToKeepOnNewLine
$NewLineSymbols = $config.PrerequisitePart.NewLineSymbols
$NewLineOnSpecificWords = "$($config.PrerequisitePart.NewLineOnSpecificWords)".ToLower()
$NewLineWords = $config.PrerequisitePart.NewLineWords

# Resolution Part
$UsePosterResolutionOverlays = "$($config.PrerequisitePart.UsePosterResolutionOverlays)".ToLower()
$UseBackgroundResolutionOverlays = "$($config.PrerequisitePart.UseBackgroundResolutionOverlays)".ToLower()
$UseTCResolutionOverlays = "$($config.PrerequisitePart.UseTCResolutionOverlays)".ToLower()
$UseSquareArtResolutionOverlays = if ($config.PrerequisitePart.UseSquareArtResolutionOverlays) { "$($config.PrerequisitePart.UseSquareArtResolutionOverlays)".ToLower() } else { 'false' }

$4kposter = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.poster4k -join $($joinsymbol))
$1080pPoster = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.Poster1080p -join $($joinsymbol))
$4kBackground = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.Background4k -join $($joinsymbol))
$1080pBackground = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.Background1080p -join $($joinsymbol))
$4kTC = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.TC4k -join $($joinsymbol))
$1080pTC = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.TC1080p -join $($joinsymbol))
$4kSquareArt = if ($config.PrerequisitePart.SquareArt4k) { Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.SquareArt4k -join $($joinsymbol)) } else { $null }
$1080pSquareArt = if ($config.PrerequisitePart.SquareArt1080p) { Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.SquareArt1080p -join $($joinsymbol)) } else { $null }

# Optional 4k
$4KDoVi = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoVi' -join $($joinsymbol))
$4KHDR10 = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KHDR10' -join $($joinsymbol))
$4KDoViHDR10 = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViHDR10' -join $($joinsymbol))

$4KDoViBackground = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViBackground' -join $($joinsymbol))
$4KHDR10Background = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KHDR10Background' -join $($joinsymbol))
$4KDoViHDR10Background = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViHDR10Background' -join $($joinsymbol))

$4KDoViTC = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViTC' -join $($joinsymbol))
$4KHDR10TC = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KHDR10TC' -join $($joinsymbol))
$4KDoViHDR10TC = Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViHDR10TC' -join $($joinsymbol))

$4KDoViSquareArt = if ($config.PrerequisitePart.'4KDoViSquareArt') { Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViSquareArt' -join $($joinsymbol)) } else { $null }
$4KHDR10SquareArt = if ($config.PrerequisitePart.'4KHDR10SquareArt') { Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KHDR10SquareArt' -join $($joinsymbol)) } else { $null }
$4KDoViHDR10SquareArt = if ($config.PrerequisitePart.'4KDoViHDR10SquareArt') { Join-Path -Path $global:ScriptRoot -ChildPath ('temp', $config.PrerequisitePart.'4KDoViHDR10SquareArt' -join $($joinsymbol)) } else { $null }

# Poster Overlay Part
$global:ImageProcessing = "$($config.OverlayPart.ImageProcessing)".ToLower()
$global:outputQuality = $config.OverlayPart.outputQuality

# Poster Overlay Part
$fontAllCaps = "$($config.PosterOverlayPart.fontAllCaps)".ToLower()
$AddBorder = "$($config.PosterOverlayPart.AddBorder)".ToLower()
$AddText = "$($config.PosterOverlayPart.AddText)".ToLower()
$AddTextStroke = "$($config.PosterOverlayPart.AddTextStroke)".ToLower()
$strokecolor = $config.PosterOverlayPart.strokecolor
$strokewidth = $config.PosterOverlayPart.strokewidth
$AddOverlay = "$($config.PosterOverlayPart.AddOverlay)".ToLower()
$fontcolor = $config.PosterOverlayPart.fontcolor
$bordercolor = $config.PosterOverlayPart.bordercolor
$minPointSize = $config.PosterOverlayPart.minPointSize
$maxPointSize = $config.PosterOverlayPart.maxPointSize
$borderwidth = $config.PosterOverlayPart.borderwidth
$MaxWidth = $config.PosterOverlayPart.MaxWidth
$MaxHeight = $config.PosterOverlayPart.MaxHeight
$text_offset = $config.PosterOverlayPart.text_offset
$lineSpacing = $config.PosterOverlayPart.lineSpacing
$textgravity = "$($config.PosterOverlayPart.TextGravity)".ToLower()
$borderwidthsecond = $borderwidth + 'x' + $borderwidth
$boxsize = $MaxWidth + 'x' + $MaxHeight

# Season Poster Overlay Part
$ShowFallback = "$($config.SeasonPosterOverlayPart.ShowFallback)".ToLower()
$SeasonfontAllCaps = "$($config.SeasonPosterOverlayPart.fontAllCaps)".ToLower()
$AddSeasonBorder = "$($config.SeasonPosterOverlayPart.AddBorder)".ToLower()
$AddSeasonText = "$($config.SeasonPosterOverlayPart.AddText)".ToLower()
$AddSeasonTextStroke = "$($config.SeasonPosterOverlayPart.AddTextStroke)".ToLower()
$Seasonstrokecolor = $config.SeasonPosterOverlayPart.strokecolor
$Seasonstrokewidth = $config.SeasonPosterOverlayPart.strokewidth
$AddSeasonOverlay = "$($config.SeasonPosterOverlayPart.AddOverlay)".ToLower()
$Seasonfontcolor = $config.SeasonPosterOverlayPart.fontcolor
$Seasonbordercolor = $config.SeasonPosterOverlayPart.bordercolor
$SeasonminPointSize = $config.SeasonPosterOverlayPart.minPointSize
$SeasonmaxPointSize = $config.SeasonPosterOverlayPart.maxPointSize
$Seasonborderwidth = $config.SeasonPosterOverlayPart.borderwidth
$SeasonMaxWidth = $config.SeasonPosterOverlayPart.MaxWidth
$SeasonMaxHeight = $config.SeasonPosterOverlayPart.MaxHeight
$Seasontext_offset = $config.SeasonPosterOverlayPart.text_offset
$SeasonlineSpacing = $config.SeasonPosterOverlayPart.lineSpacing
$Seasontextgravity = "$($config.SeasonPosterOverlayPart.TextGravity)".ToLower()
$Seasonborderwidthsecond = $borderwidth + 'x' + $borderwidth
$Seasonboxsize = $SeasonMaxWidth + 'x' + $SeasonMaxHeight
$OverrideSeasonName = "$($config.SeasonPosterOverlayPart.OverrideSeasonName)".ToLower()
$SeasonOverrideText = "$($config.SeasonPosterOverlayPart.SeasonOverrideText)"
$SpecialSeasonOverrideText = "$($config.SeasonPosterOverlayPart.SpecialSeasonOverrideText)"

# Show Title on Season Poster Overlay Part
$ShowOnSeasonfontAllCaps = "$($config.ShowTitleOnSeasonPosterPart.fontAllCaps)".ToLower()
$AddShowTitletoSeason = "$($config.ShowTitleOnSeasonPosterPart.AddShowTitletoSeason)".ToLower()
$AddShowOnSeasonTextStroke = "$($config.ShowTitleOnSeasonPosterPart.AddTextStroke)".ToLower()
$ShowOnSeasonstrokecolor = $config.ShowTitleOnSeasonPosterPart.strokecolor
$ShowOnSeasonstrokewidth = $config.ShowTitleOnSeasonPosterPart.strokewidth
$ShowOnSeasonfontcolor = $config.ShowTitleOnSeasonPosterPart.fontcolor
$ShowOnSeasonminPointSize = $config.ShowTitleOnSeasonPosterPart.minPointSize
$ShowOnSeasonmaxPointSize = $config.ShowTitleOnSeasonPosterPart.maxPointSize
$ShowOnSeasonMaxWidth = $config.ShowTitleOnSeasonPosterPart.MaxWidth
$ShowOnSeasonMaxHeight = $config.ShowTitleOnSeasonPosterPart.MaxHeight
$ShowOnSeasontext_offset = $config.ShowTitleOnSeasonPosterPart.text_offset
$ShowOnSeasontextgravity = "$($config.ShowTitleOnSeasonPosterPart.TextGravity)".ToLower()
$ShowOnSeasonboxsize = $ShowOnSeasonMaxWidth + 'x' + $ShowOnSeasonMaxHeight
$ShowOnSeasonlineSpacing = $config.ShowTitleOnSeasonPosterPart.lineSpacing

# Collection Title on Collection Poster Overlay Part
$CollectionTitleAllCaps = "$($config.CollectionTitlePosterPart.fontAllCaps)".ToLower()
$AddCollectionTitle = "$($config.CollectionTitlePosterPart.AddCollectionTitle)".ToLower()
$CollectionTitle = "$($config.CollectionTitlePosterPart.CollectionTitle)"
$AddCollectionTitleTextStroke = "$($config.CollectionTitlePosterPart.AddTextStroke)".ToLower()
$CollectionTitlestrokecolor = $config.CollectionTitlePosterPart.strokecolor
$CollectionTitlestrokewidth = $config.CollectionTitlePosterPart.strokewidth
$CollectionTitlefontcolor = $config.CollectionTitlePosterPart.fontcolor
$CollectionTitleminPointSize = $config.CollectionTitlePosterPart.minPointSize
$CollectionTitlemaxPointSize = $config.CollectionTitlePosterPart.maxPointSize
$CollectionTitleMaxWidth = $config.CollectionTitlePosterPart.MaxWidth
$CollectionTitleMaxHeight = $config.CollectionTitlePosterPart.MaxHeight
$CollectionTitletext_offset = $config.CollectionTitlePosterPart.text_offset
$CollectionTitletextgravity = "$($config.CollectionTitlePosterPart.TextGravity)".ToLower()
$CollectionTitleboxsize = $CollectionTitleMaxWidth + 'x' + $CollectionTitleMaxHeight
$CollectionTitlelineSpacing = $config.CollectionTitlePosterPart.lineSpacing

# Collection Poster Overlay Part
$CollectionAllCaps = "$($config.CollectionPosterOverlayPart.fontAllCaps)".ToLower()
$AddCollectionBorder = "$($config.CollectionPosterOverlayPart.AddBorder)".ToLower()
$AddCollectionText = "$($config.CollectionPosterOverlayPart.AddText)".ToLower()
$AddCollectionTextStroke = "$($config.CollectionPosterOverlayPart.AddTextStroke)".ToLower()
$Collectionstrokecolor = $config.CollectionPosterOverlayPart.strokecolor
$Collectionstrokewidth = $config.CollectionPosterOverlayPart.strokewidth
$AddCollectionOverlay = "$($config.CollectionPosterOverlayPart.AddOverlay)".ToLower()
$Collectionfontcolor = $config.CollectionPosterOverlayPart.fontcolor
$Collectionbordercolor = $config.CollectionPosterOverlayPart.bordercolor
$CollectionminPointSize = $config.CollectionPosterOverlayPart.minPointSize
$CollectionmaxPointSize = $config.CollectionPosterOverlayPart.maxPointSize
$Collectionborderwidth = $config.CollectionPosterOverlayPart.borderwidth
$CollectionMaxWidth = $config.CollectionPosterOverlayPart.MaxWidth
$CollectionMaxHeight = $config.CollectionPosterOverlayPart.MaxHeight
$Collectiontext_offset = $config.CollectionPosterOverlayPart.text_offset
$CollectionlineSpacing = $config.CollectionPosterOverlayPart.lineSpacing
$Collectiontextgravity = "$($config.CollectionPosterOverlayPart.TextGravity)".ToLower()
$Collectionborderwidthsecond = $borderwidth + 'x' + $borderwidth
$Collectionboxsize = $CollectionMaxWidth + 'x' + $CollectionMaxHeight

# Background Overlay Part
$BackgroundfontAllCaps = "$($config.BackgroundOverlayPart.fontAllCaps)".ToLower()
$AddBackgroundOverlay = "$($config.BackgroundOverlayPart.AddOverlay)".ToLower()
$AddBackgroundBorder = "$($config.BackgroundOverlayPart.AddBorder)".ToLower()
$AddBackgroundText = "$($config.BackgroundOverlayPart.AddText)".ToLower()
$AddBackgroundTextStroke = "$($config.BackgroundOverlayPart.AddTextStroke)".ToLower()
$Backgroundstrokecolor = $config.BackgroundOverlayPart.strokecolor
$Backgroundstrokewidth = $config.BackgroundOverlayPart.strokewidth
$Backgroundfontcolor = $config.BackgroundOverlayPart.fontcolor
$Backgroundbordercolor = $config.BackgroundOverlayPart.bordercolor
$BackgroundminPointSize = $config.BackgroundOverlayPart.minPointSize
$BackgroundmaxPointSize = $config.BackgroundOverlayPart.maxPointSize
$Backgroundborderwidth = $config.BackgroundOverlayPart.borderwidth
$BackgroundMaxWidth = $config.BackgroundOverlayPart.MaxWidth
$BackgroundMaxHeight = $config.BackgroundOverlayPart.MaxHeight
$Backgroundtext_offset = $config.BackgroundOverlayPart.text_offset
$BackgroundlineSpacing = $config.BackgroundOverlayPart.lineSpacing
$Backgroundtextgravity = "$($config.BackgroundOverlayPart.TextGravity)".ToLower()
$Backgroundborderwidthsecond = $Backgroundborderwidth + 'x' + $Backgroundborderwidth
$Backgroundboxsize = $BackgroundMaxWidth + 'x' + $BackgroundMaxHeight

# Title Card Overlay Part
$AddTitleCardOverlay = "$($config.TitleCardOverlayPart.AddOverlay)".ToLower()
$UseBackgroundAsTitleCard = "$($config.TitleCardOverlayPart.UseBackgroundAsTitleCard)".ToLower()
$AddTitleCardBorder = "$($config.TitleCardOverlayPart.AddBorder)".ToLower()
$TitleCardborderwidth = $config.TitleCardOverlayPart.borderwidth
$TitleCardbordercolor = $config.TitleCardOverlayPart.bordercolor
$BackgroundFallback = "$($config.TitleCardOverlayPart.BackgroundFallback)".ToLower()
$SkipWords = $config.TitleCardOverlayPart.SkipWords
$EnableTitleCardSpoilerBlur = if ($null -ne $config.TitleCardOverlayPart.EnableSpoilerBlur -and "$($config.TitleCardOverlayPart.EnableSpoilerBlur)" -ne '') { "$($config.TitleCardOverlayPart.EnableSpoilerBlur)".ToLower() } else { 'false' }
$TitleCardSpoilerBlurTags = if ($null -ne $config.TitleCardOverlayPart.SpoilerBlurTags) { $config.TitleCardOverlayPart.SpoilerBlurTags } else { @('blur_titlecards', 'spoilable') }
$TitleCardSpoilerBlurStrength = if ($null -ne $config.TitleCardOverlayPart.SpoilerBlurStrength -and "$($config.TitleCardOverlayPart.SpoilerBlurStrength)" -ne '') { "$($config.TitleCardOverlayPart.SpoilerBlurStrength)" } else { '60' }
$TitleCardSpoilerBlurGrayscale = if ($null -ne $config.TitleCardOverlayPart.SpoilerBlurGrayscale -and "$($config.TitleCardOverlayPart.SpoilerBlurGrayscale)" -ne '') { "$($config.TitleCardOverlayPart.SpoilerBlurGrayscale)".ToLower() } else { 'false' }
$TitleCardSpoilerBlurHideTitleText = if ($null -ne $config.TitleCardOverlayPart.SpoilerBlurHideTitleText -and "$($config.TitleCardOverlayPart.SpoilerBlurHideTitleText)" -ne '') { "$($config.TitleCardOverlayPart.SpoilerBlurHideTitleText)".ToLower() } else { 'false' }
$SpoilerBlurFlagPath = Join-Path -Path $global:ScriptRoot -ChildPath 'state\spoiler_blur_used.flag'
$HasSpoilerBlurFlag = Test-Path -LiteralPath $SpoilerBlurFlagPath

# Title Card Title Text Part
$TitleCardEPTitlefontAllCaps = "$($config.TitleCardTitleTextPart.fontAllCaps)".ToLower()
$AddTitleCardEPTitleText = "$($config.TitleCardTitleTextPart.AddEPTitleText)".ToLower()
$AddTitleCardEPTitleTextStroke = "$($config.TitleCardTitleTextPart.AddTextStroke)".ToLower()
$TitleCardEPTitlestrokecolor = $config.TitleCardTitleTextPart.strokecolor
$TitleCardEPTitlestrokewidth = $config.TitleCardTitleTextPart.strokewidth
$TitleCardEPTitlefontcolor = $config.TitleCardTitleTextPart.fontcolor
$TitleCardEPTitleminPointSize = $config.TitleCardTitleTextPart.minPointSize
$TitleCardEPTitlemaxPointSize = $config.TitleCardTitleTextPart.maxPointSize
$TitleCardEPTitleMaxWidth = $config.TitleCardTitleTextPart.MaxWidth
$TitleCardEPTitleMaxHeight = $config.TitleCardTitleTextPart.MaxHeight
$TitleCardEPTitletext_offset = $config.TitleCardTitleTextPart.text_offset
$TitleCardEPTitlelineSpacing = $config.TitleCardTitleTextPart.lineSpacing
$TitleCardEPTitletextgravity = "$($config.TitleCardTitleTextPart.TextGravity)".ToLower()

# Title Card EP Text Part
$SeasonTCText = $config.TitleCardEPTextPart.SeasonTCText
$EpisodeTCText = $config.TitleCardEPTextPart.EpisodeTCText
$TitleCardEPfontAllCaps = "$($config.TitleCardEPTextPart.fontAllCaps)".ToLower()
$AddTitleCardEPText = "$($config.TitleCardEPTextPart.AddEPText)".ToLower()
$AddTitleCardTextStroke = "$($config.TitleCardEPTextPart.AddTextStroke)".ToLower()
$TitleCardstrokecolor = $config.TitleCardEPTextPart.strokecolor
$TitleCardstrokewidth = $config.TitleCardEPTextPart.strokewidth
$TitleCardEPfontcolor = $config.TitleCardEPTextPart.fontcolor
$TitleCardEPminPointSize = $config.TitleCardEPTextPart.minPointSize
$TitleCardEPmaxPointSize = $config.TitleCardEPTextPart.maxPointSize
$TitleCardEPMaxWidth = $config.TitleCardEPTextPart.MaxWidth
$TitleCardEPMaxHeight = $config.TitleCardEPTextPart.MaxHeight
$TitleCardEPtext_offset = $config.TitleCardEPTextPart.text_offset
$TitleCardEPlineSpacing = $config.TitleCardEPTextPart.lineSpacing
$TitleCardEPtextgravity = "$($config.TitleCardEPTextPart.TextGravity)".ToLower()

$TitleCardborderwidthsecond = $TitleCardborderwidth + 'x' + $TitleCardborderwidth
$TitleCardEPTitleboxsize = $TitleCardEPTitleMaxWidth + 'x' + $TitleCardEPTitleMaxHeight
$TitleCardEPboxsize = $TitleCardEPMaxWidth + 'x' + $TitleCardEPMaxHeight

$PosterSize = "2000x3000"
$BackgroundSize = "3840x2160"
$SquareArtSize = "2000x2000"
$fontImagemagick = $font.replace('\', '\\')
$CollectionfontImagemagick = $collectionfont.replace('\', '\\')
$RTLfontImagemagick = $RTLFont.replace('\', '\\')
$backgroundfontImagemagick = $backgroundfont.replace('\', '\\')
$TitleCardfontImagemagick = $TitleCardfont.replace('\', '\\')
$squareartfontImagemagick = $squareartfont.replace('\', '\\')

# Square Art Overlay Part (defensive defaults for existing configs without SquareArtOverlayPart)
$sqCfg = $config.SquareArtOverlayPart
$SquareArtfontAllCaps = if ($sqCfg -and $null -ne $sqCfg.fontAllCaps) { "$($sqCfg.fontAllCaps)".ToLower() } else { 'true' }
$AddSquareArtOverlay = if ($sqCfg -and $null -ne $sqCfg.AddOverlay) { "$($sqCfg.AddOverlay)".ToLower() } else { 'true' }
$AddSquareArtBorder = if ($sqCfg -and $null -ne $sqCfg.AddBorder) { "$($sqCfg.AddBorder)".ToLower() } else { 'true' }
$AddSquareArtText = if ($sqCfg -and $null -ne $sqCfg.AddText) { "$($sqCfg.AddText)".ToLower() } else { 'true' }
$AddSquareArtTextStroke = if ($sqCfg -and $null -ne $sqCfg.AddTextStroke) { "$($sqCfg.AddTextStroke)".ToLower() } else { 'false' }
$SquareArtstrokecolor = if ($sqCfg -and $sqCfg.strokecolor) { [string]$sqCfg.strokecolor } else { 'black' }
$SquareArtstrokewidth = if ($sqCfg -and $null -ne $sqCfg.strokewidth) { [string]$sqCfg.strokewidth } else { '6' }
$SquareArtfontcolor = if ($sqCfg -and $sqCfg.fontcolor) { [string]$sqCfg.fontcolor } else { 'white' }
$SquareArtbordercolor = if ($sqCfg -and $sqCfg.bordercolor) { [string]$sqCfg.bordercolor } else { 'black' }
$SquareArtminPointSize = if ($sqCfg -and $null -ne $sqCfg.minPointSize) { [string]$sqCfg.minPointSize } else { '70' }
$SquareArtmaxPointSize = if ($sqCfg -and $null -ne $sqCfg.maxPointSize) { [string]$sqCfg.maxPointSize } else { '220' }
$SquareArtborderwidth = if ($sqCfg -and $null -ne $sqCfg.borderwidth) { [string]$sqCfg.borderwidth } else { '30' }
$SquareArtMaxWidth = if ($sqCfg -and $null -ne $sqCfg.MaxWidth) { [string]$sqCfg.MaxWidth } else { '1800' }
$SquareArtMaxHeight = if ($sqCfg -and $null -ne $sqCfg.MaxHeight) { [string]$sqCfg.MaxHeight } else { '450' }
$SquareArttext_offset = if ($sqCfg -and $sqCfg.text_offset) { [string]$sqCfg.text_offset } else { '+180' }
$SquareArtlineSpacing = if ($sqCfg -and $null -ne $sqCfg.lineSpacing) { [string]$sqCfg.lineSpacing } else { '0' }
$SquareArttextgravity = if ($sqCfg -and $sqCfg.TextGravity) { "$($sqCfg.TextGravity)".ToLower() } else { 'south' }
$SquareArtborderwidthsecond = $SquareArtborderwidth + 'x' + $SquareArtborderwidth
$SquareArtboxsize = $SquareArtMaxWidth + 'x' + $SquareArtMaxHeight
if ($global:OSType -ne "Win32NT") {
    $global:OSarch = [System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture
    if ($global:OSType -eq "Docker" -or $global:OSarch -eq "Arm64") {
        $magick = 'magick'
        if ($AssetPath -match '^./') {
            Write-Entry -Message "You have set your asset path to '$AssetPath', please change it to '/assets'" -Path $global:configLogging -Color Red -log Error
            Write-Entry -Subtext "Exiting Posterizarr now..." -Path $global:configLogging -Color Red -log Error
            # Clear Running File
            HandleScriptExit -Message "Wrong asset path"
        }
        if ($BackupPath -match '^./') {
            Write-Entry -Message "You have set your backup path to '$BackupPath', please change it to '/backuppath'" -Path $global:configLogging -Color Red -log Error
            Write-Entry -Subtext "Exiting Posterizarr now..." -Path $global:configLogging -Color Red -log Error
            # Clear Running File
            HandleScriptExit -Message "Wrong backup path"
        }
        if ($ManualAssetPath -match '^./') {
            Write-Entry -Message "You have set your manualasset path to '$ManualAssetPath', please change it to '/manualassets'" -Path $global:configLogging -Color Red -log Error
            Write-Entry -Subtext "Exiting Posterizarr now..." -Path $global:configLogging -Color Red -log Error
            # Clear Running File
            HandleScriptExit -Message "Wrong manual asset path"
        }
    }
    Else {
        $magickinstalllocation = $global:ScriptRoot
        $magick = Join-Path $global:ScriptRoot 'magick'
    }
}
else {
    $raw = $config.PrerequisitePart.magickinstalllocation
    $raw = RemoveTrailingSlash $raw

    if ([string]::IsNullOrWhiteSpace($raw)) {
        $raw = '.\magick'
    }
    try {
        if ($raw.StartsWith('.')) {
            $fullPath = [System.IO.Path]::GetFullPath((Join-Path $global:ScriptRoot $raw))
        }
        else {
            $fullPath = [System.IO.Path]::GetFullPath($raw)
        }
    }
    catch {
        $fullPath = Join-Path $global:ScriptRoot 'magick'
    }
    if ($fullPath -match '(?i)\.exe$') {
        $dir = Split-Path $fullPath -Parent
        if (-not (Test-Path $dir)) {
            New-Item -ItemType Directory -Force -Path $dir | Out-Null
        }
        $magickinstalllocation = $dir
        $magick = $fullPath
    }
    else {
        if (-not (Test-Path $fullPath)) {
            New-Item -ItemType Directory -Force -Path $fullPath | Out-Null
        }
        $magickinstalllocation = (Get-Item -LiteralPath $fullPath -ErrorAction Stop).FullName
        $magick = Join-Path $magickinstalllocation 'magick.exe'
    }
}

