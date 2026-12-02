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
/// A logger outside the app builds its own text, which can hold a path or a URL with a token, so its entries are
/// written with their message template, placeholders unfilled, and none of the values they logged.
/// </summary>
public sealed class ServerLogProvider(ServerLogService log) : ILoggerProvider, ISupportExternalScope
{
    private readonly ServerLogService _log = log;
    private IExternalScopeProvider? _scopes;

    /// <summary>The message of an entry from a logger outside the app whose state has no message template.</summary>
    internal const string NoTemplate = "No message template.";

    // The key under which a logged state gives its message template, as both LogWarning(...) and LoggerMessage.Define do.
    private const string TemplateKey = "{OriginalFormat}";

    public ILogger CreateLogger(string categoryName) =>
        categoryName.StartsWith(ServerLogging.AppPrefix, StringComparison.Ordinal)
            ? new EntryLogger(this, categoryName[(categoryName.LastIndexOf('.') + 1)..], outside: false)
            : new EntryLogger(this, ServerLogService.FrameworkComp, outside: true);

    public void SetScopeProvider(IExternalScopeProvider scopeProvider) => _scopes = scopeProvider;

    public void Dispose()
    {
    }

    // The template a state gives under its template key, with its placeholders unfilled.
    private static string Template<TState>(TState state) =>
        state is IEnumerable<KeyValuePair<string, object?>> values
            && values.FirstOrDefault(value => value.Key == TemplateKey).Value is string template
                ? template
                : NoTemplate;

    private sealed class EntryLogger(ServerLogProvider provider, string comp, bool outside) : ILogger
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

            provider._log.Append(
                (ServerLogLevel)logLevel,
                outside ? Template(state) : formatter(state, exception),
                fields.Cat ?? ServerLogCategory.General,
                fields.Comp ?? comp,
                fields.Op ?? eventId.Name ?? ServerLogService.DefaultOp,
                fields.Data,
                exception);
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
