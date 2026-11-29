using System.Text.Json;
using System.Text.RegularExpressions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class OpenApiRouteContractTests : IDisposable
{
    // Routes the server serves that are not part of the API contract: the WebUI shell and its runtime config.
    // The Operator UI page is mapped from a configured path rather than a literal, so the scan never sees it.
    private static readonly string[] ServerOnlyRoutes =
    [
        "GET /",
        "GET /runtime-config.json"
    ];

    private static readonly Regex RouteMapping = new(
        @"\.Map(Get|Post|Put|Patch|Delete)\(\s*""([^""]+)""",
        RegexOptions.Compiled);

    private static readonly Regex FilterFieldRead = new(
        @"\(element, ""([^""]+)""",
        RegexOptions.Compiled);

    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-openapi-contract-tests", Guid.NewGuid().ToString("N"));

    [Fact]
    public void Spec_ListsEveryMappedApiAndControlRoute()
    {
        var mapped = ReadMappedRoutes();
        Assert.Contains("GET /api/version", mapped);
        Assert.Contains("POST /control/startup", mapped);

        var expected = new SortedSet<string>(mapped.Except(ServerOnlyRoutes), StringComparer.Ordinal);
        var specified = OpenApiSpec.ReadOperations();

        var missingFromSpec = expected.Except(specified).ToList();
        var notServed = specified.Except(expected).ToList();
        Assert.True(
            missingFromSpec.Count == 0 && notServed.Count == 0,
            $"Missing from openapi.yaml: [{string.Join(", ", missingFromSpec)}]. In openapi.yaml but not served: [{string.Join(", ", notServed)}].");
    }

    // Presets are written one at a time, so the whole-list replace is neither served nor in the spec. The route list
    // test passes whether the two stay or go together, so this one checks that they went.
    [Fact]
    public void WholeListPresetReplace_IsNeitherServedNorSpecified()
    {
        var mapped = ReadMappedRoutes();
        var specified = OpenApiSpec.ReadOperations();
        Assert.Contains("GET /api/presets", mapped);
        Assert.Contains("GET /api/presets", specified);

        Assert.DoesNotContain("POST /api/presets", mapped);
        Assert.DoesNotContain("POST /api/presets", specified);
    }

    // Adding goes through one verb, and a source's files enter the library only through the refresh, so the routes
    // they replaced are neither served nor specified.
    [Theory]
    [InlineData("POST /api/sources/import", "POST /api/sources/add")]
    [InlineData("POST /api/presets/create", "POST /api/presets/add")]
    [InlineData("POST /api/profiles/create", "POST /api/profiles/add")]
    public void ReplacedAddRoutes_AreNeitherServedNorSpecified(string replaced, string replacement)
    {
        var mapped = ReadMappedRoutes();
        var specified = OpenApiSpec.ReadOperations();
        Assert.Contains(replacement, mapped);
        Assert.Contains(replacement, specified);

        Assert.DoesNotContain(replaced, mapped);
        Assert.DoesNotContain(replaced, specified);
    }

    [Fact]
    public void FilterStateSchema_NamesEveryFieldTheParserReads()
    {
        var read = ReadFilterParserFields();
        Assert.Contains("favoritesMode", read);
        Assert.Contains("categoryLocalMatchModes", read);

        var specified = OpenApiSpec.ReadSchemaProperties("FilterState");
        var missingFromSpec = read.Except(specified).ToList();
        var notRead = specified.Except(read).ToList();
        Assert.True(
            missingFromSpec.Count == 0 && notRead.Count == 0,
            $"Read by the filter parser but missing from FilterState: [{string.Join(", ", missingFromSpec)}]. In FilterState but not read: [{string.Join(", ", notRead)}].");
    }

    // The library query's sort modes in the spec are the server's, so a new mode can't go unlisted.
    [Fact]
    public void LibraryQuerySortModes_MatchTheServersSortModes()
    {
        Assert.Equal(Enum.GetNames<LibraryListSort>(), OpenApiSpec.ReadSchemaPropertyEnum("LibraryQueryRequest", "sortMode"));
    }

    // The date filters' presets in the spec are the ones the server reads, so the generated WebUI types offer no other.
    [Fact]
    public void FilterDateRangePresets_MatchTheServersPresets()
    {
        Assert.Equal(
            Enum.GetValues<FilterDateRangePreset>().Select(FilterDateRange.PresetName),
            OpenApiSpec.ReadSchemaEnum("FilterDateRangePreset"));
    }

    // Every error code the play route answers is documented on it, so a new code can't go undocumented.
    [Fact]
    public void PlayRoute_DocumentsEveryPlayErrorCode()
    {
        var codes = typeof(LibraryPlaybackService)
            .GetFields(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static)
            .Where(field => field.IsLiteral && field.Name.StartsWith("PlayItemError", StringComparison.Ordinal))
            .Select(field => (string)field.GetRawConstantValue()!)
            .ToList();
        Assert.Contains(LibraryPlaybackService.PlayItemErrorMediaUnreadable, codes);

        var operation = OpenApiSpec.ReadOperationText("POST /api/play/{itemId}");
        Assert.NotEmpty(operation);
        var undocumented = codes.Where(code => !operation.Contains(code, StringComparison.Ordinal)).ToList();
        Assert.True(undocumented.Count == 0, $"Play error codes missing from POST /api/play/{{itemId}}: [{string.Join(", ", undocumented)}].");
    }

    [Fact]
    public void ControlStatus_ResponseMatchesSpec()
    {
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(new ControlStatusResponse()), "ControlStatusResponse");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(new ControlStatusResponse
            {
                LibraryState = "newer",
                LibraryMessage = ReelRoulette.Core.Library.LibraryCatalogStore.NewerMessage
            }),
            "ControlStatusResponse");
    }

    [Fact]
    public void BackupSettings_ResponseMatchesSpec()
    {
        var settings = CreateSettingsService();

        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(settings.GetBackupSettings()), "BackupSettingsSnapshot");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(settings.UpdateBackupSettings(new BackupSettingsUpdateRequest { NumberOfBackups = 3 })),
            "BackupSettingsSnapshot");
    }

    [Fact]
    public void WebRuntimeSettings_ResponseMatchesSpec()
    {
        var settings = CreateSettingsService();

        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(settings.GetWebRuntimeSettings()), "WebRuntimeSettingsSnapshot");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(settings.UpdateWebRuntimeSettings(new WebRuntimeSettingsUpdateRequest { SharedToken = "token" })),
            "WebRuntimeSettingsSnapshot");
    }

    [Fact]
    public void RefreshSettings_ResponseMatchesSpec()
    {
        var settings = CreateSettingsService();

        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(settings.GetRefreshSettings()), "RefreshSettingsSnapshot");
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(settings.UpdateRefreshSettings(new RefreshSettingsUpdateRequest { ForceRescanLoudness = true })),
            "RefreshSettingsSnapshot");
    }

    // A settings save may send any of its section's fields and needs none, so each request schema names the snapshot's
    // fields, as the server's request reads them, and requires none.
    [Theory]
    [InlineData("RefreshSettings", typeof(RefreshSettingsUpdateRequest))]
    [InlineData("BackupSettings", typeof(BackupSettingsUpdateRequest))]
    [InlineData("WebRuntimeSettings", typeof(WebRuntimeSettingsUpdateRequest))]
    public void SettingsUpdateRequest_NamesEverySnapshotField_AndRequiresNone(string section, Type requestType)
    {
        var requestSchema = $"{section}UpdateRequest";
        var specified = OpenApiSpec.ReadSchemaProperties(requestSchema);

        Assert.Equal(OpenApiSpec.ReadSchemaProperties($"{section}Snapshot"), specified);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(Activator.CreateInstance(requestType)), requestSchema);
        Assert.Empty(OpenApiSpec.ReadSchemaRequired(requestSchema));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private CoreSettingsService CreateSettingsService()
    {
        Directory.CreateDirectory(_tempDir);
        return new CoreSettingsService(new ServerRuntimeOptions(), _tempDir);
    }

    // Scans only literal MapGet/MapPost-style calls in ServerHostComposition.cs and ServerApp/Program.cs.
    // Routes mapped in other files, from constants, or through route groups are not checked.
    private static SortedSet<string> ReadMappedRoutes()
    {
        var sources = new[]
        {
            OpenApiSpec.RepoPath("src", "core", "ReelRoulette.Server", "Hosting", "ServerHostComposition.cs"),
            OpenApiSpec.RepoPath("src", "core", "ReelRoulette.ServerApp", "Program.cs")
        };

        var routes = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var source in sources)
        {
            foreach (Match match in RouteMapping.Matches(File.ReadAllText(source)))
            {
                routes.Add($"{match.Groups[1].Value.ToUpperInvariant()} {match.Groups[2].Value}");
            }
        }

        return routes;
    }

    // Scans the field names LibraryListFilterParser reads, which it passes beside the JSON element, as in
    // Bool(element, "onlyNeverPlayed", false). A read written any other way is not seen.
    private static SortedSet<string> ReadFilterParserFields()
    {
        var source = OpenApiSpec.RepoPath("src", "core", "ReelRoulette.Server", "Services", "LibraryListFilterParser.cs");
        var fields = new SortedSet<string>(StringComparer.Ordinal);
        foreach (Match match in FilterFieldRead.Matches(File.ReadAllText(source)))
        {
            fields.Add(match.Groups[1].Value);
        }

        return fields;
    }
}
