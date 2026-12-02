using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>
/// A place between two lines of <c>last.log</c> or one of its archives: the file, by an id that a rename doesn't change,
/// and the byte offset in it. Written as <c>1.{file id}.{offset}</c>, where <c>1</c> is the format's version.
/// </summary>
internal readonly record struct LogPosition(string FileId, long Offset)
{
    private const string Version = "1";

    public override string ToString() => $"{Version}.{FileId}.{Offset.ToString(CultureInfo.InvariantCulture)}";

    /// <summary>Reads a position this format writes, or none from no text, and returns false for any other text.</summary>
    public static bool TryParse(string? text, out LogPosition? position)
    {
        position = null;
        if (text is null)
        {
            return true;
        }

        if (text.Split('.') is [Version, { Length: 16 } id, var offset]
            && long.TryParse(offset, NumberStyles.None, CultureInfo.InvariantCulture, out var at))
        {
            position = new LogPosition(id, at);
            return true;
        }

        return false;
    }
}

/// <summary>A complete line, its line break left off, the file it is in, and where in that file it starts.</summary>
internal readonly record struct LogLine(string FileId, long Start, ReadOnlyMemory<byte> Bytes);

/// <summary>
/// What the Log Viewer asks for: each filter given, which an entry must all match; and where the page starts, before
/// <see cref="Before"/>, or where a live poll stops, after <see cref="After"/>.
/// </summary>
internal sealed record LogViewerQuery
{
    public const int DefaultLimit = 200;
    public const int MaxLimit = 500;

    public IReadOnlyCollection<string>? Lvl { get; init; }
    public IReadOnlyCollection<string>? Cat { get; init; }
    public IReadOnlyCollection<string>? Svc { get; init; }
    public string? Comp { get; init; }
    public string? Text { get; init; }

    /// <summary>The time window's start: entries written at or after it.</summary>
    public DateTimeOffset? From { get; init; }

    public LogPosition? Before { get; init; }
    public LogPosition? After { get; init; }
    public int Limit { get; init; }
}

/// <summary>
/// Reads <c>last.log</c> and its archives from their newest line back, one file at a time, without stopping the writer:
/// each file is open for reading with the writer still able to append to it, rename it, and delete it, as Windows
/// otherwise wouldn't let it. The file's order is the order of the entries' times, since the writer takes an entry's
/// time and appends it under one lock, so the newest line first is the newest entry first.
/// </summary>
internal sealed class ServerLogReader(string logPath, LogViewerQuery query)
{
    // How many bytes at a file's start make its id. Every entry's line is longer, so a file with an entry in it keeps
    // its id as it grows, and each starts with its own first entry's time.
    private const int IdBytes = 64;

    private const int ChunkBytes = 64 * 1024;

    /// <summary>Where the newest file read ends, after its last complete line, once <see cref="Lines"/> has begun.</summary>
    public LogPosition? Newest { get; private set; }

    /// <summary>How many bytes of the log's files this reader has read, for the tests of what a page costs.</summary>
    public long BytesRead { get; private set; }

    /// <summary>
    /// The newest page of entries that match the query, newest first. A full page gives the position of its oldest entry
    /// as the next page's cursor; one that reached the oldest archive, the window's start, or the poll's position gives
    /// none. Every answer gives where the newest file ends, for the next poll.
    /// </summary>
    public LogViewerResponse ReadPage()
    {
        var limit = Math.Clamp(query.Limit, 1, LogViewerQuery.MaxLimit);
        var filter = new LogFilter(query);
        var entries = new List<string>();
        string? older = null;
        foreach (var line in Lines())
        {
            var verdict = filter.Check(line.Bytes.Span);
            if (verdict == Verdict.Older)
            {
                break;
            }

            if (verdict == Verdict.Match && IsWholeJson(line.Bytes.Span))
            {
                entries.Add(Encoding.UTF8.GetString(line.Bytes.Span));
                if (entries.Count == limit)
                {
                    older = new LogPosition(line.FileId, line.Start).ToString();
                    break;
                }
            }
        }

        return new LogViewerResponse { Entries = entries, Older = older, Newest = Newest?.ToString() };
    }

    /// <summary>
    /// The complete lines between the positions asked for, newest first: from <c>last.log</c>'s end, or from
    /// <c>before</c>, back to <c>after</c>, or to the oldest archive's start. A file a rotation renamed while the lines
    /// were read is read once, by its id. A <c>before</c> whose file is gone gives none.
    /// </summary>
    public IEnumerable<LogLine> Lines()
    {
        var (before, after) = (query.Before, query.After);
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var started = before is null;
        foreach (var path in Paths())
        {
            using var stream = TryOpen(path);
            if (stream is null)
            {
                continue;
            }

            var id = FileId(stream);
            if (!seen.Add(id))
            {
                continue;
            }

            var end = CompleteEnd(stream);
            Newest ??= new LogPosition(id, end);
            if (!started)
            {
                if (id != before!.Value.FileId)
                {
                    continue;
                }

                started = true;
                end = Math.Min(before.Value.Offset, end);
            }

            var stop = after?.FileId == id ? after.Value.Offset : 0;
            foreach (var (start, bytes) in LinesBackward(stream, end, stop))
            {
                yield return new LogLine(id, start, bytes);
            }

            if (after?.FileId == id)
            {
                yield break;
            }
        }
    }

    private IEnumerable<string> Paths() =>
        [logPath, .. Enumerable.Range(1, ServerLogService.MaxArchives).Select(number => ServerLogService.ArchivePath(logPath, number))];

    private static FileStream? TryOpen(string path)
    {
        try
        {
            return new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
        }
        catch (Exception ex) when (ex is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
    }

    private string FileId(FileStream stream)
    {
        Span<byte> head = stackalloc byte[IdBytes];
        stream.Position = 0;
        var read = stream.ReadAtLeast(head, IdBytes, throwOnEndOfStream: false);
        BytesRead += read;
        return Convert.ToHexStringLower(SHA256.HashData(head[..read])[..8]);
    }

    /// <summary>Where the file's last complete line ends, so a line the writer is still appending waits for the next read.</summary>
    private long CompleteEnd(FileStream stream)
    {
        Span<byte> chunk = stackalloc byte[4096];
        var end = stream.Length;
        while (end > 0)
        {
            var size = (int)Math.Min(chunk.Length, end);
            stream.Position = end - size;
            stream.ReadExactly(chunk[..size]);
            BytesRead += size;
            var at = chunk[..size].LastIndexOf((byte)'\n');
            if (at >= 0)
            {
                return end - size + at + 1;
            }

            end -= size;
        }

        return 0;
    }

    /// <summary>
    /// The lines between <paramref name="from"/> and <paramref name="to"/>, both where a line starts or ends, newest first,
    /// each with where it starts. Each line's bytes are good until the next is read.
    /// </summary>
    private IEnumerable<(long Start, ReadOnlyMemory<byte> Bytes)> LinesBackward(FileStream stream, long from, long to)
    {
        // The buffer holds the file's bytes from bufferStart up to the end of the newest line not yet given.
        var buffer = new byte[ChunkBytes];
        var bufferStart = from;
        var held = 0;
        while (bufferStart + held > to)
        {
            // The line break before the newest held line, which is where that line starts. Its own break is left out.
            var at = held > 1 ? buffer.AsSpan(0, held - 1).LastIndexOf((byte)'\n') : -1;
            if (at < 0 && bufferStart > to)
            {
                var size = (int)Math.Min(ChunkBytes, bufferStart - to);
                if (buffer.Length < size + held)
                {
                    Array.Resize(ref buffer, (size + held) * 2);
                }

                buffer.AsSpan(0, held).CopyTo(buffer.AsSpan(size));
                stream.Position = bufferStart - size;
                stream.ReadExactly(buffer, 0, size);
                BytesRead += size;
                bufferStart -= size;
                held += size;
                continue;
            }

            var start = at + 1;
            var length = buffer[held - 1] == (byte)'\n' ? held - start - 1 : held - start;
            yield return (bufferStart + start, buffer.AsMemory(start, length));
            held = start;
        }
    }

    /// <summary>
    /// Whether the line is one JSON value with nothing after it, as a client reading it needs. A server stopped part way
    /// through writing an entry leaves its start, which the next start's first entry runs into.
    /// </summary>
    private static bool IsWholeJson(ReadOnlySpan<byte> line)
    {
        try
        {
            var reader = new Utf8JsonReader(line);
            while (reader.Read())
            {
            }

            return true;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private enum Verdict
    {
        NoMatch,
        Match,

        /// <summary>The entry is from before the time window, and so is every line read after it.</summary>
        Older
    }

    /// <summary>
    /// A query's filters. It reads a line's fields only as far as the filters need them, which costs half as much as
    /// reading each line whole, so a line that isn't an entry, such as one of v0.15.0's, never matches, and one that does
    /// is checked whole before it is answered.
    /// </summary>
    private sealed class LogFilter
    {
        private readonly HashSet<string>? _lvl;
        private readonly HashSet<string>? _cat;
        private readonly HashSet<string>? _svc;
        private readonly string? _comp;
        private readonly DateTimeOffset? _from;
        private readonly int _fields;

        // The text escaped as the writer escapes it, so a quote, a backslash, or an emoji searched for is found as stored.
        private readonly string? _text;

        private char[] _chars = [];

        public LogFilter(LogViewerQuery query)
        {
            _lvl = Wanted(query.Lvl);
            _cat = Wanted(query.Cat);
            _svc = Wanted(query.Svc);
            _comp = query.Comp;
            _from = query.From;
            _text = query.Text is null ? null : JsonEncodedText.Encode(query.Text, ServerLogService.EntryJson.Encoder).Value;
            _fields = 1 + (_lvl is null ? 0 : 1) + (_cat is null ? 0 : 1) + (_svc is null ? 0 : 1) + (_comp is null ? 0 : 1);
        }

        public Verdict Check(ReadOnlySpan<byte> line)
        {
            DateTimeOffset? ts = null;
            string? lvl = null, cat = null, svc = null, comp = null;
            try
            {
                var reader = new Utf8JsonReader(line);
                if (!reader.Read() || reader.TokenType != JsonTokenType.StartObject)
                {
                    return Verdict.NoMatch;
                }

                var found = 0;
                while (found < _fields && reader.Read() && reader.TokenType == JsonTokenType.PropertyName)
                {
                    if (reader.ValueTextEquals("ts"u8))
                    {
                        reader.Read();
                        if (reader.TokenType != JsonTokenType.String || !reader.TryGetDateTimeOffset(out var time))
                        {
                            return Verdict.NoMatch;
                        }

                        ts = time;
                        found++;
                    }
                    else if (_lvl is not null && reader.ValueTextEquals("lvl"u8))
                    {
                        lvl = ReadText(ref reader);
                        found++;
                    }
                    else if (_cat is not null && reader.ValueTextEquals("cat"u8))
                    {
                        cat = ReadText(ref reader);
                        found++;
                    }
                    else if (_svc is not null && reader.ValueTextEquals("svc"u8))
                    {
                        svc = ReadText(ref reader);
                        found++;
                    }
                    else if (_comp is not null && reader.ValueTextEquals("comp"u8))
                    {
                        comp = ReadText(ref reader);
                        found++;
                    }
                    else
                    {
                        reader.Read();
                        reader.Skip();
                    }
                }
            }
            catch (JsonException)
            {
                return Verdict.NoMatch;
            }

            if (ts is null)
            {
                return Verdict.NoMatch;
            }

            if (ts < _from)
            {
                return Verdict.Older;
            }

            return In(_lvl, lvl) && In(_cat, cat) && In(_svc, svc)
                && (_comp is null || string.Equals(comp, _comp, StringComparison.OrdinalIgnoreCase))
                && (_text is null || Contains(line))
                ? Verdict.Match
                : Verdict.NoMatch;
        }

        private bool Contains(ReadOnlySpan<byte> line)
        {
            if (_chars.Length < line.Length)
            {
                _chars = new char[line.Length];
            }

            var count = Encoding.UTF8.GetChars(line, _chars);
            return new ReadOnlySpan<char>(_chars, 0, count).Contains(_text!, StringComparison.OrdinalIgnoreCase);
        }

        private static string? ReadText(ref Utf8JsonReader reader)
        {
            reader.Read();
            return reader.TokenType == JsonTokenType.String ? reader.GetString() : null;
        }

        private static bool In(HashSet<string>? wanted, string? value) => wanted is null || (value is not null && wanted.Contains(value));

        /// <summary>The values asked for, ignoring case, or null when none are, which asks for every value.</summary>
        private static HashSet<string>? Wanted(IReadOnlyCollection<string>? values) =>
            values is { Count: > 0 } ? new HashSet<string>(values, StringComparer.OrdinalIgnoreCase) : null;
    }
}
