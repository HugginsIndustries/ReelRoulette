using System.Threading.Channels;
using ReelRoulette.Server.Contracts;

namespace ReelRoulette.Server.Services;

/// <summary>The server's version and its event stream. Anything about the library itself belongs in another service.</summary>
public sealed class ServerStateService
{
    // Version 2 names items only by id on every route that takes an item id, and makes clearing every item's
    // playback stats explicit, so clients written for version 1, such as the retired desktop app, refuse a server
    // that reports it.
    private static readonly string[] SupportedApiVersions = ["2"];
    private static readonly string[] Capabilities =
    [
        "auth.sessionCookie",
        "identity.sessionId",
        "events.refreshStatusChanged",
        "events.resyncRequired",
        "api.random.filterState",
        "api.presets.byId",
        "api.webRuntime.settings",
        "api.sources.manage",
        "api.duplicates",
        "api.autotag",
        "api.playback.clearStats",
        "api.logs.client",
        "control.status",
        "control.settings",
        "control.lifecycle.stopRestart",
        "control.telemetry.events",
        "control.clients.connected",
        "control.logs.server",
        "control.testing.suite"
    ];

    /// <summary>
    /// Held while an event takes its revision, joins the replay history, and goes to every open stream, so every stream
    /// and the history get events in revision order.
    /// </summary>
    private readonly object _eventLock = new();
    private readonly object _subscribersLock = new();
    private readonly ServerLogService? _serverLog;
    private long _revision;
    private readonly List<Channel<ServerEventEnvelope>> _subscribers = new();
    private readonly Queue<ServerEventEnvelope> _eventHistory = new();

    /// <summary>How many of the last events the server keeps, to replay to a stream that comes back.</summary>
    internal const int EventHistoryCapacity = 512;

    /// <summary>
    /// The most items an event lists. A bulk event costs about 147 bytes an item, and every open stream and the replay
    /// history hold it, so past this the server publishes <c>resyncRequired</c> in its place.
    /// </summary>
    public const int MaxEventItems = 1000;

    public ServerStateService(ServerLogService? serverLog = null)
    {
        _serverLog = serverLog;
    }

    public VersionResponse GetVersion()
    {
        return ApiContractMapper.MapVersion(
            "2",
            assetsVersion: "0.15.0-dev.1",
            minimumCompatibleApiVersion: "2",
            supportedApiVersions: SupportedApiVersions,
            capabilities: Capabilities);
    }

    public ReplayResult GetReplayAfter(long revision)
    {
        lock (_eventLock)
        {
            var currentRevision = _revision;
            if (_eventHistory.Count == 0)
            {
                return new ReplayResult
                {
                    CurrentRevision = currentRevision,
                    GapDetected = currentRevision != revision,
                    Events = []
                };
            }

            var snapshot = _eventHistory.ToArray();
            var oldestRevision = snapshot[0].Revision;
            // A last event ID ahead of the current revision comes from before a server restart. A last event ID of 0
            // is a client that opened its stream before any event, and replays from the first one.
            var gapDetected = revision > currentRevision || (currentRevision > revision && revision < oldestRevision - 1);
            var replay = snapshot.Where(e => e.Revision > revision).ToList();
            return new ReplayResult
            {
                CurrentRevision = currentRevision,
                GapDetected = gapDetected,
                Events = replay
            };
        }
    }

    internal int SubscriberCount
    {
        get
        {
            lock (_subscribersLock)
            {
                return _subscribers.Count;
            }
        }
    }

    public ChannelReader<ServerEventEnvelope> Subscribe(CancellationToken cancellationToken)
    {
        var channel = Channel.CreateUnbounded<ServerEventEnvelope>();
        lock (_subscribersLock)
        {
            _subscribers.Add(channel);
        }

        _ = Task.Run(async () =>
        {
            try
            {
                await Task.Delay(Timeout.Infinite, cancellationToken);
            }
            catch (OperationCanceledException)
            {
                // expected on disconnect
            }
            finally
            {
                lock (_subscribersLock)
                {
                    _subscribers.Remove(channel);
                }

                channel.Writer.TryComplete();
            }
        }, CancellationToken.None);

        return channel.Reader;
    }

    public ServerEventEnvelope PublishExternal(string eventType, object payload)
    {
        return Publish(eventType, payload);
    }

    /// <summary>
    /// Publishes an event that lists <paramref name="itemCount"/> items, or, past <see cref="MaxEventItems"/>,
    /// <c>resyncRequired</c> in its place, with the event's type as its reason, and a <c>last.log</c> line saying so.
    /// The payload is built only when the event is published.
    /// </summary>
    public ServerEventEnvelope PublishListingItems(string eventType, int itemCount, Func<object> payload)
    {
        if (itemCount <= MaxEventItems)
        {
            return Publish(eventType, payload());
        }

        return PublishResyncInPlaceOf(eventType, 1, itemCount);
    }

    /// <summary>
    /// Publishes <c>itemsRemoved</c> for the items delete files, duplicate apply, or a source's removal took out of the
    /// library, when there are any, or <c>resyncRequired</c> in its place past <see cref="MaxEventItems"/> of them.
    /// </summary>
    public void PublishItemsRemoved(IReadOnlyList<string> removedItemIds)
    {
        if (removedItemIds.Count > 0)
        {
            PublishListingItems("itemsRemoved", removedItemIds.Count, () => new ItemsRemovedPayload { ItemIds = removedItemIds.ToList() });
        }
    }

    /// <summary>
    /// Publishes one write's events of one type, each listing its item count of items, as
    /// <see cref="PublishListingItems"/> does, except that one <c>resyncRequired</c>, published after the others, stands
    /// in for every event past <see cref="MaxEventItems"/>, since one resync already reloads everything on every device.
    /// Each payload is built only when its event is published.
    /// </summary>
    public void PublishEachListingItems(string eventType, IReadOnlyList<(int ItemCount, Func<object> Payload)> events)
    {
        var replacedEvents = 0;
        var replacedItems = 0;
        foreach (var (itemCount, payload) in events)
        {
            if (itemCount <= MaxEventItems)
            {
                Publish(eventType, payload());
                continue;
            }

            replacedEvents++;
            replacedItems += itemCount;
        }

        if (replacedEvents > 0)
        {
            PublishResyncInPlaceOf(eventType, replacedEvents, replacedItems);
        }
    }

    /// <summary>
    /// Publishes <c>resyncRequired</c>, with <paramref name="eventType"/> as its reason, in place of events that would
    /// have listed <paramref name="itemCount"/> items in all, and a <c>last.log</c> line saying so.
    /// </summary>
    private ServerEventEnvelope PublishResyncInPlaceOf(string eventType, int eventCount, int itemCount)
    {
        var replaced = eventCount == 1 ? eventType : $"{eventCount} {eventType} events";
        _serverLog?.Append("info", $"Published resyncRequired in place of {replaced}, which would have listed {itemCount} items.");
        return PublishResyncRequired(eventType);
    }

    /// <summary>
    /// Publishes <c>resyncRequired</c> to every stream, carrying the revision before it and its own, taken together.
    /// </summary>
    public ServerEventEnvelope PublishResyncRequired(string reason)
    {
        return Publish(ResyncRequiredPayload.EventType, revision => new ResyncRequiredPayload
        {
            Reason = reason,
            LastEventId = revision - 1,
            CurrentRevision = revision
        });
    }

    /// <summary>An event for one stream alone, which takes a revision but joins neither the history nor other streams.</summary>
    public ServerEventEnvelope CreateEnvelope(string eventType, object payload)
    {
        lock (_eventLock)
        {
            return NewEnvelope(++_revision, eventType, payload);
        }
    }

    private static ServerEventEnvelope NewEnvelope(long revision, string eventType, object payload)
    {
        return new ServerEventEnvelope
        {
            Revision = revision,
            EventType = eventType,
            Timestamp = DateTimeOffset.UtcNow,
            Payload = payload
        };
    }

    /// <summary>
    /// The first event on a stream opened without a last event ID. It carries the current revision and does not
    /// take a new one, so a client that receives no other event can still resume from it after a reconnect.
    /// </summary>
    public ServerEventEnvelope CreateStreamOpenedEnvelope()
    {
        var revision = GetCurrentRevision();
        return new ServerEventEnvelope
        {
            Revision = revision,
            EventType = "streamOpened",
            Timestamp = DateTimeOffset.UtcNow,
            Payload = new StreamOpenedPayload { CurrentRevision = revision }
        };
    }

    public long GetCurrentRevision()
    {
        lock (_eventLock)
        {
            return _revision;
        }
    }

    private ServerEventEnvelope Publish(string eventType, object payload)
    {
        return Publish(eventType, _ => payload);
    }

    /// <summary>
    /// Takes the next revision, builds the event's payload for it, keeps the event for replay, and sends it to every
    /// open stream, all under one lock, so no other event can take a later revision and arrive first. A stream's
    /// channel is unbounded, so sending to it never waits.
    /// </summary>
    private ServerEventEnvelope Publish(string eventType, Func<long, object> payloadFor)
    {
        lock (_eventLock)
        {
            var revision = ++_revision;
            var envelope = NewEnvelope(revision, eventType, payloadFor(revision));
            _eventHistory.Enqueue(envelope);
            while (_eventHistory.Count > EventHistoryCapacity)
            {
                _eventHistory.Dequeue();
            }

            List<Channel<ServerEventEnvelope>> subscribersSnapshot;
            lock (_subscribersLock)
            {
                subscribersSnapshot = _subscribers.ToList();
            }

            foreach (var subscriber in subscribersSnapshot)
            {
                subscriber.Writer.TryWrite(envelope);
            }

            return envelope;
        }
    }
}

public sealed class ReplayResult
{
    public long CurrentRevision { get; init; }
    public bool GapDetected { get; init; }
    public IReadOnlyList<ServerEventEnvelope> Events { get; init; } = [];
}
