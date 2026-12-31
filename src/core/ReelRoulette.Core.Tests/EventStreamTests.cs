using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class EventStreamTests
{
    private static readonly TimeSpan PingInterval = ServerHostComposition.EventStreamPingInterval;
    private static readonly TimeSpan Tick = TimeSpan.FromTicks(1);

    [Fact]
    public async Task QuietServerRestart_AClientThatGotNoEventsStillGetsTheChangeMadeAfterTheRestart()
    {
        var beforeRestart = new ServerStateService();
        var opened = Assert.Single(await ReadStreamAsync(beforeRestart, lastEventId: null, frames: 1));
        Assert.Equal("streamOpened", opened.EventType);
        Assert.Equal(0, opened.Revision);

        var afterRestart = new ServerStateService();
        afterRestart.PublishExternal("itemStateChanged", Favorite("clip.mp4"));

        var resumed = Assert.Single(await ReadStreamAsync(afterRestart, lastEventId: opened.Revision, frames: 1));
        Assert.Equal("itemStateChanged", resumed.EventType);
        Assert.Equal(1, resumed.Revision);
    }

    [Fact]
    public async Task AStreamWithoutALastEventIdStartsWithTheCurrentRevision()
    {
        var state = new ServerStateService();
        state.PublishExternal("itemStateChanged", Favorite("a.mp4"));
        state.PublishExternal("itemStateChanged", Favorite("b.mp4"));

        var opened = Assert.Single(await ReadStreamAsync(state, lastEventId: null, frames: 1));

        Assert.Equal("streamOpened", opened.EventType);
        Assert.Equal(2, opened.Revision);
        Assert.Equal(2, opened.Payload.GetProperty("currentRevision").GetInt64());
        Assert.Equal(2, state.GetCurrentRevision());
    }

    [Fact]
    public async Task AStreamWithALastEventIdDoesNotGetStreamOpened()
    {
        var state = new ServerStateService();
        state.PublishExternal("itemStateChanged", Favorite("a.mp4"));
        state.PublishExternal("itemStateChanged", Favorite("b.mp4"));

        var replayed = Assert.Single(await ReadStreamAsync(state, lastEventId: 1, frames: 1));

        Assert.Equal("itemStateChanged", replayed.EventType);
        Assert.Equal(2, replayed.Revision);
    }

    [Fact]
    public async Task ARevisionGapSendsResyncRequired_WithTheClientsLastEventIdAndTheServersRevision()
    {
        var state = new ServerStateService();
        state.PublishExternal("itemStateChanged", Favorite("a.mp4"));

        // A last event ID ahead of the server's revision comes from before a restart.
        var resync = Assert.Single(await ReadStreamAsync(state, lastEventId: 500, frames: 1));

        Assert.Equal("resyncRequired", resync.EventType);
        Assert.Equal("revisionGap", resync.Payload.GetProperty("reason").GetString());
        Assert.Equal(500, resync.Payload.GetProperty("lastEventId").GetInt64());
        Assert.Equal(1, resync.Payload.GetProperty("currentRevision").GetInt64());
        OpenApiSpec.AssertMatchesSchema(resync.Payload, "ResyncRequiredPayload");
    }

    [Fact]
    public void ReplayAfter_ALastEventIdOfZeroReplaysFromTheStartOrReportsAGap()
    {
        var state = new ServerStateService();
        Assert.False(state.GetReplayAfter(0).GapDetected);

        state.PublishExternal("itemStateChanged", Favorite("a.mp4"));
        var replay = state.GetReplayAfter(0);
        Assert.False(replay.GapDetected);
        Assert.Single(replay.Events);

        for (var i = 0; i < ServerStateService.EventHistoryCapacity; i++)
        {
            state.PublishExternal("itemStateChanged", Favorite($"clip-{i}.mp4"));
        }

        Assert.True(state.GetReplayAfter(0).GapDetected);
    }

    [Fact]
    public async Task AnOpenStreamEndsWhenTheServerStartsStopping()
    {
        var clients = new ConnectedClientTracker();
        var body = new FrameCapture();
        using var aborted = new CancellationTokenSource();
        using var stopping = new CancellationTokenSource();
        var context = NewStreamContext(body, aborted.Token);

        var stream = ServerHostComposition.StreamEventsAsync(context, new ServerStateService(), clients, Clock(), stopping.Token);
        await body.WaitForFramesAsync(1).WaitAsync(TestWait.Limit);
        Assert.Single(clients.GetActiveSseClients());

        stopping.Cancel();

        // Ends without an error and without the client disconnecting.
        await stream.WaitAsync(TestWait.Limit);
        Assert.False(aborted.IsCancellationRequested);
        Assert.Empty(clients.GetActiveSseClients());
    }

    [Fact]
    public async Task AStreamThatNeverOpened_LogsNoClosing()
    {
        using var dir = new TempDirectory();
        var context = NewStreamContext(new MemoryStream(), new CancellationToken(canceled: true));
        context.RequestServices = new ServiceCollection().AddSingleton<ApiTelemetryService>().AddTestLog(dir.Path).BuildServiceProvider();

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => ServerHostComposition.StreamEventsAsync(
            context, new ServerStateService(), new ConnectedClientTracker(), Clock(), CancellationToken.None));

        Assert.Empty(TestLog.Entries(dir.Path));
    }

    [Fact]
    public async Task AStream_LogsItsOpeningAndItsClosing_WithWhyAndHowLong()
    {
        using var dir = new TempDirectory();
        var clock = Clock();
        var state = new ServerStateService();
        state.PublishExternal("itemStateChanged", Favorite("private.mp4"));
        state.PublishExternal("itemStateChanged", Favorite("private.mp4"));

        // One whose client goes away, resuming with an event to replay, then one the server ends as it stops, resuming
        // from before a restart.
        await RunAsync("?lastEventId=1&clientId=device-1&sessionId=tab-1&deviceName=Private%20Phone", stops: false);
        await RunAsync("?lastEventId=500", stops: true);

        var entries = TestLog.Entries(dir.Path);
        Assert.All(entries, entry => Assert.Equal((ServerLogLevel.Info, ServerLogCategory.Connection, "sse"), (entry.Lvl, entry.Cat, entry.Comp)));
        Assert.Equal(["OpenStream", "CloseStream", "OpenStream", "CloseStream"], entries.Select(entry => entry.Op));
        Assert.Equal(
            [(true, false, 1), (true, true, 0)],
            entries.Where(entry => entry.Op == "OpenStream")
                .Select(entry => ((bool)entry.Data!["resumed"]!, (bool)entry.Data["gap"]!, (int)entry.Data["replayed"]!)));
        Assert.Equal(
            [("clientGone", 5_000L), ("serverStopping", 5_000L)],
            entries.Where(entry => entry.Op == "CloseStream")
                .Select(entry => ((string)entry.Data!["reason"]!, (long)entry.Data["durationMs"]!)));
        Assert.Equal((string?)entries[0].Data!["connectionId"], (string?)entries[1].Data!["connectionId"]);
        Assert.Equal(("device-1", "tab-1"), ((string?)entries[1].Data!["clientId"], (string?)entries[1].Data!["sessionId"]));
        Assert.DoesNotContain("Private", File.ReadAllText(Path.Combine(dir.Path, "last.log")), StringComparison.OrdinalIgnoreCase);

        async Task RunAsync(string query, bool stops)
        {
            var body = new FrameCapture();
            using var aborted = new CancellationTokenSource();
            using var stopping = new CancellationTokenSource();
            var context = NewStreamContext(body, aborted.Token);
            context.RequestServices = new ServiceCollection().AddSingleton<ApiTelemetryService>().AddTestLog(dir.Path).BuildServiceProvider();
            context.Request.QueryString = new QueryString(query);
            var stream = ServerHostComposition.StreamEventsAsync(context, state, new ConnectedClientTracker(), clock, stopping.Token);
            await body.WaitForFramesAsync(1).WaitAsync(TestWait.Limit);
            await clock.WaitUntilArmedAsync();
            clock.Advance(TimeSpan.FromSeconds(5));
            if (stops)
            {
                stopping.Cancel();
                await stream.WaitAsync(TestWait.Limit);
            }
            else
            {
                await EndAsync(stream, aborted);
            }
        }
    }

    [Fact]
    public async Task AStreamOpenedWhileTheServerIsStoppingEndsAtOnce()
    {
        var clients = new ConnectedClientTracker();
        var body = new FrameCapture();
        using var aborted = new CancellationTokenSource();
        using var stopping = new CancellationTokenSource();
        stopping.Cancel();
        var context = NewStreamContext(body, aborted.Token);

        await ServerHostComposition.StreamEventsAsync(context, new ServerStateService(), clients, Clock(), stopping.Token)
            .WaitAsync(TestWait.Limit);

        Assert.Empty(clients.GetActiveSseClients());
    }

    [Fact]
    public async Task TheStreamAsksAProxyNotToBufferIt()
    {
        using var aborted = new CancellationTokenSource();
        using var stopping = new CancellationTokenSource();
        stopping.Cancel();
        var context = NewStreamContext(new FrameCapture(), aborted.Token);

        await ServerHostComposition.StreamEventsAsync(context, new ServerStateService(), new ConnectedClientTracker(), Clock(), stopping.Token)
            .WaitAsync(TestWait.Limit);

        Assert.Equal("no", context.Response.Headers["X-Accel-Buffering"].ToString());
    }

    [Fact]
    public async Task AStreamThatFailsOnWriteRemovesItsSubscription()
    {
        var state = new ServerStateService();
        using var aborted = new CancellationTokenSource();
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddSingleton<ApiTelemetryService>().BuildServiceProvider(),
            RequestAborted = aborted.Token
        };
        // The first write comes before the stream subscribes; the next one fails.
        context.Response.Body = new FailingBody(writesBeforeFailure: 1);

        await Assert.ThrowsAsync<IOException>(() =>
            ServerHostComposition.StreamEventsAsync(context, state, new ConnectedClientTracker(), Clock(), CancellationToken.None)
                .WaitAsync(TestWait.Limit));

        await TestWait.UntilAsync(() => state.SubscriberCount == 0, "The stream kept its subscription.");
        Assert.False(aborted.IsCancellationRequested);
    }

    [Fact]
    public async Task AQuietStreamGetsAPingEveryTwentySeconds_WithNoIdAndNoEnvelope()
    {
        var clock = Clock();
        var body = new FrameCapture();
        using var aborted = new CancellationTokenSource();
        var stream = ServerHostComposition.StreamEventsAsync(
            NewStreamContext(body, aborted.Token), new ServerStateService(), new ConnectedClientTracker(), clock, CancellationToken.None);
        await body.WaitForFramesAsync(1).WaitAsync(TestWait.Limit);
        await clock.WaitUntilArmedAsync();

        clock.Advance(PingInterval - Tick);
        Assert.Empty(body.Pings());
        clock.Advance(Tick);
        await body.WaitForPingsAsync(1).WaitAsync(TestWait.Limit);

        await clock.WaitUntilArmedAsync();
        clock.Advance(PingInterval - Tick);
        Assert.Single(body.Pings());
        clock.Advance(Tick);
        await body.WaitForPingsAsync(2).WaitAsync(TestWait.Limit);

        Assert.All(body.Pings(), ping =>
        {
            Assert.Null(ping.Id);
            Assert.Equal("{}", ping.Data);
        });
        Assert.Equal("streamOpened", Assert.Single(body.Frames()).EventType);
        await EndAsync(stream, aborted);
    }

    [Fact]
    public async Task AnEventRestartsTheWaitForAPing()
    {
        var clock = Clock();
        var state = new ServerStateService();
        var body = new FrameCapture();
        using var aborted = new CancellationTokenSource();
        var stream = ServerHostComposition.StreamEventsAsync(
            NewStreamContext(body, aborted.Token), state, new ConnectedClientTracker(), clock, CancellationToken.None);
        await body.WaitForFramesAsync(1).WaitAsync(TestWait.Limit);
        await clock.WaitUntilArmedAsync();
        clock.Advance(PingInterval / 2);

        state.PublishExternal("itemStateChanged", Favorite("a.mp4"));
        await body.WaitForFramesAsync(2).WaitAsync(TestWait.Limit);
        await clock.WaitUntilArmedAsync();

        clock.Advance(PingInterval - Tick);
        Assert.Empty(body.Pings());
        clock.Advance(Tick);
        await body.WaitForPingsAsync(1).WaitAsync(TestWait.Limit);
        await EndAsync(stream, aborted);
    }

    [Fact]
    public async Task AStreamWhosePingFailsToWriteEnds_UnsubscribedAndNoLongerAConnectedClient()
    {
        var clock = Clock();
        var state = new ServerStateService();
        var clients = new ConnectedClientTracker();
        using var aborted = new CancellationTokenSource();
        var context = NewStreamContext(new FrameCapture(), aborted.Token);
        // The retry line and streamOpened's id, event, and data lines are written; the ping is not.
        context.Response.Body = new FailingBody(writesBeforeFailure: 4);

        var stream = ServerHostComposition.StreamEventsAsync(context, state, clients, clock, CancellationToken.None);
        await clock.WaitUntilArmedAsync();
        Assert.False(stream.IsCompleted);
        Assert.Equal(1, state.SubscriberCount);
        Assert.Single(clients.GetActiveSseClients());

        clock.Advance(PingInterval);

        await Assert.ThrowsAsync<IOException>(() => stream.WaitAsync(TestWait.Limit));
        await TestWait.UntilAsync(() => state.SubscriberCount == 0, "The stream kept its subscription.");
        Assert.Empty(clients.GetActiveSseClients());
        Assert.False(aborted.IsCancellationRequested);
    }

    [Fact]
    public async Task APingAddsNothingToAdminsApiEvents()
    {
        var clock = Clock();
        var body = new FrameCapture();
        using var aborted = new CancellationTokenSource();
        var context = NewStreamContext(body, aborted.Token);
        var telemetry = context.RequestServices.GetRequiredService<ApiTelemetryService>();
        var stream = ServerHostComposition.StreamEventsAsync(
            context, new ServerStateService(), new ConnectedClientTracker(), clock, CancellationToken.None);
        await body.WaitForFramesAsync(1).WaitAsync(TestWait.Limit);
        await clock.WaitUntilArmedAsync();

        clock.Advance(PingInterval);
        await body.WaitForPingsAsync(1).WaitAsync(TestWait.Limit);

        var recorded = Assert.Single(telemetry.GetOutgoing(10));
        Assert.Equal("streamOpened", recorded.EventType);
        await EndAsync(stream, aborted);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task ASubscriptionEndsWithItsToken_EvenOneAlreadyCanceled(bool canceledFirst)
    {
        var state = new ServerStateService();
        using var stop = new CancellationTokenSource();
        if (canceledFirst)
        {
            stop.Cancel();
        }

        var reader = state.Subscribe(stop.Token);
        Assert.Equal(canceledFirst ? 0 : 1, state.SubscriberCount);

        stop.Cancel();
        Assert.Equal(0, state.SubscriberCount);
        await reader.Completion.WaitAsync(TestWait.Limit);
    }

    private static TestClock Clock() => new(new DateTimeOffset(2026, 12, 10, 12, 0, 0, TimeSpan.Zero));

    /// <summary>Ends a stream as a client disconnecting does.</summary>
    private static async Task EndAsync(Task stream, CancellationTokenSource aborted)
    {
        aborted.Cancel();
        try
        {
            await stream.WaitAsync(TestWait.Limit);
        }
        catch (OperationCanceledException)
        {
        }
    }

    private static ItemStateChangedPayload Favorite(string path)
    {
        return new ItemStateChangedPayload { ItemId = path, Path = path, IsFavorite = true, IsBlacklisted = false };
    }

    private static DefaultHttpContext NewStreamContext(Stream body, CancellationToken requestAborted)
    {
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddSingleton<ApiTelemetryService>().BuildServiceProvider(),
            RequestAborted = requestAborted
        };
        context.Response.Body = body;
        return context;
    }

    private static async Task<List<StreamFrame>> ReadStreamAsync(ServerStateService state, long? lastEventId, int frames)
    {
        var body = new FrameCapture();
        using var aborted = new CancellationTokenSource();
        var context = NewStreamContext(body, aborted.Token);
        if (lastEventId.HasValue)
        {
            context.Request.QueryString = new QueryString($"?lastEventId={lastEventId.Value}");
        }

        var stream = ServerHostComposition.StreamEventsAsync(context, state, new ConnectedClientTracker(), Clock(), CancellationToken.None);
        await body.WaitForFramesAsync(frames).WaitAsync(TestWait.Limit);
        await EndAsync(stream, aborted);
        return body.Frames();
    }

    private sealed record StreamFrame(string EventType, long Revision, JsonElement Payload);

    /// <summary>One block of the stream as written: its <c>id:</c>, <c>event:</c>, and <c>data:</c> lines' values.</summary>
    private sealed record WrittenBlock(string? Id, string? Event, string? Data)
    {
        public bool IsPing => Event == "ping";
    }

    /// <summary>
    /// A response body whose connection breaks after a number of writes, while the request is not aborted.
    /// </summary>
    private sealed class FailingBody(int writesBeforeFailure) : Stream
    {
        private int _writes;

        public override void Write(byte[] buffer, int offset, int count)
        {
            if (Interlocked.Increment(ref _writes) > writesBeforeFailure)
            {
                throw new IOException("Connection reset.");
            }
        }

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        {
            Write(buffer, offset, count);
            return Task.CompletedTask;
        }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Write([], 0, 0);
            return ValueTask.CompletedTask;
        }

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }

    /// <summary>
    /// A response body that collects what the stream writes: its envelopes as frames, and its pings.
    /// </summary>
    private sealed class FrameCapture : Stream
    {
        private readonly object _lock = new();
        private readonly StringBuilder _text = new();
        private readonly List<(Func<List<WrittenBlock>, bool> Done, TaskCompletionSource Signal)> _waiters = [];

        public Task WaitForFramesAsync(int count) => WaitForAsync(blocks => blocks.Count(block => !block.IsPing) >= count);

        public Task WaitForPingsAsync(int count) => WaitForAsync(blocks => blocks.Count(block => block.IsPing) >= count);

        public List<StreamFrame> Frames()
        {
            lock (_lock)
            {
                return Blocks(_text.ToString()).Where(block => !block.IsPing).Select(ParseEnvelope).ToList();
            }
        }

        public List<WrittenBlock> Pings()
        {
            lock (_lock)
            {
                return Blocks(_text.ToString()).Where(block => block.IsPing).ToList();
            }
        }

        public override void Write(byte[] buffer, int offset, int count)
        {
            lock (_lock)
            {
                _text.Append(Encoding.UTF8.GetString(buffer, offset, count));
                Release();
            }
        }

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
        {
            Write(buffer, offset, count);
            return Task.CompletedTask;
        }

        public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            Write(buffer.ToArray(), 0, buffer.Length);
            return ValueTask.CompletedTask;
        }

        private Task WaitForAsync(Func<List<WrittenBlock>, bool> done)
        {
            lock (_lock)
            {
                var signal = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                _waiters.Add((done, signal));
                Release();
                return signal.Task;
            }
        }

        private void Release()
        {
            var blocks = Blocks(_text.ToString());
            foreach (var waiter in _waiters.Where(waiter => waiter.Done(blocks)))
            {
                waiter.Signal.TrySetResult();
            }
        }

        /// <summary>Each complete block with an event or data line, leaving out the opening retry line.</summary>
        private static List<WrittenBlock> Blocks(string text)
        {
            var blocks = new List<WrittenBlock>();
            var complete = text[..(text.LastIndexOf("\n\n", StringComparison.Ordinal) + 1)];
            foreach (var block in complete.Split("\n\n"))
            {
                var lines = block.Split('\n');
                string? Field(string name) =>
                    lines.FirstOrDefault(line => line.StartsWith(name + ": ", StringComparison.Ordinal))?[(name.Length + 2)..];
                var written = new WrittenBlock(Field("id"), Field("event"), Field("data"));
                if (written.Event != null || written.Data != null)
                {
                    blocks.Add(written);
                }
            }

            return blocks;
        }

        private static StreamFrame ParseEnvelope(WrittenBlock block)
        {
            using var envelope = JsonDocument.Parse(block.Data!);
            var root = envelope.RootElement;
            return new StreamFrame(
                root.GetProperty("eventType").GetString()!,
                root.GetProperty("revision").GetInt64(),
                root.GetProperty("payload").Clone());
        }

        public override bool CanRead => false;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
    }
}
