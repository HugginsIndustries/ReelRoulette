using System.Text.Json.Nodes;

namespace ReelRoulette.Server.Services;

/// <summary>
/// What server code adds to the <c>last.log</c> entries it logs through <see cref="ILogger"/>, as the scope it logs
/// them in. Of several scopes, the innermost that gives a value wins.
/// </summary>
public sealed record ServerLogFields(
    ServerLogCategory? Cat = null,
    string? Comp = null,
    string? Op = null,
    JsonObject? Data = null);

/// <summary>
/// Writes what's logged through <see cref="ILogger"/> to <c>last.log</c>. Unless its scope says otherwise, an entry's
/// component is the last part of its logger's category, usually the class that logged it, or <c>framework</c> for a
/// logger outside the app, and its operation is its event's name. An exception is written only as <see cref="ServerLogError"/> describes it.
/// </summary>
public sealed class ServerLogProvider(ServerLogService log) : ILoggerProvider, ISupportExternalScope
{
    private readonly ServerLogService _log = log;
    private IExternalScopeProvider? _scopes;

    public ILogger CreateLogger(string categoryName) => new EntryLogger(
        this,
        categoryName.StartsWith(ServerLogging.AppPrefix, StringComparison.Ordinal)
            ? categoryName[(categoryName.LastIndexOf('.') + 1)..]
            : ServerLogService.FrameworkComp);

    public void SetScopeProvider(IExternalScopeProvider scopeProvider) => _scopes = scopeProvider;

    public void Dispose()
    {
    }

    private sealed class EntryLogger(ServerLogProvider provider, string comp) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => provider._scopes?.Push(state);

        public bool IsEnabled(LogLevel logLevel) => logLevel != LogLevel.None;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (!IsEnabled(logLevel))
            {
                return;
            }

            var fields = new ServerLogFields();
            provider._scopes?.ForEachScope(
                (scope, _) =>
                {
                    if (scope is ServerLogFields inner)
                    {
                        fields = new(inner.Cat ?? fields.Cat, inner.Comp ?? fields.Comp, inner.Op ?? fields.Op, inner.Data ?? fields.Data);
                    }
                },
                state);

            var data = fields.Data?.DeepClone().AsObject();
            if (exception != null)
            {
                data ??= [];
                data["error"] = ServerLogError.Describe(exception);
            }

            provider._log.Write(
                ServerLogEntry.FromServer(
                    (ServerLogLevel)logLevel,
                    fields.Cat ?? ServerLogCategory.General,
                    fields.Comp ?? comp,
                    fields.Op ?? eventId.Name ?? ServerLogService.DefaultOp,
                    formatter(state, exception)) with { Data = data });
        }
    }
}

/// <summary>Adds <c>last.log</c> to the host's logging.</summary>
public static class ServerLogging
{
    /// <summary>What the app's own logger categories and assemblies start with.</summary>
    internal const string AppPrefix = "ReelRoulette";

    /// <summary>
    /// Writes to <paramref name="log"/> the app's own entries from its minimum level up, and those of loggers outside
    /// the app only at <c>warn</c> and above. The rules are for this provider alone, so they hold whatever levels the
    /// configuration sets and don't change what the console shows.
    /// </summary>
    public static ILoggingBuilder AddServerLog(this ILoggingBuilder logging, ServerLogService log) =>
        logging
            .AddProvider(new ServerLogProvider(log))
            .AddFilter<ServerLogProvider>(null, LogLevel.Warning)
            .AddFilter<ServerLogProvider>(AppPrefix, (LogLevel)log.MinimumLevel);
}
