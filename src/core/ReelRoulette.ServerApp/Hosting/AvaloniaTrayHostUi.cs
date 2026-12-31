using System.Diagnostics;
using System.Threading;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.ApplicationLifetimes;
using Avalonia.Logging;
using Avalonia.Themes.Fluent;
using Avalonia.Threading;
using Avalonia.VisualTree;
using ReelRoulette.Server.Services;

namespace ReelRoulette.ServerApp.Hosting;

internal sealed class AvaloniaTrayHostUi : IHostUi
{
    // Avalonia names the window it opens for the tray menu on Windows with this prefix.
    internal const string MenuWindowNamePrefix = "AvaloniaTrayPopupRoot_";

    private readonly ILogger _logger;
    private readonly ServerLogService _serverLog;
    private readonly string _appUrl;
    private readonly string _iconPath;
    private readonly Func<CancellationToken, Task<(bool Accepted, string Message)>> _onRefreshLibrary;
    private readonly Func<CancellationToken, Task<(bool Accepted, string Message)>> _onRestart;
    private readonly Func<CancellationToken, Task<(bool Accepted, string Message)>> _onStop;
    private readonly Func<CancellationToken, Task<StartupLaunchStatus>> _getStartupLaunchStatus;
    private readonly Func<bool, CancellationToken, Task<StartupLaunchResult>> _setStartupLaunchEnabled;
    private readonly object _sync = new();

    private Thread? _uiThread;
    private TaskCompletionSource<bool>? _readyTcs;
    private TaskCompletionSource<bool>? _closedTcs;
    private bool _started;
    private int _shutdownRequested;
    private Exception? _uiFailure;
    private TrayIcon? _trayIcon;
    private NativeMenuItem? _startupItem;
    private IClassicDesktopStyleApplicationLifetime? _desktopLifetime;

    public AvaloniaTrayHostUi(
        ILogger logger,
        ServerLogService serverLog,
        string appUrl,
        string iconPath,
        Func<CancellationToken, Task<(bool Accepted, string Message)>> onRefreshLibrary,
        Func<CancellationToken, Task<(bool Accepted, string Message)>> onRestart,
        Func<CancellationToken, Task<(bool Accepted, string Message)>> onStop,
        Func<CancellationToken, Task<StartupLaunchStatus>> getStartupLaunchStatus,
        Func<bool, CancellationToken, Task<StartupLaunchResult>> setStartupLaunchEnabled)
    {
        _logger = logger;
        _serverLog = serverLog;
        _appUrl = appUrl;
        _iconPath = iconPath;
        _onRefreshLibrary = onRefreshLibrary;
        _onRestart = onRestart;
        _onStop = onStop;
        _getStartupLaunchStatus = getStartupLaunchStatus;
        _setStartupLaunchEnabled = setStartupLaunchEnabled;
        RunTray = RunAvaloniaTray;
    }

    /// <summary>Runs the tray until it ends. Tests replace it, so none starts a real tray.</summary>
    internal Action RunTray { get; init; }

    public void Start()
    {
        lock (_sync)
        {
            if (_started)
            {
                return;
            }

            _started = true;
            _readyTcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _closedTcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            _uiThread = new Thread(RunUiLoop)
            {
                IsBackground = true,
                Name = "ServerApp.AvaloniaTrayUi"
            };
            // ApartmentState is required for COM-related work on Windows; avoid calling it on non-Windows.
            if (OperatingSystem.IsWindows())
            {
                _uiThread.SetApartmentState(ApartmentState.STA);
            }
            _uiThread.Start();
        }
    }

    public async Task StopAsync(CancellationToken cancellationToken)
    {
        Task? closedTask;
        lock (_sync)
        {
            closedTask = _closedTcs?.Task;
        }

        if (closedTask is null)
        {
            return;
        }

        try
        {
            await WaitForReadyAsync(cancellationToken);
            RequestUiExit();
            await closedTask.WaitAsync(cancellationToken);

            Thread? uiThread;
            lock (_sync)
            {
                uiThread = _uiThread;
            }

            if (uiThread is { IsAlive: true })
            {
                if (!uiThread.Join(TimeSpan.FromSeconds(15)))
                {
                    _logger.LogEntry(LogLevel.Warning, Fields("RunTray"), "Avalonia tray UI thread did not exit within timeout during shutdown.");
                }
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Debug, Fields("RunTray"), ex, "Tray UI stop encountered a non-fatal error.");
        }
    }

    public async ValueTask DisposeAsync()
    {
        try
        {
            await StopAsync(CancellationToken.None);
        }
        catch
        {
            // Dispose must not throw during host shutdown.
        }
    }

    /// <summary>Runs the tray on the calling thread, and logs how it ended.</summary>
    internal void RunUiLoop()
    {
        try
        {
            RunTray();
        }
        catch (Exception ex)
        {
            RecordFailure(ex);
        }
        finally
        {
            // The one entry for how the tray ended, whichever step failed.
            if (_uiFailure is { } failure && Volatile.Read(ref _shutdownRequested) == 1)
            {
                // On Linux, closing the tray as the server stops can throw, which is no failure of the tray's.
                _logger.LogEntry(LogLevel.Debug, Fields("RunTray"), failure, "Tray UI shutdown encountered a non-fatal error.");
            }
            else if (_uiFailure is { } setupFailure)
            {
                _logger.LogEntry(LogLevel.Error, Fields("RunTray"), setupFailure, "The tray failed. Its icon is gone, and the server keeps running.");
            }
            else if (Volatile.Read(ref _shutdownRequested) == 0)
            {
                _logger.LogEntry(LogLevel.Warning, Fields("RunTray"), "Tray UI ended without a requested shutdown. Its icon is gone, and the server keeps running.");
            }

            _trayIcon = null;
            _startupItem = null;
            _desktopLifetime = null;
            _closedTcs?.TrySetResult(true);
        }
    }

    private static ServerLogFields Fields(string operation) => new(ServerLogCategory.Lifecycle, "tray", operation);

    /// <summary>
    /// Keeps the first failure, the one logged: a later one, such as from ending the tray after its setup failed, only
    /// follows from it.
    /// </summary>
    internal void RecordFailure(Exception ex)
    {
        _uiFailure ??= ex;
        _readyTcs?.TrySetException(ex);
    }

    private void RunAvaloniaTray()
    {
        TrayApp.Owner = this;
        Logger.Sink = new AvaloniaLastLogSink(_serverLog);
        // On Windows the tray menu is a temporary window, so the default last-window rule would end the tray
        // when the menu closes. Every intended exit shuts the tray down explicitly.
        AppBuilder
            .Configure<TrayApp>()
            .UsePlatformDetect()
            .StartWithClassicDesktopLifetime(Array.Empty<string>(), ShutdownMode.OnExplicitShutdown);
    }

    private async Task WaitForReadyAsync(CancellationToken cancellationToken)
    {
        Task? readyTask;
        lock (_sync)
        {
            readyTask = _readyTcs?.Task;
        }

        if (readyTask is null)
        {
            return;
        }

        await readyTask.WaitAsync(cancellationToken);
    }

    internal void RequestUiExit()
    {
        Interlocked.Exchange(ref _shutdownRequested, 1);
        // During shutdown, the UI thread/dispatcher can already be stopping (especially on Linux/DBus-backed
        // tray integration). Avoid synchronous dispatcher waits that can throw/cascade TaskCanceledException.
        //
        // The shutdown runs only on the UI thread. Shutting the lifetime down from another thread can wait forever
        // for the UI thread, which would block server shutdown. If the UI loop has already ended, the posted job
        // never runs, and StopAsync finds the tray closed.
        try
        {
            Dispatcher.UIThread.Post(() =>
            {
                try
                {
                    if (_trayIcon is not null)
                    {
                        _trayIcon.IsVisible = false;
                        // On Linux/DBus status notifier backends, explicit tray disposal during shutdown can race
                        // the dispatcher teardown and surface TaskCanceledException as an unhandled shutdown error.
                        // Let process teardown own final disposal there.
                        if (!OperatingSystem.IsLinux())
                        {
                            _trayIcon.Dispose();
                        }
                        _trayIcon = null;
                    }

                    ShutdownUiLoop();
                }
                catch (Exception ex)
                {
                    _logger.LogEntry(LogLevel.Debug, Fields("RunTray"), ex, "Tray UI shutdown encountered a non-fatal error.");
                }
            }, DispatcherPriority.Normal);
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Debug, Fields("RunTray"), ex, "Tray UI shutdown dispatch encountered a non-fatal error.");
        }
    }

    private void ShutdownUiLoop()
    {
        // Throws off the UI thread instead of risking a shutdown that never finishes.
        Dispatcher.UIThread.VerifyAccess();
        _desktopLifetime?.Shutdown();
    }

    private void OnTrayAppInitialized(Application application, IClassicDesktopStyleApplicationLifetime desktopLifetime)
    {
        _desktopLifetime = desktopLifetime;
        try
        {
            Dispatcher.UIThread.UnhandledException += (_, e) => _logger.LogEntry(LogLevel.Error, Fields("RunTray"), e.Exception, "Tray UI error.");
            RegisterMenuProbe();

            var menu = CreateMenu();
            var icon = new TrayIcon
            {
                ToolTipText = "ReelRoulette Server",
                Menu = menu,
                IsVisible = true
            };
            icon.Clicked += (_, _) => _logger.LogEntry(LogLevel.Information, Fields("ClickTrayIcon"), "Tray icon clicked.");

            var trayIcon = LoadTrayIcon(path => new WindowIcon(path));
            if (trayIcon is not null)
            {
                icon.Icon = trayIcon;
            }

            _trayIcon = icon;
            _ = InitializeStartupToggleAsync();
            var trayIcons = new TrayIcons();
            trayIcons.Add(icon);
            TrayIcon.SetIcons(application, trayIcons);
            _readyTcs?.TrySetResult(true);
        }
        catch (Exception ex)
        {
            RecordFailure(ex);
            ShutdownUiLoop();
        }
    }

    /// <summary>
    /// Writes to <c>last.log</c> when the tray menu window opens, with its size and item count, and when it closes.
    /// The window exists only on Windows, where Avalonia draws the tray menu itself.
    /// </summary>
    internal void RegisterMenuProbe()
    {
        Window.WindowOpenedEvent.AddClassHandler<Window>((window, _) => OnWindowOpened(window));
    }

    private void OnWindowOpened(Window window)
    {
        if (window.Name?.StartsWith(MenuWindowNamePrefix, StringComparison.Ordinal) != true)
        {
            return;
        }

        var openTime = Stopwatch.StartNew();
        var closing = false;
        var lostFocus = false;
        window.Closing += (_, _) => closing = true;
        window.Deactivated += (_, _) => lostFocus |= !closing;
        window.Closed += (_, _) => _logger.LogEntry(
            LogLevel.Information,
            Fields("CloseTrayMenu"),
            "Tray menu closed after {ElapsedMs} ms, lostFocus={LostFocus}.",
            openTime.ElapsedMilliseconds,
            lostFocus);

        // Layout runs after the window opens, so report the size once it has settled.
        Dispatcher.UIThread.Post(() =>
        {
            var size = window.ClientSize;
            var itemCount = window.GetVisualDescendants().OfType<MenuItem>().Count();
            var empty = size.Width < 1 || size.Height < 1 || itemCount == 0;
            _logger.LogEntry(
                empty ? LogLevel.Warning : LogLevel.Information,
                Fields("OpenTrayMenu"),
                empty
                    ? "Tray menu opened ({Width}x{Height}, {Items} items); nothing is visible."
                    : "Tray menu opened ({Width}x{Height}, {Items} items).",
                (int)Math.Round(size.Width),
                (int)Math.Round(size.Height),
                itemCount);
        }, DispatcherPriority.Background);
    }

    internal NativeMenu CreateMenu()
    {
        var menu = new NativeMenu();

        var openItem = new NativeMenuItem("Open ReelRoulette");
        openItem.Click += (_, _) => OpenReelRoulette();
        menu.Add(openItem);

        menu.Add(new NativeMenuItemSeparator());

        var startupItem = new NativeMenuItem("Launch Server on Startup")
        {
            ToggleType = MenuItemToggleType.CheckBox
        };
        startupItem.Click += (_, _) => _ = ToggleStartupLaunchAsync();
        _startupItem = startupItem;
        menu.Add(startupItem);

        var refreshItem = new NativeMenuItem("Refresh Library");
        refreshItem.Click += (_, _) => _ = RunMenuActionAsync("refresh", _onRefreshLibrary);
        menu.Add(refreshItem);

        var restartItem = new NativeMenuItem("Restart Server");
        restartItem.Click += (_, _) => _ = RunMenuActionAsync("restart", _onRestart, requestExit: true);
        menu.Add(restartItem);

        var stopItem = new NativeMenuItem("Stop Server / Exit");
        stopItem.Click += (_, _) => _ = RunMenuActionAsync("stop", _onStop, requestExit: true);
        menu.Add(stopItem);

        return menu;
    }

    /// <summary>The tray icon read by <paramref name="load"/>, or null, with a warning, when its file is missing or can't be read.</summary>
    internal WindowIcon? LoadTrayIcon(Func<string, WindowIcon> load)
    {
        try
        {
            if (File.Exists(_iconPath))
            {
                return load(_iconPath);
            }

            _logger.LogEntry(LogLevel.Warning, Fields("LoadTrayIcon"), "The tray icon's file was not found; using the platform's default tray icon.");
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("LoadTrayIcon"), ex, "Failed to load the tray icon's file; using the platform's default tray icon.");
        }

        return null;
    }

    /// <summary>Opens ReelRoulette's main page in the default browser.</summary>
    private void OpenReelRoulette()
    {
        if (Volatile.Read(ref _shutdownRequested) == 1)
        {
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = _appUrl,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("OpenApp"), ex, "Failed to open ReelRoulette at {AppUrl}.", _appUrl);
        }
    }

    private async Task RunMenuActionAsync(
        string actionName,
        Func<CancellationToken, Task<(bool Accepted, string Message)>> action,
        bool requestExit = false)
    {
        if (Volatile.Read(ref _shutdownRequested) == 1)
        {
            return;
        }

        try
        {
            var result = await action(CancellationToken.None);
            if (!result.Accepted)
            {
                _logger.LogEntry(LogLevel.Warning, Fields("RunMenuAction"), "Tray menu action was rejected ({Action}): {Message}", actionName, result.Message);
                return;
            }

            _logger.LogEntry(LogLevel.Information, Fields("RunMenuAction"), "Tray menu action completed ({Action}): {Message}", actionName, result.Message);
            if (requestExit)
            {
                RequestUiExit();
            }
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("RunMenuAction"), ex, "Tray menu action failed ({Action}).", actionName);
        }
    }

    private async Task InitializeStartupToggleAsync()
    {
        try
        {
            var status = await _getStartupLaunchStatus(CancellationToken.None).ConfigureAwait(false);
            await SetStartupMenuStateAsync(status.Supported, status.LaunchServerOnStartup).ConfigureAwait(false);
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("ToggleStartupLaunch"), ex, "Failed to load startup-launch status for tray menu.");
            await SetStartupMenuStateAsync(supported: true, enabled: false).ConfigureAwait(false);
        }
    }

    private async Task ToggleStartupLaunchAsync()
    {
        if (Volatile.Read(ref _shutdownRequested) == 1)
        {
            return;
        }

        var prep = await Dispatcher.UIThread.InvokeAsync(() =>
        {
            var item = _startupItem;
            if (item is null)
            {
                return (HasItem: false, Requested: false);
            }

            item.IsEnabled = false;
            return (HasItem: true, Requested: !item.IsChecked);
        });

        if (!prep.HasItem)
        {
            return;
        }

        try
        {
            var result = await _setStartupLaunchEnabled(prep.Requested, CancellationToken.None).ConfigureAwait(false);
            if (!result.Accepted)
            {
                _logger.LogEntry(LogLevel.Warning, Fields("ToggleStartupLaunch"), "Tray startup-launch toggle was rejected: {Message}", result.Message);
                return;
            }

            await SetStartupMenuStateAsync(result.Supported, result.LaunchServerOnStartup).ConfigureAwait(false);
            _logger.LogEntry(LogLevel.Information, Fields("ToggleStartupLaunch"), "Tray startup-launch toggle applied: {Message}", result.Message);
        }
        catch (Exception ex)
        {
            _logger.LogEntry(LogLevel.Warning, Fields("ToggleStartupLaunch"), ex, "Tray startup-launch toggle failed.");
        }
        finally
        {
            await Dispatcher.UIThread.InvokeAsync(() =>
            {
                if (_startupItem is not null)
                {
                    _startupItem.IsEnabled = true;
                }
            });
        }
    }

    private async Task SetStartupMenuStateAsync(bool supported, bool enabled)
    {
        await Dispatcher.UIThread.InvokeAsync(() =>
        {
            var startupItem = _startupItem;
            if (startupItem is null)
            {
                return;
            }

            startupItem.IsChecked = supported && enabled;
            startupItem.IsEnabled = supported;
        });
    }

    internal sealed class TrayApp : Application
    {
        public static AvaloniaTrayHostUi? Owner { get; set; }

        public override void Initialize()
        {
            // On Windows, Avalonia draws the tray menu as its own window, and without a theme that menu has no
            // template, so it opens at zero size with no items. Linux draws the menu in the desktop shell.
            Styles.Add(new FluentTheme());
        }

        public override void OnFrameworkInitializationCompleted()
        {
            if (ApplicationLifetime is IClassicDesktopStyleApplicationLifetime desktop)
            {
                var appOwner = Owner;
                if (appOwner is not null)
                {
                    appOwner.OnTrayAppInitialized(this, desktop);
                }
            }

            base.OnFrameworkInitializationCompleted();
        }
    }
}
