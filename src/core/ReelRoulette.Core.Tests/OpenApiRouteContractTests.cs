using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class OpenApiRouteContractTests : IDisposable
{
    // Routes the server maps that are not part of the API contract: the WebUI's runtime config.
    // The WebUI's own files are served as static files and by the fallback, which the scan doesn't see.
    private static readonly string[] ServerOnlyRoutes =
    [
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

    // Every event payload is a `*Payload` schema, and the event envelope's payload lists each, so the contract's
    // envelope names every payload the stream can carry.
    [Fact]
    public void EventEnvelopePayload_ListsEveryEventPayload()
    {
        var payloads = new SortedSet<string>(
            OpenApiSpec.ReadSchemaNames().Where(name => name.EndsWith("Payload", StringComparison.Ordinal)),
            StringComparer.Ordinal);
        Assert.Contains("ItemStateChangedPayload", payloads);

        var listed = new SortedSet<string>(OpenApiSpec.ReadSchemaPropertyOneOf("ServerEventEnvelope", "payload"), StringComparer.Ordinal);
        var missingFromEnvelope = payloads.Except(listed).ToList();
        var notPayloads = listed.Except(payloads).ToList();
        Assert.True(
            missingFromEnvelope.Count == 0 && notPayloads.Count == 0,
            $"Missing from ServerEventEnvelope.payload's oneOf: [{string.Join(", ", missingFromEnvelope)}]. In its oneOf but not a *Payload schema: [{string.Join(", ", notPayloads)}].");
    }

    // The library's sort modes in the spec are the server's, so a new mode can't go unlisted, and the list query and the
    // items read take the same ones.
    [Fact]
    public void LibrarySortModes_MatchTheServersSortModes()
    {
        var modes = Enum.GetNames<LibraryListSort>();
        Assert.Equal(modes, OpenApiSpec.ReadSchemaEnum("LibrarySortMode"));
        Assert.Equal(modes, OpenApiSpec.ReadSchemaPropertyEnum("LibraryQueryRequest", "sortMode"));
        Assert.Equal(modes, OpenApiSpec.ReadSchemaPropertyEnum("LibraryItemsRequest", "sortMode"));
    }

    // The date filters' presets in the spec are the ones the server reads, so the generated WebUI types offer no other.
    [Fact]
    public void FilterDateRangePresets_MatchTheServersPresets()
    {
        Assert.Equal(
            Enum.GetValues<FilterDateRangePreset>().Select(FilterDateRange.PresetName),
            OpenApiSpec.ReadSchemaEnum("FilterDateRangePreset"));
    }

    // The log entry in the spec is the one the server writes, which the Log Viewer reads through the generated WebUI types.
    [Fact]
    public void LogEntry_MatchesWhatTheServerWrites()
    {
        Directory.CreateDirectory(_tempDir);
        new ServerLogService(_tempDir).Append(ServerLogLevel.Info, "Only what every entry has.");
        var written = JsonDocument.Parse(File.ReadLines(Path.Combine(_tempDir, "last.log")).Single()).RootElement;

        Assert.Equal(
            new SortedSet<string>(typeof(ServerLogEntry).GetProperties().Select(property => JsonNamingPolicy.CamelCase.ConvertName(property.Name)), StringComparer.Ordinal),
            OpenApiSpec.ReadSchemaProperties("LogEntry"));
        Assert.Equal(
            new SortedSet<string>(written.EnumerateObject().Select(field => field.Name), StringComparer.Ordinal),
            OpenApiSpec.ReadSchemaRequired("LogEntry"));
        Assert.Equal(ServerLogEntry.ValuesOf<ServerLogLevel>(), OpenApiSpec.ReadSchemaPropertyEnum("LogEntry", "lvl"));
        Assert.Equal(ServerLogEntry.ValuesOf<ServerLogCategory>(), OpenApiSpec.ReadSchemaPropertyEnum("LogEntry", "cat"));
        Assert.Equal(ServerLogEntry.ValuesOf<ServerLogOrigin>(), OpenApiSpec.ReadSchemaPropertyEnum("LogEntry", "svc"));
    }

    // The client log entry in the spec is the one the server takes, so the generated WebUI types allow no other.
    [Fact]
    public void ClientLogRequest_MatchesWhatTheServerTakes()
    {
        Assert.Equal(
            new SortedSet<string>([.. ClientLogEntryReader.RequiredFields, .. ClientLogEntryReader.OptionalTextFields, "data", "ex"], StringComparer.Ordinal),
            OpenApiSpec.ReadSchemaProperties("ClientLogRequest"));
        Assert.Equal(
            new SortedSet<string>(ClientLogEntryReader.RequiredFields, StringComparer.Ordinal),
            OpenApiSpec.ReadSchemaRequired("ClientLogRequest"));
        Assert.Equal(ServerLogEntry.ValuesOf<ServerLogLevel>(), OpenApiSpec.ReadSchemaPropertyEnum("ClientLogRequest", "lvl"));
        Assert.Equal(ServerLogEntry.ValuesOf<ServerLogCategory>(), OpenApiSpec.ReadSchemaPropertyEnum("ClientLogRequest", "cat"));
        Assert.Equal(ClientLogEntryReader.ClientOrigins, OpenApiSpec.ReadSchemaPropertyEnum("ClientLogRequest", "svc"));
        Assert.Equal(ClientLogEntryReader.ErrorFields.Order(StringComparer.Ordinal), OpenApiSpec.ReadSchemaProperties("ClientLogException"));
        Assert.Equal(ClientLogEntryReader.RequiredErrorFields, OpenApiSpec.ReadSchemaRequired("ClientLogException"));

        Directory.CreateDirectory(_tempDir);
        var refused = ServerHostComposition.WriteClientLog(
            new DefaultHttpContext(),
            JsonDocument.Parse("""{"lvl":"loud"}""").RootElement,
            new ServerLogService(_tempDir));
        Assert.Equal(StatusCodes.Status400BadRequest, Assert.IsAssignableFrom<IStatusCodeHttpResult>(refused).StatusCode);
        var rejection = OpenApiSpec.SerializeAsServer(Assert.IsAssignableFrom<IValueHttpResult>(refused).Value);
        OpenApiSpec.AssertMatchesSchema(rejection, "ClientLogRejection");
        OpenApiSpec.AssertMatchesSchema(rejection.GetProperty("errors")[0], "ClientLogError");
        Assert.Equal(
            [
                ClientLogEntryReader.Required, ClientLogEntryReader.InvalidType, ClientLogEntryReader.InvalidValue,
                ClientLogEntryReader.UnknownField, ClientLogEntryReader.TooLarge
            ],
            OpenApiSpec.ReadSchemaPropertyEnum("ClientLogError", "code"));
    }

    // Every error code a playback session's start answers is documented on it, so a new code can't go undocumented.
    [Fact]
    public void PlaybackSessionStart_DocumentsEveryErrorCodeItAnswers()
    {
        var codes = typeof(LibraryPlaybackService)
            .GetFields(System.Reflection.BindingFlags.Public | System.Reflection.BindingFlags.Static)
            .Where(field => field.IsLiteral && field.Name.StartsWith("PlaybackStartError", StringComparison.Ordinal))
            .Select(field => (string)field.GetRawConstantValue()!)
            .ToList();
        Assert.Contains(LibraryPlaybackService.PlaybackStartErrorMediaUnreadable, codes);

        var operation = OpenApiSpec.ReadOperationText("POST /api/playback/sessions");
        Assert.NotEmpty(operation);
        var undocumented = codes.Where(code => !operation.Contains(code, StringComparison.Ordinal)).ToList();
        Assert.True(undocumented.Count == 0, $"Start error codes missing from POST /api/playback/sessions: [{string.Join(", ", undocumented)}].");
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

    [Fact]
    public void DuplicateScan_ResponseMatchesSpec()
    {
        Directory.CreateDirectory(_tempDir);
        CatalogSeed.Write(
            _tempDir,
            items:
            [
                new SeedItem("rated", Path.Combine(_tempDir, "rated.mp4"))
                {
                    Fingerprint = "fp-same",
                    FingerprintStatus = 1,
                    RatingHalfStars = 4,
                    LastWriteTimeUtc = new DateTime(2026, 3, 4, 5, 6, 7, DateTimeKind.Utc),
                    FileSizeBytes = 1234,
                    Tags = ["One"]
                },
                new SeedItem("plain", Path.Combine(_tempDir, "plain.mp4")) { Fingerprint = "fp-same", FingerprintStatus = 1 }
            ]);
        var operations = new LibraryOperationsService(
            LibraryCatalogHost.Open(_tempDir),
            TestLog.Logger<LibraryOperationsService>(_tempDir));

        var response = operations.ScanDuplicates(new DuplicateScanRequest());

        var group = Assert.Single(response.Groups);
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(response), "DuplicateScanResponse");
        OpenApiSpec.AssertMatchesSchema(OpenApiSpec.SerializeAsServer(group), "DuplicateGroupResponse");
        // Every field, the optional ones included, for a file that has them all.
        OpenApiSpec.AssertMatchesSchema(
            OpenApiSpec.SerializeAsServer(Assert.Single(group.Items, item => item.ItemId == "rated")),
            "DuplicateGroupItemResponse");
        // Only the required fields for a file with no rating, date, or size.
        var plain = OpenApiSpec.SerializeAsServer(Assert.Single(group.Items, item => item.ItemId == "plain"));
        Assert.Equal(
            OpenApiSpec.ReadSchemaRequired("DuplicateGroupItemResponse"),
            new SortedSet<string>(plain.EnumerateObject().Select(property => property.Name), StringComparer.Ordinal));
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
        return new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_tempDir), _tempDir);
    }

    // Scans only literal MapGet/MapPost-style calls in ServerHostComposition.cs and ServerAppHost.cs.
    // Routes mapped in other files, from constants, or through route groups are not checked.
    private static SortedSet<string> ReadMappedRoutes()
    {
        var sources = new[]
        {
            OpenApiSpec.RepoPath("src", "core", "ReelRoulette.Server", "Hosting", "ServerHostComposition.cs"),
            OpenApiSpec.RepoPath("src", "core", "ReelRoulette.ServerApp", "Hosting", "ServerAppHost.cs")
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
