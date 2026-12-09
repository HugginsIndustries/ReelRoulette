namespace ReelRoulette.Server.Services;

/// <summary>The images the server serves from its own files: thumbnails and movies' posters.</summary>
internal static class ServedImage
{
    /// <summary>
    /// The version clients put in an image's URL, from its file's write time and length. Every write replaces the file,
    /// which changes it.
    /// </summary>
    public static string Version(FileInfo file) => $"{file.LastWriteTimeUtc.Ticks:x}-{file.Length:x}";
}
