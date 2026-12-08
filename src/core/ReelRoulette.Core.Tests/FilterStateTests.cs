using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Core.Filtering;
using ReelRoulette.Core.Library;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class FilterStateTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(Path.GetTempPath(), "reelroulette-filter-state-tests", Guid.NewGuid().ToString("N"));

    // The catalog's schema 5 step writes each stored filter state's modes by this rule, and the parser then reads only
    // the modes.
    [Fact]
    public void WriteModes_ResolvesFlagModes_AsTheFixtureSays()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(
            OpenApiSpec.RepoPath("src", "core", "ReelRoulette.Core.Tests", "Fixtures", "filter-mode-resolution.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            var filterState = JsonNode.Parse(testCase.GetProperty("filter").GetRawText())!.AsObject();
            FlagFilterModes.WriteModes(filterState);
            Assert.False(filterState.ContainsKey("favoritesOnly") || filterState.ContainsKey("excludeBlacklisted"), $"{name}: {filterState.ToJsonString()}");
            using var written = JsonDocument.Parse(filterState.ToJsonString());
            Assert.True(LibraryListFilterParser.TryParse(written.RootElement, out var parsed, out var error), $"{name}: {error}");
            var expected = (ExpectedMode(testCase, "favoritesMode"), ExpectedMode(testCase, "blacklistedMode"));
            var actual = (parsed!.FavoritesMode, parsed.BlacklistedMode);
            Assert.True(expected == actual, $"{name}: expected {expected}, got {actual}.");
        }
    }

    // Each side is read as the server reads a filter state, and compared both ways round. The WebUI reads the same fixture.
    [Fact]
    public void Comparison_AgreesWithEveryCaseOfTheSharedFixture()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "preset-filter-equality.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("left"), out var left, out var leftError), $"{name}: {leftError}");
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("right"), out var right, out var rightError), $"{name}: {rightError}");
            var same = testCase.GetProperty("same").GetBoolean();
            Assert.True(same == FilterStateComparison.SameFilter(left!, right!), $"{name}: expected same={same}.");
            Assert.True(same == FilterStateComparison.SameFilter(right!, left!), $"{name}, the other way round: expected same={same}.");
        }
    }

    // Each filter is read as the server reads a filter state, projected for a profile that hides the case's tags and
    // categories, and compared with the expected filter: its tag lists in order, its match modes, its sources in order,
    // and the whole filter as presets compare filters.
    [Fact]
    public void ProfileProjection_AgreesWithEveryCaseOfTheSharedFixture()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "profile-filter-projection.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            var catalogTags = testCase.GetProperty("tags").EnumerateArray()
                .Select(tag => new LibraryCatalogTag
                {
                    Name = tag.GetProperty("name").GetString()!,
                    NameFold = LibraryCatalogStore.Fold(tag.GetProperty("name").GetString()!),
                    CategoryId = tag.GetProperty("categoryId").GetString()!
                })
                .ToList();
            var profile = LibraryProfileView.Of(new LibraryCatalogProfile
            {
                Hidden = new LibraryCatalogHidden
                {
                    TagNames = [.. testCase.GetProperty("hiddenTags").EnumerateArray().Select(tag => tag.GetString()!)],
                    CategoryIds = [.. testCase.GetProperty("hiddenCategoryIds").EnumerateArray().Select(id => id.GetString()!)]
                }
            });
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("filter"), out var filter, out var filterError), $"{name}: {filterError}");
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("expected"), out var expected, out var expectedError), $"{name}: {expectedError}");

            var projected = ProfileFilterProjection.Apply(filter!, catalogTags, profile);

            Assert.True(expected!.SelectedTags.SequenceEqual(projected.SelectedTags), $"{name}: selected {string.Join(",", projected.SelectedTags)}.");
            Assert.True(expected.ExcludedTags.SequenceEqual(projected.ExcludedTags), $"{name}: excluded {string.Join(",", projected.ExcludedTags)}.");
            Assert.True(
                DescribeModes(expected.CategoryLocalMatchModes) == DescribeModes(projected.CategoryLocalMatchModes),
                $"{name}: modes {DescribeModes(projected.CategoryLocalMatchModes)}.");
            Assert.True(expected.IncludedSourceIds.SequenceEqual(projected.IncludedSourceIds), $"{name}: sources {string.Join(",", projected.IncludedSourceIds)}.");
            Assert.True(FilterStateComparison.SameFilter(expected, projected), $"{name}: the projected filter differs.");
        }
    }

    [Fact]
    public void Comparison_TellsTheDefaultFilterByEquality()
    {
        foreach (var json in new[] { "{}", """{"favoritesMode":"off","blacklistedMode":"excluded","globalMatchMode":null}""", """{"categoryLocalMatchModes":{"people":0}}""" })
        {
            using var document = JsonDocument.Parse(json);
            Assert.True(LibraryListFilterParser.TryParse(document.RootElement, out var filter, out var error), error);
            Assert.True(FilterStateComparison.IsDefault(filter!), json);
        }

        using var favorites = JsonDocument.Parse("""{"favoritesMode":"only"}""");
        Assert.True(LibraryListFilterParser.TryParse(favorites.RootElement, out var favoritesFilter, out _));
        Assert.False(FilterStateComparison.IsDefault(favoritesFilter!));
    }

    [Fact]
    public void Parser_ReadsEnumFields_AsTheSharedFixtureSays()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "filter-enum-values.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("filter"), out var parsed, out var error), $"{name}: {error}");
            Assert.True(testCase.GetProperty("audioFilter").GetInt32() == (int)parsed!.AudioFilter, $"{name}: audioFilter is {parsed.AudioFilter}.");
            Assert.True(testCase.GetProperty("mediaTypeFilter").GetInt32() == (int)parsed.MediaTypeFilter, $"{name}: mediaTypeFilter is {parsed.MediaTypeFilter}.");
            var expectedModes = testCase.GetProperty("categoryLocalMatchModes").EnumerateObject()
                .Select(property => $"{property.Name}={property.Value.GetInt32()}").Order(StringComparer.Ordinal);
            var actualModes = (parsed.CategoryLocalMatchModes ?? []).Select(pair => $"{pair.Key}={(int)pair.Value}").Order(StringComparer.Ordinal);
            Assert.True(expectedModes.SequenceEqual(actualModes), $"{name}: categoryLocalMatchModes are {string.Join(", ", actualModes)}.");
            var expected = (ExpectedMode(testCase, "favoritesMode"), ExpectedMode(testCase, "blacklistedMode"));
            var actual = (parsed.FavoritesMode, parsed.BlacklistedMode);
            Assert.True(expected == actual, $"{name}: expected modes {expected}, got {actual}.");
        }
    }

    // Each route that takes a filter state, with its body read as the server binds it.
    [Fact]
    public void MissingOrNullFilterState_KeepsEachRoutesMeaning()
    {
        var host = SeedPlainFavoriteAndBlacklisted();
        var operations = new LibraryOperationsService(host, new ServerLogService(_tempDir));
        var playback = Playback(host);

        // The library query applies no filter predicates, so blacklisted items are listed. A present {} leaves them out.
        Assert.Equal(["blacklisted", "favorite", "plain"], QueryIds(operations, "{}"));
        Assert.Equal(["blacklisted", "favorite", "plain"], QueryIds(operations, """{"filterState":null}"""));
        Assert.Equal(["favorite", "plain"], QueryIds(operations, """{"filterState":{}}"""));

        // A random pick uses the default filter.
        Assert.Equal(["favorite", "plain"], PickIds(playback, "{}"));
        Assert.Equal(["favorite", "plain"], PickIds(playback, """{"filterState":null}"""));
        Assert.Equal(["favorite", "plain"], PickIds(playback, """{"filterState":{}}"""));
    }

    [Fact]
    public void LibraryQueryAndRandomPick_ApplyFlagModes()
    {
        var host = SeedPlainFavoriteAndBlacklisted();
        var operations = new LibraryOperationsService(host, new ServerLogService(_tempDir));
        var playback = Playback(host);
        (string Filter, string[] Ids)[] cases =
        [
            ("""{"favoritesMode":"excluded"}""", ["plain"]),
            ("""{"blacklistedMode":"only"}""", ["blacklisted"]),
            ("""{"favoritesMode":"Excluded","blacklistedMode":"OFF"}""", ["blacklisted", "plain"])
        ];

        foreach (var (filter, ids) in cases)
        {
            Assert.Equal(ids, QueryIds(operations, $$"""{"filterState":{{filter}}}"""));
            Assert.Equal(ids, PickIds(playback, $$"""{"filterState":{{filter}}}"""));
        }
    }

    // The library query and the random pick, as the routes run them, keep only playable containers and photos with
    // the option on.
    [Fact]
    public void LibraryQueryAndRandomPick_ApplyBrowserPlayable()
    {
        var host = SeedBrowserPlayableItems();
        var operations = new LibraryOperationsService(host, new ServerLogService(_tempDir));
        var playback = Playback(host);

        Assert.Equal(["clip", "photo"], QueryIds(operations, """{"filterState":{"onlyBrowserPlayable":true}}"""));
        Assert.Equal(["clip", "photo"], PickIds(playback, """{"filterState":{"onlyBrowserPlayable":true}}"""));
        Assert.Equal(["clip", "film", "old", "photo"], QueryIds(operations, """{"filterState":{"onlyBrowserPlayable":false}}"""));
        Assert.Equal(["clip", "film", "old", "photo"], PickIds(playback, """{"filterState":{}}"""));
    }

    [Fact]
    public void Comparison_TellsFiltersApartByBrowserPlayable()
    {
        Assert.False(FilterStateComparison.SameFilter(
            new FilterStateModel { FavoritesMode = FlagFilterModeValue.Only },
            new FilterStateModel { FavoritesMode = FlagFilterModeValue.Only, OnlyBrowserPlayable = true }));
        Assert.False(FilterStateComparison.IsDefault(new FilterStateModel { OnlyBrowserPlayable = true }));
        Assert.True(FilterStateComparison.IsDefault(new FilterStateModel { OnlyBrowserPlayable = false }));
    }

    [Fact]
    public void Parser_ReadsMinRating_AsTheSharedFixtureSays()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "filter-min-rating.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("filter"), out var parsed, out var error), $"{name}: {error}");
            var expected = testCase.GetProperty("minRating");
            double? stars = expected.ValueKind == JsonValueKind.Null ? null : expected.GetDouble();
            Assert.True(stars == ItemRating.ToStars(parsed!.MinRatingHalfStars), $"{name}: read {parsed.MinRatingHalfStars} half stars.");
        }
    }

    // The library query and the random pick, as the routes run them: a minimum keeps items rated at or above it, Only
    // unrated keeps the unrated ones, and the two together keep nothing.
    [Fact]
    public void LibraryQueryAndRandomPick_ApplyRatingFilters()
    {
        var host = SeedRatedItems();
        var operations = new LibraryOperationsService(host, new ServerLogService(_tempDir));
        var playback = Playback(host);
        (string Filter, string[] Ids)[] cases =
        [
            ("""{}""", ["high", "low", "unrated"]),
            ("""{"minRating":3}""", ["high"]),
            ("""{"minRating":0.5}""", ["high", "low"]),
            ("""{"onlyUnrated":true}""", ["unrated"]),
            ("""{"onlyUnrated":false,"minRating":null}""", ["high", "low", "unrated"])
        ];

        foreach (var (filter, ids) in cases)
        {
            Assert.Equal(ids, QueryIds(operations, $$"""{"filterState":{{filter}}}"""));
            Assert.Equal(ids, PickIds(playback, $$"""{"filterState":{{filter}}}"""));
        }

        const string both = """{"filterState":{"onlyUnrated":true,"minRating":0.5}}""";
        Assert.Empty(QueryIds(operations, both));
        Assert.True(playback.TrySelectRandom(Body<RandomRequest>(both), out var response, out var statusCode, out var error), $"{statusCode} {error}");
        Assert.Null(response!.Item);
    }

    [Fact]
    public void Comparison_TellsFiltersApartByRating()
    {
        var favorites = new FilterStateModel { FavoritesMode = FlagFilterModeValue.Only };
        Assert.False(FilterStateComparison.SameFilter(favorites, new FilterStateModel { FavoritesMode = FlagFilterModeValue.Only, OnlyUnrated = true }));
        Assert.False(FilterStateComparison.SameFilter(favorites, new FilterStateModel { FavoritesMode = FlagFilterModeValue.Only, MinRatingHalfStars = 6 }));
        Assert.False(FilterStateComparison.SameFilter(new FilterStateModel { MinRatingHalfStars = 6 }, new FilterStateModel { MinRatingHalfStars = 7 }));
        Assert.False(FilterStateComparison.IsDefault(new FilterStateModel { OnlyUnrated = true }));
        Assert.False(FilterStateComparison.IsDefault(new FilterStateModel { MinRatingHalfStars = 1 }));
    }

    [Fact]
    public void Parser_ReadsDateRanges_AsTheSharedFixtureSays()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "filter-date-ranges.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("filter"), out var parsed, out var error), $"{name}: {error}");
            Assert.True(ExpectedRange(testCase.GetProperty("addedRange")) == parsed!.AddedRange, $"{name}: read added {parsed.AddedRange}.");
            Assert.True(ExpectedRange(testCase.GetProperty("createdRange")) == parsed.CreatedRange, $"{name}: read created {parsed.CreatedRange}.");
        }
    }

    // The library query, its count, and the random pick, as the routes run them, at 22:00 on 21 October 2030 five hours
    // behind UTC. Each item's dates sit near a range's edge in that zone, and some fall on another day in UTC.
    [Fact]
    public void LibraryQueryAndRandomPick_ApplyDateRanges()
    {
        var host = SeedDatedItems();
        var operations = new LibraryOperationsService(host, new ServerLogService(_tempDir));
        var playback = Playback(host);
        (string Filter, string[] Ids)[] cases =
        [
            ("""{}""", ["month", "old", "quarter", "undated", "week"]),
            ("""{"addedRange":null,"createdRange":null}""", ["month", "old", "quarter", "undated", "week"]),
            ("""{"addedRange":"last7Days"}""", ["week"]),
            ("""{"addedRange":"last30Days"}""", ["month", "week"]),
            ("""{"addedRange":"last90Days"}""", ["month", "quarter", "week"]),
            ("""{"addedRange":"thisYear"}""", ["month", "old", "quarter", "week"]),
            ("""{"addedRange":{"from":"2030-09-22","to":"2030-10-14"}}""", ["month"]),
            ("""{"createdRange":"last7Days"}""", ["old"]),
            ("""{"createdRange":"last30Days"}""", ["old", "quarter"]),
            ("""{"createdRange":"last90Days"}""", ["old", "quarter"]),
            ("""{"createdRange":"thisYear"}""", ["month", "old", "quarter"]),
            ("""{"createdRange":{"from":"2029-12-31","to":"2029-12-31"}}""", ["week"]),
            ("""{"addedRange":"last30Days","createdRange":"thisYear"}""", ["month"])
        ];

        foreach (var (filter, ids) in cases)
        {
            Assert.Equal(ids, QueryIds(operations, $$"""{"filterState":{{filter}}}"""));
            Assert.Equal(ids, PickIds(playback, $$"""{"filterState":{{filter}}}"""));
        }
    }

    [Fact]
    public void Comparison_TellsFiltersApartByDateRangeChoice()
    {
        var last30 = FilterDateRange.Of(FilterDateRangePreset.Last30Days);
        var sameDays = FilterDateRange.Custom(new DateOnly(2030, 9, 22), new DateOnly(2030, 10, 21));
        Assert.False(FilterStateComparison.IsDefault(new FilterStateModel { AddedRange = last30 }));
        Assert.False(FilterStateComparison.IsDefault(new FilterStateModel { CreatedRange = sameDays }));
        Assert.False(FilterStateComparison.SameFilter(new FilterStateModel { AddedRange = last30 }, new FilterStateModel { AddedRange = sameDays }));
        Assert.False(FilterStateComparison.SameFilter(new FilterStateModel { AddedRange = last30 }, new FilterStateModel { CreatedRange = last30 }));
        Assert.False(FilterStateComparison.SameFilter(
            new FilterStateModel { CreatedRange = sameDays },
            new FilterStateModel { CreatedRange = FilterDateRange.Custom(new DateOnly(2030, 9, 22), new DateOnly(2030, 10, 22)) }));
        Assert.False(FilterStateComparison.SameFilter(
            new FilterStateModel { CreatedRange = sameDays },
            new FilterStateModel { CreatedRange = FilterDateRange.Custom(new DateOnly(2030, 9, 23), new DateOnly(2030, 10, 21)) }));
        Assert.True(FilterStateComparison.SameFilter(
            new FilterStateModel { AddedRange = last30, CreatedRange = sameDays },
            new FilterStateModel { AddedRange = FilterDateRange.Of(FilterDateRangePreset.Last30Days), CreatedRange = FilterDateRange.Custom(new DateOnly(2030, 9, 22), new DateOnly(2030, 10, 21)) }));
    }

    [Fact]
    public void Parser_ReadsYearRange_AsTheSharedFixtureSays()
    {
        using var fixture = JsonDocument.Parse(File.ReadAllText(OpenApiSpec.RepoPath("shared", "fixtures", "filter-year-range.json")));
        var cases = fixture.RootElement.EnumerateArray().ToList();
        Assert.NotEmpty(cases);
        foreach (var testCase in cases)
        {
            var name = testCase.GetProperty("name").GetString();
            Assert.True(LibraryListFilterParser.TryParse(testCase.GetProperty("filter"), out var parsed, out var error), $"{name}: {error}");
            var expected = testCase.GetProperty("yearRange");
            var expectedRange = expected.ValueKind == JsonValueKind.Null
                ? null
                : FilterYearRange.Of(ExpectedYear(expected, "from"), ExpectedYear(expected, "to"));
            Assert.True(expectedRange == parsed!.YearRange, $"{name}: read {parsed.YearRange}.");
        }
    }

    // The library query, its count, and the random pick, as the routes run them. A filter without a year range, as a
    // preset saved before there was one holds, has no year limit, and an item without a year is outside every range.
    [Fact]
    public void LibraryQueryAndRandomPick_ApplyYearRange()
    {
        var host = SeedItemsWithYears(("y1989", 1989), ("y1990", 1990), ("y1999", 1999), ("y2000", 2000), ("none", null));
        var operations = new LibraryOperationsService(host, new ServerLogService(_tempDir));
        var playback = Playback(host);
        (string Filter, string[] Ids)[] cases =
        [
            ("""{}""", ["none", "y1989", "y1990", "y1999", "y2000"]),
            ("""{"yearRange":null}""", ["none", "y1989", "y1990", "y1999", "y2000"]),
            ("""{"yearRange":{"from":1990,"to":1999}}""", ["y1990", "y1999"]),
            ("""{"yearRange":{"from":1999,"to":1999}}""", ["y1999"]),
            ("""{"yearRange":{"from":1999}}""", ["y1999", "y2000"]),
            ("""{"yearRange":{"to":1990}}""", ["y1989", "y1990"]),
            ("""{"yearRange":{"to":0}}""", []),
            ("""{"yearRange":{"from":2001}}""", [])
        ];

        foreach (var (filter, ids) in cases)
        {
            Assert.Equal(ids, QueryIds(operations, $$"""{"filterState":{{filter}}}"""));
            if (ids.Length > 0)
            {
                Assert.Equal(ids, PickIds(playback, $$"""{"filterState":{{filter}}}"""));
            }
        }
    }

    [Fact]
    public void Comparison_TellsFiltersApartByYearRange()
    {
        Assert.False(FilterStateComparison.IsDefault(new FilterStateModel { YearRange = FilterYearRange.Of(1990, null) }));
        Assert.False(FilterStateComparison.SameFilter(
            new FilterStateModel { YearRange = FilterYearRange.Of(1990, null) },
            new FilterStateModel { YearRange = FilterYearRange.Of(null, 1990) }));
        Assert.False(FilterStateComparison.SameFilter(
            new FilterStateModel { YearRange = FilterYearRange.Of(1990, 1999) },
            new FilterStateModel { YearRange = FilterYearRange.Of(1990, 2000) }));
        Assert.True(FilterStateComparison.SameFilter(
            new FilterStateModel { YearRange = FilterYearRange.Of(1990, 1999) },
            new FilterStateModel { YearRange = FilterYearRange.Of(1990, 1999) }));
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    private LibraryCatalogHost SeedPlainFavoriteAndBlacklisted()
    {
        Directory.CreateDirectory(_tempDir);
        var items = new List<SeedItem>();
        foreach (var (id, favorite, blacklisted) in new[] { ("plain", false, false), ("favorite", true, false), ("blacklisted", false, true) })
        {
            var path = Path.Combine(_tempDir, id + ".mp4");
            File.WriteAllBytes(path, [0x01, 0x02]);
            items.Add(new SeedItem(id, path)
            {
                FileName = id + ".mp4",
                RelativePath = id + ".mp4",
                SourceId = "s1",
                IsFavorite = favorite,
                IsBlacklisted = blacklisted
            });
        }

        CatalogSeed.Write(_tempDir, sources: [new SeedSource("s1", _tempDir)], items: items);
        return CatalogOpen.Host(_tempDir);
    }

    // A video in each of a playable and three unplayable containers, and a photo, with names that agree with their
    // media types.
    private LibraryCatalogHost SeedBrowserPlayableItems()
    {
        Directory.CreateDirectory(_tempDir);
        var items = new List<SeedItem>();
        foreach (var (id, fileName, mediaType) in new[] { ("clip", "clip.mp4", 0), ("film", "film.mkv", 0), ("old", "old.avi", 0), ("photo", "photo.jpg", 1) })
        {
            var path = Path.Combine(_tempDir, fileName);
            File.WriteAllBytes(path, [0x01, 0x02]);
            items.Add(new SeedItem(id, path)
            {
                FileName = fileName,
                RelativePath = fileName,
                SourceId = "s1",
                MediaType = mediaType
            });
        }

        CatalogSeed.Write(_tempDir, sources: [new SeedSource("s1", _tempDir)], items: items);
        return CatalogOpen.Host(_tempDir);
    }

    // An unrated item, one rated 1 star, and one rated 4 stars.
    private LibraryCatalogHost SeedRatedItems()
    {
        Directory.CreateDirectory(_tempDir);
        var items = new List<SeedItem>();
        foreach (var (id, halfStars) in new (string Id, int? HalfStars)[] { ("unrated", null), ("low", 2), ("high", 8) })
        {
            var path = Path.Combine(_tempDir, id + ".mp4");
            File.WriteAllBytes(path, [0x01, 0x02]);
            items.Add(new SeedItem(id, path)
            {
                FileName = id + ".mp4",
                RelativePath = id + ".mp4",
                SourceId = "s1",
                RatingHalfStars = halfStars
            });
        }

        CatalogSeed.Write(_tempDir, sources: [new SeedSource("s1", _tempDir)], items: items);
        return CatalogOpen.Host(_tempDir);
    }

    // Items whose dates added and created, written as the local time five hours behind UTC, sit near the ranges' edges
    // on 21 October 2030, and an item with neither date. The catalog's clock stops at 22:00 that day in that zone.
    private LibraryCatalogHost SeedDatedItems()
    {
        Directory.CreateDirectory(_tempDir);
        static DateTime Local(int year, int month, int day, int hour, int minute) =>
            new DateTime(year, month, day, hour, minute, 0, DateTimeKind.Utc).AddHours(5);
        var items = new List<SeedItem>();
        foreach (var (id, added, created) in new (string Id, DateTime? Added, DateTime? Created)[]
                 {
                     ("week", Local(2030, 10, 15, 0, 30), Local(2029, 12, 31, 23, 30)),
                     ("month", Local(2030, 9, 22, 1, 0), Local(2030, 1, 1, 0, 30)),
                     ("quarter", Local(2030, 7, 24, 0, 0), Local(2030, 10, 14, 23, 59)),
                     ("old", Local(2030, 2, 1, 12, 0), Local(2030, 10, 21, 12, 0)),
                     ("undated", null, null)
                 })
        {
            var path = Path.Combine(_tempDir, id + ".mp4");
            File.WriteAllBytes(path, [0x01, 0x02]);
            items.Add(new SeedItem(id, path)
            {
                FileName = id + ".mp4",
                RelativePath = id + ".mp4",
                SourceId = "s1",
                DateAddedUtc = added,
                LastWriteTimeUtc = created
            });
        }

        CatalogSeed.Write(_tempDir, sources: [new SeedSource("s1", _tempDir)], items: items);
        var host = CatalogOpen.Host(_tempDir);
        host.Session.Time = new TestClock(new DateTimeOffset(2030, 10, 22, 3, 0, 0, TimeSpan.Zero), TestClock.FiveHoursBehindUtc);
        return host;
    }

    private LibraryCatalogHost SeedItemsWithYears(params (string Id, int? Year)[] years)
    {
        Directory.CreateDirectory(_tempDir);
        var items = new List<SeedItem>();
        foreach (var (id, year) in years)
        {
            var path = Path.Combine(_tempDir, id + ".mp4");
            File.WriteAllBytes(path, [0x01, 0x02]);
            items.Add(new SeedItem(id, path)
            {
                FileName = id + ".mp4",
                RelativePath = id + ".mp4",
                SourceId = "s1",
                Metadata = new ItemMetadata { Year = year }
            });
        }

        CatalogSeed.Write(_tempDir, sources: [new SeedSource("s1", _tempDir)], items: items);
        return CatalogOpen.Host(_tempDir);
    }

    private static int? ExpectedYear(JsonElement range, string name) =>
        range.GetProperty(name).ValueKind == JsonValueKind.Null ? null : range.GetProperty(name).GetInt32();

    // A fixture writes a preset range as its name and a custom range as its days.
    /// <summary>A filter's category match modes in key order, keys folded, as one line.</summary>
    private static string DescribeModes(Dictionary<string, TagMatchModeValue>? modes) =>
        string.Join(",", (modes ?? []).Select(pair => $"{pair.Key.ToLowerInvariant()}={pair.Value}").Order(StringComparer.Ordinal));

    private static FilterDateRange? ExpectedRange(JsonElement expected) => expected.ValueKind switch
    {
        JsonValueKind.Null => null,
        JsonValueKind.String => FilterDateRange.TryParsePreset(expected.GetString(), out var preset)
            ? FilterDateRange.Of(preset)
            : throw new InvalidOperationException($"Unknown expected preset '{expected.GetString()}'."),
        _ => FilterDateRange.Custom(ExpectedDay(expected, "from"), ExpectedDay(expected, "to"))
    };

    private static DateOnly ExpectedDay(JsonElement range, string name) =>
        FilterDateRange.TryParseDay(range.GetProperty(name).GetString(), out var day)
            ? day
            : throw new InvalidOperationException($"Expected {name} '{range.GetProperty(name).GetString()}' isn't a day.");

    private static string[] QueryIds(LibraryOperationsService operations, string body)
    {
        var outcome = operations.QueryLibrary(Body<LibraryQueryRequest>(body));
        Assert.True(outcome.Accepted, outcome.Error);
        var ids = outcome.Body!["items"]!.AsArray().Select(item => item!["id"]!.GetValue<string>()).Order(StringComparer.Ordinal).ToArray();
        Assert.Equal(ids.Length, outcome.Body["totalCount"]!.GetValue<int>());
        return ids;
    }

    // Shuffle, on by default, picks every eligible item once before any again, so six picks of a new cycle cover each
    // set these tests pick from, of up to five items.
    private static string[] PickIds(LibraryPlaybackService playback, string body)
    {
        var request = Body<RandomRequest>(body);
        Assert.True(playback.TryResetRandom());
        var picked = new SortedSet<string>(StringComparer.Ordinal);
        for (var attempt = 0; attempt < 6; attempt++)
        {
            Assert.True(playback.TrySelectRandom(request, out var response, out var statusCode, out var error), $"{body}: {statusCode} {error}");
            picked.Add(response!.Item!.ItemId);
        }

        return [.. picked];
    }

    // Seeded, so every run picks the same items.
    private static LibraryPlaybackService Playback(LibraryCatalogHost host)
    {
        return new LibraryPlaybackService(new ServerMediaTokenStore(), NullLogger<LibraryPlaybackService>.Instance, host, random: new Random(1));
    }

    private static T Body<T>(string json)
    {
        return JsonSerializer.Deserialize<T>(json, OpenApiSpec.ServerJsonOptions)!;
    }

    // A fixture names each expected mode in lower case.
    private static FlagFilterModeValue ExpectedMode(JsonElement testCase, string name) => testCase.GetProperty(name).GetString() switch
    {
        "off" => FlagFilterModeValue.Off,
        "only" => FlagFilterModeValue.Only,
        "excluded" => FlagFilterModeValue.Excluded,
        var other => throw new InvalidOperationException($"Unknown expected mode '{other}'.")
    };
}
