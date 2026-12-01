using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using ReelRoulette.Core.Library;
using ReelRoulette.Core.Randomization;
using ReelRoulette.Core.Storage;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Server.Contracts;

public static class ApiContractMapper
{
    public static VersionResponse MapVersion(
        string apiVersion,
        string? assetsVersion = null,
        string? minimumCompatibleApiVersion = null,
        IReadOnlyCollection<string>? supportedApiVersions = null,
        IReadOnlyCollection<string>? capabilities = null)
    {
        return new VersionResponse
        {
            AppVersion = Assembly.GetEntryAssembly()?.GetName().Version?.ToString() ?? "dev",
            ApiVersion = apiVersion,
            AssetsVersion = assetsVersion,
            MinimumCompatibleApiVersion = string.IsNullOrWhiteSpace(minimumCompatibleApiVersion) ? "0" : minimumCompatibleApiVersion,
            SupportedApiVersions = supportedApiVersions?.Where(v => !string.IsNullOrWhiteSpace(v)).Distinct(StringComparer.Ordinal).ToList() ?? [apiVersion, "0"],
            Capabilities = capabilities?.Where(v => !string.IsNullOrWhiteSpace(v)).Distinct(StringComparer.Ordinal).ToList() ?? []
        };
    }

    public static PlaybackItemResponse MapPlaybackItem(
        string id,
        string itemId,
        string displayName,
        string mediaType,
        double? durationSeconds,
        double? integratedLoudness,
        double? peakDb,
        string mediaUrl,
        bool isFavorite,
        bool isBlacklisted,
        int? ratingHalfStars)
    {
        return new PlaybackItemResponse
        {
            Id = id,
            ItemId = itemId,
            DisplayName = displayName,
            MediaType = mediaType,
            DurationSeconds = durationSeconds,
            IntegratedLoudness = integratedLoudness,
            PeakDb = peakDb,
            MediaUrl = mediaUrl,
            IsFavorite = isFavorite,
            IsBlacklisted = isBlacklisted,
            Rating = ItemRating.ToStars(ratingHalfStars)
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
            MediaTypes = source.MediaTypes
        };
    }
}
