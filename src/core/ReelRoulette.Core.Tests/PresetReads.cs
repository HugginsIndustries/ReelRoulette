using ReelRoulette.Core.Library;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

internal static class PresetReads
{
    /// <summary>One kind's presets, in their order.</summary>
    public static IReadOnlyList<StoredPreset> GetPresets(this LibraryPresetService presets, LibraryPresetKind kind)
    {
        return presets.GetPresets().Where(preset => preset.Kind == kind).ToList();
    }
}
