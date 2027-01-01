using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

/// <summary>Which files the refresh's walk of a source takes, and what it does with a folder it can't read and a file renamed only by case.</summary>
public sealed partial class RefreshPipelineServiceTests
{
    private const UnixFileMode FullAccess = UnixFileMode.UserRead | UnixFileMode.UserWrite | UnixFileMode.UserExecute;

    [Fact]
    public async Task SourceRefresh_LeavesOutHiddenFilesAndSystemFolders_AtAnyDepth()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([]);
        string[] skipped =
        [
            "._clip.mp4", ".clip.mp4", ".hidden/clip.mp4", ".Trash-1000/files/clip.mp4", "@Recycle/clip.mp4", "@Recently-Snapshot/day/clip.mp4",
            "#recycle/clip.mp4", "@eaDir/clip.mp4", "$RECYCLE.BIN/clip.mp4", "System Volume Information/clip.mp4"
        ];
        foreach (var path in skipped)
        {
            library.Write("media", path, "skipped");
            library.Write("media", "trip/day one/" + path, "skipped");
        }

        string[] taken = ["clip.mp4", "trip/clip.mp4", "trip/day one/clip.mp4", "recycle/clip.mp4", "#recycled/clip.mp4", "a.b/c.d.mp4"];
        foreach (var path in taken)
        {
            library.Write("media", path, "taken");
        }

        if (OperatingSystem.IsWindows())
        {
            library.Write("media", "marked.mp4", "skipped");
            File.SetAttributes(library.PathOf("media", "marked.mp4"), FileAttributes.Hidden);
        }

        await RefreshSourcesAsync(library.CreateService());

        Assert.Equal(
            taken.Select(path => library.PathOf("media", path)).Order(StringComparer.Ordinal),
            library.Items().Values.Select(item => item.FullPath).Order(StringComparer.Ordinal));
    }

    [Theory]
    [InlineData(".private")]
    [InlineData("@Recycle")]
    public async Task SourceRefresh_ListsASource_WhoseOwnFolderItWouldLeaveOutElsewhere(string folder)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, [folder]);
        library.Seed([]);
        library.Write(folder, "trip/clip.mp4", "content");

        Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
    }

    [Fact]
    public async Task SourceRefresh_KeepsAnItemAlreadyInAHiddenFolder_WhileItsFileIsThere()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("stays", "media", "stays.mp4", "stays"), library.Item("hidden", "media", ".hidden/clip.mp4", "content")]);

        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(["hidden", "stays"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_RemovesAnItem_WhoseFileMovedIntoARecycleFolder()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("stays", "media", "stays.mp4", "stays"), library.Item("deleted", "media", "clip.mp4", "content")]);
        library.Move("media", "clip.mp4", "media", "@Recycle/clip.mp4");

        Assert.Equal((0, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        Assert.Equal(["stays"], library.Items().Keys);
    }

    // With no access at all the system can't say whether a file is there. With only the right to enter the folder it says
    // the deleted file is gone, and only the folder having been unreadable keeps the item.
    [Theory]
    [InlineData(UnixFileMode.None)]
    [InlineData(UnixFileMode.UserExecute)]
    public async Task SourceRefresh_RefreshesTheRest_AndKeepsTheItemsOfAFolderItCannotRead(UnixFileMode access)
    {
        if (OperatingSystem.IsWindows() || FilePermissions.AreIgnored)
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media", "other"]);
        library.Seed(
        [
            library.Item("stays", "media", "stays.mp4", "stays"),
            library.Item("removed", "media", "removed.mp4", "removed file"),
            library.Item("kept", "media", "closed/deep/kept.mp4", "kept content"),
            library.Item("copied", "media", "closed/copied.mp4", "copied content!")
        ]);
        File.Delete(library.PathOf("media", "removed.mp4"));
        File.Delete(library.PathOf("media", "closed/deep/kept.mp4"));
        library.Move("media", "closed/copied.mp4", "other", "copied.mp4");
        library.Write("media", "zoo/added.mp4", "added");

        var closed = library.PathOf("media", "closed");
        File.SetUnixFileMode(closed, access);
        try
        {
            Assert.Equal((2, 1, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        }
        finally
        {
            File.SetUnixFileMode(closed, FullAccess);
        }

        var items = library.Items();
        Assert.Equal(5, items.Count);
        Assert.Equal(library.PathOf("media", "closed/deep/kept.mp4"), items["kept"].FullPath);
        Assert.Equal(library.PathOf("media", "closed/copied.mp4"), items["copied"].FullPath);

        // The sources were listed twice, and the folder is warned of once.
        Assert.Equal([("media", 1)], UnreadableFolderWarnings(scope));
    }

    [Fact]
    public async Task SourceRefresh_NeitherRemovesNorMovesItems_WhoseFolderCannotBeReadOnlyTheSecondTime()
    {
        if (OperatingSystem.IsWindows() || FilePermissions.AreIgnored)
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed(
        [
            library.Item("stays", "media", "stays.mp4", "stays"),
            library.Item("removed", "media", "removed.mp4", "removed file"),
            library.Item("gone", "media", "closed/gone.mp4", "gone content"),
            library.Item("moved", "media", "closed/moved.mp4", "moved content!")
        ]);
        File.Delete(library.PathOf("media", "removed.mp4"));
        File.Delete(library.PathOf("media", "closed/gone.mp4"));
        library.Move("media", "closed/moved.mp4", "media", "open/moved.mp4");
        var closed = library.PathOf("media", "closed");
        var service = library.CreateService();
        var listings = 0;
        service.SetMediaFileLister((root, list) =>
        {
            if (++listings == 2 && !OperatingSystem.IsWindows())
            {
                // Enterable, so the system still says the files are gone.
                File.SetUnixFileMode(closed, UnixFileMode.UserExecute);
            }

            return list(root);
        });
        try
        {
            Assert.Equal((0, 1, 0, 0, 3), Counts(await RefreshSourcesAsync(service)));
        }
        finally
        {
            File.SetUnixFileMode(closed, FullAccess);
        }

        Assert.Equal(2, listings);
        Assert.Equal([("media", 1)], UnreadableFolderWarnings(scope));
        Assert.Equal(library.PathOf("media", "closed/moved.mp4"), library.Items()["moved"].FullPath);

        // Once the folder can be read again, the refresh does what it put off.
        Assert.Equal((0, 1, 0, 1, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(library.PathOf("media", "open/moved.mp4"), library.Items()["moved"].FullPath);
    }

    [Fact]
    public async Task SourceRefresh_KeepsAnItem_WhenTheSystemCannotSayWhetherItsFileIsThere()
    {
        if (OperatingSystem.IsWindows() || FilePermissions.AreIgnored)
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("stays", "media", "stays.mp4", "stays"), library.Item("unknown", "media", "closed/clip.mp4", "content")]);
        File.Delete(library.PathOf("media", "closed/clip.mp4"));

        // The folder can be listed but not entered.
        var closed = library.PathOf("media", "closed");
        File.SetUnixFileMode(closed, UnixFileMode.UserRead);
        try
        {
            Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(library.CreateService())));
        }
        finally
        {
            File.SetUnixFileMode(closed, FullAccess);
        }

        Assert.Equal(["stays", "unknown"], library.Items().Keys.Order(StringComparer.Ordinal));
    }

    [Fact]
    public async Task SourceRefresh_KeepsASourcesItems_WhenItsOwnFolderCannotBeRead()
    {
        if (OperatingSystem.IsWindows() || FilePermissions.AreIgnored)
        {
            return;
        }

        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["closed", "open"]);
        library.Seed([library.Item("kept", "closed", "clip.mp4", "content")]);
        library.Write("open", "added.mp4", "added");
        var service = library.CreateService();
        File.SetUnixFileMode(library.Root("closed"), UnixFileMode.None);
        try
        {
            Assert.Equal((1, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        }
        finally
        {
            File.SetUnixFileMode(library.Root("closed"), FullAccess);
        }

        Assert.Contains("kept", library.Items().Keys);
        Assert.Equal("closed", Assert.Single(service.GetStatus().KeptSources).SourceId);
        Assert.Equal([("closed", 1)], UnreadableFolderWarnings(scope));
    }

    [Theory]
    [InlineData("trip/Clip.MP4", "trip/clip.mp4")]
    [InlineData("Trip/Day/clip.mp4", "trip/Day/clip.mp4")]
    public async Task SourceRefresh_FileOrFolderRenamedOnlyByCase_KeepsItsItemAndStoresTheNewPath(string before, string after)
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("clip", "media", before, "content") with { IsFavorite = true, PlayCount = 4, Tags = ["Sea"] }], [new SeedTag("Sea")]);
        library.Move("media", before, "media", after);
        if (File.Exists(library.PathOf("media", before)))
        {
            // The file system ignores case, so the stored path still opens the file.
            return;
        }

        var service = library.CreateService();
        Assert.Equal((0, 0, 1, 0, 0), Counts(await RefreshSourcesAsync(service)));

        var item = Assert.Single(library.Items()).Value;
        var path = library.PathOf("media", after);
        Assert.Equal(
            ("clip", path, Path.GetRelativePath(library.Root("media"), path), Path.GetFileName(path)),
            (item.Id, item.FullPath, item.RelativePath, item.FileName));
        Assert.True(File.Exists(item.FullPath));
        Assert.Equal((true, 4), (item.IsFavorite, item.PlayCount));
        Assert.Equal(["Sea"], library.Session.TagNames(item.TagIds));
        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
    }

    [Fact]
    public async Task SourceRefresh_FileRenamedOnlyByCase_IsHashedAgain_WhenItAlsoChanged()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("clip", "media", "Clip.mp4", "content")]);
        File.Delete(library.PathOf("media", "Clip.mp4"));
        library.Write("media", "clip.mp4", "longer content");
        if (File.Exists(library.PathOf("media", "Clip.mp4")))
        {
            return;
        }

        await RefreshSourcesAsync(library.CreateService());

        var item = library.Items()["clip"];
        Assert.Equal(ComputeSha256(library.PathOf("media", "clip.mp4")), item.Fingerprint, ignoreCase: true);
    }

    [Fact]
    public async Task SourceRefresh_LeavesAnItemAlone_WhileFilesOfBothCasingsExist()
    {
        using var scope = new DataFolderScope();
        var library = new MovedFilesLibrary(scope, ["media"]);
        library.Seed([library.Item("clip", "media", "Clip.mp4", "content")]);
        var other = library.PathOf("media", "clip.mp4");
        if (File.Exists(other))
        {
            return;
        }

        library.Write("media", "clip.mp4", "other content");
        var service = library.CreateService();

        // Whichever casing the folder lists first.
        service.SetMediaFileLister((_, _) => [other, library.PathOf("media", "Clip.mp4")]);

        Assert.Equal((0, 0, 0, 0, 0), Counts(await RefreshSourcesAsync(service)));
        Assert.Equal(library.PathOf("media", "Clip.mp4"), library.Items()["clip"].FullPath);
    }

    private static List<(string SourceId, int Folders)> UnreadableFolderWarnings(DataFolderScope scope) =>
        TestLog.Entries(scope.RootPath)
            .Where(entry => entry.Lvl == ServerLogLevel.Warn && entry.Data?["unreadableFolders"] != null)
            .Select(entry => ((string)entry.Data!["sourceId"]!, (int)entry.Data["unreadableFolders"]!))
            .ToList();
}
