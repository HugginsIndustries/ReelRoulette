#!/usr/bin/env pwsh
# Checks webui-packages.ps1's install decision on WebUI folders it creates, runs copy-live-data.sh on data folders it
# creates from small git repos and worktrees it creates, runs run-server.ps1 in such repos and worktrees, with
# stand-ins for npm, dotnet, and xdg-open, and runs set-release-version.ps1 in small repos it creates. Each of these cases works in a temporary folder that is removed
# afterward. Last, reading the repo's own files, it checks that docs/dev-setup.md has the one example
# set-release-version.ps1 rewrites, and that its Scripts and commands section lists every script in tools/scripts and
# every WebUI npm script.
$ErrorActionPreference = "Stop"

$scriptsDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$copier = Join-Path $scriptsDir "copy-live-data.sh"
$releaser = Join-Path $scriptsDir "set-release-version.ps1"
. (Join-Path $scriptsDir "webui-packages.ps1")

$workDir = Join-Path ([System.IO.Path]::GetTempPath()) "reelroulette-script-tests-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $workDir | Out-Null

$script:passed = 0
$script:failed = 0

function Invoke-Tool {
    param([string]$Script, [hashtable]$Parameters)

    $global:LASTEXITCODE = 0
    try {
        $output = & $Script @Parameters *>&1 | Out-String
        return [pscustomobject]@{ Code = $LASTEXITCODE; Output = $output }
    }
    catch {
        return [pscustomobject]@{ Code = 1; Output = $_.Exception.Message }
    }
}

# Runs $Body with $Variables set, a $null value removing one, and puts each back as it was afterward. Set-Item removes a
# variable for $null, where [Environment]::SetEnvironmentVariable would get an empty value.
function Invoke-WithEnvironment {
    param([hashtable]$Variables, [scriptblock]$Body)

    $saved = @{}
    foreach ($key in $Variables.Keys) {
        $saved[$key] = [Environment]::GetEnvironmentVariable($key)
        Set-Item -LiteralPath "Env:$key" -Value $Variables[$key]
    }
    try {
        return & $Body
    }
    finally {
        foreach ($key in $saved.Keys) { Set-Item -LiteralPath "Env:$key" -Value $saved[$key] }
    }
}

# Runs a case. $Body returns $null on success or a failure reason.
function Test-Case {
    param([string]$Name, [scriptblock]$Body)

    try {
        $reason = & $Body
    }
    catch {
        $reason = "threw: $($_.Exception.Message)"
    }
    if ($reason) {
        $script:failed++
        Write-Host "FAIL $Name"
        Write-Host "     $($reason -replace "`n", "`n     ")"
    }
    else {
        $script:passed++
        Write-Host "PASS $Name"
    }
}

# Makes a git repo at $Name under the work folder and returns the checkout to run a script from, with the repo's
# scratch folder and the folder in it that live data copies go to. The checkout is the repo itself, or with -Worktree a
# worktree of it under .claude/worktrees/, where sessions work.
function New-GitCheckout {
    param([string]$Name, [switch]$Worktree)

    $repo = Join-Path $workDir $Name
    & git init -q $repo
    if ($LASTEXITCODE -ne 0) { throw "git init failed" }
    $checkout = $repo
    if ($Worktree.IsPresent) {
        $checkout = Join-Path $repo ".claude" "worktrees" $Name
        & git -C $repo worktree add -q --orphan -b worktree $checkout
        if ($LASTEXITCODE -ne 0) { throw "git worktree add failed" }
    }
    $scratch = Join-Path $repo "artifacts" "scratch"
    return [pscustomobject]@{ Path = $checkout; Scratch = $scratch; Copies = Join-Path $scratch "live-copies" ".work" }
}

try {
    Write-Host "webui-packages.ps1"

    # Creates a WebUI folder with package-lock.json and, unless -NoInstall, node_modules/.package-lock.json,
    # with package-lock.json written $LockfileAgeSeconds before the installed copy (negative: after it).
    function New-WebUiFolder {
        param([string]$Name, [int]$LockfileAgeSeconds = 0, [switch]$NoInstall)

        $path = Join-Path $workDir $Name
        New-Item -ItemType Directory -Path $path | Out-Null
        $lockfile = Join-Path $path "package-lock.json"
        Set-Content -Path $lockfile -Value "{}"
        if (-not $NoInstall.IsPresent) {
            $installedLockfile = Join-Path $path "node_modules" ".package-lock.json"
            New-Item -ItemType Directory -Path (Split-Path $installedLockfile) | Out-Null
            Set-Content -Path $installedLockfile -Value "{}"
            $installedAt = [datetime]::UtcNow
            (Get-Item -Force $installedLockfile).LastWriteTimeUtc = $installedAt
            (Get-Item $lockfile).LastWriteTimeUtc = $installedAt.AddSeconds(-$LockfileAgeSeconds)
        }
        return $path
    }

    Test-Case "a WebUI folder without node_modules needs an install" {
        $reason = Get-WebUiPackageInstallReason -WebUiPath (New-WebUiFolder "webui-no-install" -NoInstall)
        if ($reason -cne "no earlier install found") { return "got '$reason'" }
    }

    Test-Case "a package-lock.json newer than the last install needs an install" {
        $reason = Get-WebUiPackageInstallReason -WebUiPath (New-WebUiFolder "webui-changed-lockfile" -LockfileAgeSeconds -60)
        if ($reason -cne "package-lock.json changed since the last install") { return "got '$reason'" }
    }

    Test-Case "an install newer than package-lock.json needs none" {
        $reason = Get-WebUiPackageInstallReason -WebUiPath (New-WebUiFolder "webui-current-install" -LockfileAgeSeconds 60)
        if ($null -ne $reason) { return "got '$reason'" }
    }

    Write-Host ""
    Write-Host "copy-live-data.sh"

    # Creates a data folder like the server's: a WAL catalog with items 'a' and 'b', the settings file, last.log, a
    # settings backup, and a thumbnail in $ThumbnailsPath (its thumbnails/ folder unless given).
    function New-DataFolder {
        param([string]$Path, [string]$ThumbnailsPath = (Join-Path $Path "thumbnails"))

        New-Item -ItemType Directory -Path (Join-Path $Path "backups"), $ThumbnailsPath -Force | Out-Null
        & sqlite3 (Join-Path $Path "library.db") "PRAGMA journal_mode=WAL; CREATE TABLE items(path TEXT); INSERT INTO items VALUES ('a'), ('b');" | Out-Null
        Set-Content -Path (Join-Path $Path "core-settings.json") -Value '{ "refresh": {} }'
        Set-Content -Path (Join-Path $Path "last.log") -Value "a log line"
        Set-Content -Path (Join-Path $Path "last.log.1") -Value "a newer rotated line"
        Set-Content -Path (Join-Path $Path "last.log.10") -Value "the oldest rotated line"
        Set-Content -Path (Join-Path $Path "backups" "core-settings.json.backup.1") -Value "{}"
        Set-Content -Path (Join-Path $ThumbnailsPath "item.jpg") -Value "jpg"
        return $Path
    }

    # Every file and folder under $Path with its size and write time.
    function Get-FolderSnapshot {
        param([string]$Path)

        return Get-ChildItem -Path $Path -Recurse -Force | Sort-Object FullName |
            ForEach-Object { "$($_.FullName) $($_.Length) $($_.LastWriteTimeUtc.Ticks)" } | Out-String
    }

    # Runs a copy of copy-live-data.sh in its own git repo under the work folder, or with -Worktree in a worktree of
    # that repo, so its copies land in that repo's scratch folder, and returns its exit code, stdout, stderr, that
    # scratch folder, its folder of copies, and the checkout it ran from. HOME and the XDG folders point into the work
    # folder too, so no lookup can reach real data. $Environment sets more variables.
    function Invoke-Copier {
        param([string]$Name, [hashtable]$Environment, [string[]]$Arguments = @(), [switch]$Worktree)

        $checkout = New-GitCheckout $Name -Worktree:$Worktree
        $scriptCopy = Join-Path $checkout.Path "tools" "scripts" "copy-live-data.sh"
        New-Item -ItemType Directory -Path (Split-Path $scriptCopy) | Out-Null
        Copy-Item -Path $copier -Destination $scriptCopy
        $variables = @{
            HOME = Join-Path $workDir "$Name-home"
            XDG_CONFIG_HOME = Join-Path $workDir "$Name-home" ".config"
            XDG_DATA_HOME = Join-Path $workDir "$Name-home" ".local" "share"
            REELROULETTE_DATA_DIR = $null
        }
        foreach ($key in $Environment.Keys) { $variables[$key] = $Environment[$key] }
        return Invoke-WithEnvironment $variables {
            $errorsPath = Join-Path $workDir "$Name.stderr"
            $output = & bash $scriptCopy @Arguments 2>$errorsPath
            [pscustomobject]@{
                Code = $LASTEXITCODE
                Output = ($output -join "`n").Trim()
                Errors = (Get-Content -Path $errorsPath -Raw)
                Scratch = $checkout.Scratch
                Copies = $checkout.Copies
                Checkout = $checkout.Path
            }
        }
    }

    # The one copy folder a run made, or $null with the reason in $script:copyProblem.
    function Get-OnlyCopy {
        param($Result)

        if ($Result.Code -ne 0) { $script:copyProblem = "exit $($Result.Code): $($Result.Errors)"; return $null }
        if (-not (Test-Path $Result.Copies)) { $script:copyProblem = "there is no $($Result.Copies)"; return $null }
        $copies = @(Get-ChildItem -Path $Result.Copies -Force)
        if ($copies.Count -ne 1 -or $copies[0].Name -notmatch '^live-copy-\d{4}-\d{2}-\d{2}-\d{6}$') {
            $script:copyProblem = "expected one live-copy-<timestamp> folder, found: $($copies.Name -join ', ')"
            return $null
        }
        return $copies[0].FullName
    }

    function Get-CopiedNames {
        param([string]$Path)

        return (Get-ChildItem -Path $Path -Force | ForEach-Object Name | Sort-Object) -join ", "
    }

    Test-Case "copies the catalog and the settings file into a new folder in live-copies/.work, and prints only its path" {
        $data = New-DataFolder (Join-Path $workDir "copy-basic-data")
        $result = Invoke-Copier "copy-basic" @{ REELROULETTE_DATA_DIR = $data }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        if ($result.Output -cne $copy) { return "printed '$($result.Output)' instead of the copy's path" }
        $names = Get-CopiedNames $copy
        if ($names -cne "core-settings.json, library.db") { return "copied $names" }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b") { return "the copied catalog holds '$items'" }
        if ((Get-Content (Join-Path $copy "core-settings.json") -Raw) -cne (Get-Content (Join-Path $data "core-settings.json") -Raw)) {
            return "the copied settings differ"
        }
    }

    Test-Case "from a worktree, copies into the main checkout's scratch folder, outside the worktree" {
        $data = New-DataFolder (Join-Path $workDir "copy-worktree-data")
        $result = Invoke-Copier "copy-worktree" @{ REELROULETTE_DATA_DIR = $data } -Worktree
        $inWorktree = Join-Path $result.Checkout "artifacts"
        if (Test-Path $inWorktree) { return "the run created $inWorktree, holding: $((Get-ChildItem -Path $inWorktree -Recurse).Name -join ', ')" }
        if (-not (Test-Path $result.Scratch)) { return "the main checkout has no scratch folder. Exit $($result.Code): $($result.Errors)" }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        if ($result.Output -cne $copy) { return "printed '$($result.Output)' instead of the copy's path" }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b") { return "the copied catalog holds '$items'" }
    }

    Test-Case "leaves the data folder as it was, with no -wal or -shm file beside the catalog" {
        $data = New-DataFolder (Join-Path $workDir "copy-untouched-data")
        $before = Get-FolderSnapshot $data
        $result = Invoke-Copier "copy-untouched" @{ REELROULETTE_DATA_DIR = $data } @("--thumbnails", "--logs", "--backups")
        if (-not (Get-OnlyCopy $result)) { return $script:copyProblem }
        $after = Get-FolderSnapshot $data
        if ($after -cne $before) { return "the data folder changed. Before:`n$before`nAfter:`n$after" }
    }

    Test-Case "--thumbnails and --logs add the thumbnails folder, last.log, and the rotated logs" {
        $data = New-DataFolder (Join-Path $workDir "copy-flags-data")
        $copy = Get-OnlyCopy (Invoke-Copier "copy-flags" @{ REELROULETTE_DATA_DIR = $data } @("--thumbnails", "--logs"))
        if (-not $copy) { return $script:copyProblem }
        $names = Get-CopiedNames $copy
        if ($names -cne "core-settings.json, last.log, last.log.1, last.log.10, library.db, thumbnails") { return "copied $names" }
        if (-not (Test-Path (Join-Path $copy "thumbnails" "item.jpg"))) { return "the thumbnail was not copied" }
        $oldest = Get-Content (Join-Path $copy "last.log.10")
        if ($oldest -cne "the oldest rotated line") { return "last.log.10 holds '$oldest'" }
    }

    Test-Case "--backups adds the backups folder" {
        $data = New-DataFolder (Join-Path $workDir "copy-backups-data")
        $copy = Get-OnlyCopy (Invoke-Copier "copy-backups" @{ REELROULETTE_DATA_DIR = $data } @("--backups"))
        if (-not $copy) { return $script:copyProblem }
        $names = Get-CopiedNames $copy
        if ($names -cne "backups, core-settings.json, library.db") { return "copied $names" }
        $backups = Get-CopiedNames (Join-Path $copy "backups")
        if ($backups -cne "core-settings.json.backup.1") { return "the copied backups folder holds: $backups" }
    }

    Test-Case "--backups copies the rest when there is no backups folder" {
        $data = New-DataFolder (Join-Path $workDir "copy-no-backups-data")
        Remove-Item -Path (Join-Path $data "backups") -Recurse
        $copy = Get-OnlyCopy (Invoke-Copier "copy-no-backups" @{ REELROULETTE_DATA_DIR = $data } @("--backups"))
        if (-not $copy) { return $script:copyProblem }
        $names = Get-CopiedNames $copy
        if ($names -cne "core-settings.json, library.db") { return "copied $names" }
    }

    $realSqlite = (Get-Command sqlite3 -CommandType Application | Select-Object -First 1).Source

    # A sqlite3 first on PATH that stops the real one after 10 seconds, so a copy that never finishes fails.
    function New-LimitedSqliteShim {
        param([string]$Name)

        $shimDir = Join-Path $workDir "$Name-bin"
        New-Item -ItemType Directory -Path $shimDir | Out-Null
        $shim = Join-Path $shimDir "sqlite3"
        Set-Content -Path $shim -Value "#!/usr/bin/env bash`nexec timeout 10 `"`$REAL_SQLITE3`" `"`$@`""
        & chmod +x $shim
        return $shimDir
    }

    # Starts a sqlite3 that runs $Sql on the catalog in $DataFolder and keeps it open, as the server does, until
    # Stop-CatalogHolder closes its input. Answers once the writes are in.
    function Start-CatalogHolder {
        param([string]$DataFolder, [string]$Sql)

        $startInfo = [System.Diagnostics.ProcessStartInfo]::new("sqlite3")
        $startInfo.ArgumentList.Add((Join-Path $DataFolder "library.db"))
        $startInfo.RedirectStandardInput = $true
        $startInfo.RedirectStandardOutput = $true
        $holder = [System.Diagnostics.Process]::Start($startInfo)
        $holder.StandardInput.WriteLine($Sql)
        $holder.StandardInput.WriteLine("SELECT 'written';")
        $holder.StandardInput.Flush()
        $line = $holder.StandardOutput.ReadLineAsync()
        if (-not $line.Wait(5000) -or $line.Result -cne "written") { throw "the holder never wrote to the catalog" }
        return $holder
    }

    function Stop-CatalogHolder {
        param([System.Diagnostics.Process]$Holder)

        $Holder.StandardInput.Close()
        $Holder.WaitForExit()
        $Holder.Dispose()
    }

    Test-Case "copies a catalog a connection holds open without waiting, with what it wrote and no new file beside it" {
        $data = New-DataFolder (Join-Path $workDir "copy-held-data")
        $holder = Start-CatalogHolder $data "INSERT INTO items VALUES ('c');"
        try {
            $before = Get-CopiedNames $data
            $result = Invoke-Copier "copy-held" @{ REELROULETTE_DATA_DIR = $data }
            $after = Get-CopiedNames $data
        }
        finally {
            Stop-CatalogHolder $holder
        }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        if ($result.Errors.Contains("Waiting")) { return "it waited. Errors:`n$($result.Errors)" }
        if ($result.Output -cne $copy) { return "printed '$($result.Output)' instead of the copy's path" }
        $names = Get-CopiedNames $copy
        if ($names -cne "core-settings.json, library.db") { return "copied $names" }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b,c") { return "the copied catalog holds '$items'" }
        if ($after -cne $before) { return "the data folder held $before, and then $after" }
        $left = (Get-ChildItem -Path $data -Filter "library.db*").Name -join ", "
        if ($left -cne "library.db") { return "once the connection closed, $left was left" }
    }

    Test-Case "copies a catalog that is written to during the whole copy" {
        $data = New-DataFolder (Join-Path $workDir "copy-busy-data")
        # Large enough that the copy takes many steps, each of which a write in between would start over.
        $holder = Start-CatalogHolder $data "CREATE TABLE filler(bytes BLOB); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 20000) INSERT INTO filler SELECT randomblob(3000) FROM n;"
        $stop = Join-Path $workDir "copy-busy.stop"
        $writer = Start-ThreadJob -ArgumentList $holder, $stop {
            param($holder, $stop)
            while (-not (Test-Path $stop)) {
                $holder.StandardInput.WriteLine("UPDATE items SET path = path || 'x' WHERE path LIKE 'a%';")
                $holder.StandardInput.Flush()
                Start-Sleep -Milliseconds 1
            }
        }
        try {
            $result = Invoke-Copier "copy-busy" @{ REELROULETTE_DATA_DIR = $data; PATH = "$(New-LimitedSqliteShim "copy-busy")$([System.IO.Path]::PathSeparator)$env:PATH"; REAL_SQLITE3 = $realSqlite }
        }
        finally {
            New-Item -ItemType File -Path $stop | Out-Null
            $writer | Wait-Job | Remove-Job
            Stop-CatalogHolder $holder
        }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        $check = & sqlite3 (Join-Path $copy "library.db") "PRAGMA integrity_check; SELECT count(*) FROM filler;"
        if (($check -join ",") -cne "ok,20000") { return "the copy's check said '$($check -join ",")'" }
    }

    # The state a last connection leaves while it closes: its files still there, and SQLite's exclusive lock on the
    # catalog, which is a write lock on 510 bytes from 0x40000002 (https://www.sqlite.org/src/raw/src/os.h?ci=trunk).
    Test-Case "copies a catalog whose last connection is closing, once it has closed" {
        $data = New-DataFolder (Join-Path $workDir "copy-closing-data")
        $catalog = Join-Path $data "library.db"
        $holder = Start-CatalogHolder $data "INSERT INTO items VALUES ('c');"
        $holder.Kill()
        $holder.WaitForExit()
        $holder.Dispose()
        $left = (Get-ChildItem -Path $data -Filter "library.db*").Name -join ", "
        if ($left -cne "library.db, library.db-shm, library.db-wal") { return "the closing catalog's files were $left" }

        # A sqlite3 first on PATH that runs the real one, and after a first failed run waits for the close to finish.
        $shimDir = Join-Path $workDir "copy-closing-bin"
        New-Item -ItemType Directory -Path $shimDir | Out-Null
        $shim = Join-Path $shimDir "sqlite3"
        Set-Content -Path $shim -Value @'
#!/usr/bin/env bash
"$REAL_SQLITE3" "$@" && exit
code=$?
touch "$SHIM_MARKER"
for _ in $(seq 100); do [[ -e "$SHIM_MARKER.closed" ]] && break; sleep 0.05; done
exit "$code"
'@
        & chmod +x $shim
        $marker = Join-Path $workDir "copy-closing.failed"
        $lock = [System.IO.FileStream]::new($catalog, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::ReadWrite)
        $lock.Lock(0x40000002, 510)
        $closer = Start-ThreadJob -ArgumentList $lock, $marker, $realSqlite, $catalog {
            param($lock, $marker, $realSqlite, $catalog)
            for ($i = 0; $i -lt 200 -and -not (Test-Path $marker); $i++) { Start-Sleep -Milliseconds 50 }
            $lock.Dispose()
            # Closes as the last connection, which empties the log into the catalog and removes its files.
            & $realSqlite $catalog "SELECT count(*) FROM items;" | Out-Null
            New-Item -ItemType File -Path "$marker.closed" | Out-Null
        }
        try {
            $result = Invoke-Copier "copy-closing" @{
                REELROULETTE_DATA_DIR = $data
                PATH = "$shimDir$([System.IO.Path]::PathSeparator)$env:PATH"
                REAL_SQLITE3 = $realSqlite
                SHIM_MARKER = $marker
            }
        }
        finally {
            $closer | Wait-Job | Remove-Job
        }
        if (-not (Test-Path $marker)) { return "no backup failed while the catalog was locked" }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        $names = Get-CopiedNames $copy
        if ($names -cne "core-settings.json, library.db") { return "copied $names" }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b,c") { return "the copied catalog holds '$items'" }
        $left = (Get-ChildItem -Path $data -Filter "library.db*").Name -join ", "
        if ($left -cne "library.db") { return "the data folder was left with $left" }
    }

    # A sqlite3 first on PATH that runs the real one, and after the first .backup adds item 'c' through a normal
    # connection, as a server write that lands during the copy would.
    function New-WritingSqliteShim {
        param([string]$Name)

        $shimDir = Join-Path $workDir "$Name-bin"
        New-Item -ItemType Directory -Path $shimDir | Out-Null
        $shim = Join-Path $shimDir "sqlite3"
        Set-Content -Path $shim -Value @'
#!/usr/bin/env bash
"$REAL_SQLITE3" "$@" || exit
if [[ "$*" == *".backup"* && ! -e "$SHIM_MARKER" ]]; then
    touch "$SHIM_MARKER"
    "$REAL_SQLITE3" "$SHIM_CATALOG" "INSERT INTO items VALUES ('c');"
fi
'@
        & chmod +x $shim
        return $shimDir
    }

    Test-Case "copies again when the catalog changed during the copy, and keeps the new copy" {
        $data = New-DataFolder (Join-Path $workDir "copy-changed-data")
        $shimDir = New-WritingSqliteShim "copy-changed"
        $result = Invoke-Copier "copy-changed" @{
            REELROULETTE_DATA_DIR = $data
            PATH = "$shimDir$([System.IO.Path]::PathSeparator)$env:PATH"
            REAL_SQLITE3 = $realSqlite
            SHIM_CATALOG = Join-Path $data "library.db"
            SHIM_MARKER = Join-Path $workDir "copy-changed.wrote"
        }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        if (-not (Test-Path (Join-Path $workDir "copy-changed.wrote"))) { return "the shim never ran" }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b,c") { return "the copied catalog holds '$items'" }
    }

    Test-Case "a failure after the copy folder exists removes it" {
        $data = New-DataFolder (Join-Path $workDir "copy-failed-data")
        & chmod 000 (Join-Path $data "core-settings.json")
        $result = Invoke-Copier "copy-failed" @{ REELROULETTE_DATA_DIR = $data }
        if ($result.Code -eq 0) { return "expected a failure, got exit 0. Errors:`n$($result.Errors)" }
        if (-not $result.Errors.Contains("Permission denied")) { return "it failed for another reason:`n$($result.Errors)" }
        if (-not (Test-Path $result.Copies)) { return "it never made $($result.Copies)" }
        $left = @(Get-ChildItem -Path $result.Copies -Force)
        if ($left.Count -ne 0) { return "the folder of copies holds: $($left.Name -join ', ')" }
    }

    Test-Case "copies the contents of a thumbnails folder that is a symlink, not the link" {
        $data = Join-Path $workDir "copy-symlink-data"
        $thumbnails = Join-Path $workDir "copy-symlink-thumbnails"
        New-DataFolder $data -ThumbnailsPath $thumbnails | Out-Null
        New-Item -ItemType SymbolicLink -Path (Join-Path $data "thumbnails") -Target $thumbnails | Out-Null
        $copy = Get-OnlyCopy (Invoke-Copier "copy-symlink" @{ REELROULETTE_DATA_DIR = $data } @("--thumbnails"))
        if (-not $copy) { return $script:copyProblem }
        $copied = Get-Item -Path (Join-Path $copy "thumbnails") -Force
        if ($copied.LinkType) { return "thumbnails was copied as a $($copied.LinkType) to $($copied.Target)" }
        if (-not (Test-Path (Join-Path $copy "thumbnails" "item.jpg"))) { return "the thumbnail was not copied" }
    }

    Test-Case "copies from a data folder whose path holds '#' and '%', creating nothing beside it" {
        $parent = Join-Path $workDir "copy-uri"
        $data = New-DataFolder (Join-Path $parent "data#%41")
        $before = Get-FolderSnapshot $parent
        $copy = Get-OnlyCopy (Invoke-Copier "copy-uri-run" @{ REELROULETTE_DATA_DIR = $data })
        if (-not $copy) { return $script:copyProblem }
        $after = Get-FolderSnapshot $parent
        if ($after -cne $before) { return "the folder around the data changed. Before:`n$before`nAfter:`n$after" }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b") { return "the copied catalog holds '$items'" }
    }

    Test-Case "with REELROULETTE_DATA_DIR blank, it copies from the XDG config folder and the thumbnails from the XDG data folder" {
        $configHome = Join-Path $workDir "copy-default-config"
        $dataHome = Join-Path $workDir "copy-default-data"
        New-DataFolder (Join-Path $configHome "ReelRoulette") -ThumbnailsPath (Join-Path $dataHome "ReelRoulette" "thumbnails") | Out-Null
        $result = Invoke-Copier "copy-default" @{ REELROULETTE_DATA_DIR = "  "; XDG_CONFIG_HOME = $configHome; XDG_DATA_HOME = $dataHome } @("--thumbnails")
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        $names = Get-CopiedNames $copy
        if ($names -cne "core-settings.json, library.db, thumbnails") { return "copied $names" }
        if (-not (Test-Path (Join-Path $copy "thumbnails" "item.jpg"))) { return "the thumbnail was not copied" }
    }

    Test-Case "a destination argument is refused, and nothing is created" {
        $data = New-DataFolder (Join-Path $workDir "copy-destination-data")
        $elsewhere = Join-Path $workDir "copy-destination-elsewhere"
        $result = Invoke-Copier "copy-destination" @{ REELROULETTE_DATA_DIR = $data } @($elsewhere)
        if ($result.Code -ne 2) { return "expected exit 2, got $($result.Code). Errors:`n$($result.Errors)" }
        if (-not $result.Errors.Contains("Unknown argument '$elsewhere'")) { return "errors do not name the argument:`n$($result.Errors)" }
        if ((Test-Path $result.Scratch) -or (Test-Path $elsewhere)) { return "a folder was created" }
    }

    Test-Case "a missing data folder is refused, and nothing is created" {
        $missing = Join-Path $workDir "copy-missing-data"
        $result = Invoke-Copier "copy-missing" @{ REELROULETTE_DATA_DIR = $missing }
        if ($result.Code -ne 1) { return "expected exit 1, got $($result.Code). Errors:`n$($result.Errors)" }
        if (-not $result.Errors.Contains("No ReelRoulette data folder at $missing.")) { return "errors do not name the folder:`n$($result.Errors)" }
        if (Test-Path $result.Scratch) { return "a scratch folder was created" }
    }

    Write-Host ""
    Write-Host "run-server.ps1"

    # Stand-ins for npm, dotnet, and xdg-open, put first on PATH. Each records its call in $STUB_CALLS. npm run build writes a WebUI
    # build. dotnet writes what the server would get to $STUB_SERVER, as name=value lines: its variables, and the names
    # in its data folder as "data". Then it opens a link with xdg-open, as the server does, and exits with
    # $STUB_DOTNET_EXIT. xdg-open stands in for the desktop's own: it writes its variables to $STUB_OPENED as name=value
    # lines, and each argument as "argument".
    $stubDir = Join-Path $workDir "run-server-bin"
    New-Item -ItemType Directory -Path $stubDir | Out-Null
    Set-Content -Path (Join-Path $stubDir "npm") -Value @'
#!/usr/bin/env bash
echo "npm $*" >> "$STUB_CALLS"
if [[ "$*" == "run build" ]]; then
    mkdir -p dist
    echo "<!doctype html>" > dist/index.html
fi
'@
    Set-Content -Path (Join-Path $stubDir "dotnet") -Value @'
#!/usr/bin/env bash
echo "dotnet $*" >> "$STUB_CALLS"
{
    for name in REELROULETTE_DATA_DIR XDG_CONFIG_HOME XDG_DATA_HOME CoreServer__ListenUrl ServerApp__EnableSelfRestart; do
        echo "$name=${!name}"
    done
    if [[ -d "$REELROULETTE_DATA_DIR" ]]; then
        echo "data=$(ls -A -- "$REELROULETTE_DATA_DIR" | LC_ALL=C sort | paste -sd, -)"
    fi
} > "$STUB_SERVER"
xdg-open 'http://localhost:45123/?a=1&b=$HOME' "a folder's \"name\""
exit "$STUB_DOTNET_EXIT"
'@
    Set-Content -Path (Join-Path $stubDir "xdg-open") -Value @'
#!/usr/bin/env bash
{
    env
    printf 'argument=%s\n' "$@"
} > "$STUB_OPENED"
'@
    & chmod +x (Join-Path $stubDir "npm") (Join-Path $stubDir "dotnet") (Join-Path $stubDir "xdg-open")

    # The variables run-server.ps1 sets for the server, which it must put back as they were.
    $serverVariableNames = @(
        "REELROULETTE_DATA_DIR", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "ServerApp__EnableSelfRestart",
        "ServerApp__WebUiStaticRootPath", "CoreServer__ListenUrl", "CoreServer__BindOnLan", "CoreServer__TrustLocalhost",
        "CoreServer__PairingToken", "PATH"
    )

    # Makes a git checkout with New-GitCheckout for run-server.ps1 to run from, and returns it. The checkout gets copies
    # of run-server.ps1 and the scripts it runs, and a WebUI folder.
    function New-ServerCheckout {
        param([string]$Name, [switch]$Worktree)

        $checkout = New-GitCheckout $Name -Worktree:$Worktree
        $scripts = Join-Path $checkout.Path "tools" "scripts"
        New-Item -ItemType Directory -Path $scripts | Out-Null
        Copy-Item -Path (Join-Path $scriptsDir "run-server.ps1"), (Join-Path $scriptsDir "webui-packages.ps1"), $copier -Destination $scripts
        $webUi = Join-Path $checkout.Path "src" "clients" "web" "ReelRoulette.WebUI"
        New-Item -ItemType Directory -Path $webUi | Out-Null
        Set-Content -Path (Join-Path $webUi "package-lock.json") -Value "{}"
        return $checkout
    }

    # Runs a checkout's run-server.ps1 in this session with the stand-ins first on PATH, and REELROULETTE_DATA_DIR at
    # $Data as the live data. HOME and the XDG folders point into the work folder, so no lookup can reach real data.
    # $Variables replaces any of these variables for the run. Returns its exit code and output, the stand-ins' calls, what
    # the server got, what xdg-open got from the server, and the server variables the session had before the run and those
    # the run left changed in it.
    function Invoke-RunServer {
        param([string]$Checkout, [string]$Data, [hashtable]$Parameters = @{}, [int]$ServerExitCode = 0, [hashtable]$Variables = @{})

        $name = Split-Path $Checkout -Leaf
        $callsPath = Join-Path $workDir "$name.calls"
        $serverPath = Join-Path $workDir "$name.server"
        $openedPath = Join-Path $workDir "$name.opened"
        $runEnvironment = @{}
        foreach ($variable in $serverVariableNames) { $runEnvironment[$variable] = $null }
        $runEnvironment.PATH = "$stubDir$([System.IO.Path]::PathSeparator)$env:PATH"
        $runEnvironment.HOME = Join-Path $workDir "$name-home"
        $runEnvironment.STUB_CALLS = $callsPath
        $runEnvironment.STUB_SERVER = $serverPath
        $runEnvironment.STUB_OPENED = $openedPath
        $runEnvironment.STUB_DOTNET_EXIT = "$ServerExitCode"
        $runEnvironment.REELROULETTE_DATA_DIR = $Data
        $runEnvironment.XDG_CONFIG_HOME = Join-Path $workDir "$name-home" ".config"
        $runEnvironment.XDG_DATA_HOME = Join-Path $workDir "$name-home" ".local" "share"
        foreach ($variable in $Variables.Keys) { $runEnvironment[$variable] = $Variables[$variable] }

        return Invoke-WithEnvironment $runEnvironment {
            $run = Invoke-Tool (Join-Path $Checkout "tools" "scripts" "run-server.ps1") $Parameters
            $server = @{}
            if (Test-Path $serverPath) {
                foreach ($line in Get-Content -Path $serverPath) {
                    $key, $value = $line -split "=", 2
                    $server[$key] = $value
                }
            }
            [pscustomobject]@{
                Code = $run.Code
                Output = $run.Output
                Calls = @(if (Test-Path $callsPath) { Get-Content -Path $callsPath })
                Server = $server
                Opened = @(if (Test-Path $openedPath) { Get-Content -Path $openedPath })
                Before = $runEnvironment
                Changed = @($serverVariableNames | Where-Object { [Environment]::GetEnvironmentVariable($_) -cne $runEnvironment[$_] })
            }
        }
    }

    # From either kind of checkout, the server gets a fresh copy of the live data in the main checkout's
    # live-copies/.work, on port 45123, and the copy is deleted afterward.
    function Test-RunsOnCopy {
        param([string]$Name, [switch]$Worktree)

        $data = New-DataFolder (Join-Path $workDir "$Name-live")
        $before = Get-FolderSnapshot $data
        $checkout = New-ServerCheckout $Name -Worktree:$Worktree
        $run = Invoke-RunServer $checkout.Path $data
        if ($run.Code -ne 0) { return "exit $($run.Code):`n$($run.Output)" }
        $copy = $run.Server.REELROULETTE_DATA_DIR
        $problems = @()
        if (-not $copy -or (Split-Path $copy) -cne $checkout.Copies -or (Split-Path $copy -Leaf) -notmatch '^live-copy-') {
            return "the server got data folder '$copy'"
        }
        if ($run.Calls -cnotcontains "npm run build") { $problems += "the WebUI wasn't built: $($run.Calls -join '; ')" }
        if ($run.Server.data -cne "bin,core-settings.json,library.db,thumbnails") { $problems += "the copy held $($run.Server.data)" }
        if ($run.Server.XDG_CONFIG_HOME -cne (Join-Path $copy "xdg-config")) { $problems += "XDG_CONFIG_HOME was '$($run.Server.XDG_CONFIG_HOME)'" }
        if ($run.Server.XDG_DATA_HOME -cne (Join-Path $copy "xdg-data")) { $problems += "XDG_DATA_HOME was '$($run.Server.XDG_DATA_HOME)'" }
        if ($run.Server.CoreServer__ListenUrl -cne "http://localhost:45123") { $problems += "the listen URL was '$($run.Server.CoreServer__ListenUrl)'" }
        if ($run.Server.ServerApp__EnableSelfRestart -cne "false") { $problems += "self-restart was '$($run.Server.ServerApp__EnableSelfRestart)'" }
        $left = @(Get-ChildItem -Path $checkout.Copies -Force)
        if ($left) { $problems += "the folder of copies still holds: $($left.Name -join ', ')" }
        if ((Get-FolderSnapshot $data) -cne $before) { $problems += "the live data changed" }
        if ($run.Changed) { $problems += "left changed in the session: $($run.Changed -join ', ')" }
        if ($problems) { return $problems -join "`n" }
    }

    Test-Case "from the main checkout, runs the server on a fresh copy of the live data in its live-copies/.work on port 45123, and deletes it afterward" {
        Test-RunsOnCopy "server-main"
    }

    Test-Case "from a worktree, runs the server on a fresh copy of the live data in the main checkout on port 45123, and deletes it afterward" {
        Test-RunsOnCopy "server-worktree" -Worktree
    }

    Test-Case "deletes the copy and puts the session's variables back when the server fails" {
        $data = New-DataFolder (Join-Path $workDir "server-failed-live")
        $checkout = New-ServerCheckout "server-failed" -Worktree
        $run = Invoke-RunServer $checkout.Path $data -ServerExitCode 3
        if ($run.Code -eq 0) { return "expected a failure, got exit 0" }
        if (-not $run.Server.REELROULETTE_DATA_DIR) { return "the server never started:`n$($run.Output)" }
        if ((Split-Path $run.Server.REELROULETTE_DATA_DIR) -cne $checkout.Copies) { return "the server got data folder '$($run.Server.REELROULETTE_DATA_DIR)'" }
        $left = @(Get-ChildItem -Path $checkout.Copies -Force)
        if ($left) { return "the folder of copies still holds: $($left.Name -join ', ')" }
        if ($run.Changed) { return "left changed in the session: $($run.Changed -join ', ')" }
    }

    # The server's own XDG folders would hide the desktop's default browser, so what it opens gets the session's
    # variables: set, set to a value the shell would split or expand, and not set.
    Test-Case "opens links with the session's own variables while the server keeps the copy's" {
        $data = New-DataFolder (Join-Path $workDir "server-opens-live")
        $checkout = New-ServerCheckout "server-opens" -Worktree
        $run = Invoke-RunServer $checkout.Path $data -Variables @{
            XDG_CONFIG_HOME = Join-Path $workDir "it's a `"config`" `$HOME folder"
            XDG_DATA_HOME = $null
        }
        if ($run.Code -ne 0) { return "exit $($run.Code):`n$($run.Output)" }
        if (-not $run.Opened) { return "xdg-open was never reached:`n$($run.Output)" }
        $problems = @()
        foreach ($name in $serverVariableNames) {
            $line = @($run.Opened | Where-Object { $_.StartsWith("$name=", [StringComparison]::Ordinal) })
            $expected = @(if ($null -ne $run.Before[$name]) { "$name=$($run.Before[$name])" })
            if (($line -join "`n") -cne ($expected -join "`n")) { $problems += "xdg-open got '$line' instead of '$expected'" }
        }
        $arguments = @($run.Opened | Where-Object { $_ -clike "argument=*" }) -join "`n"
        if ($arguments -cne "argument=http://localhost:45123/?a=1&b=`$HOME`nargument=a folder's `"name`"") { $problems += "xdg-open got the arguments:`n$arguments" }
        $copy = $run.Server.REELROULETTE_DATA_DIR
        if ($run.Server.XDG_CONFIG_HOME -cne (Join-Path $copy "xdg-config")) { $problems += "the server's XDG_CONFIG_HOME was '$($run.Server.XDG_CONFIG_HOME)'" }
        if ($run.Server.XDG_DATA_HOME -cne (Join-Path $copy "xdg-data")) { $problems += "the server's XDG_DATA_HOME was '$($run.Server.XDG_DATA_HOME)'" }
        if ($run.Changed) { $problems += "left changed in the session: $($run.Changed -join ', ')" }
        if ($problems) { return $problems -join "`n" }
    }

    # The printed path is all that stands between run-server.ps1 and a recursive delete, so a copier that prints a folder
    # other than a new copy must stop the run before the server starts, and leave that folder as it was. The stand-in
    # copier records its call, so a run that stopped before copying doesn't pass.
    function Test-PrintedFolderRefused {
        param([string]$Name, [scriptblock]$GetPrinted)

        $data = New-DataFolder (Join-Path $workDir "$Name-live")
        $checkout = New-ServerCheckout $Name -Worktree
        $printed = & $GetPrinted $data $checkout
        New-Item -ItemType Directory -Path $printed -Force | Out-Null
        Set-Content -Path (Join-Path $printed "keep.txt") -Value "kept"
        Set-Content -Path (Join-Path $checkout.Path "tools" "scripts" "copy-live-data.sh") -Value "#!/usr/bin/env bash`necho copy-live-data.sh >> `"`$STUB_CALLS`"`nprintf '%s\n' '$printed'"
        $before = Get-FolderSnapshot $printed
        $run = Invoke-RunServer $checkout.Path $data
        $problems = @()
        if ($run.Calls -cnotcontains "copy-live-data.sh") { return "the copier never ran:`n$($run.Output)" }
        if ($run.Code -eq 0) { $problems += "expected a failure, got exit 0" }
        if ($run.Calls -cmatch '^dotnet ') { $problems += "the server started with data folder '$($run.Server.REELROULETTE_DATA_DIR)'" }
        if (-not (Test-Path $printed) -or (Get-FolderSnapshot $printed) -cne $before) { $problems += "the printed folder $printed changed" }
        if ($run.Changed) { $problems += "left changed in the session: $($run.Changed -join ', ')" }
        if ($problems) { return $problems -join "`n" }
    }

    Test-Case "stops before the server starts when the copier prints the live data folder, and leaves it as it was" {
        Test-PrintedFolderRefused "server-printed-live" { param($data, $checkout) $data }
    }

    Test-Case "stops before the server starts when the copier prints the scratch folder, and leaves it as it was" {
        Test-PrintedFolderRefused "server-printed-scratch" { param($data, $checkout) $checkout.Scratch }
    }

    Test-Case "stops before the server starts when the copier prints the folder of copies, and leaves it as it was" {
        Test-PrintedFolderRefused "server-printed-copies" { param($data, $checkout) $checkout.Copies }
    }

    Test-Case "stops before the server starts when the copier prints a live-copy folder outside live-copies/.work, and leaves it as it was" {
        Test-PrintedFolderRefused "server-printed-outside" { param($data, $checkout) Join-Path $checkout.Scratch "live-copy-2026-01-01-000000" }
    }

    Test-Case "stops before the server starts when the copier prints another folder in live-copies/.work, and leaves it as it was" {
        Test-PrintedFolderRefused "server-printed-other" { param($data, $checkout) Join-Path $checkout.Copies "notes" }
    }

    Write-Host ""
    Write-Host "set-release-version.ps1"

    # Makes a repo under the work folder holding a copy of set-release-version.ps1 and each file it updates, at version
    # 0.0.1, and returns the repo's path.
    function New-ReleaseRepo {
        param([string]$Name)

        $repo = Join-Path $workDir $Name
        $files = [ordered]@{
            ".version" = "v0.0.1"
            "shared/api/openapi.yaml" = "openapi: 3.0.3`ninfo:`n  title: ReelRoulette API`n  version: 0.0.1`npaths: {}`n"
            "src/core/ReelRoulette.Server/Services/ServerStateService.cs" = "var state = new ServerState(assetsVersion: `"0.0.1`");`n"
            "src/core/ReelRoulette.Core.Tests/ServerContractTests.cs" = "var response = Build(assetsVersion: `"0.0.1`");`nAssert.Equal(`"0.0.1`", response.AssetsVersion);`n"
            "src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj" = "<Project><PropertyGroup><Version>0.0.1</Version></PropertyGroup></Project>`n"
            "docs/dev-setup.md" = "# Dev setup`n`n- ``pwsh ./tools/scripts/set-release-version.ps1 -Version v0.0.1```n"
        }
        foreach ($name in $files.Keys) {
            $path = Join-Path $repo $name
            New-Item -ItemType Directory -Path (Split-Path $path) -Force | Out-Null
            Set-Content -Path $path -Value $files[$name] -NoNewline
        }
        $scriptCopy = Join-Path $repo "tools" "scripts" "set-release-version.ps1"
        New-Item -ItemType Directory -Path (Split-Path $scriptCopy) | Out-Null
        Copy-Item -Path $releaser -Destination $scriptCopy
        return $repo
    }

    # Runs a release repo's copy of set-release-version.ps1 with $Version, without regenerating contracts or verifying.
    function Invoke-ReleaseVersion {
        param([string]$Repo, [string]$Version, [switch]$NoDocUpdates)

        $parameters = @{ Version = $Version; NoRegenerateContracts = $true; NoRunVerify = $true }
        if ($NoDocUpdates.IsPresent) { $parameters.NoDocUpdates = $true }
        return Invoke-Tool (Join-Path $Repo "tools" "scripts" "set-release-version.ps1") $parameters
    }

    Test-Case "sets every version and dev-setup's example" {
        $repo = New-ReleaseRepo "release-version"
        $result = Invoke-ReleaseVersion $repo "v1.2.3"
        if ($result.Code -ne 0) { return "exit $($result.Code): $($result.Output)" }
        $problems = @()
        $expected = [ordered]@{
            "shared/api/openapi.yaml" = "  version: 1.2.3"
            "src/core/ReelRoulette.Server/Services/ServerStateService.cs" = "assetsVersion: `"1.2.3`""
            "src/core/ReelRoulette.Core.Tests/ServerContractTests.cs" = "Assert.Equal(`"1.2.3`", response.AssetsVersion);"
            "src/core/ReelRoulette.ServerApp/ReelRoulette.ServerApp.csproj" = "<Version>1.2.3</Version>"
            "docs/dev-setup.md" = "set-release-version.ps1 -Version v1.2.3``"
        }
        foreach ($name in $expected.Keys) {
            $text = Get-Content -Path (Join-Path $repo $name) -Raw
            if (-not $text.Contains($expected[$name])) { $problems += "$name does not contain '$($expected[$name])':`n$text" }
        }
        $contractTests = Get-Content -Path (Join-Path $repo "src/core/ReelRoulette.Core.Tests/ServerContractTests.cs") -Raw
        if (-not $contractTests.Contains("assetsVersion: `"1.2.3`"")) { $problems += "the contract tests' assetsVersion was not updated:`n$contractTests" }
        if ((Get-Content -Path (Join-Path $repo ".version") -Raw) -cne "v1.2.3") { $problems += ".version is not exactly 'v1.2.3'" }
        if ($problems) { return $problems -join "`n" }
    }

    Test-Case "with -NoDocUpdates, sets the versions and leaves dev-setup's example as it was" {
        $repo = New-ReleaseRepo "release-version-no-docs"
        $devSetup = Join-Path $repo "docs" "dev-setup.md"
        $before = Get-Content -Path $devSetup -Raw
        $result = Invoke-ReleaseVersion $repo "v2.0.0" -NoDocUpdates
        if ($result.Code -ne 0) { return "exit $($result.Code): $($result.Output)" }
        $problems = @()
        $after = Get-Content -Path $devSetup -Raw
        if ($after -cne $before) { $problems += "docs/dev-setup.md changed:`n$after" }
        if ((Get-Content -Path (Join-Path $repo ".version") -Raw) -cne "v2.0.0") { $problems += ".version is not exactly 'v2.0.0'" }
        $openApi = Get-Content -Path (Join-Path $repo "shared" "api" "openapi.yaml") -Raw
        if (-not $openApi.Contains("  version: 2.0.0")) { $problems += "the OpenAPI version was not updated:`n$openApi" }
        if ($problems) { return $problems -join "`n" }
    }

    Write-Host ""
    Write-Host "docs/dev-setup.md"

    $repoRoot = (Resolve-Path (Join-Path $scriptsDir ".." "..")).Path
    $devSetupText = Get-Content -Path (Join-Path $repoRoot "docs" "dev-setup.md") -Raw

    Test-Case "has exactly one example that set-release-version.ps1 rewrites" {
        # set-release-version.ps1's pattern for its example. Without a match, the script stops with an error after it has
        # already changed the version files, and it rewrites only the first of several.
        $count = [regex]::Matches($devSetupText, 'set-release-version\.ps1 -Version [^\s`]+').Count
        if ($count -ne 1) { return "found $count examples that set-release-version.ps1's pattern matches" }
    }

    # The text of dev-setup's Scripts and commands section, from its heading to the next level-2 heading.
    $sectionMatch = [regex]::Match($devSetupText, '(?ms)^## Scripts and commands[ \t]*\r?$(.*?)(?=^## |\z)')
    $scriptsSection = if ($sectionMatch.Success) { $sectionMatch.Groups[1].Value } else { $null }
    $noSection = "docs/dev-setup.md has no '## Scripts and commands' section"

    Test-Case "every script in tools/scripts and tools/scripts/tests is listed, and every script listed exists" {
        if ($null -eq $scriptsSection) { return $noSection }
        # webui-packages.ps1 is only dot-sourced by other scripts and never run on its own.
        $excluded = @("tools/scripts/webui-packages.ps1")
        $scripts = @(Get-ChildItem -Path $scriptsDir -File | Where-Object { $_.Extension -in ".ps1", ".sh" }) +
            @(Get-ChildItem -Path (Join-Path $scriptsDir "tests") -File -Filter "*.ps1")
        $paths = @($scripts | ForEach-Object { [System.IO.Path]::GetRelativePath($repoRoot, $_.FullName).Replace('\', '/') } |
            Where-Object { $_ -cnotin $excluded } | Sort-Object)
        $listed = @([regex]::Matches($scriptsSection, 'tools/scripts/[\w./-]+\.(ps1|sh)') | ForEach-Object Value | Sort-Object -Unique)
        $problems = @()
        $missing = @($paths | Where-Object { $_ -cnotin $listed })
        if ($missing) { $problems += "not listed: $($missing -join ', ')" }
        $stale = @($listed | Where-Object { -not (Test-Path -Path (Join-Path $repoRoot $_) -PathType Leaf) })
        if ($stale) { $problems += "listed but not found: $($stale -join ', ')" }
        if ($problems) { return $problems -join "`n" }
    }

    Test-Case "every WebUI npm script but prebuild has its own npm run <name> item, and every item's script exists" {
        if ($null -eq $scriptsSection) { return $noSection }
        $packageJson = Get-Content -Path (Join-Path $repoRoot "src" "clients" "web" "ReelRoulette.WebUI" "package.json") -Raw | ConvertFrom-Json
        # npm runs prebuild itself before build, so no one runs it by name.
        $names = @($packageJson.scripts.PSObject.Properties.Name | Where-Object { $_ -cne "prebuild" })
        # Only a list item that starts with the command lists a script, so a mention in another item's text doesn't.
        $listed = @([regex]::Matches($scriptsSection, '(?m)^[ \t]*- `npm run ([\w:-]+)`') | ForEach-Object { $_.Groups[1].Value } | Sort-Object -Unique)
        $problems = @()
        $missing = @($names | Where-Object { $_ -cnotin $listed })
        if ($missing) { $problems += "not listed: $($missing -join ', ')" }
        $stale = @($listed | Where-Object { $_ -cnotin $names })
        if ($stale) { $problems += "listed but not in package.json: $($stale -join ', ')" }
        if ($problems) { return $problems -join "`n" }
    }
}
finally {
    Remove-Item -Path $workDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ""
Write-Host "$($script:passed) passed, $($script:failed) failed"
if ($script:failed -gt 0) {
    exit 1
}
exit 0
