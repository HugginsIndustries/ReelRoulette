using System.Globalization;
using System.Text.Json;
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
/// logger outside the app, its operation is its event's name, and its data is the values its message names. An
/// exception is written only as <see cref="ServerLogError"/> describes it.
/// A logger outside the app builds its own text, which can hold a path or a URL with a token, so its entries are
/// written with their message template, placeholders unfilled, and none of the values they logged. Kestrel says only at
/// debug that a request stopped arriving, so <see cref="RequestTimeoutLogger"/> writes that as a warning of the app's own.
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
        categoryName == ServerLogging.KestrelBadRequests ? new RequestTimeoutLogger(this)
        : categoryName.StartsWith(ServerLogging.AppPrefix, StringComparison.Ordinal)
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

    // The values a message names, each under its placeholder's name in camelCase, or null for a message that names none.
    private static JsonObject? NamedValues<TState>(TState state)
    {
        if (state is not IEnumerable<KeyValuePair<string, object?>> values)
        {
            return null;
        }

        JsonObject? data = null;
        foreach (var (name, value) in values)
        {
            if (name != TemplateKey)
            {
                (data ??= [])[JsonNamingPolicy.CamelCase.ConvertName(name)] = ToJson(value);
            }
        }

        return data;
    }

    private static JsonNode? ToJson(object? value) => value switch
    {
        null => null,
        string text => text,
        bool flag => flag,
        int number => number,
        long number => number,
        double number when double.IsFinite(number) => number,
        Enum name => JsonNamingPolicy.CamelCase.ConvertName(name.ToString()),
        _ => Convert.ToString(value, CultureInfo.InvariantCulture)
    };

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
                fields.Data ?? (outside ? null : NamedValues(state)),
                exception);
        }
    }

    /// <summary>
    /// Writes a warning when a request's headers or body stop arriving, and nothing else Kestrel says of a bad request.
    /// Its headers timeout is a <c>ConnectionBadRequest</c> with the 408 it answers, and its body one, a body slower than
    /// the minimum rate, is an event of its own, which a <c>ConnectionBadRequest</c> for the same request can follow:
    /// https://github.com/dotnet/aspnetcore/blob/v11.0.1/src/Servers/Kestrel/Core/src/Internal/Infrastructure/KestrelTrace.BadRequests.cs.
    /// Neither event says which request it was, so the entry doesn't either.
    /// </summary>
    private sealed class RequestTimeoutLogger(ServerLogProvider provider) : ILogger
    {
        private const int ConnectionBadRequest = 17;
        private const int RequestBodyMinimumDataRateNotSatisfied = 27;

        public IDisposable? BeginScope<TState>(TState state)
            where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => logLevel != LogLevel.None;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            var part = eventId.Id switch
            {
                RequestBodyMinimumDataRateNotSatisfied => "body",
                ConnectionBadRequest when exception is BadHttpRequestException { StatusCode: StatusCodes.Status408RequestTimeout } timeout
                    && timeout.Message.Contains("headers", StringComparison.OrdinalIgnoreCase) => "headers",
                _ => null
            };
            if (part != null)
            {
                provider._log.Append(
                    ServerLogLevel.Warn,
                    $"A request's {part} stopped arriving, so the server gave up on it.",
                    ServerLogCategory.General,
                    "api",
                    "ReceiveRequest",
                    new JsonObject { ["part"] = part });
            }
        }
    }
}

/// <summary>Adds <c>last.log</c> to the host's logging.</summary>
public static class ServerLogging
{
    /// <summary>What the app's own logger categories and assemblies start with.</summary>
    internal const string AppPrefix = "ReelRoulette";

    /// <summary>The category Kestrel logs its bad requests in, timeouts included, all at debug.</summary>
    internal const string KestrelBadRequests = "Microsoft.AspNetCore.Server.Kestrel.BadRequests";

    /// <summary>
    /// Writes to <paramref name="log"/> the app's own entries from its minimum level up, and those of loggers outside
    /// the app only at <c>warn</c> and above, except Kestrel's bad requests, whose timeouts it logs at debug. The rules
    /// are for this provider alone, so they hold whatever levels the configuration sets and don't change what the
    /// console shows.
    /// </summary>
    public static ILoggingBuilder AddServerLog(this ILoggingBuilder logging, ServerLogService log) =>
        logging
            .AddProvider(new ServerLogProvider(log))
            .AddFilter<ServerLogProvider>(null, LogLevel.Warning)
            .AddFilter<ServerLogProvider>(KestrelBadRequests, LogLevel.Debug)
            .AddFilter<ServerLogProvider>(AppPrefix, (LogLevel)log.MinimumLevel);

    /// <summary>
    /// Logs one entry with its category, component, and operation. The values its message names become its data, unless
    /// <paramref name="fields"/> gives data of its own. Neither may hold a path, a name of the user's, a secret, or an
    /// error's message.
    /// </summary>
    public static void LogEntry(this ILogger logger, LogLevel level, ServerLogFields fields, string message, params object?[] values) =>
        logger.LogEntry(level, fields, (Exception?)null, message, values);

    /// <summary>
    /// Logs one entry with an exception, which <c>last.log</c> gets only as <see cref="ServerLogError"/> describes it.
    /// </summary>
    public static void LogEntry(this ILogger logger, LogLevel level, ServerLogFields fields, Exception? exception, string message, params object?[] values)
    {
        using var scope = logger.BeginScope(fields);
        logger.Log(level, exception, message, values);
    }
}
