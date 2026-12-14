using System.Text.Json.Nodes;
using Microsoft.Extensions.Logging;
using ReelRoulette.Core.Playback;

namespace ReelRoulette.Server.Services;

/// <summary>
/// Reads a video's probe result with ffprobe: for the refresh's probe stage, a few at a time, and for a play, at once,
/// so a play never waits behind a refresh. Not <see cref="MediaFileProbe"/>, which only checks a file can be read.
/// </summary>
public sealed class VideoProbeService
{
    internal const string LogComponent = "video.probe";
    internal const string LogOperation = "Probe";

    /// <summary>How long ffprobe's run may take before the probe counts as failed.</summary>
    internal static readonly TimeSpan ProbeTimeLimit = TimeSpan.FromSeconds(10);

    /// <summary>How long the lacing read after ffprobe's run may take before the probe counts as failed.</summary>
    internal static readonly TimeSpan LacingReadTimeLimit = TimeSpan.FromSeconds(10);

    /// <summary>
    /// How many probes a refresh runs at once: a probe mostly waits on its file's first reads, so on a library over a
    /// network share, more at once read more videos a second, though each takes longer.
    /// </summary>
    public static int RefreshConcurrency { get; } = Math.Clamp(Environment.ProcessorCount / 2, 2, 8);

    private readonly SemaphoreSlim _refreshGate = new(RefreshConcurrency, RefreshConcurrency);
    private readonly ILogger<VideoProbeService> _logger;
    private Func<string, CancellationToken, Task<VideoProbe?>> _probe;
    private TimeSpan _lacingReadTimeLimit = LacingReadTimeLimit;
    private Func<string, Stream> _openForLacingRead = OpenForLacingRead;

    public VideoProbeService(ILogger<VideoProbeService> logger)
    {
        _logger = logger;
        _probe = RunFfprobeAsync;
    }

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

    /// <summary>Gives the lacing read <paramref name="limit"/> in place of <see cref="LacingReadTimeLimit"/>.</summary>
    internal void SetLacingReadTimeLimit(TimeSpan limit) => _lacingReadTimeLimit = limit;

    /// <summary>Opens the file for the lacing read with <paramref name="open"/>, given its path, in place of a file stream.</summary>
    internal void SetLacingReadOpen(Func<string, Stream> open) =>
        _openForLacingRead = open ?? throw new ArgumentNullException(nameof(open));

    /// <summary>
    /// Runs ffprobe for the file's format and streams, then reads whether a Matroska or WebM file's sound is laced, which
    /// ffprobe doesn't report. A run that fails, times out, or reads no duration, or a lacing read that fails, gives null,
    /// so nothing is stored and the next refresh or play probes the file again; a canceled probe throws.
    /// </summary>
    private async Task<VideoProbe?> RunFfprobeAsync(string filePath, CancellationToken cancellationToken)
    {
        ToolRun run;
        try
        {
            run = await MediaTools.RunAsync(
                MediaTools.ResolveTool("ffprobe"),
                ["-v", "error", "-show_format", "-show_streams", "-of", "json", "-i", filePath],
                ProbeTimeLimit,
                cancellationToken);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogFailure("ffprobe", "error", ex);
            return null;
        }

        if (run.TimedOut)
        {
            LogFailure("ffprobe", "timedOut");
            return null;
        }

        if (run.ExitCode != 0)
        {
            LogFailure("ffprobe", "exitCode", exitCode: run.ExitCode);
            return null;
        }

        if (VideoProbe.FromFfprobeOutput(run.StandardOutput) is not { } probe)
        {
            LogFailure("ffprobe", "noDuration");
            return null;
        }

        return await WithAudioLacingAsync(probe, filePath, cancellationToken);
    }

    /// <summary>
    /// The probe with whether its first audio stream is laced, read from the file within its own
    /// <see cref="LacingReadTimeLimit"/>, after ffprobe's, when it's Matroska or WebM and has sound. A read that finds no
    /// audio block within its reach leaves the probe unlaced. One that fails or runs out of time gives null, as a failed
    /// ffprobe run does, so the file is probed again rather than stored as unlaced; a canceled one throws.
    /// </summary>
    internal async Task<VideoProbe?> WithAudioLacingAsync(VideoProbe probe, string filePath, CancellationToken cancellationToken)
    {
        if (!probe.IsMatroska || probe.FirstAudio is null)
        {
            return probe;
        }

        using var timeLimit = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeLimit.CancelAfter(_lacingReadTimeLimit);
        try
        {
            await using var stream = _openForLacingRead(filePath);
            return probe with { FirstAudioLaced = await MatroskaReader.ReadFirstAudioLacedAsync(stream, timeLimit.Token) == true };
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            LogFailure("lacing", "timedOut");
            return null;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LogFailure("lacing", "error", ex);
            return null;
        }
    }

    private static Stream OpenForLacingRead(string filePath) =>
        new FileStream(filePath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, bufferSize: 4096, useAsync: true);

    /// <summary>
    /// Logs a failed probe to <c>last.log</c>: which step failed, how, and an exception's type, never its message or the
    /// file's path, which can name the user's media.
    /// </summary>
    private void LogFailure(string step, string failure, Exception? error = null, int? exitCode = null)
    {
        var data = new JsonObject { ["step"] = step, ["failure"] = failure };
        if (error is not null)
        {
            data["error"] = error.GetType().Name;
        }

        if (exitCode is { } code)
        {
            data["exitCode"] = code;
        }

        using var scope = _logger.BeginScope(new ServerLogFields(ServerLogCategory.General, LogComponent, LogOperation, data));
        _logger.LogWarning("A video probe failed at {Step} ({Failure}).", step, failure);
    }
}
