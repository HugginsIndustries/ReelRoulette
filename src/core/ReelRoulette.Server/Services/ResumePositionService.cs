using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>What a save of a video's place changed.</summary>
public enum ResumePositionSaveOutcome
{
    /// <summary>The place replaced the video's saved one.</summary>
    Saved,

    /// <summary>The place was in the end window, so the video counts as finished, and its saved place was cleared.</summary>
    Cleared,

    /// <summary>
    /// Nothing: resume is off, the place is in the start window, the video is shorter than the minimum length, it finished
    /// with no place saved, or no video has the id.
    /// </summary>
    Unchanged
}

/// <summary>
/// Keeps where each video was left, in the catalog, by the resume settings, for every device alike. The WebUI throttles
/// its saves, so each save is one catalog write. Reads skip a place saved longer ago than the retention, and each save
/// that writes removes those in the same write, so no timer is needed. While resume is off, a save changes nothing and a
/// read finds no place, and the saved places stay for when it's back on.
/// </summary>
public sealed class ResumePositionService(
    LibraryCatalogHost catalog,
    CoreSettingsService coreSettings,
    TimeProvider time,
    ILogger<ResumePositionService> logger)
{
    /// <summary>What a save does by the resume settings, before it reaches the catalog.</summary>
    private enum Judgement
    {
        Keep,
        Finish,
        Skip
    }

    /// <summary>Saves where the video with this id was left, with the player's duration, as the resume settings say.</summary>
    public ResumePositionSaveOutcome Save(string itemId, TimeSpan position, TimeSpan duration)
    {
        var settings = coreSettings.GetResumeSettings();
        var judgement = settings.Enabled ? Judge(settings, position, duration) : Judgement.Skip;
        if (judgement == Judgement.Skip)
        {
            return ResumePositionSaveOutcome.Unchanged;
        }

        var session = catalog.Session;
        var now = time.GetUtcNow().UtcDateTime;
        var outcome = ResumePositionSaveOutcome.Unchanged;
        var expired = 0;
        session.RunInTransaction(() =>
        {
            outcome = judgement == Judgement.Keep
                ? session.SaveResumePosition(itemId, position, duration, now) ? ResumePositionSaveOutcome.Saved : ResumePositionSaveOutcome.Unchanged
                : session.ClearResumePosition(itemId) ? ResumePositionSaveOutcome.Cleared : ResumePositionSaveOutcome.Unchanged;
            expired = session.RemoveResumePositionsSavedBefore(SavedSince(settings, now));
        });

        if (expired > 0)
        {
            logger.LogEntry(LogLevel.Information, new(ServerLogCategory.Job, "storage", "RemoveResumePositions"), "Removed {Count} resume positions saved longer ago than the retention.", expired);
        }

        return outcome;
    }

    /// <summary>Where each of the named videos was left, by item id, for those with a place within the retention.</summary>
    public IReadOnlyDictionary<string, CatalogResumePosition> Read(IReadOnlyCollection<string> itemIds)
    {
        var settings = coreSettings.GetResumeSettings();
        if (!settings.Enabled)
        {
            return new Dictionary<string, CatalogResumePosition>(StringComparer.Ordinal);
        }

        return catalog.Session.ReadResumePositions(itemIds, SavedSince(settings, time.GetUtcNow().UtcDateTime));
    }

    /// <summary>
    /// Clears where each of the named videos was left, whatever the settings, as Clear resume points… does, apart from their
    /// playback stats.
    /// </summary>
    public CatalogResumePositionsClear Clear(IReadOnlyCollection<string> itemIds)
    {
        var result = catalog.Session.ClearResumePositions(itemIds);
        logger.LogEntry(
            LogLevel.Information,
            new(ServerLogCategory.Action, "api", "ClearResumePositions"),
            "Cleared resume points count={Count} cleared={Cleared}.",
            result.Count,
            result.ClearedItemIds.Count);
        return result;
    }

    /// <summary>How many of the named videos have a place within the retention, none while resume is off.</summary>
    public int Count(IReadOnlyCollection<string> itemIds) => Read(itemIds).Count;

    /// <summary>Where the video with this id was left, as the API gives it, or null without a place within the retention.</summary>
    public ResumePosition? ReadPosition(string itemId) =>
        Read([itemId]).TryGetValue(itemId.Trim(), out var place) ? ToContract(place) : null;

    /// <summary>
    /// Adds each listed video's place to it as <c>resumePosition</c>, as the Library's items carry it at serve time, and
    /// leaves it out of the others.
    /// </summary>
    public void EnrichListedItems(JsonArray items)
    {
        var listed = items.OfType<JsonObject>().ToList();
        var places = Read(listed.Select(item => item["id"]?.GetValue<string>()).OfType<string>().ToList());
        foreach (var item in listed)
        {
            if (item["id"]?.GetValue<string>() is { } itemId && places.TryGetValue(itemId, out var place))
            {
                item["resumePosition"] = JsonSerializer.SerializeToNode(ToContract(place), JsonSerializerOptions.Web);
            }
            else
            {
                item.Remove("resumePosition");
            }
        }
    }

    /// <summary>A place as the API gives it.</summary>
    private static ResumePosition ToContract(CatalogResumePosition place) =>
        new() { PositionSeconds = place.Position.TotalSeconds, DurationSeconds = place.Duration.TotalSeconds };

    /// <summary>
    /// A video shorter than the minimum length, or a place in the start window, changes nothing, so short clips never keep
    /// a place, and a skipped play of a half-watched video keeps its place. A place in the end window counts as finished.
    /// </summary>
    private static Judgement Judge(ResumeSettingsSnapshot settings, TimeSpan position, TimeSpan duration)
    {
        if (duration <= TimeSpan.Zero || duration < TimeSpan.FromMinutes(settings.MinimumLengthMinutes))
        {
            return Judgement.Skip;
        }

        if (InEndWindow(position, duration, settings.EndWindowPercent))
        {
            return Judgement.Finish;
        }

        return position < duration * (settings.StartWindowPercent / 100.0) ? Judgement.Skip : Judgement.Keep;
    }

    /// <summary>
    /// A place in the video's end window, its last <paramref name="endWindowPercent"/>, counts it as finished. The WebUI
    /// counts a play once the video gets there by the same check, its <c>inEndWindow</c>, and both are locked to
    /// <c>shared/fixtures/resume-end-window.json</c>. A video of no length has no end window.
    /// </summary>
    internal static bool InEndWindow(TimeSpan position, TimeSpan duration, int endWindowPercent) =>
        duration > TimeSpan.Zero && position >= duration * (1 - endWindowPercent / 100.0);

    /// <summary>The oldest save time the retention keeps.</summary>
    private static DateTime SavedSince(ResumeSettingsSnapshot settings, DateTime nowUtc) => nowUtc.AddDays(-settings.RetentionDays);
}
