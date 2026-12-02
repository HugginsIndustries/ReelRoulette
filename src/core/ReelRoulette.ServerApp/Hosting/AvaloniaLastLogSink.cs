using System.Text.Json.Nodes;
using Avalonia.Logging;
using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

/// <summary>
/// Writes Avalonia's warnings and errors from the tray to <c>last.log</c>, as their message template without its
/// values, which can hold a path, with their area and the type of the object that sent them, and the first exception
/// among the values as its <c>error</c>. Each one is written once per run, keyed by its area and template, so a
/// warning that new controls raise again (every tray menu opening builds new ones) is not written again.
/// </summary>
internal sealed class AvaloniaLastLogSink(ServerLogService serverLog) : ILogSink
{
    private readonly HashSet<(string Area, string MessageTemplate)> _written = [];

    public bool IsEnabled(LogEventLevel level, string area) => level >= LogEventLevel.Warning;

    public void Log(LogEventLevel level, string area, object? source, string messageTemplate)
    {
        Log(level, area, source, messageTemplate, []);
    }

    public void Log(LogEventLevel level, string area, object? source, string messageTemplate, params object?[] propertyValues)
    {
        if (!IsEnabled(level, area))
        {
            return;
        }

        lock (_written)
        {
            if (!_written.Add((area, messageTemplate)))
            {
                return;
            }
        }

        var data = new JsonObject { ["area"] = area };
        if (source is not null)
        {
            data["source"] = source.GetType().Name;
        }

        serverLog.Append(
            level >= LogEventLevel.Error ? ServerLogLevel.Error : ServerLogLevel.Warn,
            messageTemplate,
            comp: ServerLogService.FrameworkComp,
            data: data,
            ex: propertyValues.OfType<Exception>().FirstOrDefault());
    }
}
