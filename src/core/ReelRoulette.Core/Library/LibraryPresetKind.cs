namespace ReelRoulette.Core.Library;

/// <summary>What a preset holds: a filter, or the values of the Settings or the Randomization tab.</summary>
public enum LibraryPresetKind
{
    Filter,
    Settings,
    Randomization
}

/// <summary>Each kind's name, which the catalog stores and the API uses.</summary>
public static class LibraryPresetKinds
{
    public static string Name(this LibraryPresetKind kind) => kind switch
    {
        LibraryPresetKind.Filter => "filter",
        LibraryPresetKind.Settings => "settings",
        _ => "randomization"
    };

    /// <summary>The kind with this name, matched exactly, or null when there is none.</summary>
    public static LibraryPresetKind? Parse(string? name) => name switch
    {
        "filter" => LibraryPresetKind.Filter,
        "settings" => LibraryPresetKind.Settings,
        "randomization" => LibraryPresetKind.Randomization,
        _ => null
    };
}
