using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

/// <summary>Logs to a test's <c>last.log</c> as the server does, and reads what it holds.</summary>
internal static class TestLog
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    /// <summary>A logger that writes to the folder's <c>last.log</c> through the server's provider, from <paramref name="minimum"/> up.</summary>
    public static ILogger<T> Logger<T>(string directory, ServerLogLevel minimum = ServerLogLevel.Info)
    {
        var log = new ServerLogService(directory) { MinimumLevel = minimum };
        return LoggerFactory.Create(logging => logging.AddServerLog(log)).CreateLogger<T>();
    }

    /// <summary>Adds logging that writes to the folder's <c>last.log</c>, as the server's host has it.</summary>
    public static IServiceCollection AddTestLog(this IServiceCollection services, string directory) =>
        services.AddLogging(logging => logging.AddServerLog(new ServerLogService(directory)));

    /// <summary>The folder's entries, oldest first, or none when nothing was written.</summary>
    public static List<ServerLogEntry> Entries(string directory)
    {
        var path = Path.Combine(directory, "last.log");
        var entries = new List<ServerLogEntry>();
        if (File.Exists(path))
        {
            // Shared for writing, so reading while the server still logs doesn't make its append fail on Windows.
            using var reader = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
            while (reader.ReadLine() is { } line)
            {
                entries.Add(JsonSerializer.Deserialize<ServerLogEntry>(line, Json)!);
            }
        }

        return entries;
    }

    /// <summary>The folder's entries, each as <c>[svc] [lvl] msg</c>, such as <c>[server] [warn] It failed.</c></summary>
    public static string[] Lines(string directory) =>
        [.. Entries(directory).Select(entry => $"[{entry.Svc}] [{entry.Lvl}] ".ToLowerInvariant() + entry.Msg)];
}
