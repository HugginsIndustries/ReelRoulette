using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Playback;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Server.Contracts;

public static class ApiContractMapper
{
    /// <summary>The server app's version, as <c>/api/version</c> answers it and the server names itself to TMDB.</summary>
    public static string AppVersion => Assembly.GetEntryAssembly()?.GetName().Version?.ToString() ?? "dev";

    public static VersionResponse MapVersion(string assetsVersion)
    {
        return new VersionResponse
        {
            AppVersion = AppVersion,
            AssetsVersion = assetsVersion
        };
    }

    public static PlaybackItemResponse MapPlaybackItem(
        string id,
        string itemId,
        string fileName,
        string? title,
        string mediaType,
        double? durationSeconds,
        double? integratedLoudness,
        double? peakDb,
        bool isFavorite,
        bool isBlacklisted,
        int? ratingHalfStars)
    {
        return new PlaybackItemResponse
        {
            Id = id,
            ItemId = itemId,
            FileName = fileName,
            Title = title,
            MediaType = mediaType,
            DurationSeconds = durationSeconds,
            IntegratedLoudness = integratedLoudness,
            PeakDb = peakDb,
            IsFavorite = isFavorite,
            IsBlacklisted = isBlacklisted,
            Rating = ItemRating.ToStars(ratingHalfStars)
        };
    }

    /// <summary>A session request's hints as the decision reads them.</summary>
    public static PlaybackClientHints MapPlaybackHints(PlaybackHints hints)
    {
        static HashSet<string> Keys(List<string> keys) => new(keys, StringComparer.Ordinal);
        return new PlaybackClientHints(Keys(hints.Containers), Keys(hints.VideoCodecs), Keys(hints.AudioCodecs), hints.PlaysLacedAudio);
    }

    public static PlaybackSessionResponse MapPlaybackSession(PlaybackSession session)
    {
        return new PlaybackSessionResponse
        {
            PlaybackSessionId = session.Id,
            ItemId = session.ItemId,
            Mode = session.Decision.Mode.Name(),
            Delivery = session.Decision.Delivery.Name(),
            Reason = session.Decision.Reason.Name(),
            StreamUrl = session.StreamUrl,
            EncodesVideo = session.Decision.EncodesVideo
        };
    }

    public static PlaybackDiagnosticsResponse MapPlaybackDiagnostics(PlaybackDiagnostics diagnostics)
    {
        return new PlaybackDiagnosticsResponse
        {
            MaxConcurrentVideoEncodes = diagnostics.MaxConcurrentVideoEncodes,
            VideoEncodesRunning = diagnostics.VideoEncodesRunning,
            VideoEncodesWaiting = diagnostics.VideoEncodesWaiting,
            Sessions = diagnostics.Sessions.Select(listed => new PlaybackSessionDiagnostics
            {
                ItemId = listed.Session.ItemId,
                FileName = listed.Session.FileName,
                Title = listed.Session.Title,
                Mode = listed.Session.Decision.Mode.Name(),
                Reason = listed.Session.Decision.Reason.Name(),
                ClientId = listed.Session.ClientId,
                SessionId = listed.Session.ClientSessionId,
                LastUsedUtc = listed.LastUse,
                Conversion = listed.Stream.Conversion switch
                {
                    PlaybackConversion.None => "none",
                    PlaybackConversion.Waiting => "waiting",
                    PlaybackConversion.Running => "running",
                    PlaybackConversion.Paused => "paused",
                    PlaybackConversion.Finished => "finished",
                    PlaybackConversion.Failed => "failed",
                    _ => throw new ArgumentOutOfRangeException(nameof(diagnostics), listed.Stream.Conversion, null)
                },
                EncodesVideo = listed.Stream.EncodesVideo
            }).ToList()
        };
    }

    public static RandomPickCycleResponse MapRandomPickCycle(RandomPickCycle cycle)
    {
        return new RandomPickCycleResponse
        {
            Picked = cycle.Picked,
            Eligible = cycle.Eligible,
            Remaining = cycle.Remaining
        };
    }

    public static PlaylistResponse MapPlaylist(LibraryCatalogPlaylist playlist)
    {
        return new PlaylistResponse
        {
            Id = playlist.Id,
            Name = playlist.Name,
            FilterPresetId = playlist.FilterPresetId,
            ItemIds = [.. playlist.ItemIds],
            HiddenItemCount = playlist.HiddenItemCount
        };
    }

    public static PresetResponse MapPreset(StoredPreset preset)
    {
        var isFilter = preset.Kind == LibraryPresetKind.Filter;
        return new PresetResponse
        {
            Id = preset.Id,
            Kind = preset.Kind.Name(),
            Name = preset.Name,
            FilterState = isFilter ? preset.Content : null,
            Values = isFilter ? null : preset.Content
        };
    }

    public static ProfileStateResponse MapProfileState(LibraryProfileState state)
    {
        return new ProfileStateResponse
        {
            Settings = MapProfileValues(state.Settings),
            Randomization = MapProfileValues(state.Randomization),
            Filter = state.Filter == null
                ? null
                : new ProfileFilter
                {
                    FilterState = JsonSerializer.Deserialize<JsonElement>(state.Filter.FilterJson),
                    PresetId = state.Filter.PresetId,
                    Unchanged = state.Filter.Unchanged
                }
        };
    }

    public static ProfileValuesResponse MapProfileValues(LibraryProfileValues values)
    {
        return new ProfileValuesResponse
        {
            PresetId = values.PresetId,
            Values = JsonSerializer.Deserialize<JsonElement>(values.Json),
            Unchanged = values.Unchanged
        };
    }

    public static SourceResponse MapSource(LibraryCatalogSource source)
    {
        return new SourceResponse
        {
            Id = source.Id,
            RootPath = source.RootPath,
            DisplayName = LibrarySourcePath.ResolveDisplayName(source.DisplayName, source.RootPath),
            IsEnabled = source.IsEnabled,
            MediaTypes = source.MediaTypes,
            Contents = source.Contents
        };
    }
}
