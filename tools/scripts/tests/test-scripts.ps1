#!/usr/bin/env pwsh
# Runs check-milestones.ps1, cut-changelog.ps1, and reset-checklist.ps1 against the fixtures in tests/fixtures, checks
# webui-packages.ps1's install decision on WebUI folders it creates, runs copy-live-data.sh on data folders it creates, and
# runs set-release-version.ps1 in small repos it creates. Each of these cases works on a copy in a temporary folder that
# is removed afterward. Last, reading the repo's own files, it checks that docs/dev-setup.md has the one example
# set-release-version.ps1 rewrites, and that its Scripts and commands section lists every script in tools/scripts and
# every WebUI npm script.
$ErrorActionPreference = "Stop"

$scriptsDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$fixturesDir = Join-Path $PSScriptRoot "fixtures"
$checker = Join-Path $scriptsDir "check-milestones.ps1"
$cutter = Join-Path $scriptsDir "cut-changelog.ps1"
$resetter = Join-Path $scriptsDir "reset-checklist.ps1"
$copier = Join-Path $scriptsDir "copy-live-data.sh"
$releaser = Join-Path $scriptsDir "set-release-version.ps1"
. (Join-Path $scriptsDir "webui-packages.ps1")
$validMilestones = Join-Path $fixturesDir "milestones" "valid.md"
$movedMilestones = Join-Path $fixturesDir "milestones" "moved.md"
$validCompleted = Join-Path $fixturesDir "milestones" "valid-completed.md"
$movedCompleted = Join-Path $fixturesDir "milestones" "moved-completed.md"
$changelogInput = Join-Path $fixturesDir "changelog" "input.md"
$changelogExpected = Join-Path $fixturesDir "changelog" "expected.md"
$checklistInput = Join-Path $fixturesDir "checklist" "input.md"

$workDir = Join-Path ([System.IO.Path]::GetTempPath()) "reelroulette-script-tests-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Path $workDir | Out-Null

$script:passed = 0
$script:failed = 0

# Copies a fixture into the work folder, applying exact text replacements (each must match once).
function New-FixtureCopy {
    param(
        [string]$Source,
        [string]$Name,
        [object[]]$Replacements = @(),
        [switch]$Crlf
    )

    $text = (Get-Content -Path $Source -Raw) -replace "\r\n", "`n"
    foreach ($pair in $Replacements) {
        $count = ([regex]::Matches($text, [regex]::Escape($pair[0]))).Count
        if ($count -ne 1) {
            throw "Fixture setup for '$Name': expected '$($pair[0])' once in $Source, found $count."
        }
        $text = $text.Replace($pair[0], $pair[1])
    }
    if ($Crlf.IsPresent) {
        $text = $text -replace "`n", "`r`n"
    }
    $path = Join-Path $workDir $Name
    Set-Content -Path $path -Value $text -NoNewline
    return $path
}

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

function Assert-Check {
    param($Result, [int]$Code, [string[]]$Contains = @(), [int]$Problems = -1)

    if ($Result.Code -ne $Code) {
        return "expected exit $Code, got $($Result.Code). Output:`n$($Result.Output.Trim())"
    }
    foreach ($text in $Contains) {
        if (-not $Result.Output.Contains($text)) {
            return "output does not contain '$text'. Output:`n$($Result.Output.Trim())"
        }
    }
    if ($Problems -ge 0 -and -not $Result.Output.Contains("FAIL: $Problems problem(s)")) {
        return "expected exactly $Problems problem(s). Output:`n$($Result.Output.Trim())"
    }
    return $null
}

# Replacements that turn the valid milestones fixtures into each failing case.
$newCompletedEntry = "### M1d - Late Fix`n`n- **Status**: ✅ Complete`n- **Scope**:`n  - Planned and completed after the base.`n`n"

# Checker parameters for a MILESTONES.md path, with the valid completed history unless another is given.
function Get-CheckArgs {
    param([string]$Path, [string]$Completed = $validCompleted, [switch]$WithBase, [switch]$Release)

    $parameters = @{ Path = $Path; CompletedPath = $Completed }
    if ($WithBase.IsPresent) {
        $parameters.BasePath = $validMilestones
        $parameters.BaseCompletedPath = $validCompleted
    }
    if ($Release.IsPresent) {
        $parameters.Release = $true
    }
    return $parameters
}

try {
    Write-Host "check-milestones.ps1"

    Test-Case "valid files pass, including MP3 and P2P in prose, IDs in completed history, entries with and without slices, and the template's sections" {
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones)) 0 @("OK: valid.md and valid-completed.md passed")
    }

    Test-Case "an unknown switch is refused" {
        $parameters = Get-CheckArgs $validMilestones
        $parameters.Bogus = $true
        Assert-Check (Invoke-Tool $checker $parameters) 1 @("A parameter cannot be found that matches parameter name 'Bogus'.")
    }

    Test-Case "a bare milestone ID in prose fails on its line, and MP3 and P2P beside it are not flagged" {
        $path = New-FixtureCopy $validMilestones "bare-id.md" @(, @("Plays MP3 files and talks P2P", "Plays MP3 files like M1c and talks P2P"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("bare-id.md:78: milestone ID 'M1c' outside") 1
    }

    Test-Case "an outline ID with no section fails" {
        $path = New-FixtureCopy $validMilestones "outline-orphan.md" @(, @("Ship sharing. P2a, P2b.", "Ship sharing. P2a, P2b, P9."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("'P9' is in the Planned Releases outline but has no milestone section") 1
    }

    Test-Case "an outline ID whose section is only in the completed history needs that history" {
        Assert-Check (Invoke-Tool $checker @{ Path = $validMilestones }) 1 @("'M1a' is in the Planned Releases outline but has no milestone section", "no milestone title matches 'lay the groundwork'")
    }

    Test-Case "a planned section missing from the outline fails" {
        $path = New-FixtureCopy $validMilestones "outline-missing.md" @(, @("**Unscheduled backlog**: P3.", "**Unscheduled backlog**: none."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("'P3 - Someday Feature' is missing from the Planned Releases outline") 1
    }

    Test-Case "an ID listed twice in the outline fails" {
        $path = New-FixtureCopy $validMilestones "outline-twice.md" @(, @("Ship sharing. P2a, P2b.", "Ship sharing. P2a, P2b, M1c."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("'M1c' is listed in the Planned Releases outline more than once") 1
    }

    Test-Case "two sections with the same ID fail" {
        $path = New-FixtureCopy $validMilestones "duplicate-id.md" @(
            @("### P3 - Someday Feature", "### P2b - Someday Feature"),
            @("**Unscheduled backlog**: P3.", "**Unscheduled backlog**: none."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("milestone ID 'P2b' heads more than one section") 1
    }

    Test-Case "an ID heading both an active and a completed entry fails" {
        $path = New-FixtureCopy $validMilestones "duplicate-completed.md" @(
            @("### M1b - Widget Build", "### M1a - Widget Build"),
            @("Ship the widget. M1a, M1b, M1c.", "Ship the widget. M1a, M1c."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("valid-completed.md:7: milestone ID 'M1a' heads more than one section (first at duplicate-completed.md:70)") 1
    }

    Test-Case "a Depends on reference that matches no title fails" {
        $path = New-FixtureCopy $validMilestones "depends-unknown.md" @(, @("- **Depends on**: Lay the Groundwork.", "- **Depends on**: Lay the Foundations."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("depends-unknown.md:74: Depends on: no milestone title matches 'lay the foundations'") 1
    }

    Test-Case "a Depends on title followed by text that is not a list or an explanation fails" {
        $path = New-FixtureCopy $validMilestones "depends-trailing.md" @(, @("- **Depends on**: Widget Sharing, Export, and Import, so sharing exists first.", "- **Depends on**: Widget Sharing, Export, and Import because sharing exists first."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("depends-trailing.md:193: Depends on: unexpected text after a milestone title: ' because sharing exists first'") 1
    }

    Test-Case "the second of two Depends on references is checked too" {
        $path = New-FixtureCopy $validMilestones "depends-second.md" @(, @("- **Depends on**: Polish the Widget, and Plan.json Format Cleanup.", "- **Depends on**: Polish the Widget, and Plan Cleanup."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("depends-second.md:179: Depends on: no milestone title matches 'plan cleanup'") 1
    }

    # A Depends on line with a title and its ", whose" explanation, then a second title after ", and"
    # with its own explanation, then a condition on starting after ", and" that starts with a lowercase
    # word. Its two milestones are added to a copy of the completed history so their titles resolve.
    $conditionDependsOn = "- **Depends on**: Widget Folder Management, whose folder field gets Browse, and Widget Library Transfer, whose export gets Save as, and it starts only once the widget has been in daily use."
    $conditionCompleted = @(, @("  - The first prototype.`n", "  - The first prototype.`n`n### M0y - Widget Folder Management`n`n- **Status**: ✅ Complete`n- **Scope**:`n  - Folders.`n`n### M0x - Widget Library Transfer`n`n- **Status**: ✅ Complete`n- **Scope**:`n  - Transfer.`n"))

    Test-Case "a Depends on line with a condition on starting after its last explanation passes" {
        $completed = New-FixtureCopy $validCompleted "depends-condition-completed.md" $conditionCompleted
        $path = New-FixtureCopy $validMilestones "depends-condition.md" @(, @("- **Depends on**: Widget Sharing, Export, and Import, so sharing exists first.", $conditionDependsOn))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path -Completed $completed)) 0 @("OK: depends-condition.md and depends-condition-completed.md passed")
    }

    Test-Case "a misspelled title after a ', whose …' clause fails" {
        $completed = New-FixtureCopy $validCompleted "depends-after-whose-completed.md" $conditionCompleted
        $path = New-FixtureCopy $validMilestones "depends-after-whose.md" @(, @("- **Depends on**: Widget Sharing, Export, and Import, so sharing exists first.", $conditionDependsOn.Replace("Library Transfer,", "Library Transfr,")))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path -Completed $completed)) 1 @("depends-after-whose.md:193: Depends on: no milestone title matches 'widget library transfr, whose export gets save as, and it starts only once the widget has been in daily use'") 1
    }

    Test-Case "a Not included bullet naming no milestone after 'which is' fails" {
        $path = New-FixtureCopy $validMilestones "not-included-unknown.md" @(, @("- Changes to the groundwork, which is Lay the Groundwork,", "- Changes to the groundwork, which is Lay the Foundations,"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("not-included-unknown.md:173: Not included: no milestone title matches 'lay the foundations") 1
    }

    Test-Case "a Not included title followed by text that is not an explanation fails" {
        $path = New-FixtureCopy $validMilestones "not-included-trailing.md" @(, @("- Sharing changes, which is Widget Sharing, Export, and Import. Sharing", "- Sharing changes, which is Widget Sharing, Export, and Import twice. Sharing"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("not-included-trailing.md:205: Not included: unexpected text after a milestone title: ' twice. sharing ships first'") 1
    }

    # Entry Format cases, mostly on the entries M1e (with slices) and P4 (without).
    $formatCases = @(
        @{ Name = "an entry without a Goal bullet fails"
            Replacements = @(, @("- **Goal**: The widget offers light and dark themes, picked in its settings.`n", ""))
            Message = "format-1.md:98: 'M1e - Widget Themes': has no Goal bullet" },
        @{ Name = "header bullets out of order fail"
            Replacements = @(, @("- **Depends on**: Widget Build, whose parts the themes restyle.`n- **Design**: ``docs/mockups/widget/``, including its theme picker page.", "- **Design**: ``docs/mockups/widget/``, including its theme picker page.`n- **Depends on**: Widget Build, whose parts the themes restyle."))
            Message = "format-2.md:103: 'M1e - Widget Themes': the Depends on bullet is out of order; header bullets go Status, Goal, Depends on, Design" },
        @{ Name = "an unknown Status value fails"
            Replacements = @(, @("- **Status**: 🚧 In Progress`n- **Goal**: The widget", "- **Status**: 🚧 Underway`n- **Goal**: The widget"))
            Message = "format-3.md:100: 'M1e - Widget Themes': unknown Status '🚧 Underway'; use ⏳ Planned, 🚧 In Progress, or ✅ Complete" },
        @{ Name = "text between the header bullets and the first section fails"
            Replacements = @(, @("including its theme picker page.`n", "including its theme picker page.`n`nThemes ship one at a time.`n"))
            Message = "format-4.md:105: 'M1e - Widget Themes': only the Status, Goal, Depends on, and Design bullets go before the first section" },
        @{ Name = "an unknown section name fails"
            Replacements = @(, @("#### Decisions`n`n- Themes change", "#### Choices`n`n- Themes change"))
            Message = "format-5.md:105: 'M1e - Widget Themes': unknown section 'Choices'" },
        @{ Name = "sections out of order fail"
            Replacements = @(, @("#### Release checks`n`n- Agent: The release notes name both themes.`n- Manual: The dark theme is readable on a real phone.`n`n#### Not included`n`n- Searching by theme, which is Widget Search.`n- Themes that change fonts.`n", "#### Not included`n`n- Searching by theme, which is Widget Search.`n- Themes that change fonts.`n`n#### Release checks`n`n- Agent: The release notes name both themes.`n- Manual: The dark theme is readable on a real phone.`n"))
            Message = "format-6.md:151: 'M1e - Widget Themes': the 'Release checks' section is out of order" },
        @{ Name = "an empty section fails"
            Replacements = @(, @("- Themes change colors only, so every theme keeps the same layout.`n  - Fonts stay the same in every theme too.`n- The server stores the picked theme, so every device shows the same one.`n", ""))
            Message = "format-7.md:105: 'M1e - Widget Themes': the 'Decisions' section is empty" },
        @{ Name = "a Slices table row with no slice section fails"
            Replacements = @(, @("| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n", "| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n| Sharing | ⏳ Planned | Themes shared between widgets. |`n"))
            Message = "format-8.md:117: 'M1e - Widget Themes': slice 'Sharing' in the Slices table has no 'Sharing slice' section" },
        @{ Name = "a slice section with no Slices table row fails"
            Replacements = @(, @("#### Release checks`n`n- Agent: The release", "#### Sharing slice`n`n**Scope**`n`n- Themes shared between widgets.`n`n**Acceptance**`n`n- A shared theme applies on the other widget.`n`n#### Release checks`n`n- Agent: The release"))
            Message = "format-9.md:146: 'M1e - Widget Themes': the 'Sharing slice' section has no row in the Slices table" },
        @{ Name = "slice sections in a different order from the Slices table fail"
            Replacements = @(, @("| Palette | ✅ Complete | The light and dark color sets and the code that applies them. |`n| Picker | ⏳ Planned | The theme picker in the widget's settings. |", "| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n| Palette | ✅ Complete | The light and dark color sets and the code that applies them. |"))
            Message = "format-10.md:118: 'M1e - Widget Themes': the 'Palette slice' section is out of the Slices table's order, which lists 'Picker' here" },
        @{ Name = "an unknown status in the Slices table fails"
            Replacements = @(, @("| Picker | ⏳ Planned |", "| Picker | Planned |"))
            Message = "format-11.md:116: 'M1e - Widget Themes': slice 'Picker' has unknown status 'Planned' in the Slices table" },
        @{ Name = "a slice without an Acceptance part fails"
            Replacements = @(, @("**Acceptance**`n`n- Picking a theme changes the widget's colors at once, in picker tests.`n", ""))
            Message = "format-12.md:136: 'M1e - Widget Themes': slice 'Picker' has no Acceptance part" },
        @{ Name = "an unknown part in a slice fails"
            Replacements = @(, @("**Acceptance**`n`n- Picking a theme", "**Notes**`n`n- The picker is small.`n`n**Acceptance**`n`n- Picking a theme"))
            Message = "format-13.md:142: 'M1e - Widget Themes': slice 'Picker' has an unknown part 'Notes'" },
        @{ Name = "a complete slice without Evidence fails"
            Replacements = @(, @("**Evidence**`n`n- The palette tests ran and passed.`n`n", ""))
            Message = "format-14.md:118: 'M1e - Widget Themes': slice 'Palette' is ✅ Complete but has no Evidence part" },
        @{ Name = "a planned slice with Evidence fails"
            Replacements = @(, @("in picker tests.`n", "in picker tests.`n`n**Evidence**`n`n- The picker tests passed.`n"))
            Message = "format-15.md:146: 'M1e - Widget Themes': slice 'Picker' is ⏳ Planned but has an Evidence part" },
        @{ Name = "an entry Status that disagrees with its slices fails"
            Replacements = @(, @("- **Status**: 🚧 In Progress`n- **Goal**: The widget", "- **Status**: ⏳ Planned`n- **Goal**: The widget"))
            Message = "format-16.md:100: 'M1e - Widget Themes': Status is ⏳ Planned but its slices make it 🚧 In Progress" },
        @{ Name = "a top-level Scope section in an entry with slices fails"
            Replacements = @(, @("#### Release checks`n`n- Agent: The release", "#### Scope`n`n- Two themes.`n`n#### Release checks`n`n- Agent: The release"))
            Message = "format-17.md:146: 'M1e - Widget Themes': has slices, so its Scope belongs in the slice sections" },
        @{ Name = "an entry without slices and without an Acceptance section fails"
            Replacements = @(, @("#### Acceptance`n`n- Typing part of a name shows only the widgets whose names contain it, in search tests.`n`n", ""))
            Message = "format-18.md:207: 'P4 - Widget Search': has no Slices section, so it needs a top-level Acceptance section" },
        @{ Name = "a Release checks bullet without Agent or Manual fails"
            Replacements = @(, @("- Manual: The dark theme", "- The dark theme"))
            Message = "format-19.md:149: 'M1e - Widget Themes': a Release checks bullet does not start with 'Agent: ' or 'Manual: '" },
        @{ Name = "'at this edit' fails in every entry, in any case"
            Replacements = @(
                @("applied at startup.`n", "applied at startup, as read At This Edit.`n"),
                @("talks P2P to other widgets.", "talks P2P to other widgets, as read at this edit."))
            Message = @("format-20.md:78: 'M1b - Widget Build': 'at this edit' is not allowed; state facts and decisions as settled",
                "format-20.md:122: 'M1e - Widget Themes': 'at this edit' is not allowed; state facts and decisions as settled")
            Problems = 2 },
        @{ Name = "'(decided in' fails in an entry"
            Replacements = @(, @("filters it by name.`n", "filters it by name (decided in the planning report).`n"))
            Message = "format-21.md:214: 'P4 - Widget Search': '(decided in' is not allowed; state facts and decisions as settled" },
        @{ Name = "'(decided while' fails in an entry"
            Replacements = @(, @("- Themes that change fonts.`n", "- Themes that change fonts (decided while planning).`n"))
            Message = "format-22.md:154: 'M1e - Widget Themes': '(decided while' is not allowed; state facts and decisions as settled" },
        @{ Name = "a header bullet that appears twice fails"
            Replacements = @(, @("including its theme picker page.`n", "including its theme picker page.`n- **Goal**: Two themes.`n"))
            Message = "format-23.md:104: 'M1e - Widget Themes': the Goal bullet appears more than once" },
        @{ Name = "an empty header bullet fails"
            Replacements = @(, @("- **Design**: ``docs/mockups/widget/``, including its theme picker page.", "- **Design**:"))
            Message = "format-24.md:103: 'M1e - Widget Themes': the Design bullet is empty" },
        @{ Name = "a section that appears twice fails"
            Replacements = @(, @("#### Not included`n`n- Searching by theme", "#### Release checks`n`n- Agent: The changelog names both themes.`n`n#### Not included`n`n- Searching by theme"))
            Message = "format-25.md:151: 'M1e - Widget Themes': the 'Release checks' section appears more than once" },
        @{ Name = "a complete entry without slices and without an Evidence section fails"
            Replacements = @(, @("- **Status**: ⏳ Planned`n- **Goal**: Find a widget", "- **Status**: ✅ Complete`n- **Goal**: Find a widget"))
            Message = "format-26.md:207: 'P4 - Widget Search': is ✅ Complete but has no Evidence section" },
        @{ Name = "a planned entry without slices and with an Evidence section fails"
            Replacements = @(, @("in search tests.`n`n#### Not included", "in search tests.`n`n#### Evidence`n`n- The search tests passed.`n`n#### Not included"))
            Message = "format-27.md:224: 'P4 - Widget Search': is ⏳ Planned but has an Evidence section" },
        @{ Name = "slice sections without a Slices section fail"
            Replacements = @(, @("#### Slices`n`n| Slice | Status | Delivers |`n| --- | --- | --- |`n| Palette | ✅ Complete | The light and dark color sets and the code that applies them. |`n| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n`n", ""))
            Message = @("format-28.md:111: 'M1e - Widget Themes': the 'Palette slice' section needs a Slices section listing it",
                "format-28.md:129: 'M1e - Widget Themes': the 'Picker slice' section needs a Slices section listing it")
            Problems = 2 },
        @{ Name = "text in the Slices section besides its table fails"
            Replacements = @(, @("| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n", "| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n`nSlices land in table order.`n"))
            Message = "format-29.md:118: 'M1e - Widget Themes': the Slices section holds only its table" },
        @{ Name = "a Slices table with the wrong header fails"
            Replacements = @(, @("| Slice | Status | Delivers |`n| --- | --- | --- |`n| Palette", "| Slice | State | Delivers |`n| --- | --- | --- |`n| Palette"))
            Message = "format-30.md:113: 'M1e - Widget Themes': the Slices table's header must be '| Slice | Status | Delivers |'" },
        @{ Name = "a Slices table without a separator row fails"
            Replacements = @(, @("| --- | --- | --- |`n| Palette", "| Palette"))
            Message = "format-31.md:114: 'M1e - Widget Themes': the Slices table has no separator row under its header" },
        @{ Name = "a Slices table row with the wrong number of cells fails"
            Replacements = @(, @("| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n", "| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n| Sharing | ⏳ Planned |`n"))
            Message = "format-32.md:117: 'M1e - Widget Themes': a Slices table row has 2 cells; rows have Slice, Status, and Delivers cells" },
        @{ Name = "a Slices table row without a slice name fails"
            Replacements = @(, @("| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n", "| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n|  | ⏳ Planned | Themes shared between widgets. |`n"))
            Message = "format-33.md:117: 'M1e - Widget Themes': a Slices table row has no slice name" },
        @{ Name = "a Slices table row without Delivers text fails"
            Replacements = @(, @("| Picker | ⏳ Planned | The theme picker in the widget's settings. |", "| Picker | ⏳ Planned |  |"))
            Message = "format-34.md:116: 'M1e - Widget Themes': slice 'Picker' has no Delivers text in the Slices table" },
        @{ Name = "a slice listed twice in the Slices table fails"
            Replacements = @(, @("| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n", "| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n| Picker | ⏳ Planned | The theme picker, listed again. |`n"))
            Message = "format-35.md:117: 'M1e - Widget Themes': slice 'Picker' is in the Slices table more than once" },
        @{ Name = "a Slices table without rows fails"
            Replacements = @(, @("| Palette | ✅ Complete | The light and dark color sets and the code that applies them. |`n| Picker | ⏳ Planned | The theme picker in the widget's settings. |`n", ""))
            Message = @("format-36.md:111: 'M1e - Widget Themes': the Slices table has no rows",
                "format-36.md:116: 'M1e - Widget Themes': the 'Palette slice' section has no row in the Slices table",
                "format-36.md:134: 'M1e - Widget Themes': the 'Picker slice' section has no row in the Slices table")
            Problems = 3 },
        @{ Name = "a slice part that appears twice fails"
            Replacements = @(, @("- A theme picker in the settings dialog that saves the choice on the server.`n", "- A theme picker in the settings dialog that saves the choice on the server.`n`n**Scope**`n`n- It also previews the theme.`n"))
            Message = "format-37.md:142: 'M1e - Widget Themes': slice 'Picker' has the Scope part more than once" },
        @{ Name = "slice parts out of order fail"
            Replacements = @(, @("in picker tests.`n", "in picker tests.`n`n**Traps**`n`n- The settings dialog is modal.`n"))
            Message = "format-38.md:146: 'M1e - Widget Themes': slice 'Picker' has its Traps part out of order; parts go Scope, Traps, Acceptance, Evidence" },
        @{ Name = "text before a slice's first part fails"
            Replacements = @(, @("#### Picker slice`n`n**Scope**", "#### Picker slice`n`nThe picker is small.`n`n**Scope**"))
            Message = "format-39.md:138: 'M1e - Widget Themes': slice 'Picker' has text before its first part" },
        @{ Name = "an empty slice part fails"
            Replacements = @(, @("**Traps**`n`n- The widget reads ``palette.json`` only once, at startup (measured).`n`n", "**Traps**`n`n"))
            Message = "format-40.md:124: 'M1e - Widget Themes': slice 'Palette' has an empty Traps part" },
        @{ Name = "an entry still in the old format fails"
            Replacements = @(, @("- **Goal**: Every part of the widget looks finished.`n- **Depends on**: the widget build, which defines the parts this polishes, and ``Plan.json`` Format Cleanup.`n`n#### Scope`n`n- Tidies the widget's spacing and labels.`n`n#### Acceptance`n`n- The widget's layout matches its mockup, in layout tests.`n", "- **Scope**:`n  - Depends on: the widget build, which defines the parts this polishes, and ``Plan.json`` Format Cleanup.`n"))
            Message = @("format-41.md:84: 'M1c - Polish the Widget': has no Goal bullet",
                "format-41.md:84: 'M1c - Polish the Widget': has no Slices section, so it needs a top-level Scope section",
                "format-41.md:84: 'M1c - Polish the Widget': has no Slices section, so it needs a top-level Acceptance section",
                "format-41.md:87: 'M1c - Polish the Widget': only the Status, Goal, Depends on, and Design bullets go before the first section",
                "format-41.md:88: 'M1c - Polish the Widget': only the Status, Goal, Depends on, and Design bullets go before the first section")
            Problems = 5 },
        @{ Name = "an entry with only its header fails"
            Replacements = @(, @("- **Status**: ⏳ Planned`n- **Goal**: A widget can be shared, exported, and imported.`n- **Depends on**: Polish the Widget, and Plan.json Format Cleanup.`n`n#### Scope`n`n- Share, export, and import buttons on each widget.`n`n#### Acceptance`n`n- An exported widget imports unchanged, in sharing tests.`n`n", ""))
            Message = @("format-42.md:175: 'P2b - Widget Sharing, Export, and Import': has no Status bullet",
                "format-42.md:175: 'P2b - Widget Sharing, Export, and Import': has no Goal bullet",
                "format-42.md:175: 'P2b - Widget Sharing, Export, and Import': has no Slices section, so it needs a top-level Scope section",
                "format-42.md:175: 'P2b - Widget Sharing, Export, and Import': has no Slices section, so it needs a top-level Acceptance section")
            Problems = 4 }
    )
    # Each case expects exactly one problem unless it gives Problems, and every message it lists.
    $caseNumber = 0
    foreach ($formatCase in $formatCases) {
        $caseNumber++
        Test-Case $formatCase.Name {
            $path = New-FixtureCopy $validMilestones "format-$caseNumber.md" $formatCase.Replacements
            $expected = if ($formatCase.Problems) { $formatCase.Problems } else { 1 }
            Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @($formatCase.Message) $expected
        }
    }

    Test-Case "a Completed Milestones section left in MILESTONES.md fails" {
        $path = New-FixtureCopy $validMilestones "leftover-section.md" @(, @("Sharing ships first.`n", "Sharing ships first.`n`n## Completed Milestones`n`nNewest completions first.`n"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path)) 1 @("leftover-section.md:207: the Completed Milestones section belongs in MILESTONES-COMPLETED.md")
    }

    Test-Case "a completed history without its section fails" {
        $completed = New-FixtureCopy $validCompleted "no-section-completed.md" @(, @("## Completed Milestones`n", "## Finished`n"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Completed $completed)) 1 @("no-section-completed.md:1: has no '## Completed Milestones' section", "'M1a - Lay the Groundwork' is outside the Completed Milestones section")
    }

    Test-Case "full mode: an entry moved from Active to Completed passes" {
        $parameters = Get-CheckArgs $movedMilestones -Completed $movedCompleted -WithBase
        Assert-Check (Invoke-Tool $checker $parameters) 0 @("OK: moved.md and moved-completed.md passed")
    }

    Test-Case "a base without its completed history is refused" {
        $parameters = @{ Path = $movedMilestones; CompletedPath = $movedCompleted; BasePath = $validMilestones }
        Assert-Check (Invoke-Tool $checker $parameters) 1 @("-BasePath needs -BaseCompletedPath")
    }

    Test-Case "comparing against a base without the completed history is refused" {
        Assert-Check (Invoke-Tool $checker @{ Path = $movedMilestones; BasePath = $validMilestones }) 1 @("pass -CompletedPath with -Path")
    }

    Test-Case "full mode: a completed entry that was never active or planned in the base fails" {
        $path = New-FixtureCopy $validMilestones "late-entry.md" @(, @("Ship the widget. M1a, M1b, M1c.", "Ship the widget. M1a, M1b, M1c, M1d."))
        $completed = New-FixtureCopy $validCompleted "late-entry-completed.md" @(, @("### M1a - Lay the Groundwork", "$newCompletedEntry### M1a - Lay the Groundwork"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path -Completed $completed -WithBase)) 1 @("newly completed milestone 'M1d - Late Fix' was not an active or planned milestone in the base") 1
    }

    Test-Case "release mode: a completed entry planned and completed since the base passes" {
        $path = New-FixtureCopy $validMilestones "late-entry-release.md" @(, @("Ship the widget. M1a, M1b, M1c.", "Ship the widget. M1a, M1b, M1c, M1d."))
        $completed = New-FixtureCopy $validCompleted "late-entry-release-completed.md" @(, @("### M1a - Lay the Groundwork", "$newCompletedEntry### M1a - Lay the Groundwork"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path -Completed $completed -WithBase -Release)) 0 @("OK: late-entry-release.md and late-entry-release-completed.md passed")
    }

    Test-Case "release mode: a new completed entry below the existing ones fails" {
        $path = New-FixtureCopy $validMilestones "late-entry-bottom.md" @(, @("Ship the widget. M1a, M1b, M1c.", "Ship the widget. M1a, M1b, M1c, M1d."))
        $completed = New-FixtureCopy $validCompleted "late-entry-bottom-completed.md" @(, @("  - The first prototype.`n", "  - The first prototype.`n`n$($newCompletedEntry.TrimEnd())`n"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $path -Completed $completed -WithBase -Release)) 1 @("newly completed milestone 'M1d - Late Fix' must go above the existing completed entries") 1
    }

    Test-Case "a changed completed entry fails in both modes" {
        $completed = New-FixtureCopy $validCompleted "completed-edited.md" @(, @("The first prototype.", "The first prototype, revised."))
        $full = Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Completed $completed -WithBase)) 1 @("completed milestone 'M0z - Prototype' changed") 1
        if ($full) { return "full mode: $full" }
        $release = Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Completed $completed -WithBase -Release)) 1 @("completed milestone 'M0z - Prototype' changed") 1
        if ($release) { return "release mode: $release" }
    }

    Test-Case "a removed completed entry fails" {
        $completed = New-FixtureCopy $validCompleted "completed-removed.md" @(, @("`n### M0z - Prototype`n`n- **Status**: ✅ Complete`n- **Scope**:`n  - The first prototype.`n", ""))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Completed $completed -WithBase)) 1 @("completed milestone 'M0z - Prototype' was removed or renamed") 1
    }

    Test-Case "reordered completed entries fail" {
        $completed = New-FixtureCopy $validCompleted "completed-reordered.md" @(
            @("### M1a - Lay the Groundwork`n`n- **Status**: ✅ Complete`n- **Scope**:`n  - Historical text from before the ID rule, mentioning M0z by ID.`n`n", ""),
            @("  - The first prototype.`n", "  - The first prototype.`n`n### M1a - Lay the Groundwork`n`n- **Status**: ✅ Complete`n- **Scope**:`n  - Historical text from before the ID rule, mentioning M0z by ID.`n"))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Completed $completed -WithBase)) 1 @("moved out of its original order")
    }

    Test-Case "a changed Completed Milestones introduction fails" {
        $completed = New-FixtureCopy $validCompleted "completed-intro.md" @(, @("Newest completions first.", "Newest first."))
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Completed $completed -WithBase)) 1 @("the Completed Milestones introduction changed") 1
    }

    Test-Case "-Release without a base is refused" {
        Assert-Check (Invoke-Tool $checker (Get-CheckArgs $validMilestones -Release)) 1 @("-Release needs -BaseRef or -BasePath")
    }

    Write-Host ""
    Write-Host "cut-changelog.ps1"

    Test-Case "a cut matches the expected changelog exactly" {
        $path = New-FixtureCopy $changelogInput "cut.md"
        $result = Invoke-Tool $cutter @{ Path = $path; Version = "v0.3.0"; Name = "Test Release"; Date = "2026-10-03" }
        if ($result.Code -ne 0) { return "exit $($result.Code): $($result.Output)" }
        $expected = (Get-Content -Path $changelogExpected -Raw) -replace "\r\n", "`n"
        $actual = Get-Content -Path $path -Raw
        if ($actual -cne $expected) { return "output differs from expected.md:`n$actual" }
    }

    Test-Case "a CRLF changelog stays CRLF" {
        $path = New-FixtureCopy $changelogInput "cut-crlf.md" -Crlf
        $result = Invoke-Tool $cutter @{ Path = $path; Version = "0.3.0"; Name = "Test Release"; Date = "2026-10-03" }
        if ($result.Code -ne 0) { return "exit $($result.Code): $($result.Output)" }
        $expected = ((Get-Content -Path $changelogExpected -Raw) -replace "\r\n", "`n") -replace "`n", "`r`n"
        $actual = Get-Content -Path $path -Raw
        if ($actual -cne $expected) { return "output differs from expected.md with CRLF line endings" }
    }

    $refusals = @(
        @{ Name = "an empty [Unreleased] is refused"; Replacements = @(
                @("- **New widget:** Adds a widget.`n  - With a nested detail line.`n", ""),
                @("- **Widget crash:** The widget no longer crashes.`n`n- **Second fix:** After a blank line inside the heading.`n", ""))
            Parameters = @{}; Message = "[Unreleased] has no entries to release." },
        @{ Name = "a version that already has a section is refused"; Replacements = @()
            Parameters = @{ Version = "0.2.0" }; Message = "CHANGELOG already has a [0.2.0] section or footer link." },
        @{ Name = "a non-standard heading is refused"; Replacements = @(, @("### Security", "### Misc"))
            Parameters = @{}; Message = "[Unreleased] has a '### Misc' heading." },
        @{ Name = "text before the first heading is refused"; Replacements = @(, @("## [Unreleased]`n", "## [Unreleased]`n`nStray text.`n"))
            Parameters = @{}; Message = "[Unreleased] has text before its first heading" },
        @{ Name = "a missing [Unreleased] footer link is refused"; Replacements = @(, @("[Unreleased]: https://github.com/example/repo/compare/v0.2.0...HEAD`n", ""))
            Parameters = @{}; Message = "No '[Unreleased]: ...' footer link found." },
        @{ Name = "an empty release name is refused"; Replacements = @()
            Parameters = @{ Name = " " }; Message = "-Name is required" },
        @{ Name = "a dev version is refused"; Replacements = @()
            Parameters = @{ Version = "v0.3.0-dev.1" }; Message = "Invalid -Version 'v0.3.0-dev.1'" },
        @{ Name = "an unknown switch is refused"; Replacements = @()
            Parameters = @{ Bogus = $true }; Message = "A parameter cannot be found that matches parameter name 'Bogus'." }
    )
    $caseNumber = 0
    foreach ($refusal in $refusals) {
        $caseNumber++
        Test-Case "$($refusal.Name), and the file is unchanged" {
            $path = New-FixtureCopy $changelogInput "refused-$caseNumber.md" $refusal.Replacements
            $before = Get-Content -Path $path -Raw
            $parameters = @{ Path = $path; Version = "0.3.0"; Name = "Test Release"; Date = "2026-10-03" }
            foreach ($key in $refusal.Parameters.Keys) { $parameters[$key] = $refusal.Parameters[$key] }
            $reason = Assert-Check (Invoke-Tool $cutter $parameters) 1 @($refusal.Message)
            if ($reason) { return $reason }
            if ((Get-Content -Path $path -Raw) -cne $before) { return "the changelog was modified" }
        }
    }

    Write-Host ""
    Write-Host "reset-checklist.ps1"

    # Resets a copy of the checklist fixture with the given .version text and returns its release version line.
    function Get-ResetReleaseLine {
        param([string]$Name, [string]$Version)

        $path = New-FixtureCopy $checklistInput "$Name.md"
        $versionPath = Join-Path $workDir "$Name.version"
        Set-Content -Path $versionPath -Value $Version -NoNewline
        $result = Invoke-Tool $resetter @{ Path = $path; VersionPath = $versionPath }
        if ($result.Code -ne 0) { throw "exit $($result.Code): $($result.Output)" }
        return (Get-Content -Path $path | Where-Object { $_ -match '^- Release version:' })
    }

    Test-Case "a dev version fills the release it is building" {
        $line = Get-ResetReleaseLine "reset-dev" "v0.3.0-dev.12`n"
        if ($line -cne "- Release version: v0.3.0") { return "got '$line'" }
    }

    Test-Case "a release version fills as it is" {
        $line = Get-ResetReleaseLine "reset-release" "v0.3.0"
        if ($line -cne "- Release version: v0.3.0") { return "got '$line'" }
    }

    Test-Case "a reset clears checks and notes in every group and keeps group headings" {
        $path = New-FixtureCopy $checklistInput "reset-checks.md"
        $versionPath = Join-Path $workDir "reset-checks.version"
        Set-Content -Path $versionPath -Value "v0.3.0" -NoNewline
        $result = Invoke-Tool $resetter @{ Path = $path; VersionPath = $versionPath }
        if ($result.Code -ne 0) { return "exit $($result.Code): $($result.Output)" }
        $text = Get-Content -Path $path -Raw
        if ($text -match '\[(x|X)\]') { return "a ticked check remains:`n$text" }
        if ($text -match '(Failed|Skipped|Pending):') { return "a Failed:, Skipped:, or Pending: note remains:`n$text" }
        foreach ($heading in @("### Agent checks", "### Manual checks")) {
            if (-not $text.Contains($heading)) { return "the '$heading' heading was not kept:`n$text" }
        }
    }

    Test-Case "a version that is neither a release nor a dev build is refused, and the file is unchanged" {
        $path = New-FixtureCopy $checklistInput "reset-invalid.md"
        $before = Get-Content -Path $path -Raw
        $versionPath = Join-Path $workDir "reset-invalid.version"
        Set-Content -Path $versionPath -Value "v0.3.0-preview.1" -NoNewline
        $reason = Assert-Check (Invoke-Tool $resetter @{ Path = $path; VersionPath = $versionPath }) 1 @("Invalid version 'v0.3.0-preview.1'")
        if ($reason) { return $reason }
        if ((Get-Content -Path $path -Raw) -cne $before) { return "the checklist was modified" }
    }

    Test-Case "an unknown switch is refused, and the file is unchanged" {
        $path = New-FixtureCopy $checklistInput "reset-unknown-switch.md"
        $before = Get-Content -Path $path -Raw
        $versionPath = Join-Path $workDir "reset-unknown-switch.version"
        Set-Content -Path $versionPath -Value "v0.3.0" -NoNewline
        $reason = Assert-Check (Invoke-Tool $resetter @{ Path = $path; VersionPath = $versionPath; Bogus = $true }) 1 @("A parameter cannot be found that matches parameter name 'Bogus'.")
        if ($reason) { return $reason }
        if ((Get-Content -Path $path -Raw) -cne $before) { return "the checklist was modified" }
    }

    Write-Host ""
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

    # Runs a copy of copy-live-data.sh in its own repo folder under the work folder, so its copies land there, and
    # returns its exit code, stdout, stderr, and that repo's scratch folder. HOME and the XDG folders point into the work
    # folder too, so no lookup can reach real data. $Environment sets more variables.
    function Invoke-Copier {
        param([string]$Name, [hashtable]$Environment, [string[]]$Arguments = @())

        $repo = Join-Path $workDir $Name
        $scriptCopy = Join-Path $repo "tools" "scripts" "copy-live-data.sh"
        New-Item -ItemType Directory -Path (Split-Path $scriptCopy) | Out-Null
        Copy-Item -Path $copier -Destination $scriptCopy
        $variables = @{
            HOME = Join-Path $workDir "$Name-home"
            XDG_CONFIG_HOME = Join-Path $workDir "$Name-home" ".config"
            XDG_DATA_HOME = Join-Path $workDir "$Name-home" ".local" "share"
            REELROULETTE_DATA_DIR = $null
        }
        foreach ($key in $Environment.Keys) { $variables[$key] = $Environment[$key] }
        $saved = @{}
        foreach ($key in $variables.Keys) {
            $saved[$key] = [Environment]::GetEnvironmentVariable($key)
            [Environment]::SetEnvironmentVariable($key, $variables[$key])
        }
        try {
            $errorsPath = Join-Path $workDir "$Name.stderr"
            $output = & bash $scriptCopy @Arguments 2>$errorsPath
            return [pscustomobject]@{
                Code = $LASTEXITCODE
                Output = ($output -join "`n").Trim()
                Errors = (Get-Content -Path $errorsPath -Raw)
                Scratch = Join-Path $repo "artifacts" "scratch"
            }
        }
        finally {
            foreach ($key in $saved.Keys) { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
        }
    }

    # The one copy folder a run made, or $null with the reason in $script:copyProblem.
    function Get-OnlyCopy {
        param($Result)

        if ($Result.Code -ne 0) { $script:copyProblem = "exit $($Result.Code): $($Result.Errors)"; return $null }
        $copies = @(Get-ChildItem -Path $Result.Scratch -Directory)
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

    Test-Case "copies the catalog and the settings file into a new scratch folder, and prints only its path" {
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

    Test-Case "leaves the data folder as it was, with no -wal or -shm file beside the catalog" {
        $data = New-DataFolder (Join-Path $workDir "copy-untouched-data")
        $before = Get-FolderSnapshot $data
        $result = Invoke-Copier "copy-untouched" @{ REELROULETTE_DATA_DIR = $data } @("--thumbnails", "--logs")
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

    Test-Case "waits while a connection holds the catalog open, and copies what it wrote" {
        $data = New-DataFolder (Join-Path $workDir "copy-wait-data")
        $catalog = Join-Path $data "library.db"
        # A writer adds item 'c' and keeps its connection open for two seconds, as the server does during an operation.
        $startInfo = [System.Diagnostics.ProcessStartInfo]::new("bash")
        foreach ($argument in @("-c", '{ printf "%s\n" "$2"; sleep 2; } | sqlite3 "$1"', "writer", $catalog, "INSERT INTO items VALUES ('c');")) {
            $startInfo.ArgumentList.Add($argument)
        }
        $writer = [System.Diagnostics.Process]::Start($startInfo)
        try {
            $deadline = [datetime]::UtcNow.AddSeconds(5)
            while (-not (Test-Path "$catalog-wal")) {
                if ([datetime]::UtcNow -gt $deadline) { return "the writer never opened the catalog" }
                Start-Sleep -Milliseconds 20
            }
            $result = Invoke-Copier "copy-wait" @{ REELROULETTE_DATA_DIR = $data }
        }
        finally {
            $writer.WaitForExit()
            $writer.Dispose()
        }
        $copy = Get-OnlyCopy $result
        if (-not $copy) { return $script:copyProblem }
        $items = & sqlite3 (Join-Path $copy "library.db") "SELECT group_concat(path) FROM items;"
        if ($items -cne "a,b,c") { return "the copied catalog holds '$items'" }
        if (-not $result.Errors.Contains("Waiting for the server to finish with the catalog.")) { return "it did not say it waited. Errors:`n$($result.Errors)" }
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
            REAL_SQLITE3 = (Get-Command sqlite3 -CommandType Application | Select-Object -First 1).Source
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
        $left = @(Get-ChildItem -Path $result.Scratch -Force)
        if ($left.Count -ne 0) { return "the scratch folder holds: $($left.Name -join ', ')" }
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
