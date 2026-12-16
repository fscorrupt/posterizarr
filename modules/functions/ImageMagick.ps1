function Write-MagickLog {
    param (
        [Parameter(ValueFromPipeline=$true)]
        [string]$Message
    )
    Invoke-PosterizarrMutexLock -Name 'PosterizarrMagickLogMutex' -Action {
        try { $Message | Out-File $global:magickLog -Append -ErrorAction Stop } catch {}
    }
}

function Get-OverlayAndBorderSettings {
    param (
        [string]$AddBorder,
        [string]$AddOverlay,
        [string]$SkipAddTextAndOverlay,
        [string]$SkipAddTextAndBorder,
        $PosterWithText
    )

    $LocalAddBorder = $AddBorder
    $LocalAddOverlay = $AddOverlay

    if (($SkipAddTextAndOverlay -eq 'true') -and $PosterWithText) {
        $LocalAddOverlay = 'false'
    }
    if (($SkipAddTextAndBorder -eq 'true') -and $PosterWithText) {
        $LocalAddBorder = 'false'
    }
    if ($SkipAddTextAndOverlay -eq 'true' -and $SkipAddTextAndBorder -eq 'true' -and $PosterWithText) {
        $LocalAddBorder = 'false'
        $LocalAddOverlay = 'false'
    }

    return @{
        Border = $LocalAddBorder
        Overlay = $LocalAddOverlay
    }
}

function Get-SkipTextSetting {
    param (
        [string]$SkipAddText,
        [string]$SkipAddTextAndOverlay,
        $PosterWithText
    )

    if (($SkipAddText -eq 'true' -or $SkipAddTextAndOverlay -eq 'true') -and $PosterWithText) {
        return 'true'
    }
    return 'false'
}
function Test-IsPosterizarrAsset {
    param ([string]$Path)

    if (-not (Test-Path -LiteralPath $Path)) { return $false }

    try {
        $stream = [System.IO.File]::OpenRead($Path)
        try {
            $buffer = New-Object byte[] 65536
            $bytesRead = $stream.Read($buffer, 0, $buffer.Length)

            # Convert to string (Try UTF8 first, then check for typical ASCII)
            $content = [System.Text.Encoding]::UTF8.GetString($buffer, 0, $bytesRead)

            # Returns True if any keywords match
            return $content -match 'posterizarr|overlay|titlecard|created with posterizarr|created with ppm'
        }
        finally {
            $stream.Dispose()
        }
    }
    catch {
        return $false
    }
}
function New-TextSizeCacheKey {
    param([Parameter(Mandatory)][string]$Text, [Parameter(Mandatory)][hashtable]$Params)
    $list = [System.Collections.Generic.List[string]]::new()
    $list.Add("text=`"$Text`"")
    foreach ($k in ((($Params.Keys | ForEach-Object { $_.ToString().ToLowerInvariant() }) | Sort-Object))) {
        $v = $Params[$k]; if ($null -eq $v) { $v = '' }
        $list.Add(("{0}={1}" -f ($k.ToString().ToLowerInvariant()), ($v.ToString())))
    }
    $payload = [string]::Join('|', $list)
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $hash = ($sha.ComputeHash($bytes) | ForEach-Object { $_.ToString('x2') }) -join ''
    return $hash
}
function Set-TextSizeCacheEntry {
    param([Parameter(Mandatory)][string]$Key, [Parameter(Mandatory)]$Result, [string]$Path = $Global:TextSizeCachePath)

    # Ensure directory exists
    if (-not (Test-Path -LiteralPath $Path)) {
        try { '{}' | Set-Content -LiteralPath $Path -Encoding UTF8 } catch {}
    }

    Invoke-PosterizarrMutexLock -Name 'PosterizarrTextSizeCacheMutex' -TimeoutMilliseconds 5000 -Action {
        try {
            $raw = if (Test-Path -LiteralPath $Path) { Get-Content -LiteralPath $Path -Raw -Encoding UTF8 } else { '{}' }
            if (-not $raw) { $raw = '{}' }

            try {
                $db = $raw | ConvertFrom-Json -ErrorAction Stop
            }
            catch {
                # If JSON is corrupt, log it and reset cache so we don't crash next time
                Write-Entry -Message "TextSizeCache JSON is corrupt. Resetting cache." -Path $global:configLogging -Color Yellow -log Warning
                $db = @{}
            }

            if ($null -eq $db) { $db = @{ } }

            $db | Add-Member -NotePropertyName $Key -NotePropertyValue $Result -Force
            ($db | ConvertTo-Json -Depth 6) | Set-Content -LiteralPath $Path -Encoding UTF8
        }
        catch {
            Write-Entry -Message "Failed to write to TextSizeCache: $_" -Path $global:configLogging -Color Red -log Error
        }
    }
}
function Get-OptimalPointSize {
    param(
        [string]$text,
        [string]$fontImagemagick,
        [int]$box_width,
        [int]$box_height,
        [int]$min_pointsize,
        [int]$max_pointsize,
        [int]$lineSpacing, # parameter for line height
        $strokeWidth = 0
    )

    $parsedStrokeWidth = 0.0
    if ($null -ne $strokeWidth -and -not [string]::IsNullOrWhiteSpace([string]$strokeWidth)) {
        [void][double]::TryParse(
            ([string]$strokeWidth).Trim(),
            [System.Globalization.NumberStyles]::Float,
            [System.Globalization.CultureInfo]::InvariantCulture,
            [ref]$parsedStrokeWidth
        )
    }
    $strokeWidthInvariant = if ($parsedStrokeWidth -gt 0) {
        $parsedStrokeWidth.ToString([System.Globalization.CultureInfo]::InvariantCulture)
    } else {
        $null
    }

    try {
        if (-not $script:IMVersion) { $script:IMVersion = (& $magick -version | Select-Object -First 1) }

        $__tsc_Params = @{
            font = $fontImagemagick; w = $box_width; h = $box_height;
            min = $min_pointsize; max = $max_pointsize; line = $lineSpacing;
            imv = $script:IMVersion; algo = 'Get-OptimalPointSize-v1'
        }
        if ($strokeWidthInvariant) {
            $__tsc_Params['sw'] = $strokeWidthInvariant
        }

        $__tsc_Key = New-TextSizeCacheKey -Text $text -Params $__tsc_Params
        $__tsc_Path = if ($Global:TextSizeCachePath) { $Global:TextSizeCachePath } else { Join-Path $global:ScriptRoot 'Cache\text_size_cache.json' }

        # Wrapped in try/catch to ensure corruption doesn't stop flow
        try {
            $__tsc_Hit = Get-TextSizeFromCache -Key $__tsc_Key -Path $__tsc_Path
        }
        catch {
            $__tsc_Hit = $null
        }

        if ($__tsc_Hit) {
            if ($__tsc_Hit.PSObject.Properties.Name -contains 'isTruncated') { $global:IsTruncated = [bool]$__tsc_Hit.isTruncated } else { $global:IsTruncated = $null }
            $script:CurrentTextSizeSource = 'cache'
            if ($global:tsHitsBag) { $global:tsHitsBag.Add(1) }   # [stats] count cache hits
            return [int]$__tsc_Hit.pointSize
        }
    }
    catch {
        # If cache logic fails entirely, ignore and proceed to calculate
        Write-Entry -Message "Cache lookup failed, proceeding with calculation. Error: $_" -Path $global:configLogging -Color Yellow -log Debug
    }

    $global:IsTruncated = $null

    $magickArgs = @(
        '-size', "${box_width}x${box_height}",
        '-font', $fontImagemagick,
        '-gravity', 'center',
        '-fill', 'black',
        '-interline-spacing', "$lineSpacing"
    )
    if ($strokeWidthInvariant) {
        $magickArgs += @('-strokewidth', $strokeWidthInvariant)
    }
    $magickArgs += @(
        "caption:$text",
        '-format', '%[caption:pointsize]',
        'info:'
    )

    try { (ConvertTo-Json -InputObject $magickArgs -Compress) | Out-File $magickLog -Append -ErrorAction Stop } catch {}
    $tsc_sw = [Diagnostics.Stopwatch]::StartNew()

    $current_pointsize = [int](& $magick @magickArgs | Out-String).Trim()

    # Apply point size limits
    if ($current_pointsize -gt $max_pointsize) {
        $current_pointsize = $max_pointsize
    }
    elseif ($current_pointsize -lt $min_pointsize) {
        Write-Entry -Subtext "Text truncated! optimalFontSize: $current_pointsize below min_pointsize: $min_pointsize" -Path $global:configLogging -Color Yellow -log Warning
        $global:IsTruncated = $true
        $current_pointsize = $min_pointsize
    }

    # [stats] stop timer and record miss metrics
    $tsc_sw.Stop()
    if ($global:tsMissMsBag -ne $null) {
        $global:tsMissMsBag.Add($tsc_sw.ElapsedMilliseconds)
    }

    # Wrapped in try/catch to ensure saving errors don't crash script
    try {
        $__tsc_Save = [PSCustomObject]@{ pointSize = [int]$current_pointsize; isTruncated = [bool]$global:IsTruncated }
        Set-TextSizeCacheEntry -Key $__tsc_Key -Result $__tsc_Save -Path $__tsc_Path
    }
    catch {
        Write-Entry -Message "Failed to save to text size cache: $_" -Path $global:configLogging -Color Yellow -log Debug
    }

    $script:CurrentTextSizeSource = 'calculated'
    return $current_pointsize
}
function CheckImageMagick {
    param (
        [string]$magick,
        [string]$magickinstalllocation
    )

    if (!(Test-Path $magick)) {
        if ($global:OSType -ne "Win32NT") {
            if ($global:OSType -ne "Docker") {
                Write-Entry -Message "ImageMagick missing, downloading the portable version for you..." -Path $global:configLogging -Color Yellow -log Warning
                $magickUrl = "https://imagemagick.org/archive/binaries/magick"
                Invoke-WebRequest -Uri $magickUrl -OutFile "$global:ScriptRoot/magick"
                chmod +x "$global:ScriptRoot/magick"
                Write-Entry -Subtext "Made the portable Magick executable..." -Path $global:configLogging -Color Green -log Info
            }
        }
        else {

            $result = Invoke-WebRequest "https://imagemagick.org/archive/binaries/?C=M;O=D"
            $LatestRelease = [regex]::Matches($result.Content, 'href="(ImageMagick-7[^"]+-portable-Q16-HDRI-x64\.7z)"') | ForEach-Object { $_.Groups[1].Value } | Select-Object -First 1

            Write-Entry -Message "ImageMagick missing, please manually install/copy portable Imagemagick from here: https://imagemagick.org/archive/binaries/$LatestRelease" -Path $global:configLogging -Color Red -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
            $global:ExitRequested = $true; Exit
        }
    }
}
function CheckOverlayDimensions {
    param (
        [string]$Posteroverlay,
        [string]$ShowPosteroverlay,
        [string]$Seasonoverlay,
        [string]$Backgroundoverlay,
        [string]$ShowBackgroundoverlay,
        [string]$Collectionoverlay,
        [string]$Titlecardoverlay,
        [string]$Posteroverlay4k,
        [string]$Posteroverlay1080p,
        [string]$Backgroundoverlay4k,
        [string]$Backgroundoverlay1080p,
        [string]$TCoverlay4k,
        [string]$TCoverlay1080p,
        [string]$PosterSize,
        [string]$BackgroundSize,
        [string]$Posteroverlay4KDoVi,
        [string]$Posteroverlay4KHDR10,
        [string]$Posteroverlay4KDoViHDR10,
        [string]$Backgroundoverlay4KDoVi,
        [string]$Backgroundoverlay4KHDR10,
        [string]$Backgroundoverlay4KDoViHDR10,
        [string]$TCoverlay4KDoVi,
        [string]$TCoverlay4KHDR10,
        [string]$TCoverlay4KDoViHDR10,
        [string]$SquareArtSize = "2000x2000",
        [string]$SquareArtoverlay = $null,
        [string]$ShowSquareArtoverlay = $null,
        [string]$SquareArtoverlay4k = $null,
        [string]$SquareArtoverlay1080p = $null,
        [string]$SquareArtoverlay4KDoVi = $null,
        [string]$SquareArtoverlay4KHDR10 = $null,
        [string]$SquareArtoverlay4KDoViHDR10 = $null
    )
    # This function checks a single overlay's dimensions
    function Test-Dimension {
        param (
            [string]$OverlayPath,
            [string]$ExpectedSize,
            [string]$OverlayName
        )

        # If the path is $null or empty (i.e., optional overlay not configured),
        if ([string]::IsNullOrEmpty($OverlayPath)) {
            return
        }

        try {
            $actualDimensions = & $magick $OverlayPath -format "%wx%h" info:

            if ($actualDimensions -eq $ExpectedSize) {
                Write-Entry -Subtext "$OverlayName is correctly sized at: $ExpectedSize" -Path $global:configLogging -Color Cyan -log Info
            }
            else {
                Write-Entry -Subtext "$OverlayName is NOT correctly sized at: $ExpectedSize. Actual dimensions: $actualDimensions" -Path $global:configLogging -Color Yellow -log Warning
            }
        }
        catch {
            Write-Entry -Subtext "Failed to check dimensions for $OverlayName at path $OverlayPath. Error: $($_.Exception.Message)" -Path $global:configLogging -Color Red -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error
        }
    }

    # Standard Poster Types (expect PosterSize)
    Test-Dimension -OverlayPath $Posteroverlay -ExpectedSize $PosterSize -OverlayName "Poster overlay"
    Test-Dimension -OverlayPath $ShowPosteroverlay -ExpectedSize $PosterSize -OverlayName "Show Poster overlay"
    Test-Dimension -OverlayPath $Seasonoverlay -ExpectedSize $PosterSize -OverlayName "Season overlay"
    Test-Dimension -OverlayPath $Collectionoverlay -ExpectedSize $PosterSize -OverlayName "Collection overlay"
    Test-Dimension -OverlayPath $Posteroverlay4k -ExpectedSize $PosterSize -OverlayName "4K Poster overlay"
    Test-Dimension -OverlayPath $Posteroverlay1080p -ExpectedSize $PosterSize -OverlayName "1080p Poster overlay"

    # Standard Background/TC Types (expect BackgroundSize)
    Test-Dimension -OverlayPath $Backgroundoverlay -ExpectedSize $BackgroundSize -OverlayName "Background overlay"
    Test-Dimension -OverlayPath $ShowBackgroundoverlay -ExpectedSize $BackgroundSize -OverlayName "Show Background overlay"
    Test-Dimension -OverlayPath $Titlecardoverlay -ExpectedSize $BackgroundSize -OverlayName "TitleCard overlay"
    Test-Dimension -OverlayPath $Backgroundoverlay4k -ExpectedSize $BackgroundSize -OverlayName "4K Background overlay"
    Test-Dimension -OverlayPath $Backgroundoverlay1080p -ExpectedSize $BackgroundSize -OverlayName "1080p Background overlay"
    Test-Dimension -OverlayPath $TCoverlay4k -ExpectedSize $BackgroundSize -OverlayName "4K TitleCard overlay"
    Test-Dimension -OverlayPath $TCoverlay1080p -ExpectedSize $BackgroundSize -OverlayName "1080p TitleCard overlay"

    # 4K Poster Types (expect PosterSize)
    Test-Dimension -OverlayPath $Posteroverlay4KDoVi -ExpectedSize $PosterSize -OverlayName "4K DoVi Poster overlay"
    Test-Dimension -OverlayPath $Posteroverlay4KHDR10 -ExpectedSize $PosterSize -OverlayName "4K HDR10 Poster overlay"
    Test-Dimension -OverlayPath $Posteroverlay4KDoViHDR10 -ExpectedSize $PosterSize -OverlayName "4K DoVi/HDR10 Poster overlay"

    # 4K Background Types (expect BackgroundSize)
    Test-Dimension -OverlayPath $Backgroundoverlay4KDoVi -ExpectedSize $BackgroundSize -OverlayName "4K DoVi Background overlay"
    Test-Dimension -OverlayPath $Backgroundoverlay4KHDR10 -ExpectedSize $BackgroundSize -OverlayName "4K HDR10 Background overlay"
    Test-Dimension -OverlayPath $Backgroundoverlay4KDoViHDR10 -ExpectedSize $BackgroundSize -OverlayName "4K DoVi/HDR10 Background overlay"

    # 4K TC Types (expect BackgroundSize)
    Test-Dimension -OverlayPath $TCoverlay4KDoVi -ExpectedSize $BackgroundSize -OverlayName "4K DoVi TitleCard overlay"
    Test-Dimension -OverlayPath $TCoverlay4KHDR10 -ExpectedSize $BackgroundSize -OverlayName "4K HDR10 TitleCard overlay"
    Test-Dimension -OverlayPath $TCoverlay4KDoViHDR10 -ExpectedSize $BackgroundSize -OverlayName "4K DoVi/HDR10 TitleCard overlay"

    # Square Art Types (expect SquareArtSize)
    Test-Dimension -OverlayPath $SquareArtoverlay -ExpectedSize $SquareArtSize -OverlayName "SquareArt overlay"
    Test-Dimension -OverlayPath $ShowSquareArtoverlay -ExpectedSize $SquareArtSize -OverlayName "Show SquareArt overlay"
    Test-Dimension -OverlayPath $SquareArtoverlay4k -ExpectedSize $SquareArtSize -OverlayName "4K SquareArt overlay"
    Test-Dimension -OverlayPath $SquareArtoverlay1080p -ExpectedSize $SquareArtSize -OverlayName "1080p SquareArt overlay"
    Test-Dimension -OverlayPath $SquareArtoverlay4KDoVi -ExpectedSize $SquareArtSize -OverlayName "4K DoVi SquareArt overlay"
    Test-Dimension -OverlayPath $SquareArtoverlay4KHDR10 -ExpectedSize $SquareArtSize -OverlayName "4K HDR10 SquareArt overlay"
    Test-Dimension -OverlayPath $SquareArtoverlay4KDoViHDR10 -ExpectedSize $SquareArtSize -OverlayName "4K DoVi/HDR10 SquareArt overlay"
}
function InvokeMagickCommand {
    param (
        [string]$Command,
        [string]$Arguments
    )

    $global:ImageMagickError = $null
    if ([string]::IsNullOrWhiteSpace($Arguments)) {
        Write-Entry -Subtext "Skipping: No arguments provided for magick command." -Path $global:configLogging -Color Cyan -log Debug
        return
    }
    # IM saves all-gray JPEGs as 1-channel Gray; later composites onto them drop all color (logos, text, overlays)
    if ($Arguments -match '(?i)\.jpe?g"\s*$') {
        $Arguments = "-type TrueColor $Arguments"
    }
    function GetMagickErrorMessage {
        param (
            [string]$ErrorMessage
        )

        $global:ImageMagickError = $true
        $lines = $ErrorMessage -split "convert: |magick.exe: |magick: |@"

        if ($lines.Count -ge 2 -and -not [string]::IsNullOrWhiteSpace($lines[1])) {
            return $lines[1].Trim()
        }
        Else {
            # Fallback to returning the whole error
            return $ErrorMessage.Trim()
        }
    }

    try {
        $processInfo = New-Object System.Diagnostics.ProcessStartInfo
        $processInfo.FileName = $Command
        $processInfo.Arguments = $Arguments
        $processInfo.RedirectStandardOutput = $true
        $processInfo.RedirectStandardError = $true
        $processInfo.UseShellExecute = $false
        $processInfo.CreateNoWindow = $true

        $process = New-Object System.Diagnostics.Process
        $process.StartInfo = $processInfo

        try {
            $process.Start() | Out-Null

            # Read stdout and stderr concurrently to prevent pipe-buffer deadlock.
            # If stdout is not drained while waiting on stderr (or vice-versa), the
            # magick process blocks filling the pipe → WaitForExit never returns.
            $stdoutTask = $process.StandardOutput.ReadToEndAsync()
            $errorOutput = $process.StandardError.ReadToEnd()

            # Wait for the process to exit
            $process.WaitForExit()

            # Drain stdout (discard; only stderr carries actionable messages)
            $null = $stdoutTask.GetAwaiter().GetResult()

            # ImageMagick exits 0 for warnings (e.g. XMP "ParseError missing >") and still writes the image.
            if ($process.ExitCode -eq 0 -and -not [string]::IsNullOrWhiteSpace($errorOutput)) {
                Write-Entry -Subtext "ImageMagick reported a warning (image was still written):" -Path $global:configLogging -Color Yellow -log Warning
                Write-Entry -Subtext ($errorOutput -split "convert: |magick.exe: |magick: |@" | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -First 1).Trim() -Path $global:configLogging -Color Yellow -log Warning
                Write-Entry -Subtext "$errorOutput" -Path $global:configLogging -Color Cyan -log Debug
            }
            elseif ($process.ExitCode -ne 0) {
                if ([string]::IsNullOrWhiteSpace($errorOutput)) { $errorOutput = "magick exited with code $($process.ExitCode)" }
                Write-Entry -Subtext "An error occurred while executing the magick command:" -Path $global:configLogging -Color Red -log Error
                Write-Entry -Subtext (GetMagickErrorMessage $errorOutput) -Path $global:configLogging -Color Red -log Error
                Write-Entry -Subtext "$errorOutput" -Path $global:configLogging -Color Cyan -log Debug
                $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

            }
        }
        catch {
            Write-Entry -Subtext "Failed to start the process or read the error output:" -Path $global:configLogging -Color Red -log Error
            Write-Entry -Subtext $_.Exception.Message -Path $global:configLogging -Color Red -log Error
            $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

        }
        finally {
            if ($process) {
                $process.Dispose()
            }
        }
    }
    catch {
        Write-Entry -Subtext "An unexpected error occurred while setting up the process:" -Path $global:configLogging -Color Red -log Error
        Write-Entry -Subtext $_.Exception.Message -Path $global:configLogging -Color Red -log Error
        $global:errorCount = Increment-GlobalStat 'errorCount'; Write-Entry -Subtext "[ERROR-HERE] See above. ^^^ errorCount: $errorCount" -Path $global:configLogging -Color Red -log Error

    }
}
function Write-TextSizeCacheSummary {
    param([string]$Label = "Text-size cache")
    $tsHits = if ($global:tsHitsBag) { $global:tsHitsBag.Count } else { 0 }
    $tsMiss = if ($global:tsMissMsBag) { $global:tsMissMsBag.Count } else { 0 }
    $tsRuns = $tsMiss
    $tsMs = 0
    if ($global:tsMissMsBag) { foreach ($ms in $global:tsMissMsBag) { $tsMs += $ms } }

    $total = $tsHits + $tsMiss
    $rate = if ($total) { [math]::Round(100 * $tsHits / $total, 2) } else { 0 }
    $avg = if ($tsRuns) { [math]::Round($tsMs / $tsRuns, 2) } else { 150 } # default to 150ms per magick call if cache hits 100%
    $saved = [TimeSpan]::FromMilliseconds([double]($tsHits * $avg))
    Write-Entry -Subtext ("{0}: {1} Hits, {2} Misses ({3}% Hit Rate) | ImageMagick Calls: {4} (Total {5} ms) | Estimated Time Saved: {6}h {7}m {8}s" -f `
            $Label, $tsHits, $tsMiss, $rate, $tsRuns, $tsMs, $saved.Hours, $saved.Minutes, $saved.Seconds) `
        -Path $global:configLogging -Color Green -log Info
}

function Get-LogoColorEffect {
    param (
        [string]$ImagePath
    )

    if ($ConvertLogoColor -ne "true" -or [string]::IsNullOrWhiteSpace($LogoFlatColor)) {
        return ""
    }

    if ($PreserveMultiColorLogos -eq "true") {
        $_chkLogo = if ($ImagePath -and (Test-Path -LiteralPath $ImagePath)) { $ImagePath } else { $null }
        $_chromaStd = if ($_chkLogo) { (& $magick $_chkLogo -trim +repage -background black -alpha remove -colorspace HCL -channel Green -separate -format "%[fx:standard_deviation]" info: 2>$null) } else { "0" }

        if ([double]$_chromaStd -ge 0.25) {
            Write-Entry -Subtext "Logo multi-color (chroma:$([math]::Round([double]$_chromaStd,3))), keeping original" -Path $global:configLogging -Color Yellow -log Info
            return ""
        }
        Write-Entry -Subtext "Converting logo to $LogoFlatColor (chroma:$([math]::Round([double]$_chromaStd,3)))..." -Path $global:configLogging -Color Cyan -log Info
        return "-fill `"$LogoFlatColor`" -colorize 100"
    }

    Write-Entry -Subtext "Converting logo to $LogoFlatColor..." -Path $global:configLogging -Color Cyan -log Info
    return "-fill `"$LogoFlatColor`" -colorize 100"
}

function Test-TitleCardSpoilerBlur {
    <#
    .SYNOPSIS
        Returns $true when spoiler blur is enabled and any show label/tag matches the configured list.
    #>
    param (
        [string]$EnableSpoilerBlur,
        $ItemLabels,
        $SpoilerBlurTags
    )

    if ("$EnableSpoilerBlur".ToLower() -ne 'true') {
        return $false
    }
    if ([string]::IsNullOrWhiteSpace([string]$ItemLabels) -or $null -eq $SpoilerBlurTags) {
        return $false
    }

    $rawTags = if ($SpoilerBlurTags -is [string]) {
        $SpoilerBlurTags -split ','
    }
    else {
        @($SpoilerBlurTags)
    }

    $normalizedTags = [System.Collections.Generic.List[string]]::new()
    foreach ($t in $rawTags) {
        if ($null -eq $t) { continue }
        $trimmed = ([string]$t).Trim()
        if (-not [string]::IsNullOrWhiteSpace($trimmed)) {
            $normalizedTags.Add($trimmed)
        }
    }
    if ($normalizedTags.Count -eq 0) {
        return $false
    }

    foreach ($rawLabel in ([string]$ItemLabels -split ',')) {
        $label = $rawLabel.Trim()
        if ([string]::IsNullOrWhiteSpace($label)) { continue }
        foreach ($tag in $normalizedTags) {
            if ([string]::Equals($label, $tag, [System.StringComparison]::OrdinalIgnoreCase)) {
                return $true
            }
        }
    }

    return $false
}

function Resolve-TitleCardSpoilerBlurParams {
    <#
    .SYNOPSIS
        Parses and clamps ImageMagick blur radius and sigma using invariant culture.
    #>
    param (
        [string]$BlurStrength = '60'
    )

    $inv = [System.Globalization.CultureInfo]::InvariantCulture
    $numStyle = [System.Globalization.NumberStyles]::Float
    $trimmed = if ($null -eq $BlurStrength) { '' } else { $BlurStrength.Trim() }

    [double]$radius = 0
    [double]$sigma = 60

    if ($trimmed -match '^\d+(?:\.\d+)?$') {
        [double]$parsedSigma = 60
        if ([double]::TryParse($trimmed, $numStyle, $inv, [ref]$parsedSigma)) {
            $sigma = [Math]::Max(1.0, [Math]::Min(200.0, $parsedSigma))
        }
        $radius = 0
    }
    elseif ($trimmed -match '^(\d+(?:\.\d+)?)x(\d+(?:\.\d+)?)$') {
        [double]$parsedRadius = 0
        [double]$parsedSigma = 60
        if ([double]::TryParse($matches[1], $numStyle, $inv, [ref]$parsedRadius)) {
            $radius = [Math]::Max(0.0, $parsedRadius)
        }
        if ([double]::TryParse($matches[2], $numStyle, $inv, [ref]$parsedSigma)) {
            $sigma = [Math]::Max(1.0, [Math]::Min(200.0, $parsedSigma))
        }
    }

    return @{
        Radius = $radius
        Sigma = $sigma
        RadiusStr = $radius.ToString('0.##', $inv)
        SigmaStr = $sigma.ToString('0.##', $inv)
        Invariant = $inv
    }
}

function Get-TitleCardSpoilerBlurArgs {
    <#
    .SYNOPSIS
        Builds TCM-compatible ImageMagick blur (and optional grayscale) arguments for Title Cards.
    #>
    param (
        [string]$BlurStrength = '60',
        [string]$Grayscale = 'false',
        [string]$TargetSize = '3840x2160'
    )

    $p = Resolve-TitleCardSpoilerBlurParams -BlurStrength $BlurStrength

    if ($p.Radius -eq 0 -and $p.Sigma -gt 15) {
        $scaledSigma = [Math]::Round($p.Sigma / 4.0, 2)
        $scaledSigmaStr = $scaledSigma.ToString('0.##', $p.Invariant)
        $blurPart = "-resize 25% -blur 0x$scaledSigmaStr -resize `"$TargetSize!`""
    }
    else {
        $blurPart = "-blur $($p.RadiusStr)x$($p.SigmaStr)"
    }

    if ("$Grayscale".ToLower() -eq 'true') {
        $blurPart = "$blurPart -colorspace Gray -colorspace sRGB"
    }

    return $blurPart.Trim()
}

function Get-TitleCardSpoilerBlurSignature {
    <#
    .SYNOPSIS
        Returns a normalized spoiler-blur signature for embedding into TitleCard JPEG comments.
    #>
    param (
        [bool]$ApplySpoilerBlur,
        [string]$BlurStrength = '60',
        [string]$Grayscale = 'false',
        [string]$HideTitleText = 'false'
    )

    if (-not $ApplySpoilerBlur) {
        return ''
    }

    $p = Resolve-TitleCardSpoilerBlurParams -BlurStrength $BlurStrength
    $g = if ("$Grayscale".ToLower() -eq 'true') { '1' } else { '0' }
    $h = if ("$HideTitleText".ToLower() -eq 'true') { '1' } else { '0' }
    return "r=$($p.RadiusStr),s=$($p.SigmaStr),g=$g,h=$h"
}

function Resolve-ExistingTitleCardAssetPath {
    <#
    .SYNOPSIS
        Finds the existing TitleCard asset path on disk across supported extensions.
    #>
    param (
        [string]$BasePathWithoutExt,
        [string]$DefaultPath
    )

    if (-not [string]::IsNullOrWhiteSpace($DefaultPath) -and (Test-Path -LiteralPath $DefaultPath)) {
        return $DefaultPath
    }
    if ([string]::IsNullOrWhiteSpace($BasePathWithoutExt)) {
        return $null
    }

    foreach ($ext in @('.jpg', '.jpeg', '.png', '.bmp')) {
        $candidate = "$BasePathWithoutExt$ext"
        if (Test-Path -LiteralPath $candidate) {
            return $candidate
        }
    }

    return $null
}

function Get-TitleCardSpoilerBlurState {
    <#
    .SYNOPSIS
        Reads the Posterizarr comment and spoiler_blur signature from an existing TitleCard file header.
    #>
    param (
        [string]$Path
    )

    $emptyState = @{
        Exists = $false
        IsPosterizarr = $false
        HasSpoilerBlur = $false
        Signature = ''
    }
    if ([string]::IsNullOrWhiteSpace($Path) -or -not (Test-Path -LiteralPath $Path)) {
        return $emptyState
    }

    try {
        $stream = [System.IO.File]::OpenRead($Path)
        try {
            $buffer = New-Object byte[] 65536
            $bytesRead = $stream.Read($buffer, 0, $buffer.Length)
            $content = [System.Text.Encoding]::UTF8.GetString($buffer, 0, $bytesRead)
        }
        finally {
            $stream.Dispose()
        }

        $isPosterizarr = [bool]($content -match 'posterizarr|overlay|titlecard|created with posterizarr|created with ppm')
        $hasBlur = $false
        $sig = ''
        if ($content -match 'spoiler_blur:(r=[0-9.]+,s=[0-9.]+,g=[01],h=[01])') {
            $hasBlur = $true
            $sig = $matches[1]
        }

        return @{
            Exists = $true
            IsPosterizarr = $isPosterizarr
            HasSpoilerBlur = $hasBlur
            Signature = $sig
        }
    }
    catch {
        return $emptyState
    }
}

function Test-TitleCardNeedsSpoilerBlurRebuild {
    <#
    .SYNOPSIS
        Determines whether an existing TitleCard on disk must be rebuilt due to spoiler-blur state changes.
    #>
    param (
        [string]$ExistingPath,
        [string]$DesiredSignature,
        [bool]$ShouldInspect = $true
    )

    if (-not $ShouldInspect -or [string]::IsNullOrWhiteSpace($ExistingPath)) {
        return $false
    }

    $state = Get-TitleCardSpoilerBlurState -Path $ExistingPath
    if (-not $state.Exists) {
        return $false
    }

    if ([string]::Equals($state.Signature, $DesiredSignature, [System.StringComparison]::OrdinalIgnoreCase)) {
        return $false
    }

    if ([string]::IsNullOrWhiteSpace($DesiredSignature)) {
        # Tag removed or blur disabled -> rebuild only if the existing asset was previously spoiler-blurred
        return [bool]$state.HasSpoilerBlur
    }

    # Tag added or blur settings changed -> rebuild only Posterizarr-managed assets (never overwrite foreign files)
    return [bool]($state.HasSpoilerBlur -or $state.IsPosterizarr)
}
