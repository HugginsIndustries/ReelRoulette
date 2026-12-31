using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Core.Tests;
using ReelRoulette.Server.Auth;
using ReelRoulette.Server.Contracts;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;
using Xunit;

namespace ReelRoulette.ServerApp.Tests;

/// <summary>The server always serves the WebUI, since the admin section lives there.</summary>
public sealed class WebUiAlwaysOnTests : IDisposable
{
    private readonly string _tempDir = Path.Combine(TestIsolation.RootDirectory, "webui-always-on-tests", Guid.NewGuid().ToString("N"));

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task SettingsSavedByAnEarlierVersion_Load_AndTheWebUiIsServed()
    {
        // A file an earlier version saved, which still holds the web runtime's old enabled field.
        Directory.CreateDirectory(_tempDir);
        File.WriteAllText(Path.Combine(_tempDir, "core-settings.json"), """
            {
              "webRuntime": {
                "enabled": true,
                "port": 46000,
                "bindOnLan": true,
                "mdnsEnabled": true,
                "lanHostname": "den",
                "authMode": "Off",
                "sharedToken": null
              }
            }
            """);

        var settings = new CoreSettingsService(new ServerRuntimeOptions(), TestLog.Logger<CoreSettingsService>(_tempDir), _tempDir);
        var webRuntime = settings.GetWebRuntimeSettings();

        Assert.Null(settings.UnreadableMessage);
        Assert.Equal(46000, webRuntime.Port);
        Assert.Equal("den", webRuntime.LanHostname);

        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider()
        };
        context.Request.Scheme = "http";
        context.Request.Host = new HostString("localhost:46000");
        var body = new MemoryStream();
        context.Response.Body = body;
        await WebRuntimeConfig.Serve(context, new ServerRuntimeOptions(), webRuntime, new ServerSessionStore()).ExecuteAsync(context);

        Assert.Equal(StatusCodes.Status200OK, context.Response.StatusCode);
        using var config = JsonDocument.Parse(body.ToArray());
        Assert.Equal("http://localhost:46000", config.RootElement.GetProperty("apiBaseUrl").GetString());
    }

    [Theory]
    [InlineData(true, true, true)]
    [InlineData(false, true, false)]
    [InlineData(true, false, false)]
    public void Mdns_AdvertisesOnlyWithRemoteConnectionsAndMdnsOn(bool bindOnLan, bool mdnsEnabled, bool advertises)
    {
        var webRuntime = new WebRuntimeSettingsSnapshot { BindOnLan = bindOnLan, MdnsEnabled = mdnsEnabled };

        Assert.Equal(advertises, WebUiMdnsService.ShouldAdvertise(webRuntime));
    }
}
