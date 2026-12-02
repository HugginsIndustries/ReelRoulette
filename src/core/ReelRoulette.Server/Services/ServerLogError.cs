using System.Diagnostics;
using System.Globalization;
using System.Net.Sockets;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;

namespace ReelRoulette.Server.Services;

/// <summary>What <c>last.log</c> keeps of an exception, as <c>data.error</c>.</summary>
internal static class ServerLogError
{
    private const int MaxFingerprintLength = 128;

    // A frame in the app's own code, such as "at ReelRoulette.Server.Services.Importer.Read(String path)". An async
    // method has its own name there, and a lambda or a local function has the name of the method it's in, as in
    // "Importer.<>c.<Read>b__4_0(…)", or "Importer.<>c.<<Read>b__4_0>d.MoveNext()" for an async one. A generic
    // method's lambda that captures variables is in a generic class, as in "Importer.<>c__DisplayClass4_0`1.<Read>b__0()".
    private static readonly Regex AppFrame = new(
        $@"^ *at {ServerLogging.AppPrefix}\S*?\.(?<class>\w+)(?:`\d+)?\.(?:<>\w+(?:`\d+)?\.)?<*(?<method>\.?\w+)[>\[(]",
        RegexOptions.Multiline | RegexOptions.Compiled);

    /// <summary>
    /// The root cause's type and code, and as its fingerprint, the class and method of its nearest frame in the app's
    /// own code, such as <c>RefreshPipelineService.ListSources</c>, if it has one. Never its message, its stack trace,
    /// or anything else that can hold a path.
    /// </summary>
    internal static JsonObject Describe(Exception exception)
    {
        var cause = exception.GetBaseException();
        var error = new JsonObject
        {
            ["type"] = cause.GetType().Name,
            ["code"] = cause switch
            {
                SqliteException sqlite => sqlite.SqliteExtendedErrorCode.ToString(CultureInfo.InvariantCulture),
                SocketException socket => socket.SocketErrorCode.ToString(),
                HttpRequestException { StatusCode: { } status } => ((int)status).ToString(CultureInfo.InvariantCulture),
                _ => $"0x{cause.HResult:X8}"
            }
        };
        var frame = AppFrame.Match(new StackTrace(cause).ToString());
        if (frame.Success)
        {
            var fingerprint = $"{frame.Groups["class"]}.{frame.Groups["method"]}";
            error["fingerprint"] = fingerprint[..Math.Min(fingerprint.Length, MaxFingerprintLength)];
        }

        return error;
    }
}
