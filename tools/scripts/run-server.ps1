#!/usr/bin/env pwsh
# Builds the WebUI and runs the server from the repo, on your real settings, serving a copy of that build, so a later
# build changes nothing the running server serves until this script runs again. First installs the WebUI's packages
# with npm ci when node_modules is missing or package-lock.json changed since the last install.
# -OnCopy runs the server on a fresh copy of the live data instead, made by copy-live-data.sh in the main checkout's
# scratch folder, and deletes the copy when the server stops. It runs on Linux only. A git worktree runs only with
# -OnCopy, so a branch's server never opens the real data.
[CmdletBinding()]
param(
    [int]$Port = 45123,
    [switch]$OnCopy,
    [switch]$DisableLocalhostTrust,
    [string]$Framework = "",
    [string]$PairingToken = "reelroulette-dev-token"
)

$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "webui-packages.ps1")

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot ".." "..")).Path

if ($OnCopy.IsPresent -and -not $IsLinux) {
    Write-Error "-OnCopy runs on Linux only, like copy-live-data.sh."
}

# A worktree's git dir is its own folder under the main checkout's .git, which is the common dir.
if (-not $OnCopy.IsPresent -and (Get-Command git -ErrorAction SilentlyContinue)) {
    $gitDirs = @(git -C $repoRoot rev-parse --path-format=absolute --git-dir --git-common-dir 2>$null)
    if ($LASTEXITCODE -eq 0 -and $gitDirs.Count -eq 2 -and $gitDirs[0] -cne $gitDirs[1]) {
        Write-Error "This checkout is a git worktree, and a worktree's server must never open your real data. Run it with -OnCopy to use a fresh copy of the data."
    }
}

if (-not (Get-Command dotnet -ErrorAction SilentlyContinue)) {
    Write-Error "dotnet SDK not found in PATH."
}

if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Error "npm not found in PATH."
}

$listenUrl = "http://localhost:$Port"
$healthUrl = "http://localhost:$Port/health"
$webUiProjectDir = Join-Path $repoRoot "src" "clients" "web" "ReelRoulette.WebUI"
$webUiDist = Join-Path $webUiProjectDir "dist"
$webUiCopy = Join-Path $repoRoot "artifacts" "run-server" "webui"
$serverAppProject = Join-Path $repoRoot "src" "core" "ReelRoulette.ServerApp" "ReelRoulette.ServerApp.csproj"

$installReason = Get-WebUiPackageInstallReason -WebUiPath $webUiProjectDir

Push-Location $webUiProjectDir
try {
    Install-WebUiPackages -WebUiPath $webUiProjectDir

    Write-Host "Building WebUI..."
    npm run build
    if ($LASTEXITCODE -ne 0) {
        Write-Error "npm run build failed with code $LASTEXITCODE."
    }
}
finally {
    Pop-Location
}

if (-not (Test-Path $webUiDist)) {
    Write-Error "WebUI build output was not found at $webUiDist."
}

# Copy-Item into an existing folder would nest the build inside it, so the old copy goes first.
if (Test-Path -LiteralPath $webUiCopy) {
    Remove-Item -LiteralPath $webUiCopy -Recurse -Force
}
New-Item -ItemType Directory -Path (Split-Path $webUiCopy) -Force | Out-Null
Copy-Item -LiteralPath $webUiDist -Destination $webUiCopy -Recurse

$framework = if ([string]::IsNullOrWhiteSpace($Framework)) {
    if ($IsWindows) { "net10.0-windows" } else { "net10.0" }
}
else {
    $Framework
}

$serverVariables = [ordered]@{
    CoreServer__ListenUrl = $listenUrl
    # Remote access follows the saved Allow remote connections setting; this overrides a value set in the session.
    CoreServer__BindOnLan = "false"
    CoreServer__TrustLocalhost = if ($DisableLocalhostTrust.IsPresent) { "false" } else { "true" }
    CoreServer__PairingToken = $PairingToken
    ServerApp__WebUiStaticRootPath = $webUiCopy
}
$savedVariables = @{}
$copy = $null
try {
    if ($OnCopy.IsPresent) {
        # copy-live-data.sh copies into the main checkout's scratch folder, also from a worktree. The main checkout holds
        # the git dir every worktree shares, the common dir.
        $commonGitDir = git -C $repoRoot rev-parse --path-format=absolute --git-common-dir
        $mainScratch = Join-Path (Split-Path $commonGitDir) "artifacts" "scratch"
        $copierOutput = @(& bash (Join-Path $PSScriptRoot "copy-live-data.sh") --thumbnails)
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Copying the live data failed."
        }
        # Checked before anything uses it, since the copy is deleted recursively when the server stops.
        $printed = "$($copierOutput | Select-Object -Last 1)"
        if (-not $printed -or (Split-Path $printed) -cne $mainScratch -or
            (Split-Path $printed -Leaf) -notlike "live-copy-*" -or
            -not (Test-Path -LiteralPath $printed -PathType Container)) {
            Write-Error "copy-live-data.sh printed '$printed' instead of the folder of a new copy."
        }
        $copy = $printed
        # copy-live-data.sh reads these to find the live data, so they change only after the copy is made.
        $serverVariables.REELROULETTE_DATA_DIR = $copy
        # Desktop integration, such as autostart and menu entries, goes under these instead of your real folders.
        $serverVariables.XDG_CONFIG_HOME = Join-Path $copy "xdg-config"
        $serverVariables.XDG_DATA_HOME = Join-Path $copy "xdg-data"
        # A restart starts a detached replacement and stops this server, so this script would delete the copy under the
        # replacement. With self-restart off, a restart only stops the server.
        $serverVariables.ServerApp__EnableSelfRestart = "false"
    }

    # The variables go back to their earlier values when the server stops, so a session that ran this script keeps
    # none of them, such as a data folder that no longer exists.
    foreach ($name in $serverVariables.Keys) {
        $savedVariables[$name] = [Environment]::GetEnvironmentVariable($name)
        Set-Item -LiteralPath "Env:$name" -Value $serverVariables[$name]
    }

    Write-Host "Starting ReelRoulette.ServerApp..."
    Write-Host "  Listen URL: $listenUrl"
    Write-Host "  Health URL: $healthUrl"
    Write-Host "  Data: $(if ($copy) { "a fresh copy of the live data at $copy, deleted when the server stops" } else { "your live data" })"
    Write-Host "  WebUI static root: $webUiCopy"
    Write-Host "  WebUI packages: $(if ($installReason) { "installed, $installReason" } else { "up to date, install skipped" })"
    # Only on the default port does the server take the saved port and Allow remote connections; on another it keeps
    # this script's localhost address.
    Write-Host "  Remote connections: $(if ($Port -eq 45123) { "the saved Allow remote connections setting" } else { "off, localhost only, since -Port isn't 45123" })"
    Write-Host "  Trust localhost: $(-not $DisableLocalhostTrust.IsPresent)"
    if ($copy) {
        Write-Host "  Restart: stops the server, since it would otherwise outlive the copy"
        Write-Warning "The media files are the real ones, so moving or deleting files while testing moves or deletes them."
    }
    Write-Host "Verification hint: GET $healthUrl"

    # On Ctrl+C the server gets the signal too, and the finally block runs once it has stopped.
    dotnet run --framework $framework --project $serverAppProject
    if ($LASTEXITCODE -ne 0) {
        Write-Error "ServerApp exited with code $LASTEXITCODE."
    }
}
finally {
    # Set-Item removes a variable for $null, where [Environment]::SetEnvironmentVariable would get an empty value.
    foreach ($name in $savedVariables.Keys) {
        Set-Item -LiteralPath "Env:$name" -Value $savedVariables[$name]
    }
    if ($copy) {
        Write-Host "Deleting the copy at $copy..."
        Remove-Item -LiteralPath $copy -Recurse -Force
    }
}
