namespace ReelRoulette.Server.Hosting;

/// <summary>
/// A read-only, seekable view of <paramref name="length"/> bytes of a file from <paramref name="start"/>, which a
/// response serves as a whole resource, range requests included. It owns the file, and counts the bytes read from it,
/// which for a response are the bytes it sent.
/// </summary>
internal sealed class FileRangeStream(FileStream file, long start, long length) : Stream
{
    private long _position;
    private long _bytesRead;

    /// <summary>The bytes read from the view so far, by every read.</summary>
    public long BytesRead => Interlocked.Read(ref _bytesRead);

    public override bool CanRead => true;

    public override bool CanSeek => true;

    public override bool CanWrite => false;

    public override long Length => length;

    public override long Position
    {
        get => _position;
        set => _position = value is >= 0 ? value : throw new ArgumentOutOfRangeException(nameof(value));
    }

    public override int Read(byte[] buffer, int offset, int count) => Read(buffer.AsSpan(offset, count));

    public override int Read(Span<byte> buffer)
    {
        file.Position = start + _position;
        var read = file.Read(buffer[..Available(buffer.Length)]);
        _position += read;
        Interlocked.Add(ref _bytesRead, read);
        return read;
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
        ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

    public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
    {
        file.Position = start + _position;
        var read = await file.ReadAsync(buffer[..Available(buffer.Length)], cancellationToken);
        _position += read;
        Interlocked.Add(ref _bytesRead, read);
        return read;
    }

    public override long Seek(long offset, SeekOrigin origin) =>
        Position = origin switch
        {
            SeekOrigin.Begin => offset,
            SeekOrigin.Current => _position + offset,
            _ => length + offset
        };

    public override void Flush()
    {
    }

    public override void SetLength(long value) => throw new NotSupportedException();

    public override void Write(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            file.Dispose();
        }

        base.Dispose(disposing);
    }

    public override async ValueTask DisposeAsync()
    {
        await file.DisposeAsync();
        await base.DisposeAsync();
    }

    // The bytes left in the view, up to the count asked for: none past its end, though the file may go on.
    private int Available(int count) => (int)Math.Clamp(length - _position, 0, count);
}
