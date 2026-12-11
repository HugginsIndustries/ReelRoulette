namespace ReelRoulette.Core.Playback;

/// <summary>
/// Reads a span of bytes at a position in a seekable stream, as the container readers read a file's boxes and elements,
/// never past its end.
/// </summary>
internal static class SeekableReads
{
    /// <summary>Exactly <paramref name="count"/> bytes from <paramref name="position"/>, or null when the file ends first.</summary>
    public static async Task<byte[]?> ReadAtAsync(Stream stream, long position, int count, CancellationToken cancellationToken)
    {
        if (position < 0 || count > stream.Length - position)
        {
            return null;
        }

        stream.Seek(position, SeekOrigin.Begin);
        var buffer = new byte[count];
        var read = await stream.ReadAtLeastAsync(buffer, count, throwOnEndOfStream: false, cancellationToken);
        return read == count ? buffer : null;
    }

    /// <summary>Up to <paramref name="count"/> bytes from <paramref name="position"/>: fewer near the end of the file, none past it.</summary>
    public static async Task<byte[]> ReadUpToAsync(Stream stream, long position, int count, CancellationToken cancellationToken)
    {
        var available = position < 0 ? 0 : Math.Max(0, Math.Min(count, stream.Length - position));
        return await ReadAtAsync(stream, position, (int)available, cancellationToken) ?? [];
    }
}
