using ReelRoulette.Core.Storage;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class LibraryRelativePathTests
{
    [Fact]
    public void GetRelativePath_OfARootWithATrailingSeparator_IsThePathInsideIt()
    {
        var baseDir = Path.Combine(Path.GetTempPath(), "rr-lib-relpath-" + Guid.NewGuid().ToString("N"));
        try
        {
            var moviesDir = Path.Combine(baseDir, "Movies");
            var filePath = Path.Combine(moviesDir, "Nest", "a.mp4");
            Directory.CreateDirectory(Path.GetDirectoryName(filePath)!);
            File.WriteAllText(filePath, "");

            var rel = LibraryRelativePath.GetRelativePath(moviesDir + Path.DirectorySeparatorChar, filePath);

            Assert.Equal(Path.Combine("Nest", "a.mp4"), rel);
        }
        finally
        {
            TryDeleteDir(baseDir);
        }
    }

    [Fact]
    public void NormalizeRelativeForDestinationRoot_OnNonWindows_StripsLeadingDriveFromStoredRelative()
    {
        if (OperatingSystem.IsWindows())
        {
            return;
        }

        var n = LibraryRelativePath.NormalizeRelativeForDestinationRoot(@"Z:\folder\file.mp4");
        Assert.Equal("folder/file.mp4", n.Replace(Path.DirectorySeparatorChar, '/'));
    }

    [Fact]
    public void NormalizeRelativeForDestinationRoot_MapsOppositeSeparatorsToCurrentOs()
    {
        var n = LibraryRelativePath.NormalizeRelativeForDestinationRoot("a/b/c");
        Assert.Equal("a/b/c", n.Replace('\\', '/'));
    }

    [Fact]
    public void CombineRootAndRelative_RejectsSiblingWhoseNameExtendsTheRoot()
    {
        var root = CombineTestRoot();
        var ex = Assert.Throws<ArgumentException>(() =>
            LibraryRelativePath.CombineRootAndRelative(root, "../movies-extra/a.mp4"));
        Assert.Contains("escapes the destination root", ex.Message, StringComparison.Ordinal);

        var inside = LibraryRelativePath.CombineRootAndRelative(root, "a.mp4");
        Assert.Equal(Path.Combine(root, "a.mp4"), inside);
    }

    [Fact]
    public void CombineRootAndRelative_RejectsParentSegmentThatDoesNotStartThePath()
    {
        var root = CombineTestRoot();
        Assert.Throws<ArgumentException>(() =>
            LibraryRelativePath.CombineRootAndRelative(root, "nested/../../movies-extra/a.mp4"));
    }

    [Fact]
    public void CombineRootAndRelative_AllowsParentSegmentThatStaysInsideTheRoot()
    {
        var root = CombineTestRoot();
        var combined = LibraryRelativePath.CombineRootAndRelative(root, "nested/../clip.mp4");
        Assert.Equal(Path.Combine(root, "clip.mp4"), combined);
    }

    // CombineRootAndRelative only resolves paths, so the folder is never created.
    private static string CombineTestRoot() =>
        Path.Combine(Path.GetTempPath(), "rr-lib-combine-" + Guid.NewGuid().ToString("N"), "media", "movies");

    private static void TryDeleteDir(string path)
    {
        try
        {
            if (Directory.Exists(path))
            {
                Directory.Delete(path, recursive: true);
            }
        }
        catch
        {
            // best-effort cleanup
        }
    }
}
