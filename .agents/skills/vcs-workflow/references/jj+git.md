# Colocated Jujutsu and Git

For shared Git and Jujutsu working copies, select one writer per operation. Read [Jujutsu](jj.md) for Jujutsu-owned writes or [Git](git.md) for explicitly Git-owned writes; apply these rules first.

## Verify the shared state

After checking snapshot safety, verify colocation with the installed command:

```sh
jj --ignore-working-copy git colocation status
git status
```

Confirm colocation, repository identity, and the relationship between Git HEAD, index, Jujutsu working change, and task bookmark. Detached Git HEAD is normal under Jujutsu, not a repair request.

Complete or recover active Git merges, rebases, cherry-picks, or reverts with their owning tool before Jujutsu writes or snapshots. Jujutsu cannot interpret unfinished Git merge/rebase state. Stop for unrelated index entries or unclear handoffs.

## Keep one write model per operation

Colocated Jujutsu automatically imports and exports Git refs during regular commands. Avoid interleaving mutations merely because both CLIs are available.

- Prefer Jujutsu writes and read-only Git inspection unless the project explicitly selects otherwise.
- Account for background Git fetches and mutations, including IDE activity. Stop on unexpected imported refs or divergence.
- Separate Git and Jujutsu selections. Jujutsu ignores the index; Git staging constrains neither snapshots nor finalized changes.
- Resolve Jujutsu conflicts with Jujutsu. Git may expose internal conflict representations as unusual files; do not commit them as repairs.
- Exclude Jujutsu metadata from authored changes. Colocation conversion, store relocation, and extra working directories are not implicit fixes.

Before writer handoff, inspect Git status, Jujutsu state when safe to snapshot, exact task ref, and candidate diff. Preserve unrelated files and index entries; stop if the mapping is unclear.

## Publish and recover through the selected tool

Use the selected tool's narrowly scoped publication procedure; verify the ref in both views. Do not push through both tools to simulate consistency.

Jujutsu's operation log can record imported Git ref changes, not reverse remote pushes, forge actions, hook effects, or arbitrary filesystem deletions. Inspect both tools' recorded state before recovery; do not reset Git's index or working tree merely to match Jujutsu.

## Sources

- [Colocation, automatic synchronization, and compatibility limits](https://docs.jj-vcs.dev/latest/git-compatibility/).
- [Jujutsu bookmark mapping and safety checks](https://docs.jj-vcs.dev/latest/bookmarks/).
