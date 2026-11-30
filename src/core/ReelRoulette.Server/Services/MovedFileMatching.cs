using ReelRoulette.Core.Fingerprints;
using ReelRoulette.Core.Library;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A media file a refresh found in a source, with what it has read of it so far. It's a new file, or with
/// <paramref name="copy"/> one that item has already, which a missing item can take the place of.
/// </summary>
internal sealed class FoundFile(CatalogRefreshSource source, string path, CatalogRefreshItem? copy = null)
{
    public CatalogRefreshSource Source { get; } = source;

    /// <summary>The path as it was listed, which on a case-sensitive disk can be spelled unlike its item's.</summary>
    public string Path { get; } = path;

    public CatalogRefreshItem? Copy { get; } = copy;
    public string FileName { get; } = System.IO.Path.GetFileName(path);
    public int MediaType { get; } = SupportedMediaExtensions.IsVideoExtension(System.IO.Path.GetExtension(path)) ? 0 : 1;

    /// <summary>Null until it's read, and when it can't be.</summary>
    public long? SizeBytes { get; private set; }

    public DateTime? LastWriteTimeUtc { get; private set; }
    public string? Fingerprint { get; private set; }

    /// <summary>
    /// Whether nothing is there to read: it vanished once it was listed, or it's a link whose target is gone. It can't be
    /// added, and it can't be a missing item's file.
    /// </summary>
    public bool IsGone { get; private set; }

    /// <summary>
    /// Whether its size couldn't be read, it couldn't be read in full, or it changed while it was read, so it can't be
    /// told whether it's a missing item's file. The next refresh tries it again.
    /// </summary>
    public bool IsUnreadable { get; private set; }

    /// <summary>
    /// Reads its size and write time. While they are the ones its item has stored, that item's ready fingerprint is its
    /// own, and otherwise, as for a copy first found half copied, it's read like a new file's.
    /// </summary>
    public void ReadInfo()
    {
        try
        {
            var info = new FileInfo(Path);
            SizeBytes = info.Length;
            LastWriteTimeUtc = info.LastWriteTimeUtc;

            // .NET reads a link itself, which is there even when its target isn't. Reading the target's attributes tells
            // a target that's gone, which throws as a missing file does, from one that can't be reached.
            if (info.Attributes.HasFlag(FileAttributes.ReparsePoint) && info.ResolveLinkTarget(returnFinalTarget: true) is { } target)
            {
                _ = File.GetAttributes(target.FullName);
            }
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            // A link's own size isn't its target's, so a file that's gone never has one.
            IsGone = true;
            SizeBytes = null;
            return;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            IsUnreadable = true;
            if (Copy is { HasReadyFingerprint: true })
            {
                // Its stored size still tells which items it could be, so it doesn't hold back every one of its type.
                SizeBytes = Copy.FileSizeBytes;
            }

            return;
        }

        if (Copy is { HasReadyFingerprint: true } && Copy.FileSizeBytes == SizeBytes && Copy.LastWriteTimeUtc == LastWriteTimeUtc)
        {
            Fingerprint = Copy.Fingerprint;
        }
    }

    /// <summary>Reads the whole file, whose size and write time then are the ones its fingerprint belongs to.</summary>
    public void ReadFingerprint(Func<string, FileFingerprintResult> read)
    {
        var result = read(Path);
        if (!string.IsNullOrWhiteSpace(result.Error) || !result.IsStableRead || string.IsNullOrWhiteSpace(result.Fingerprint))
        {
            IsUnreadable = true;
            return;
        }

        Fingerprint = result.Fingerprint;
        SizeBytes = result.FileSizeBytes;
        LastWriteTimeUtc = result.LastWriteTimeUtc;
    }

    /// <summary>Whether its content is the item's, by the fingerprint of the whole file.</summary>
    public bool HasContentOf(CatalogRefreshItem item) =>
        Fingerprint != null && string.Equals(Fingerprint, item.Fingerprint, StringComparison.OrdinalIgnoreCase);
}

/// <summary>
/// Entries by media type and size, and the one rule that says which could be the same file: those of the same type
/// whose sizes are the same, or where either size isn't known. It finds them without comparing with every entry.
/// </summary>
internal sealed class ByTypeAndSize<T>
{
    private readonly ILookup<(int MediaType, long SizeBytes), T> _known;
    private readonly ILookup<int, T> _unknown;

    public ByTypeAndSize(IEnumerable<T> entries, Func<T, (int MediaType, long? SizeBytes)> typeAndSize)
    {
        var sized = entries.Select(entry => (Entry: entry, Key: typeAndSize(entry))).ToList();
        _known = sized
            .Where(entry => entry.Key.SizeBytes != null)
            .ToLookup(entry => (entry.Key.MediaType, entry.Key.SizeBytes!.Value), entry => entry.Entry);
        _unknown = sized
            .Where(entry => entry.Key.SizeBytes == null)
            .ToLookup(entry => entry.Key.MediaType, entry => entry.Entry);
    }

    public IEnumerable<T> ThatCouldBe(FoundFile file) => ThatCouldBe(file.MediaType, file.SizeBytes);

    public IEnumerable<T> ThatCouldBe(CatalogRefreshItem item) => ThatCouldBe(item.MediaType, item.FileSizeBytes);

    private IEnumerable<T> ThatCouldBe(int mediaType, long? sizeBytes)
    {
        var known = sizeBytes is { } size
            ? _known[(mediaType, size)]
            : _known.Where(entries => entries.Key.MediaType == mediaType).SelectMany(entries => entries);
        return known.Concat(_unknown[mediaType]);
    }
}

/// <summary>The one rule that matches a refresh's missing items with the files they moved to.</summary>
internal static class MovedFileMatching
{
    public static ByTypeAndSize<CatalogRefreshItem> BySize(IEnumerable<CatalogRefreshItem> items) =>
        new(items, item => (item.MediaType, item.FileSizeBytes));

    public static ByTypeAndSize<FoundFile> BySize(IEnumerable<FoundFile> files) =>
        new(files, file => (file.MediaType, file.SizeBytes));

    /// <summary>
    /// Pairs missing items with files of the same type, size, and fingerprint of the whole file, each item and each file
    /// at most once. A file in the item's own source comes first, whatever its name, and then the file whose path ends
    /// most like the item's. So items with the same content that moved with their folders take the files from them.
    /// </summary>
    public static Dictionary<CatalogRefreshItem, FoundFile> Pair(
        IEnumerable<CatalogRefreshItem> missing,
        IEnumerable<FoundFile> files,
        CancellationToken cancellationToken)
    {
        var filesBySize = BySize(files);
        var pairs = new Dictionary<CatalogRefreshItem, FoundFile>();
        var taken = new HashSet<FoundFile>();
        foreach (var sameContent in missing.Where(item => item.HasReadyFingerprint).GroupBy(item => item.Fingerprint!, StringComparer.OrdinalIgnoreCase))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var closestFirst = sameContent
                .SelectMany(
                    item => filesBySize.ThatCouldBe(item).Where(file => file.HasContentOf(item)),
                    (item, file) => (Item: item, File: file))
                .OrderByDescending(pair => IsWithinSource(pair.Item, pair.File))
                .ThenByDescending(pair => SharedPathEnd(pair.Item.FullPath, pair.File.Path));
            foreach (var (item, file) in closestFirst)
            {
                if (!pairs.ContainsKey(item) && taken.Add(file))
                {
                    pairs.Add(item, file);
                }
            }
        }

        return pairs;
    }

    /// <summary>Whether the file is in the item's own source.</summary>
    public static bool IsWithinSource(CatalogRefreshItem item, FoundFile file) =>
        string.Equals(item.SourceId, file.Source.Id, StringComparison.OrdinalIgnoreCase);

    /// <summary>How many names two paths share from their end: the file name, the folder it's in, and so on up.</summary>
    private static int SharedPathEnd(string left, string right)
    {
        return Names(left).Zip(Names(right)).TakeWhile(pair => string.Equals(pair.First, pair.Second, StringComparison.OrdinalIgnoreCase)).Count();

        static IEnumerable<string> Names(string path) =>
            Enumerable.Reverse(path.Split(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
    }
}
