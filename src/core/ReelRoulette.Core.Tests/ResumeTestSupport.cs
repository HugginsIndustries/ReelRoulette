using Microsoft.Extensions.Logging.Abstractions;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

internal static class ResumeTestSupport
{
    /// <summary>Where each video was left, in the host's catalog, by the resume settings saved in the data folder, or their defaults.</summary>
    public static ResumePositionService Service(LibraryCatalogHost host, string dataDirectory, TimeProvider? time = null) =>
        new(
            host,
            new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(dataDirectory), dataDirectory),
            time ?? TimeProvider.System,
            NullLogger<ResumePositionService>.Instance);
}
