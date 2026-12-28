# OTA release

Web-bundle update for native versions already installed from stores. Pushing `ota-vX.Y.Z` tag runs `.github/workflows/ota-production.yml`: lint, typecheck, tests, build, sign + encrypt bundle, upload to R2, publish `channels/production.json` with `compatibleNativeVersions` from `ota.json`. Devices on listed native version download in background, switch next time app goes to background.

Start here only after shared preflight (SKILL.md step 1) passed: local `main` equals `origin/main`, submodules current, checks green.

## O1. Native compatibility

Bundle built from `origin/main`, runs on every native version in `ota.json`. Each listed version must still run that web code.

```bash
jq -c .compatibleNativeVersions ota.json
for V in $(jq -r '.compatibleNativeVersions[]' ota.json); do
  git rev-parse -q --verify "refs/tags/$V" >/dev/null || echo "no tag $V"
  git merge-base --is-ancestor "$V" origin/main || echo "$V not on main"
  git diff --stat "$V" origin/main -- android ios capacitor.config.ts patches
  git diff "$V" origin/main -- package.json | grep -E '^[+-] ' | grep -iE 'capacitor|capgo|@ionic|plugin'
done
```

- Tag missing: stop and ask; list names version never released.
- `$PREV` (newest native tag) listed but not on `main`: its release PR not merged with merge commit. Stop; OTA would ship without that release's changes. Older listed tags can be off `main` because earlier release PRs were squash-merged (`2.22.0` via #33); for those only diff matters, and `git diff` works without ancestry.
- `$PREV` (newest native tag) not in list: users on newest store build won't get update. Almost always wrong; ask, propose adding it.
- Native diff since `V`: ignore lines that only bump versions or build numbers (`versionCode`, `versionName`, `MARKETING_VERSION`, `CURRENT_PROJECT_VERSION`, `CFBundle*Version`, `"version"`). Anything else (plugin bump, new permission, `capacitor.config.ts`, native code) means `V` would run web code built for newer native behaviour. Read change: if web code depends on it, drop `V`. Ask before narrowing list.
- Plugins bumped since `V`: web bundle now runs against plugin version `V` ships. For each, take that version from `git show "$V":pnpm-lock.yaml`, unpack in scratch folder (`npm pack <plugin>@<version>`, then `tar xzf`), check every option and method web code now passes exists there, in native `ios/` and `android/` sources too, not only typings. Option old native code ignores turns feature off on `V` without error (inappbrowser 8.21.1 ignored `javascriptBridgeOrigins`). List each under Found with what users on `V` lose, ask whether to drop `V`.
- Newest native version approved and live in both stores? Listing version still in review harmless; listing none users have pointless. Ask if unsure.

## O2. What ships

```bash
gh run list --workflow ota-production.yml --status success --limit 100 --json headBranch --jq '.[].headBranch' > /tmp/ota-published.txt   # tags that reached users
LAST_OTA=$(git tag -l 'ota-v*' --sort=-v:refname | grep -Fxf /tmp/ota-published.txt | head -1)
START=$(git tag --merged origin/main --sort=-creatordate | grep -xE -f /tmp/ota-published.txt -e '[0-9]+(\.[0-9]+){2}' | head -1)   # newest published OTA or native release on main
git log --oneline --no-merges "$START"..origin/main
```

- `/tmp/ota-published.txt` empty: `gh` failed. Stop, don't guess.
- Highest `ota-v*` tag not in that file: never reached users. Check its run (O7). Still running or waiting for approval → stop and report. Failed → its changes ship again under higher version. They are in this log, unless newer native release already shipped them.

Older native versions in `ota.json` get more: everything since their own tag or `$LAST_OTA`, whichever newer; say so in report. Log empty: nothing to ship, stop. Otherwise put list in report.

## O3. Rollback safety

Capgo rolls back to previous bundle when `CapacitorUpdater.notifyAppReady()` not called within 30 s (`appReadyTimeout`). Rollback doesn't undo stored data.

```bash
git diff "$LAST_OTA" origin/main -- src/lib/sql-queries.ts | grep -nE '^\+.*(toVersion|ALTER|CREATE|DROP)'
git log --oneline "$LAST_OTA"..origin/main -- src/main.ts   # calls notifyAppReady
```

- New migrations: check additive (new tables/columns/indexes) so previous bundle still works against migrated DB after rollback. Destructive or renaming migrations: stop and ask.
- Commits touching `src/main.ts`: read them. `notifyAppReady` must still run after local init and render, without waiting for network sync or unlock.

## O4. Version

Default: next patch above highest of newest `ota-v*` tag, published or not (`git tag -l 'ota-v*' --sort=-v:refname | head -1`), and native versions in `ota.json` (native 2.22.0 → ota-v2.22.1; native 2.23.0 after ota-v2.22.1 → ota-v2.23.1). Check `ota-vX.Y.Z` unused locally and on origin (`git ls-remote --tags origin "ota-vX.Y.Z"`), and `X.Y.Z` no native tag. Ask user once with proposal first, unless they passed version. Never reuse or move OTA tags: failed version burned, fix ships under higher one.

## O5. Changelog PR (plus `ota.json` if needed)

Every OTA gets in-app changelog entry `X.Y.Z` (no `ota-v`), so users see what changed. `main` protected, so entry (and any `ota.json` change) goes through one PR before tagging. Skip only when user says so for this OTA; next entry then covers those commits (range below).

Range starts at newest of `$PREV` and OTA tags that have entry in `src/data/changelog.json`. An OTA shipped without entry doesn't move start, so its changes land in next entry. Failed OTA (O2) left entry behind: check `git merge-base --is-ancestor "$PREV" "ota-v<failed>"`. Exit 0 → delete entry from `src/data/changelog.json` first, range then covers its changes too. Exit 1 → newer native release shipped them, keep entry:

```bash
SINCE="$PREV"
for T in $(git tag -l 'ota-v*' --sort=-v:refname); do
  git merge-base --is-ancestor "$PREV" "$T" || continue
  jq -e --arg v "${T#ota-v}" 'any(.[]; .version == $v)' src/data/changelog.json >/dev/null && { SINCE="$T"; break; }
done
git switch -c chore/ota-X.Y.Z origin/main
CHANGELOG_AI=<claude|codex> node scripts/generate-changelog.mjs X.Y.Z --since="$SINCE"
```

Without `--since` script starts from last `🚀 Release v` commit and repeats changes earlier OTA entries already announced. Review entry as SKILL.md step 7 (against `git log "$SINCE"..origin/main`), edit, `humanizer`, rerun same command to regenerate `CHANGELOG.md`. `git status --porcelain` must show only `CHANGELOG.md` and `src/data/changelog.json` (plus `ota.json` if changed).

```bash
git add -- CHANGELOG.md src/data/changelog.json && git commit -S -m "chore(changelog): OTA X.Y.Z"
# ota.json change, if needed, as own commit:
git add -- ota.json && git commit -S -m "chore(ota): <allow|target> native <versions>" -m "<reason>"
git push -u origin HEAD
gh pr create --base main --title "chore(ota): X.Y.Z changelog" --body-file <file>
```

Then stop: user merges. After merge, rerun this mode with same version: preflight and O1-O3 again on new `origin/main`. Check entry `X.Y.Z` exists in `src/data/changelog.json` on `origin/main`, and recheck `ota.json`: squash merge once replaced entry instead of adding one (PR #60).

## O6. Tag and push

```bash
git tag -s "ota-vX.Y.Z" -m "OTA X.Y.Z" origin/main
git tag -v "ota-vX.Y.Z"
git push origin "ota-vX.Y.Z"
```

In Claude Code push asks user for approval (`ask` rule in `.claude/settings.json`). Expected; don't look for way around it.

Workflow rejects tags whose commit not on `main` and tags not matching `ota-vX.Y.Z`.

## O7. Watch the workflow

```bash
gh run list --workflow ota-production.yml --limit 1 --json databaseId,status,url,headBranch
gh run watch <id> --exit-status
```

`headBranch` must be `ota-vX.Y.Z`. Older tag = new run not listed yet: list again, don't watch old one.

Run `gh run watch` as background command, wait for exit (T3 Code: `t3_background_wait`). Publish job uses `production` environment, which can wait for manual approval in GitHub: if sits in `waiting`, tell user with run URL and stop.

On failure, hand run log (`gh run view <id> --log-failed`) to `log-reader` agent (Claude Code) or read failed step (Codex). Don't delete or move tag. "Bundle version already exists with different content" means earlier run uploaded this version: fix ships as new, higher tag.

## O8. Report

- **Blocked on me**: approval if pending; then manual device check: on phone with listed native version, let update download, background and reopen app, check it starts (no rollback) and changed behaviour present. To pause offers: set `enabled: false` in R2 `channels/production.json`; publishing new tag enables them again.
- **Changed**: tag, commit, workflow run URL and result, changelog PR (with `ota.json` change if any).
- **Found**: native versions covered, commits shipped, migration and `notifyAppReady` findings.