namespace ReelRoulette.Server.Services;

/// <summary>
/// Keeps the requests that read or write the catalog apart from an import that replaces it. Requests enter together; an
/// import waits for the ones inside to leave, and holds new ones until it has replaced the catalog, so none of them sees
/// both catalogs and no catalog connection is open while the files are renamed.
/// </summary>
public sealed class LibraryCatalogGate
{
    private readonly object _lock = new();
    private int _inside;

    /// <summary>Set from when an import asks to replace the catalog until it is done; new requests wait meanwhile.</summary>
    private bool _replacing;

    private TaskCompletionSource _emptied = Completed();
    private TaskCompletionSource _replaced = Completed();

    /// <summary>
    /// Enters for one request, waiting while an import replaces the catalog. Disposing the answer leaves.
    /// </summary>
    public async ValueTask<IDisposable> EnterAsync(CancellationToken cancellationToken)
    {
        while (true)
        {
            Task replaced;
            lock (_lock)
            {
                if (!_replacing)
                {
                    _inside++;
                    return new Entry(this);
                }

                replaced = _replaced.Task;
            }

            await replaced.WaitAsync(cancellationToken);
        }
    }

    /// <summary>
    /// For an import: holds new requests back, and waits up to <paramref name="timeout"/> for the ones inside to leave.
    /// Answers the hold, which lets requests in again once disposed, or null when another import holds the catalog or
    /// the requests inside didn't leave in time, which lets them in again at once.
    /// </summary>
    public async Task<IDisposable?> TryHoldForReplaceAsync(TimeSpan timeout)
    {
        Task emptied;
        lock (_lock)
        {
            if (_replacing)
            {
                return null;
            }

            _replacing = true;
            _replaced = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            _emptied = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            if (_inside == 0)
            {
                _emptied.TrySetResult();
            }

            emptied = _emptied.Task;
        }

        try
        {
            await emptied.WaitAsync(timeout);
        }
        catch (TimeoutException)
        {
            LetIn();
            return null;
        }

        return new Hold(this);
    }

    private void Leave()
    {
        lock (_lock)
        {
            _inside--;
            if (_inside == 0 && _replacing)
            {
                _emptied.TrySetResult();
            }
        }
    }

    private void LetIn()
    {
        TaskCompletionSource replaced;
        lock (_lock)
        {
            _replacing = false;
            replaced = _replaced;
        }

        replaced.TrySetResult();
    }

    private static TaskCompletionSource Completed()
    {
        var source = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        source.SetResult();
        return source;
    }

    private sealed class Entry(LibraryCatalogGate gate) : IDisposable
    {
        private int _left;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _left, 1) == 0)
            {
                gate.Leave();
            }
        }
    }

    private sealed class Hold(LibraryCatalogGate gate) : IDisposable
    {
        private int _released;

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _released, 1) == 0)
            {
                gate.LetIn();
            }
        }
    }
}
