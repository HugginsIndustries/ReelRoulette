namespace ReelRoulette.Core.Filtering;

public enum AudioFilterModeValue
{
    PlayAll = 0,
    WithAudioOnly = 1,
    WithoutAudioOnly = 2
}

public enum MediaTypeValue
{
    Video = 0,
    Photo = 1
}

public enum MediaTypeFilterValue
{
    All = 0,
    VideosOnly = 1,
    PhotosOnly = 2
}

public enum TagMatchModeValue
{
    And = 0,
    Or = 1
}

public enum FlagFilterModeValue
{
    Off = 0,
    Only = 1,
    Excluded = 2
}

public sealed class FilterStateModel
{
    public FlagFilterModeValue FavoritesMode { get; set; } = FlagFilterModeValue.Off;
    public FlagFilterModeValue BlacklistedMode { get; set; } = FlagFilterModeValue.Excluded;
    public bool OnlyNeverPlayed { get; set; }
    public AudioFilterModeValue AudioFilter { get; set; } = AudioFilterModeValue.PlayAll;
    public TimeSpan? MinDuration { get; set; }
    public TimeSpan? MaxDuration { get; set; }
    /// <summary>The ids of the tags an item must hold, by the match modes.</summary>
    public List<string> IncludedTagIds { get; set; } = new();

    /// <summary>The ids of the tags an item must not hold.</summary>
    public List<string> ExcludedTagIds { get; set; } = new();
    public Dictionary<string, TagMatchModeValue>? CategoryLocalMatchModes { get; set; }
    public bool? GlobalMatchMode { get; set; }
    public bool OnlyKnownDuration { get; set; }
    public bool OnlyKnownLoudness { get; set; }
    public bool OnlyBrowserPlayable { get; set; }
    public bool OnlyUnrated { get; set; }
    /// <summary>The minimum rating in half stars, as the catalog keeps a rating, or null for none.</summary>
    public int? MinRatingHalfStars { get; set; }

    /// <summary>The days a file's date added must fall in, or null for no limit.</summary>
    public FilterDateRange? AddedRange { get; set; }

    /// <summary>The days a file's date created, its modified time, must fall in, or null for no limit.</summary>
    public FilterDateRange? CreatedRange { get; set; }

    /// <summary>The days an item's release date must fall in, or null for no limit.</summary>
    public FilterDateRange? ReleasedRange { get; set; }

    public MediaTypeFilterValue MediaTypeFilter { get; set; } = MediaTypeFilterValue.All;
    public List<string> IncludedSourceIds { get; set; } = new();

    /// <summary>A copy of every field, whose lists and map are the same instances as this filter's.</summary>
    public FilterStateModel ShallowCopy() => (FilterStateModel)MemberwiseClone();
}
