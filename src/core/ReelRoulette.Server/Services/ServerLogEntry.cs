using System.Diagnostics;
using System.Text.Json.Nodes;

namespace ReelRoulette.Server.Services;

/// <summary>An entry's level, from least to most severe, in the order of .NET's <see cref="LogLevel"/>.</summary>
public enum ServerLogLevel
{
    Trace,
    Debug,
    Info,
    Warn,
    Error,
    Fatal
}

/// <summary>What an entry is about, apart from its level and component.</summary>
public enum ServerLogCategory
{
    /// <summary>Everything the others don't cover, and an entry that doesn't give a category.</summary>
    General,

    /// <summary>User interactions, such as tag edits, preset changes, playback, and settings changes.</summary>
    Action,

    /// <summary>Pairing, control token, login, and permission outcomes.</summary>
    Access,

    /// <summary>Refresh, scans, backups, and duplicate scans.</summary>
    Job,

    /// <summary>Startup, shutdown, restart, updates, and the tray.</summary>
    Lifecycle,

    /// <summary>Event streams opening, closing, and resyncing.</summary>
    Connection
}

/// <summary>Which part of ReelRoulette an entry comes from.</summary>
public enum ServerLogOrigin
{
    Server,
    Webui
}

/// <summary>
/// One <c>last.log</c> entry. Its properties are declared in the order they're written, each under its camelCase name
/// and an enum's value in lowercase, and one that is null is left out.
/// </summary>
public sealed record ServerLogEntry
{
    /// <summary>When the entry was written, in UTC. The writer sets it.</summary>
    public string? Ts { get; init; }

    public required ServerLogLevel Lvl { get; init; }

    public ServerLogCategory Cat { get; init; }

    public required ServerLogOrigin Svc { get; init; }

    public required string Comp { get; init; }

    public required string Op { get; init; }

    public string? Evt { get; init; }

    public required string Msg { get; init; }

    public JsonObject? Data { get; init; }

    /// <summary>The entry's own id, which sorts by when it was written, to the millisecond. The writer sets it.</summary>
    public string? IngestReqId { get; init; }

    public string? ClientOpId { get; init; }

    public string? TraceId { get; init; }

    public string? SpanId { get; init; }

    public string? ClientId { get; init; }

    public string? SessionId { get; init; }

    public string? Ver { get; init; }

    public string? Build { get; init; }

    /// <summary>When the event happened on the client, as it sent it.</summary>
    public string? ClientTs { get; init; }

    public string? SrcIp { get; init; }

    public string? UserAgent { get; init; }

    /// <summary>An entry from the server's own code, with the trace it's part of, such as a request's, if there is one.</summary>
    internal static ServerLogEntry FromServer(ServerLogLevel level, ServerLogCategory cat, string comp, string op, string message)
    {
        var trace = Activity.Current is { IdFormat: ActivityIdFormat.W3C } activity ? activity : null;
        return new ServerLogEntry
        {
            Lvl = level,
            Cat = cat,
            Svc = ServerLogOrigin.Server,
            Comp = comp,
            Op = op,
            Msg = message,
            TraceId = trace?.TraceId.ToHexString(),
            SpanId = trace?.SpanId.ToHexString()
        };
    }

    /// <summary>The values an enum's field can have, as they're written.</summary>
    internal static string[] ValuesOf<T>() where T : struct, Enum => [.. Enum.GetNames<T>().Select(name => name.ToLowerInvariant())];
}
