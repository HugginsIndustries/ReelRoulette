namespace ReelRoulette.Core.Tests;

/// <summary>
/// A clock that stands still at a set moment in one time zone until a test moves it with <see cref="Advance"/>. Its
/// timers, which <c>Task.Delay</c>, <c>PeriodicTimer</c>, and a timed <c>CancellationTokenSource</c> take from it, fire
/// only as <see cref="Advance"/> passes their due times, so a test decides exactly when each fires.
/// </summary>
internal sealed class TestClock(DateTimeOffset now, TimeZoneInfo? zone = null) : TimeProvider
{
    private readonly object _lock = new();
    private readonly List<TestTimer> _timers = [];
    private DateTimeOffset _now = now;

    /// <summary>A zone five hours behind UTC, with no daylight saving time.</summary>
    public static TimeZoneInfo FiveHoursBehindUtc { get; } =
        TimeZoneInfo.CreateCustomTimeZone("Test/UTC-5", TimeSpan.FromHours(-5), "UTC-5", "UTC-5");

    public DateTimeOffset Now
    {
        get
        {
            lock (_lock)
            {
                return _now;
            }
        }
    }

    /// <summary>
    /// The timers waiting to fire. Code under test sets its timer on its own thread, so a test waits for it with
    /// <see cref="WaitUntilArmedAsync"/> before advancing past its due time.
    /// </summary>
    public int ArmedTimers
    {
        get
        {
            lock (_lock)
            {
                return _timers.Count(timer => timer.Due != null);
            }
        }
    }

    public override DateTimeOffset GetUtcNow() => Now.ToUniversalTime();

    /// <summary>Timestamps follow the clock, in ticks, so a wait <see cref="TimeProvider.GetElapsedTime(long)"/> measures lasts as long as a test moves it.</summary>
    public override long GetTimestamp() => Now.UtcTicks;

    public override long TimestampFrequency => TimeSpan.TicksPerSecond;

    public override TimeZoneInfo LocalTimeZone => zone ?? TimeZoneInfo.Utc;

    /// <summary>A timer due at once fires on the next <see cref="Advance"/>, even one of zero, never as it is set.</summary>
    public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
    {
        var timer = new TestTimer(this, callback, state);
        lock (_lock)
        {
            _timers.Add(timer);
        }

        timer.Change(dueTime, period);
        return timer;
    }

    /// <summary>
    /// Moves the clock on, firing each timer whose due time it reaches, in due order, at its due time, and a periodic
    /// one once for each period it passes. Callbacks run on the caller's thread, outside the clock's lock.
    /// </summary>
    public void Advance(TimeSpan by)
    {
        DateTimeOffset target;
        lock (_lock)
        {
            target = _now + by;
        }

        while (true)
        {
            TestTimer? next;
            lock (_lock)
            {
                next = _timers.Where(timer => timer.Due <= target).MinBy(timer => timer.Due);
                if (next == null)
                {
                    _now = target;
                    return;
                }

                _now = next.Due!.Value;
                next.Due = next.Period is { } period ? _now + period : null;
            }

            next.Fire();
        }
    }

    /// <summary>Waits until exactly <paramref name="timers"/> timers are waiting to fire.</summary>
    public Task WaitUntilArmedAsync(int timers = 1) =>
        TestWait.UntilAsync(() => ArmedTimers == timers, $"The clock never had {timers} timers waiting to fire.");

    private sealed class TestTimer(TestClock clock, TimerCallback callback, object? state) : ITimer
    {
        /// <summary>When it next fires, or null while it waits for a change. Guarded by the clock's lock.</summary>
        public DateTimeOffset? Due { get; set; }

        /// <summary>How often it fires again, or null for once. Guarded by the clock's lock.</summary>
        public TimeSpan? Period { get; private set; }

        public bool Change(TimeSpan dueTime, TimeSpan period)
        {
            lock (clock._lock)
            {
                if (!clock._timers.Contains(this))
                {
                    return false;
                }

                Due = dueTime == Timeout.InfiniteTimeSpan ? null : clock._now + dueTime;
                // As System.Threading.Timer, a period of zero or infinite fires once.
                Period = period == Timeout.InfiniteTimeSpan || period == TimeSpan.Zero ? null : period;
                return true;
            }
        }

        public void Fire() => callback(state);

        public void Dispose()
        {
            lock (clock._lock)
            {
                clock._timers.Remove(this);
            }
        }

        public ValueTask DisposeAsync()
        {
            Dispose();
            return ValueTask.CompletedTask;
        }
    }
}
