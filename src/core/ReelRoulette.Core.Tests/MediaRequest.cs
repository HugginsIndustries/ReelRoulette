using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.Extensions.DependencyInjection;
using ReelRoulette.Server.Hosting;
using ReelRoulette.Server.Services;

namespace ReelRoulette.Core.Tests;

/// <summary>
/// Requests a media token through <c>GET /api/media/{token}</c>, or a route beneath it. A server ends a response once it's
/// sent, disposing what the request registered, while a <see cref="DefaultHttpContext"/> never does, so the response here
/// ends when the test says.
/// </summary>
internal static class MediaRequest
{
    /// <summary>The route's answer, with its response ended, as a server's is once sent.</summary>
    public static async Task<(int Status, byte[] Body)> ServeAsync(ServerMediaTokenStore tokens, string token, string? range = null)
    {
        var served = await ServeOpenAsync(tokens, token, range);
        await served.EndAsync();
        return (served.Status, served.Body);
    }

    /// <summary>The route's answer, with its response still open, as a player's is while it reads.</summary>
    public static Task<Served> ServeOpenAsync(ServerMediaTokenStore tokens, string token, string? range = null) =>
        ServeOpenAsync(context => Task.FromResult(ServerHostComposition.ServeMedia(context, token, tokens, CancellationToken.None)), range);

    /// <summary>
    /// <paramref name="route"/>'s answer, with its response still open, for a request that <paramref name="aborted"/>
    /// cancels as a player going away does.
    /// </summary>
    public static async Task<Served> ServeOpenAsync(
        Func<HttpContext, Task<IResult>> route,
        string? range = null,
        CancellationToken aborted = default)
    {
        var response = new EndingResponse();
        var context = new DefaultHttpContext
        {
            RequestServices = new ServiceCollection().AddLogging().BuildServiceProvider(),
            RequestAborted = aborted
        };
        context.Features.Set<IHttpResponseFeature>(response);
        context.Request.Method = HttpMethods.Get;
        if (range != null)
        {
            context.Request.Headers.Range = range;
        }

        using var body = new MemoryStream();
        context.Response.Body = body;
        var result = await route(context);
        await result.ExecuteAsync(context);
        return new Served(context.Response.StatusCode, body.ToArray(), context.Response.ContentType, response);
    }

    /// <summary>A response's answer, and its end, which runs what it registered.</summary>
    internal sealed class Served(int status, byte[] body, string? contentType, EndingResponse response)
    {
        public int Status { get; } = status;

        public byte[] Body { get; } = body;

        public string? ContentType { get; } = contentType;

        public Task EndAsync() => response.EndAsync();
    }

    /// <summary>A response that keeps its completion callbacks until it ends.</summary>
    internal sealed class EndingResponse : HttpResponseFeature
    {
        private readonly List<(Func<object, Task> Callback, object State)> _onCompleted = [];

        public override void OnCompleted(Func<object, Task> callback, object state) => _onCompleted.Add((callback, state));

        public async Task EndAsync()
        {
            foreach (var (callback, state) in _onCompleted)
            {
                await callback(state);
            }

            _onCompleted.Clear();
        }
    }
}
