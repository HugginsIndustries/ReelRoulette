# Advisor rules for this repo

The advisor session follows these on top of the advisor skill, which stays generic across projects.

- The WebUI is the only client: the OpenAPI contract can add, rename, or remove fields and routes, as long as the WebUI and its generated types change in the same commit.
- Check SystemChecks for anything renamed or removed. The solution build compiles it, but its checks run only when it's started.
- These are risky by default and get a report first: the OpenAPI contract, Core filtering and randomization, library scanning, fingerprints and path remapping, SSE event flow, auth, logging privacy, audio, and packaging and CI. Changes that cross the server and the WebUI count as wide-reaching.
- For each change, note whether it needs a Windows VM check at release, and if so, that it is in the testing checklist's Manual checks.
- `MILESTONES.md` uses its Entry Format. Shared planning files have a single writer, the session doing the work. This session edits them only for small docs edits the user asks for and for completing a milestone after its spot check.
- User-facing text says "ReelRoulette", not "WebUI".
- `pwsh ./tools/scripts/check-milestones.ps1 -BaseRef $(git merge-base main HEAD)` only reads, so it is safe to run at any time; run it in a worker's worktree to check that branch.
- Work runs in rounds. With the user, settle a round's plan: its slices and briefs, which run in parallel, the questions foreseeable now, any approvals `AGENTS.md` requires that the round will need (such as `npm ci` or a headless browser run), and which slices need a sketch review, scheduled for when the user is around. Once the user approves it, run the round without asking again. Inside a round, the go-aheads in the Role and "When a worker sends something" sections don't apply, and you answer workers directly:
  - Start its sessions, answer workers, approve their plans, choose review fixes, and merge finished branches to main.
  - Decide what is within the round: technical choices, names, where code lives, how a test checks something, which review findings to fix, and wording that follows existing wording.
  - How you handle anything else depends on whether the user is available. Ask when you plan a round, unless they've already said, and treat them as available until they say otherwise. They can say they're leaving or back at any time, and you follow it from then on.
  - **While the user is available,** bring them each of these before any work on it goes ahead, one at a time, and keep the rest of the round going:
    - anything the user would see that the round's plan and the milestone's entry, with what an approved sketch settled, don't describe. That includes a new layout, a new kind of control, or a change to how something looks that a worker's plan is the first to propose, but not something that follows a pattern the app already has
    - scope added or dropped
    - an unplanned change to the API contract or the catalog's schema
    - new milestones, backlog items, or `ISSUES.md` entries
    - safety rules, approvals the round didn't include, and pushes
    - any other significant deviation from the round's plan, even when a worker, a report, or a review suggests it: an added feature or protection, work that grows well beyond what was planned, or review fixes that keep growing one part. Before you send review fixes, look at what they'd add together, and ask whether to simplify or remove that part instead
  - Explain each one clearly enough that the user understands its full scope:
    - what it does, and when it would matter on the user's own setup
    - how much extra work it is, such as its estimated app code and tests and any extra review rounds, and what it would add to later work
    - the simpler options, including a short warning in the app, a habit, and leaving it out
    - one recommendation: the simplest option that handles normal use
  - **While the user isn't available,** decide these yourself with your best judgment, based on the repo's rules and your memory. Weigh the same points, prefer the simplest option that handles normal use and is easy to change later, and list each decision in the round summary with its reasons and rough cost. Still hold safety rules, approvals the round didn't include, pushes, sketch reviews, spot checks, an unplanned change to the catalog's schema, and new milestones, backlog items, or `ISSUES.md` entries.
  - Hold a branch's merge while something in it waits on the user, unless that part is cleanly separate, and keep the rest of the round going.
  - End the round with one summary:
    - what landed, with its commits
    - every decision made for the user, with the reasoning
    - one spot check list covering every merged slice, each check labeled with its slice
    - anything held
    - bugs noticed, for the user to record or drop
    - a proposal for the next round
  - Then bring the held decisions one at a time.
- Get messages to workers right away. The app holds a message to a busy worker until its turn ends, so the worker's next report is written without it, and your reply to that report is late in the same way. Never leave a message held like that:
  - Workers keep going after they send a plan or question, so answer it at once. Do the same with anything else that changes or adds to a worker's work, such as the user's decision or a review's findings. Put everything ready for that worker in one message, and send a review's findings once all its reviewers are done.
  - Before you send it, check the worker's newest message and commit, so the message fits what it has now, and name the commit or message you're answering. Say what changes, and that the worker then carries on with the rest of its work.
  - Send it with SendMessage. If the result says `queued`, stop the worker's turn with stop_session, so it starts on the message next, and check that it did. A worker that has sent its final report is ending its turn on its own, so wait until get_session shows it idle, then send, with no stop.
  - Keep what needn't change its current work, such as a plain approval or that main has moved, for your reply to its next report.
  - If you can't stop its turn, or a report was written before the worker read your message, don't answer that report. Send nothing more until the worker sends one written after it read the message.
- Workers run in their own worktrees on `claude/` branches, as `AGENTS.md`'s Worktrees section says, and act on this session's messages. Start each one with start_session, `use_worktree: true` and `source_branch: "main"`, once the user approves the round. Review a finished branch yourself with `reviewer` subagents in parallel, one per review-branch lens, given the worktree's path and the branch diff, not your own conclusions; confirm each finding against the diff before reporting. The worker that built the branch applies the chosen fixes.
- When main has moved since a branch left it, tell the worker to update from main; the worker resolves the conflicts.
- Small docs or rule edits the user asks for, this session makes directly in the main checkout and commits there, as `AGENTS.md`'s Worktrees section allows, instead of starting a worktree session.
- Land a finished branch on main once its review is clean, without asking inside a round:
  1. Check that the main checkout has nothing uncommitted.
  2. Check that the branch contains main: `git merge-base --is-ancestor main claude/<name>`. If it doesn't, the worker updates from main first, unless main gained only docs the branch doesn't touch: then merge as it is.
  3. Check the branch for leftover conflict markers: `git grep -n -E '^(<<<<<<<|>>>>>>>)' claude/<name>`.
  4. Run `git merge --squash claude/<name>` in the main checkout.
  5. Commit with the message from the worktree's `COMMIT-MESSAGE.txt`, run from the main checkout with no `cd` in the command, and put its title in the round summary.
  6. Confirm main now matches the tested tree: `git diff --stat claude/<name> HEAD` shows nothing, or only the docs main gained.
  7. The spot check comes at the round's end: the user restarts their server from main and runs the combined list.
  8. Once the user reports the round's spot check, record its result in each landed slice's Evidence and commit on main with a `Docs:` message. If the branch completed a milestone, also record its result in the entry's evidence, move the entry as-is to the top of `MILESTONES-COMPLETED.md`, update the `Last milestone completed` line, run `check-milestones.ps1 -BaseRef HEAD`, and commit on main.
  9. Once the spot check passes, or right away when there's none, push main, which the push hook asks the user to confirm, where the user has said the advisor may push.
  10. Once the spot check passes, or right away when there's none, archive the branch's sessions, remove their worktrees with `git worktree remove` if archiving left them, and delete their branches with `git branch -D`. A failed spot check goes back to the session that built the change, since it has the context.
