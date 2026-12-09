# ReelRoulette To Do

Small work that isn't a bug and is too small to be a milestone, and continuing work such as tuning, art, and audio, one line each, by area. Its rules are in the tracker skill.

## Scripts

- `tools/scripts/copy-live-data.sh` could take a `--backups` flag that adds the data folder's `backups/`, as `--thumbnails` and `--logs` add theirs, so a check that needs a backup, such as one of the `.before-upgrade` backup an upgrade takes, works on the copy and never on the live folder.
