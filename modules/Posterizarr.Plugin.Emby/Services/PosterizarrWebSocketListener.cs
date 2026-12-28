using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.Plugins;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Logging;
using MediaBrowser.Model.Querying;
using System.Text.Json.Serialization;
using Posterizarr.Plugin.Configuration;
using Posterizarr.Plugin.Tasks;

namespace Posterizarr.Plugin.Services
{
    /// <summary>
    /// Strongly typed payload received from Posterizarr WebSocket event stream.
    /// Supports both snake_case and camelCase property names.
    /// </summary>
    public class AssetEventPayload
    {
        [JsonPropertyName("event")]
        public string? Event { get; set; }

        [JsonPropertyName("library_name")]
        public string? LibraryName { get; set; }

        [JsonPropertyName("folder_name")]
        public string? FolderName { get; set; }

        [JsonPropertyName("asset_type")]
        public string? AssetType { get; set; }

        [JsonPropertyName("season_number")]
        public object? SeasonNumber { get; set; }

        [JsonPropertyName("episode_number")]
        public object? EpisodeNumber { get; set; }

        [JsonPropertyName("title")]
        public string? Title { get; set; }

        [JsonPropertyName("relative_path")]
        public string? RelativePath { get; set; }

        [JsonPropertyName("timestamp")]
        public string? Timestamp { get; set; }

        // Fallback setters for camelCase / PascalCase
        [JsonPropertyName("libraryName")]
        public string? LibraryNameCamel { set { if (string.IsNullOrEmpty(LibraryName)) LibraryName = value; } }

        [JsonPropertyName("folderName")]
        public string? FolderNameCamel { set { if (string.IsNullOrEmpty(FolderName)) FolderName = value; } }

        [JsonPropertyName("assetType")]
        public string? AssetTypeCamel { set { if (string.IsNullOrEmpty(AssetType)) AssetType = value; } }

        [JsonPropertyName("seasonNumber")]
        public object? SeasonNumberCamel { set { if (SeasonNumber == null) SeasonNumber = value; } }

        [JsonPropertyName("episodeNumber")]
        public object? EpisodeNumberCamel { set { if (EpisodeNumber == null) EpisodeNumber = value; } }

        [JsonPropertyName("relativePath")]
        public string? RelativePathCamel { set { if (string.IsNullOrEmpty(RelativePath)) RelativePath = value; } }

        public int? GetSeasonNumber()
        {
            if (SeasonNumber == null) return null;
            if (int.TryParse(SeasonNumber.ToString(), out int s)) return s;
            return null;
        }

        public int? GetEpisodeNumber()
        {
            if (EpisodeNumber == null) return null;
            if (int.TryParse(EpisodeNumber.ToString(), out int e)) return e;
            return null;
        }
    }

    /// <summary>
    /// Background entry point service that connects to Posterizarr's real-time WebSocket API.
    /// Automatically applies asset changes to Emby items without waiting for scheduled tasks.
    /// </summary>
    public class PosterizarrWebSocketListener : IServerEntryPoint
    {
        private readonly ILibraryManager _libraryManager;
        private readonly ILogger _logger;

        private CancellationTokenSource? _cts;
        private Task? _listenerTask;
        private bool _disposed;

        // Security: Maximum allowable WebSocket message size (64 KB) to avoid memory exhaustion (CWE-400)
        private const int MaxMessageSize = 65536;

        public PosterizarrWebSocketListener(ILibraryManager libraryManager, ILogManager logManager)
        {
            _libraryManager = libraryManager;
            _logger = logManager.GetLogger(GetType().Name);
        }

        public void Run()
        {
            _cts = new CancellationTokenSource();
            _listenerTask = Task.Run(() => ConnectionLoopAsync(_cts.Token), CancellationToken.None);
        }

        private void LogDebug(string message, params object[] args)
        {
            if (Plugin.Instance?.Configuration?.EnableDebugMode == true)
            {
                _logger.Info("[Posterizarr WS DEBUG] " + string.Format(message, args));
            }
        }

        private bool _hasLoggedMissingEndpoint = false;
        private bool _hasLoggedConnectionRefused = false;
        private bool _hasLoggedMissingApiKey = false;

        private async Task ConnectionLoopAsync(CancellationToken ct)
        {
            int retryDelaySeconds = 5;

            while (!ct.IsCancellationRequested)
            {
                var config = Plugin.Instance?.Configuration;
                if (config == null || !config.EnableRealtimeSync || string.IsNullOrWhiteSpace(config.PosterizarrApiUrl) || string.IsNullOrWhiteSpace(config.PosterizarrApiKey))
                {
                    if (config != null && config.EnableRealtimeSync && !string.IsNullOrWhiteSpace(config.PosterizarrApiUrl) && string.IsNullOrWhiteSpace(config.PosterizarrApiKey))
                    {
                        if (!_hasLoggedMissingApiKey)
                        {
                            _logger.Warn("[Posterizarr WS] Real-time synchronization is enabled, but Posterizarr API Key is missing. An API key is required. Please set your API key in the plugin configuration.");
                            _hasLoggedMissingApiKey = true;
                        }
                    }
                    else
                    {
                        _hasLoggedMissingApiKey = false;
                    }

                    // Feature is disabled or configuration incomplete; idle sleep and re-check periodically
                    _hasLoggedMissingEndpoint = false;
                    _hasLoggedConnectionRefused = false;
                    retryDelaySeconds = 5;
                    try
                    {
                        await Task.Delay(TimeSpan.FromSeconds(60), ct).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        break;
                    }
                    continue;
                }

                _hasLoggedMissingApiKey = false;

                Uri? wsUri = BuildWebSocketUri(config.PosterizarrApiUrl);
                if (wsUri == null)
                {
                    _logger.Warn("[Posterizarr WS] Invalid PosterizarrApiUrl: '{0}'. Retrying in 60s.", config.PosterizarrApiUrl);
                    try
                    {
                        await Task.Delay(TimeSpan.FromSeconds(60), ct).ConfigureAwait(false);
                    }
                    catch (OperationCanceledException)
                    {
                        break;
                    }
                    continue;
                }

                using var client = new ClientWebSocket();

                // SECURITY: Transmit API Key strictly via HTTP Header (never in URL or query params)
                if (!string.IsNullOrWhiteSpace(config.PosterizarrApiKey))
                {
                    client.Options.SetRequestHeader("X-API-Key", config.PosterizarrApiKey.Trim());
                }

                try
                {
                    LogDebug("Connecting to Posterizarr WebSocket at {0}...", wsUri);
                    using var connectCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    connectCts.CancelAfter(TimeSpan.FromSeconds(10));

                    await client.ConnectAsync(wsUri, connectCts.Token).ConfigureAwait(false);
                    _logger.Info("[Posterizarr WS] Connected successfully to Posterizarr real-time event stream at {0}", wsUri);
                    retryDelaySeconds = 5; // Reset backoff on successful connect
                    _hasLoggedMissingEndpoint = false;
                    _hasLoggedConnectionRefused = false;

                    await ReceiveLoopAsync(client, config, ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    break;
                }
                catch (WebSocketException ex)
                {
                    string msg = ex.Message ?? string.Empty;
                    string innerMsg = ex.InnerException?.Message ?? string.Empty;

                    bool is404 = msg.IndexOf("404", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                innerMsg.IndexOf("404", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                (ex.InnerException is HttpRequestException httpEx && httpEx.StatusCode == System.Net.HttpStatusCode.NotFound);

                    bool isRefused = msg.IndexOf("refused", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    innerMsg.IndexOf("refused", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                    ex.InnerException is System.Net.Sockets.SocketException;

                    bool isUnauthorized = msg.IndexOf("401", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          msg.IndexOf("403", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          msg.IndexOf("1008", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          innerMsg.IndexOf("401", StringComparison.OrdinalIgnoreCase) >= 0 ||
                                          innerMsg.IndexOf("403", StringComparison.OrdinalIgnoreCase) >= 0;

                    if (is404)
                    {
                        if (!_hasLoggedMissingEndpoint)
                        {
                            _logger.Warn(
                                "[Posterizarr WS] Posterizarr server at '{0}' is running, but does not support real-time WebSocket events (HTTP 404). " +
                                "This occurs if Posterizarr has not yet been updated to a build with WebSocket support (dev build). " +
                                "Scheduled library scans will continue working normally. Will re-check WebSocket availability in 10 minutes.",
                                wsUri);
                            _hasLoggedMissingEndpoint = true;
                        }
                        else
                        {
                            LogDebug("Posterizarr WebSocket endpoint at '{0}' is still returning HTTP 404. Retrying in 10 minutes...", wsUri);
                        }
                        retryDelaySeconds = 600; // 10 minutes backoff: avoid spamming server logs while Posterizarr is on an older build
                    }
                    else if (isRefused)
                    {
                        if (!_hasLoggedConnectionRefused)
                        {
                            _logger.Warn(
                                "[Posterizarr WS] Unable to reach Posterizarr at '{0}' (Connection refused). Verify that Posterizarr is running and port 8000 is reachable. Reconnecting in {1}s...",
                                wsUri, retryDelaySeconds);
                            _hasLoggedConnectionRefused = true;
                        }
                        else
                        {
                            LogDebug("Posterizarr at '{0}' is still unreachable (Connection refused). Reconnecting in {1}s...", wsUri, retryDelaySeconds);
                        }
                        retryDelaySeconds = Math.Min(Math.Max(retryDelaySeconds * 2, 30), 300);
                    }
                    else if (isUnauthorized)
                    {
                        _logger.Warn(
                            "[Posterizarr WS] Connection to Posterizarr at '{0}' rejected: Authentication failed. Please verify your API key in plugin settings. Retrying in 60s...",
                            wsUri);
                        retryDelaySeconds = 60;
                    }
                    else
                    {
                        _logger.Warn("[Posterizarr WS] WebSocket connection error: {0}. Reconnecting in {1}s...", ex.Message, retryDelaySeconds);
                        retryDelaySeconds = Math.Min(retryDelaySeconds * 2, 60);
                    }
                }
                catch (Exception ex)
                {
                    _logger.ErrorException("[Posterizarr WS] Unexpected error in WebSocket listener. Reconnecting in {0}s...", ex, retryDelaySeconds);
                    retryDelaySeconds = Math.Min(retryDelaySeconds * 2, 60);
                }

                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(retryDelaySeconds), ct).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
        }

        private Uri? BuildWebSocketUri(string rawUrl)
        {
            try
            {
                var trimmed = rawUrl.Trim();
                bool hadExplicitScheme =
                    trimmed.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                    trimmed.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
                    trimmed.StartsWith("ws://", StringComparison.OrdinalIgnoreCase) ||
                    trimmed.StartsWith("wss://", StringComparison.OrdinalIgnoreCase);

                if (!hadExplicitScheme)
                {
                    trimmed = "http://" + trimmed;
                }

                var builder = new UriBuilder(trimmed);
                if (builder.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase))
                {
                    builder.Scheme = "wss";
                }
                else if (builder.Scheme.Equals("http", StringComparison.OrdinalIgnoreCase))
                {
                    builder.Scheme = "ws";
                }

                bool hasExplicitPort = System.Text.RegularExpressions.Regex.IsMatch(trimmed, @":\d+(?:/|$)");
                if (!hasExplicitPort)
                {
                    if (builder.Scheme.Equals("wss", StringComparison.OrdinalIgnoreCase))
                    {
                        builder.Port = -1;
                    }
                    else if (hadExplicitScheme && builder.Host.Contains('.') && !IPAddress.TryParse(builder.Host, out _))
                    {
                        builder.Port = -1;
                    }
                    else
                    {
                        builder.Port = 8000;
                    }
                }

                builder.Path = builder.Path.TrimEnd('/') + "/ws/events";
                builder.Query = string.Empty; // STRICT SECURITY: No credentials in query string
                return builder.Uri;
            }
            catch (Exception ex)
            {
                _logger.ErrorException("[Posterizarr WS] Error building WebSocket URI from '{0}'", ex, rawUrl);
                return null;
            }
        }

        private async Task ReceiveLoopAsync(ClientWebSocket client, PluginConfiguration config, CancellationToken ct)
        {
            byte[] buffer = new byte[8192];
            using var ms = new MemoryStream();

            while (client.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                ms.SetLength(0);
                WebSocketReceiveResult result;

                do
                {
                    result = await client.ReceiveAsync(new ArraySegment<byte>(buffer), ct).ConfigureAwait(false);

                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        _logger.Info("[Posterizarr WS] Server sent close: {0}", result.CloseStatusDescription);
                        await client.CloseAsync(WebSocketCloseStatus.NormalClosure, "Closing", ct).ConfigureAwait(false);
                        return;
                    }

                    if (ms.Length + result.Count > MaxMessageSize)
                    {
                        _logger.Warn("[Posterizarr WS Security] Received oversized message (> {0} bytes). Discarding frame.", MaxMessageSize);
                        return;
                    }

                    ms.Write(buffer, 0, result.Count);
                }
                while (!result.EndOfMessage);

                if (result.MessageType == WebSocketMessageType.Text)
                {
                    string json = Encoding.UTF8.GetString(ms.ToArray());
                    LogDebug("Received event payload: {0}", json);

                    try
                    {
                        var payload = JsonSerializer.Deserialize<AssetEventPayload>(json, new JsonSerializerOptions
                        {
                            PropertyNameCaseInsensitive = true
                        });

                        if (payload != null && string.Equals(payload.Event, "asset_updated", StringComparison.OrdinalIgnoreCase))
                        {
                            HandleAssetUpdatedEvent(payload, config);
                        }
                    }
                    catch (Exception ex)
                    {
                        _logger.Warn("[Posterizarr WS] Failed to parse event JSON: {0}. Error: {1}", json, ex.Message);
                    }
                }
            }
        }

        private static string ResolveLinks(string path, HashSet<string> resolvingLinks)
        {
            var fullPath = Path.GetFullPath(path);
            var pathRoot = Path.GetPathRoot(fullPath)!;
            var currentPath = pathRoot;
            var segments = fullPath.Substring(pathRoot.Length).Split(
                new[] { Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar },
                StringSplitOptions.RemoveEmptyEntries);

            foreach (var segment in segments)
            {
                var candidate = Path.Combine(currentPath, segment);
                FileSystemInfo info = Directory.Exists(candidate)
                    ? new DirectoryInfo(candidate)
                    : new FileInfo(candidate);
                var target = info.ResolveLinkTarget(false);
                if (target == null)
                {
                    currentPath = candidate;
                    continue;
                }

                var linkPath = Path.GetFullPath(candidate);
                if (!resolvingLinks.Add(linkPath))
                {
                    throw new IOException("A symbolic link cycle was detected.");
                }

                try
                {
                    var targetPath = target.FullName;
                    if (!Path.IsPathRooted(targetPath))
                    {
                        targetPath = Path.Combine(Path.GetDirectoryName(linkPath)!, targetPath);
                    }
                    currentPath = ResolveLinks(targetPath, resolvingLinks);
                }
                finally
                {
                    resolvingLinks.Remove(linkPath);
                }
            }

            return Path.GetFullPath(currentPath);
        }

        private static bool TryResolveSafeAssetPath(string assetFolder, string path, out string resolvedPath)
        {
            resolvedPath = string.Empty;
            try
            {
                var comparison = Path.DirectorySeparatorChar == '\\'
                    ? StringComparison.OrdinalIgnoreCase
                    : StringComparison.Ordinal;
                var linkComparer = Path.DirectorySeparatorChar == '\\'
                    ? StringComparer.OrdinalIgnoreCase
                    : StringComparer.Ordinal;
                var resolvedRoot = ResolveLinks(assetFolder, new HashSet<string>(linkComparer));
                var candidate = ResolveLinks(path, new HashSet<string>(linkComparer));
                var rootPrefix = Path.EndsInDirectorySeparator(resolvedRoot)
                    ? resolvedRoot
                    : resolvedRoot + Path.DirectorySeparatorChar;

                if (!candidate.StartsWith(rootPrefix, comparison) || !File.Exists(candidate))
                {
                    return false;
                }

                resolvedPath = candidate;
                return true;
            }
            catch (Exception ex) when (ex is ArgumentException or IOException or UnauthorizedAccessException or NotSupportedException)
            {
                return false;
            }
        }

        private void HandleAssetUpdatedEvent(AssetEventPayload payload, PluginConfiguration config)
        {
            _logger.Info("[Posterizarr WS] Received real-time update event: {0} for '{1}' (Folder: '{2}')",
                payload.AssetType ?? "poster", payload.Title ?? payload.FolderName, payload.FolderName);

            // =========================================================================
            // SECURITY: CWE-22 Path Traversal & Injection Defenses
            // =========================================================================
            if (string.IsNullOrWhiteSpace(config.AssetFolderPath))
            {
                _logger.Warn("[Posterizarr WS] Real-time event ignored: Root Asset Folder Path is not configured in Emby plugin settings.");
                return;
            }

            if (string.IsNullOrWhiteSpace(payload.RelativePath) || string.IsNullOrWhiteSpace(payload.FolderName))
            {
                LogDebug("Skipping event with missing relative path or folder name.");
                return;
            }

            // 1. Reject path traversal sequences and invalid characters
            string rawRelative = payload.RelativePath.Trim();
            if (rawRelative.Contains("..") ||
                Path.IsPathRooted(rawRelative) ||
                rawRelative.IndexOfAny(Path.GetInvalidPathChars()) >= 0)
            {
                _logger.Warn("[Posterizarr Security] Blocked path traversal attempt in relative path: '{0}'", rawRelative);
                return;
            }

            // Normalize away redundant leading assets/ or manualassets/ prefix
            string relativeForTarget = rawRelative;
            if (relativeForTarget.StartsWith("assets/", StringComparison.OrdinalIgnoreCase) ||
                relativeForTarget.StartsWith("assets\\", StringComparison.OrdinalIgnoreCase))
            {
                relativeForTarget = relativeForTarget.Substring(7);
            }
            else if (relativeForTarget.StartsWith("manualassets/", StringComparison.OrdinalIgnoreCase) ||
                     relativeForTarget.StartsWith("manualassets\\", StringComparison.OrdinalIgnoreCase))
            {
                relativeForTarget = relativeForTarget.Substring(13);
            }

            // 2. Canonicalize path and ensure it strictly resides within AssetFolderPath root
            string normalizedRoot = Path.GetFullPath(config.AssetFolderPath);
            string rootPrefix = Path.EndsInDirectorySeparator(normalizedRoot)
                ? normalizedRoot
                : normalizedRoot + Path.DirectorySeparatorChar;
            var pathComparison = Path.DirectorySeparatorChar == '\\'
                ? StringComparison.OrdinalIgnoreCase
                : StringComparison.Ordinal;

            string fullTargetFile = Path.GetFullPath(Path.Combine(config.AssetFolderPath, relativeForTarget.Replace('/', Path.DirectorySeparatorChar)));

            if (!fullTargetFile.StartsWith(rootPrefix, pathComparison))
            {
                _logger.Warn("[Posterizarr Security] Path traversal blocked! Target '{0}' escapes asset root '{1}'", fullTargetFile, normalizedRoot);
                return;
            }

            // 3. Verify file exists on disk (retry up to 5 times / 2s in case of minor flush delay)
            int retries = 0;
            while (!File.Exists(fullTargetFile) && retries < 5)
            {
                Thread.Sleep(400);
                retries++;
            }

            if (!File.Exists(fullTargetFile))
            {
                _logger.Warn("[Posterizarr WS] Asset file does not exist on disk at '{0}'. Verify that Emby's Root Asset Folder Path ('{1}') is correctly mounted to Posterizarr's asset directory.", fullTargetFile, config.AssetFolderPath);
                return;
            }

            if (!TryResolveSafeAssetPath(config.AssetFolderPath, fullTargetFile, out var resolvedTargetFile))
            {
                _logger.Warn("[Posterizarr Security] Rejected asset path outside the configured root: '{0}'", fullTargetFile);
                return;
            }
            fullTargetFile = resolvedTargetFile;

            _logger.Info("[Posterizarr WS] Processing real-time update for '{0}' (Type: {1}, Folder: '{2}')",
                payload.Title ?? payload.FolderName, payload.AssetType, payload.FolderName);

            // =========================================================================
            // Match affected item in Emby Library
            // =========================================================================
            try
            {
            bool isCollection = string.Equals(payload.AssetType, "collection", StringComparison.OrdinalIgnoreCase) ||
                (!string.IsNullOrEmpty(payload.RelativePath) &&
                 (payload.RelativePath.StartsWith("Collections/", StringComparison.OrdinalIgnoreCase) ||
                  payload.RelativePath.StartsWith("Collections\\", StringComparison.OrdinalIgnoreCase)));

            if (isCollection)
            {
                var boxSetQuery = new InternalItemsQuery
                {
                    IncludeItemTypes = new[] { typeof(BoxSet).Name },
                    Recursive = true,
                    IsVirtualItem = false
                };

                var boxSets = _libraryManager.GetItemList(boxSetQuery);
                var matchingBoxSets = boxSets.Where(b =>
                    string.Equals(b.Name, payload.Title, StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(b.Name, payload.FolderName, StringComparison.OrdinalIgnoreCase) ||
                    (!string.IsNullOrEmpty(b.Path) && string.Equals(Path.GetFileName(b.Path), payload.FolderName, StringComparison.OrdinalIgnoreCase)) ||
                    Providers.PosterizarrImageProvider.IsCollectionNameMatch(b.Name, payload.FolderName ?? "") ||
                    (!string.IsNullOrEmpty(payload.Title) && Providers.PosterizarrImageProvider.IsCollectionNameMatch(b.Name, payload.Title))
                ).ToList();

                if (matchingBoxSets.Count == 0)
                {
                    _logger.Info("[Posterizarr WS] No matching Collection (BoxSet) found in Emby for '{0}'.", payload.Title ?? payload.FolderName);
                    return;
                }

                var collAssetTypeLower = (payload.AssetType ?? "poster").ToLowerInvariant();
                ImageType collImageType = (collAssetTypeLower.Contains("background") || collAssetTypeLower.Contains("backdrop") || collAssetTypeLower.Contains("fanart"))
                    ? ImageType.Backdrop
                    : ImageType.Primary;

                foreach (var boxSet in matchingBoxSets)
                {
                    _logger.Info("[Posterizarr WS] Applying real-time collection update for '{0}' ({1}) from '{2}'",
                        boxSet.Name, collImageType, fullTargetFile);

                    boxSet.SetImage(new ItemImageInfo
                    {
                        Path = fullTargetFile,
                        Type = collImageType,
                        DateModified = File.GetLastWriteTimeUtc(fullTargetFile)
                    }, 0);

                    _libraryManager.UpdateItem(boxSet, boxSet.GetParent(), ItemUpdateType.ImageUpdate);

                    if (config.EnablePlexSync)
                    {
                        try
                        {
                            var dataFolder = Plugin.Instance?.DataFolderPath ?? Path.Combine(AppContext.BaseDirectory, "data");
                            var plexCache = new PlexSyncCacheManager(dataFolder, _logger);
                            plexCache.Load();
                            if (plexCache.Invalidate(boxSet.Id, collImageType))
                            {
                                plexCache.Save();
                                LogDebug("Invalidated Plex sync cache for '{0}' ({1}) to allow Plex/Kometa sync override.", boxSet.Name, collImageType);
                            }
                        }
                        catch (Exception ex)
                        {
                            _logger.Warn("[Posterizarr WS] Failed to invalidate Plex sync cache for BoxSet {0}: {1}", boxSet.Id, ex.Message);
                        }
                    }
                }

                return;
            }

            var query = new InternalItemsQuery
            {
                IncludeItemTypes = new[] { typeof(Movie).Name, typeof(Series).Name },
                Recursive = true,
                IsVirtualItem = false
            };

            var items = _libraryManager.GetItemList(query);
            var candidates = items.Where(i =>
                !string.IsNullOrEmpty(i.Path) &&
                (string.Equals(Path.GetFileName(i.Path), payload.FolderName, StringComparison.OrdinalIgnoreCase) ||
                 string.Equals(Path.GetFileName(Path.GetDirectoryName(i.Path)), payload.FolderName, StringComparison.OrdinalIgnoreCase)))
                .ToList();

            if (candidates.Count == 0)
            {
                _logger.Info("[Posterizarr WS] No matching Movie or Series found in Emby for folder '{0}'.", payload.FolderName);
                return;
            }

                // Disambiguate by LibraryName if provided in the event payload
                var targetCandidates = candidates;
                if (candidates.Count > 1 && !string.IsNullOrWhiteSpace(payload.LibraryName))
                {
                    var libraryFiltered = candidates.Where(i =>
                    {
                        var collectionFolders = _libraryManager.GetCollectionFolders(i);
                        return collectionFolders != null && collectionFolders.Any(cf =>
                            string.Equals(cf.Name, payload.LibraryName, StringComparison.OrdinalIgnoreCase));
                    }).ToList();

                    if (libraryFiltered.Count > 0)
                    {
                        targetCandidates = libraryFiltered;
                    }
                    else
                    {
                        _logger.Debug("[Posterizarr WS] No candidate matched LibraryName '{0}', using all {1} candidate(s)", payload.LibraryName, candidates.Count);
                    }
                }

                foreach (var candidate in targetCandidates)
                {
                    BaseItem targetItem = candidate;
                    var assetTypeLower = (payload.AssetType ?? "poster").ToLowerInvariant();
                    ImageType imageType = ImageType.Primary;

                    // Handle TV Show Seasons
                    if (assetTypeLower.Contains("season") && targetItem is Series series)
                    {
                        int seasonNum = payload.GetSeasonNumber() ?? 0;
                        var seasonQuery = new InternalItemsQuery
                        {
                            Parent = series,
                            IncludeItemTypes = new[] { typeof(Season).Name },
                            Recursive = false
                        };

                        var seasonItem = _libraryManager.GetItemList(seasonQuery)
                            .OfType<Season>()
                            .FirstOrDefault(s => (s.IndexNumber ?? 0) == seasonNum);

                        if (seasonItem != null)
                        {
                            targetItem = seasonItem;
                            imageType = ImageType.Primary;
                        }
                        else
                        {
                            _logger.Warn("[Posterizarr WS] Could not find Season {0} for series '{1}'", seasonNum, series.Name);
                            continue;
                        }
                    }
                    // Handle TV Show Episode Title Cards
                    else if ((assetTypeLower.Contains("titlecard") || assetTypeLower.Contains("episode")) && targetItem is Series showSeries)
                    {
                        int sNum = payload.GetSeasonNumber() ?? 1;
                        int eNum = payload.GetEpisodeNumber() ?? 1;

                        var epQuery = new InternalItemsQuery
                        {
                            Parent = showSeries,
                            IncludeItemTypes = new[] { typeof(Episode).Name },
                            Recursive = true
                        };

                        var epItem = _libraryManager.GetItemList(epQuery)
                            .OfType<Episode>()
                            .FirstOrDefault(e => (e.ParentIndexNumber ?? 0) == sNum && (e.IndexNumber ?? 0) == eNum);

                        if (epItem != null)
                        {
                            targetItem = epItem;
                            imageType = ImageType.Primary;
                        }
                        else
                        {
                            _logger.Warn("[Posterizarr WS] Could not find Episode S{0:02}E{1:02} for series '{2}'", sNum, eNum, showSeries.Name);
                            continue;
                        }
                    }
                    // Handle Backdrops / Backgrounds
                    else if (assetTypeLower.Contains("background") || assetTypeLower.Contains("backdrop"))
                    {
                        imageType = ImageType.Backdrop;
                    }
                    // Handle Thumbnails
                    else if (assetTypeLower.Contains("thumbnail") || assetTypeLower.Contains("thumb"))
                    {
                        imageType = ImageType.Thumb;
                    }
                    // Handle Logos
                    else if (assetTypeLower.Contains("logo"))
                    {
                        imageType = ImageType.Logo;
                    }

                    // Apply updated image in Emby
                    targetItem.SetImage(new ItemImageInfo
                    {
                        Path = fullTargetFile,
                        Type = imageType,
                        DateModified = File.GetLastWriteTimeUtc(fullTargetFile)
                    }, 0);

                    _libraryManager.UpdateItem(targetItem, targetItem.GetParent(), ItemUpdateType.ImageUpdate);

                    if (config.EnablePlexSync)
                    {
                        try
                        {
                            var dataFolder = Plugin.Instance?.DataFolderPath ?? Path.Combine(AppContext.BaseDirectory, "data");
                            var plexCache = new PlexSyncCacheManager(dataFolder, _logger);
                            plexCache.Load();
                            if (plexCache.Invalidate(targetItem.Id, imageType))
                            {
                                plexCache.Save();
                                LogDebug("Invalidated Plex sync cache for '{0}' ({1}) to allow Plex/Kometa sync override.", targetItem.Name, imageType);
                            }
                        }
                        catch (Exception ex)
                        {
                            _logger.Warn("[Posterizarr WS] Failed to invalidate Plex sync cache for item {0}: {1}", targetItem.Id, ex.Message);
                        }
                    }

                    _logger.Info("[Posterizarr WS] SUCCESS: Real-time image update applied to '{0}' ({1}) in Emby!",
                        targetItem.Name, imageType);
                }
            }
            catch (Exception ex)
            {
                _logger.ErrorException("[Posterizarr WS] Error applying real-time asset update for '{0}'", ex, payload.FolderName);
            }
        }

        public void Dispose()
        {
            if (_disposed) return;
            _disposed = true;
            _cts?.Cancel();
            _cts?.Dispose();
        }
    }
}
