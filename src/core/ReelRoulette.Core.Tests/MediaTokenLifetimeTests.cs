using Microsoft.AspNetCore.Http;
using ReelRoulette.Core.Playback;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.Core.Tests;

public sealed class MediaTokenLifetimeTests : IDisposable
{
    private static readonly TimeSpan Lifetime = ServerMediaTokenStore.IdleLifetime;
    private static readonly TimeSpan Minute = TimeSpan.FromMinutes(1);

    private readonly TempDirectory _dir = new();
    private readonly TestClock _clock = new(new DateTimeOffset(2026, 12, 9, 12, 0, 0, TimeSpan.Zero));
    private readonly ServerMediaTokenStore _tokens;
    private readonly string _clip;

    public MediaTokenLifetimeTests()
    {
        _clip = Path.Combine(_dir.Path, "clip.mp4");
        File.WriteAllBytes(_clip, [0x01, 0x02, 0x03, 0x04]);
        _tokens = new ServerMediaTokenStore(_clock);
    }

    public void Dispose() => _dir.Dispose();

    [Fact]
    public async Task AToken_LastsAnHourAfterItsLastUse()
    {
        var token = _tokens.CreateToken(_clip);

        _clock.Advance(Lifetime - Minute);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, token)).Status);
        _clock.Advance(Lifetime - Minute);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, token)).Status);
        _clock.Advance(Lifetime);
        Assert.Equal(StatusCodes.Status404NotFound, (await MediaRequest.ServeAsync(_tokens, token)).Status);
    }

    [Fact]
    public async Task AnOpenResponse_HoldsItsToken_AndItsHourRunsFromTheResponsesEnd()
    {
        var token = _tokens.CreateToken(_clip);
        var reading = await MediaRequest.ServeOpenAsync(_tokens, token);

        _clock.Advance(TimeSpan.FromHours(3));
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, token)).Status);
        _clock.Advance(TimeSpan.FromMinutes(30));
        await reading.EndAsync();

        _clock.Advance(Lifetime - Minute);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, token)).Status);
        _clock.Advance(Lifetime);
        Assert.Equal(StatusCodes.Status404NotFound, (await MediaRequest.ServeAsync(_tokens, token)).Status);
    }

    [Fact]
    public async Task AnExpiredToken_AnswersAsOneNeverIssued()
    {
        var token = _tokens.CreateToken(_clip);
        _clock.Advance(Lifetime);

        var expired = await MediaRequest.ServeAsync(_tokens, token);
        var unknown = await MediaRequest.ServeAsync(_tokens, Guid.NewGuid().ToString("N"));

        Assert.Equal(StatusCodes.Status404NotFound, expired.Status);
        Assert.Equal(unknown.Status, expired.Status);
        Assert.Equal(unknown.Body, expired.Body);
    }

    [Fact]
    public void IssuingAToken_RemovesTheExpiredOnes()
    {
        for (var i = 0; i < 10; i++)
        {
            _tokens.CreateToken(_clip);
        }

        var kept = _tokens.CreateToken(_clip);
        _clock.Advance(Lifetime - Minute);
        Assert.True(_tokens.TryOpen(kept, out _, out var lease));
        lease.Dispose();
        _clock.Advance(Minute);
        Assert.Equal(11, _tokens.Count);

        _tokens.CreateToken(_clip);

        Assert.Equal(2, _tokens.Count);
    }

    [Fact]
    public void TheSweep_RemovesTheExpiredTokens_AndNamesTheSessionsAmongThem()
    {
        var ended = RecordEndedSessions();
        _tokens.CreateToken(_clip);
        var session = CreateSession();
        _clock.Advance(Lifetime - Minute);
        _tokens.RemoveExpired();
        Assert.Empty(ended);

        _clock.Advance(Minute);
        _tokens.RemoveExpired();

        Assert.Equal([session], Assert.Single(ended));
        Assert.Equal(0, _tokens.Count);
    }

    [Fact]
    public void IssuingAToken_NamesTheExpiredSessionsItRemoves()
    {
        var ended = RecordEndedSessions();
        var session = CreateSession();
        _clock.Advance(Lifetime);

        _tokens.CreateToken(_clip);

        Assert.Equal([session], Assert.Single(ended));
    }

    [Fact]
    public void TheCap_NamesTheSessionsItDrops()
    {
        var ended = RecordEndedSessions();
        var session = CreateSession();
        while (_tokens.Count < ServerMediaTokenStore.Capacity)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            _tokens.CreateToken(_clip);
        }

        Assert.Empty(ended);

        _tokens.CreateToken(_clip);

        Assert.Equal([session], Assert.Single(ended));
    }

    [Fact]
    public void TheCapDroppingATokenIsALastLogEntry_WithTheCountAndNoTokenOrPath()
    {
        var tokens = new ServerMediaTokenStore(_clock, TestLog.Logger<ServerMediaTokenStore>(_dir.Path));
        var oldest = tokens.CreateToken(_clip);
        while (tokens.Count < ServerMediaTokenStore.Capacity)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            tokens.CreateToken(_clip);
        }

        Assert.DoesNotContain(TestLog.Entries(_dir.Path), entry => entry.Comp == ServerMediaTokenStore.LogComponent);

        tokens.CreateToken(_clip);

        var entry = Assert.Single(TestLog.Entries(_dir.Path), entry => entry.Comp == ServerMediaTokenStore.LogComponent);
        Assert.Equal(ServerLogLevel.Info, entry.Lvl);
        Assert.Equal(ServerLogCategory.Action, entry.Cat);
        Assert.Equal(ServerMediaTokenStore.LogOperation, entry.Op);
        Assert.Equal(1, (int?)entry.Data!["dropped"]);
        Assert.Equal(ServerMediaTokenStore.Capacity, (int?)entry.Data["capacity"]);
        var log = File.ReadAllText(Path.Combine(_dir.Path, "last.log"));
        Assert.DoesNotContain(oldest, log);
        Assert.DoesNotContain(_clip, log);
    }

    [Fact]
    public async Task AtTheCap_TheTokenUnusedLongestGoes_NeverOneWithAResponseOpen()
    {
        // The token being read is the one used longest ago, and its response stays open throughout.
        var held = _tokens.CreateToken(_clip);
        var reading = await MediaRequest.ServeOpenAsync(_tokens, held);
        var issued = new List<string>();
        while (_tokens.Count < ServerMediaTokenStore.Capacity)
        {
            _clock.Advance(TimeSpan.FromSeconds(1));
            issued.Add(_tokens.CreateToken(_clip));
        }

        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, issued[0])).Status);

        _tokens.CreateToken(_clip);
        _tokens.CreateToken(_clip);

        Assert.Equal(ServerMediaTokenStore.Capacity, _tokens.Count);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, held)).Status);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, issued[0])).Status);
        Assert.Equal(StatusCodes.Status404NotFound, (await MediaRequest.ServeAsync(_tokens, issued[1])).Status);
        Assert.Equal(StatusCodes.Status404NotFound, (await MediaRequest.ServeAsync(_tokens, issued[2])).Status);
        Assert.Equal(StatusCodes.Status200OK, (await MediaRequest.ServeAsync(_tokens, issued[3])).Status);
        await reading.EndAsync();
    }

    private string CreateSession() =>
        _tokens.CreateSession(
            _clip,
            id => new PlaybackSession(id, "video", new PlaybackDecision(PlaybackMode.Direct, PlaybackDelivery.Progressive, PlaybackDecisionReason.DirectPlayable), ServerMediaTokenStore.MediaUrl(id))).Id;

    /// <summary>Each list of session ids the store names as ended, in order.</summary>
    private List<IReadOnlyList<string>> RecordEndedSessions()
    {
        var ended = new List<IReadOnlyList<string>>();
        _tokens.SessionsEnded += sessionIds => ended.Add(sessionIds.ToList());
        return ended;
    }
}
