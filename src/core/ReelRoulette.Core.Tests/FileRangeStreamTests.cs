using ReelRoulette.Server.Hosting;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class FileRangeStreamTests : IDisposable
{
    private readonly TempDirectory _dir = new();
    private readonly string _path;

    public FileRangeStreamTests()
    {
        _path = Path.Combine(_dir.Path, "stream.mp4");
        File.WriteAllBytes(_path, [.. Enumerable.Range(0, 256).Select(value => (byte)value)]);
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task ARangeReadToItsEnd_IsItsBytesOnly_ThoughTheFileGoesOn()
    {
        await using var range = Open(offset: 10, length: 20);
        using var read = new MemoryStream();

        await range.CopyToAsync(read);

        Assert.Equal(20, range.Length);
        Assert.Equal(Enumerable.Range(10, 20).Select(value => (byte)value), read.ToArray());
    }

    [Fact]
    public async Task ARangeReadFromWhereItsSought_StartsThereAndStopsAtItsEnd()
    {
        await using var range = Open(offset: 10, length: 20);
        var buffer = new byte[100];

        range.Seek(-5, SeekOrigin.End);
        var read = await range.ReadAsync(buffer);

        Assert.Equal(Enumerable.Range(25, 5).Select(value => (byte)value), buffer[..read]);
        Assert.Equal(0, await range.ReadAsync(buffer));
    }

    private FileRangeStream Open(long offset, long length) =>
        new(new FileStream(_path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, bufferSize: 1, useAsync: true), offset, length);
}
