using ReelRoulette.Core.Storage;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class LibrarySourcePathTests
{
    [Theory]
    [InlineData("/mnt/nas/multimedia/YouTube/", "YouTube")]
    [InlineData("/mnt/nas/multimedia/YouTube", "YouTube")]
    [InlineData("/mnt/nas/multimedia/YouTube\\", "YouTube")]
    [InlineData("C:\\media\\YouTube\\", "YouTube")]
    [InlineData("C:\\media\\YouTube", "YouTube")]
    [InlineData("  /mnt/nas/multimedia/YouTube/  ", "YouTube")]
    public void GetFolderDisplayName_UsesLastSegment_WhenPathHasTrailingSeparator(string path, string expected)
    {
        Assert.Equal(expected, LibrarySourcePath.GetFolderDisplayName(path));
        Assert.False(string.IsNullOrEmpty(LibrarySourcePath.GetFolderDisplayName(path)));
    }

    [Fact]
    public void GetFolderDisplayName_TrailingSlash_IsNotEmptyUnlikePathGetFileName()
    {
        const string path = "/mnt/nas/multimedia/YouTube/";
        Assert.Equal(string.Empty, Path.GetFileName(path));
        Assert.Equal("YouTube", LibrarySourcePath.GetFolderDisplayName(path));
    }

    [Fact]
    public void NormalizeRootPath_RemovesTrailingSeparators_WithoutStrippingRoot()
    {
        Assert.Equal("/mnt/nas/multimedia/YouTube", LibrarySourcePath.NormalizeRootPath("/mnt/nas/multimedia/YouTube/"));
        Assert.Equal("/mnt/nas/multimedia/YouTube", LibrarySourcePath.NormalizeRootPath("/mnt/nas/multimedia/YouTube"));
        Assert.Equal("/", LibrarySourcePath.NormalizeRootPath("/"));
        Assert.Equal("/", LibrarySourcePath.NormalizeRootPath("///"));
        Assert.Equal(string.Empty, LibrarySourcePath.NormalizeRootPath("   "));
    }

    [Fact]
    public void NormalizeRootPath_PreservesWindowsVolumeRoot()
    {
        Assert.Equal(@"C:\", LibrarySourcePath.NormalizeRootPath(@"C:\"));
        Assert.Equal(@"C:\", LibrarySourcePath.NormalizeRootPath(@"C:\\"));
        Assert.Equal("C:/", LibrarySourcePath.NormalizeRootPath("C:/"));
        Assert.Equal(@"D:\media", LibrarySourcePath.NormalizeRootPath(@"D:\media\"));
        Assert.NotEqual("C:", LibrarySourcePath.NormalizeRootPath(@"C:\"));
    }

    // Fully qualified on every OS, so the typed-path rule resolves these as it would a real folder on the server.
    private static readonly string Root = Path.Combine(Path.GetTempPath(), "rr-source-path-tests");
    private static readonly char Separator = Path.DirectorySeparatorChar;

    [Fact]
    public void ResolveTypedRootPath_ResolvesDotSegmentsRepeatedAndTrailingSeparators()
    {
        var media = Path.Combine(Root, "media");
        Assert.Equal(media, LibrarySourcePath.ResolveTypedRootPath(media + Separator));
        Assert.Equal(media, LibrarySourcePath.ResolveTypedRootPath($"  {media}{Separator}{Separator}  "));
        Assert.Equal(media, LibrarySourcePath.ResolveTypedRootPath(Path.Combine(Root, "other", "..", ".", "media")));
        Assert.Equal(media, LibrarySourcePath.ResolveTypedRootPath($"{Root}{Separator}{Separator}media"));
        // Windows also takes forward slashes, and the folder is stored with its own separator.
        Assert.Equal(media, LibrarySourcePath.ResolveTypedRootPath($"{Root}{Path.AltDirectorySeparatorChar}media"));
    }

    [Fact]
    public void ResolveTypedRootPath_KeepsTheFileSystemRoot()
    {
        var fileSystemRoot = Path.GetPathRoot(Root)!;
        Assert.Equal(fileSystemRoot, LibrarySourcePath.ResolveTypedRootPath(fileSystemRoot));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("media")]
    [InlineData("media/clips")]
    [InlineData("./media")]
    [InlineData("C:media")]
    public void ResolveTypedRootPath_RefusesAPathThatIsNotFullyQualified(string? path)
    {
        Assert.Null(LibrarySourcePath.ResolveTypedRootPath(path));
    }

    [Fact]
    public void Relate_TellsTheSameFolder_IgnoringCaseTrailingSeparatorsAndDotSegments()
    {
        var videos = Path.Combine(Root, "Videos");
        Assert.Equal(SourceRootRelation.Same, LibrarySourcePath.Relate(videos, videos));
        Assert.Equal(SourceRootRelation.Same, LibrarySourcePath.Relate(videos + Separator, videos));
        Assert.Equal(SourceRootRelation.Same, LibrarySourcePath.Relate(videos, videos + Separator));
        Assert.Equal(SourceRootRelation.Same, LibrarySourcePath.Relate(videos.ToUpperInvariant(), videos));
        Assert.Equal(SourceRootRelation.Same, LibrarySourcePath.Relate(Path.Combine(videos, "..", "Videos"), videos));
    }

    [Fact]
    public void Relate_TellsAFolderInsideASourceFromOneHoldingIt()
    {
        var videos = Path.Combine(Root, "Videos");
        Assert.Equal(SourceRootRelation.Inside, LibrarySourcePath.Relate(Path.Combine(videos, "Clips"), videos));
        Assert.Equal(SourceRootRelation.Inside, LibrarySourcePath.Relate(Path.Combine(videos, "clips", "2026") + Separator, videos + Separator));
        Assert.Equal(SourceRootRelation.Inside, LibrarySourcePath.Relate(Path.Combine(Root, "VIDEOS", "Clips"), videos));
        Assert.Equal(SourceRootRelation.Holds, LibrarySourcePath.Relate(Root, videos));
        Assert.Equal(SourceRootRelation.Holds, LibrarySourcePath.Relate(Root + Separator, Path.Combine(videos, "Clips")));
    }

    [Fact]
    public void Relate_KeepsASiblingThatSharesANamePrefixApart()
    {
        var videos = Path.Combine(Root, "Videos");
        Assert.Equal(SourceRootRelation.Apart, LibrarySourcePath.Relate(Path.Combine(Root, "Videos2"), videos));
        Assert.Equal(SourceRootRelation.Apart, LibrarySourcePath.Relate(Path.Combine(Root, "Vid"), videos));
        Assert.Equal(SourceRootRelation.Apart, LibrarySourcePath.Relate(Path.Combine(Root, "Photos"), videos));
    }

    [Fact]
    public void Relate_TheFileSystemRoot_HoldsEveryOtherFolder()
    {
        var fileSystemRoot = Path.GetPathRoot(Root)!;
        Assert.Equal(SourceRootRelation.Holds, LibrarySourcePath.Relate(fileSystemRoot, Root));
        Assert.Equal(SourceRootRelation.Inside, LibrarySourcePath.Relate(Root, fileSystemRoot));
        Assert.Equal(SourceRootRelation.Same, LibrarySourcePath.Relate(fileSystemRoot, fileSystemRoot));
    }

    [Fact]
    public void ResolveDisplayName_PrefersExplicitName_ThenFolderSegment_ThenARootsWholePath()
    {
        Assert.Equal("Custom", LibrarySourcePath.ResolveDisplayName("Custom", "/mnt/nas/multimedia/YouTube/"));
        Assert.Equal("YouTube", LibrarySourcePath.ResolveDisplayName("  ", "/mnt/nas/multimedia/YouTube/"));
        Assert.Equal("YouTube", LibrarySourcePath.ResolveDisplayName(null, "/mnt/nas/multimedia/YouTube/"));
        Assert.Equal("Custom", LibrarySourcePath.ResolveDisplayName("Custom", @"D:\"));
        Assert.Equal(@"D:\", LibrarySourcePath.ResolveDisplayName(null, @"D:\"));
        Assert.Equal("/", LibrarySourcePath.ResolveDisplayName("  ", "/"));
    }
}
