using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>
/// Reads a video's probe result with ffprobe: for the refresh's probe stage, a few at a time, and for a play, at once,
/// so a play never waits behind a refresh. Not <see cref="MediaFileProbe"/>, which only checks a file can be read.
/// </summary>
public sealed class VideoProbeService
{
    /// <summary>How long one probe may take before it counts as failed.</summary>
    internal static readonly TimeSpan ProbeTimeLimit = TimeSpan.FromSeconds(10);

    /// <summary>
    /// How many probes a refresh runs at once: a probe mostly waits on its file's first reads, so on a library over a
    /// network share, more at once read more videos a second, though each takes longer.
    /// </summary>
    public static int RefreshConcurrency { get; } = Math.Clamp(Environment.ProcessorCount / 2, 2, 8);

    private readonly SemaphoreSlim _refreshGate = new(RefreshConcurrency, RefreshConcurrency);
    private Func<string, CancellationToken, Task<VideoProbe?>> _probe = RunFfprobeAsync;

    /// <summary>Probes <paramref name="filePath"/> once fewer than <see cref="RefreshConcurrency"/> refresh probes run.</summary>
    public async Task<VideoProbe?> ProbeForRefreshAsync(string filePath, CancellationToken cancellationToken)
    {
        await _refreshGate.WaitAsync(cancellationToken);
        try
        {
            return await _probe(filePath, cancellationToken);
        }
        finally
        {
            _refreshGate.Release();
        }
    }

    /// <summary>Probes <paramref name="filePath"/> at once, beside any refresh probes running.</summary>
    public Task<VideoProbe?> ProbeForPlayAsync(string filePath, CancellationToken cancellationToken) =>
        _probe(filePath, cancellationToken);

    /// <summary>Probes with <paramref name="probe"/>, given the file's path, in place of running ffprobe.</summary>
    internal void SetProbe(Func<string, CancellationToken, Task<VideoProbe?>> probe)
    {
        _probe = probe ?? throw new ArgumentNullException(nameof(probe));
    }

    /// <summary>
    /// Runs ffprobe for the file's format and streams. A run that fails, times out, or reads no duration gives null; a
    /// canceled one throws.
    /// </summary>
    private static async Task<VideoProbe?> RunFfprobeAsync(string filePath, CancellationToken cancellationToken)
    {
        try
        {
            var run = await MediaTools.RunAsync(
                MediaTools.ResolveTool("ffprobe"),
                ["-v", "error", "-show_format", "-show_streams", "-of", "json", "-i", filePath],
                ProbeTimeLimit,
                cancellationToken);
            return !run.TimedOut && run.ExitCode == 0 ? VideoProbe.FromFfprobeOutput(run.StandardOutput) : null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            return null;
        }
    }
}
