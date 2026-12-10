# Changelog

Format: new features and bug fixes as separate blocks. Versions below 0.1.2 are in the git history.
Russian text: [CHANGELOG.ru.md](CHANGELOG.ru.md).

## [Unreleased]

### Shared package storage (slice 2a)

- **One place to update extensions.** An enabled environment's whole package roots `npm/` and
  `git/` become symlinks into `<root>/.store/npm` and `<root>/.store/git` — pi looks for packages
  only inside its own agent directory, so the root is linked whole. The shared registry is
  `<store>/settings.json`, and the “Extensions” tab now runs every `pi install`, `pi update`,
  `pi remove` and `npm outdated` with `PI_CODING_AGENT_DIR=<store>`: one update serves every
  environment linked to the store.
- **The tab shows who uses what.** Each package row carries a «N envs» counter, a package name
  declared by different sources is marked with `⚠` (with the list of declarations in the info
  panel), removal warns which environments will stop using the package, and the environments info
  panel says “Package directory: from the store”. `scan()` reports the link state per root
  (`EnvDetails.rootLinks`), packages declared but absent from the registry (`missingPackages`) and
  cross-environment source conflicts (`packageConflicts`).
- **One switch for both slices.** The «Storage» row of the environment form turns the model
  catalog and the package roots on and off together, moving the environment's own content into
  the store on the first enable (a redundant copy becomes `<store>/<root>.from-<env>-<ms>`, since
  the file-trash branch only accepts files), then placing the symlinks; declarations missing from
  the registry are installed into the store by a queue of `pi install` commands, and only one store
  write runs at a time (`src/oplock.ts`), so two package managers cannot corrupt the shared tree.
  Re-enabling a partially linked environment now completes the link instead of breaking it, the toggle
  always asks for confirmation, `R` also re-creates a missing shared root, disabling copies the store
  content atomically, package counters and conflict markers work for scoped package names, and cloning
  an environment keeps its package roots as symlinks. The registry
  itself is seeded on the first enable from the declarations whose content moved into the shared
  roots (`mergeStoreRegistry`), so an environment does not flag packages it already shares. On the
  first enable the main agent joins the shared roots too. `R` on an environment repairs broken model and
  package links.
- **Orphans in the registry are visible.** The shared root accumulates the union of every
  environment's declarations, so a package outlives the last environment that declared it (the
  environment was trashed, or its checkbox was cleared): it still sits in `<store>/npm`, still
  shows as «0 envs», and «Update all» spends time on it for nobody. Such a row carries `⚠` next
  to the counter, the info panel says “No environment uses this package” and offers
  “X — remove from the store registry”, the removal confirmation no longer prints an empty list
  of environments but states that nobody uses it, and a dim summary counts all of them
  (“Orphaned packages: {n}”), including while «Update all» is selected. `storeOrphanNames` is
  the pure helper behind the marker, keyed by the same declaration name as the counters, so a
  scoped `package.json` name is not a false orphan.
- **Orphan cleanup is one command, not N.** N orphans used to mean N confirmation cycles and N
  `pi` processes. A row «Remove orphaned packages ({n})» now sits under the buttons of the
  «Extensions» tab, and only when there are orphans: Enter asks once and lists the packages that
  leave the registry, the second Enter runs a queue of `pi remove` into `<store>` — the same
  serialized queue that tops the registry up, so the store lock still guarantees a single writer.
  A failure or `Esc` stops the queue, the rest stays marked and the row shows the new count, so
  repeating the command is safe. `status.orphans-removed` / `status.orphans-partial` report the
  result, and the cleanup list is fixed at confirmation (`ExtState.purge`): the queue removes
  exactly what was shown.
- **An empty store no longer claims it is switched off.** After the last `pi remove` — `X` on the
  last package or an orphan cleanup — pi leaves `{"packages": []}` in `<store>/settings.json`, and
  the tab printed “Store is not enabled” with “Enable the store in an environment form”: the user
  went to enable what was already enabled. An empty list is now classified by facts instead of by
  its length (`storeEmptyState`). The store counts as connected by three facts: any environment
  looks into the shared package roots (`usesPackageStore`), any environment has a broken root that
  `R` repairs (`hasBrokenRoot` — any of the seven roots, not just `npm`/`git`), **or** its registry
  file is present **and readable** (`present`; a dangling link or a directory on that path proves
  nothing). The file can be deleted by hand, and on a `linked` connection the form row «Storage»
  switches the link *off*, so a hint to enable it would have been a lie. With none of the three the
  old pair of strings stays; when the shared package root is gone and a root link exists (live or
  broken — `R` repairs it) the tab says “The store has no shared package root” with the `R` hint;
  a readable registry alone has no link to repair, so that case keeps the old pair; when both are
  on disk it says “The store registry is empty: no packages” with “＋ Install”.
  The registry file itself is a fact with states, not a boolean: `storeRegistryFileState` returns
  `absent` / `present` / `broken`, because `statSync` follows symlinks and a dangling link (the store
  was moved, the target deleted) — or a directory sitting on that path — looked like “no file at all”.
  An unreadable registry gets its own `⚠` line, “The store registry cannot be read”, plus the link
  target in the info panel. What it offers depends on what actually repairs the path: pi recreates
  `<store>/settings.json` through a dangling link **only when the target's directory exists** — with
  the target directory gone, pi 1.7.0 exits 0, prints “Installed” and writes neither the registry nor
  the package files. So the “＋ Install” hint appears only when `storeRegistryBrokenInfo` says
  `installRepairs`; otherwise the tab says to recreate the file by hand, and a snapshot without those
  details picks the careful wording too. Corrupt content stays `present` — that is content, not
  absence. Both `AppState.storeRegistryFile` and `AppState.storeRegistryBroken` are required fields
  read together (at startup and in `reloadCatalog`): an optional boolean let `undefined` silently
  choose the “not enabled” branch, and a registry that disappears mid-session now has to move the tab
  back to “Store is not enabled”. The list line and its hint come from one helper.
  Three follow-ups from the review of that change: `installRepairs` now requires the target's **parent
  to be a directory** — `existsSync` also passed when the parent was a regular file, where the write
  cannot happen at all (`statSync(…, { throwIfNoEntry: false })` swallows ENOENT and ENOTDIR alike,
  and pi 1.7.0 in that shape again exits 0, prints “Installed”, writes nothing). An unreadable
  registry no longer produces registry gaps: “Declared outside the store: N” claimed the declaration
  is missing from a file that could not be read, and `S` offered a reconcile whose `pi install` writes
  nothing there — it would have reported success while the link stayed broken. And “the store is
  connected” is derived from a live (or broken, repairable by `R`) root link and a readable
  registry, not from the registry being unreadable: with nothing linked and no shared root the tab
  says “Store is not enabled” instead of advising `R`, which does nothing on an unlinked environment.
  Side effect of that last rule: environments whose root links are broken are recognised as connected,
  so the tab points at the documented `R` instead of at the enable-form.
- **A source conflict is resolved in one action.** A package name declared by different sources used
  to be a permanent `⚠` with no way out: whichever environment updated last silently won, because the
  store registry keeps exactly one declaration per package name. Now the info panel of a conflicting
  package offers `S`, which opens a sub-screen of the group's **unique sources** (four declarations —
  two choices) with the environments that declared each one; Enter applies the winner. The action
  rewrites `settings.packages` of every environment that declared the name — the main agent included,
  other fields and other packages preserved (`rewritePackages` + `patchSettings`) — and then brings the
  store to the same source: `pi remove` of the loser (only if it is in the registry) and `pi install`
  of the winner in `<store>`, sequentially under the store lock, with the «⏳ N s» counter and `Esc`
  cancelling the process. If the winner is already in the registry there are no store operations at all;
  the registry itself is edited by pi, not by us.
  A follow-up for the operation layer (the same unreadable-registry class): an unreadable registry made
  `storeRegistrySources` return `[]` without an error marker, and trusting that list, conflict resolution
  computed losers against nothing (`pi install` on an inaccessible path exits 0 with “Installed” and
  writes nothing — a false success report), while the top-up after enabling sent every declaration to
  the same `pi install`. Both operations now ask `storeRegistryUnreadable` first: when the registry
  cannot be read they launch no pi commands and rewrite no environment declarations either (the
  conflict stays visible, the operation is repeatable once access is restored), and say the reason.
  A `broken` registry without permission problems (a dangling link) is not guarded — there `pi install`
  can restore the registry legitimately.
  Another follow-up (the same false-success class): pi-env's lenient reader parses files that pi
  itself cannot — trailing commas, broken JSON, whitespace-only content, or a primitive instead
  of an object — so the registry looked populated while `pi install` on it exits 0 «Installed»
  without writing anything, and `pi remove`/`pi update` fail with exit 1 «No matching package
  found», leaving pi's stderr stack in the status (empirically verified with pi 1.8.0, simulated
  against its own SettingsManager). The top-up after enabling, conflict resolution, and orphan
  cleanup now ask `storeRegistryUnparsable` first: on a file pi cannot parse they launch no pi
  commands, rewrite no declarations, and say the reason («fix the registry file manually» — a
  message of its own, unlike the permissions one). Files pi does write (truly empty, a BOM it
  strips before a valid object, an array it normalizes into an object) are not guarded.
- **The chooser asks before it destroys, and says what will be removed.** That single Enter was the
  only destructive path in the feature without a confirmation — even plain `X` (removing one package)
  asks — and it was invisible which declaration would leave the shared store. Enter on the `resolve`
  and `gap` sub-screens now opens a confirmation step (`ExtState.confirm`): the second Enter starts
  `resolving`, `↑↓` to another source drops the confirmation, `Esc` closes the sub-screen. Before
  applying, the info panel names the registry entry of that package
  (`ext.conflict.in-store`), the declarations `pi remove` will take out of `<store>/settings.json`
  (`ext.conflict.will-remove`) and what `pi install` will add (`ext.conflict.will-install`) — computed
  by the same `pkgIdentity` filter as `doResolveConflict`, so the panel cannot promise something else.
  A declaration in the group whose identity differs from the group's is marked «these are different
  packages» (`ext.conflict.foreign`, helper `foreignSources`): the group is keyed by identity, so the
  marker is a guard against sliding back to short-name grouping, which would delete another
  publisher's package.
  Long lines of these panels wrap within the column width instead of being truncated: the
  `ext.gap.apply` hint (51 cells) did not fit the 48 cells of a 100-column terminal, and long
  `git:` sources in «Currently in the store / Leaving the store» were cut mid-word — the meaning
  was lost exactly where the destructive action is described. Info-panel lines (`pushInfoLine` +
  `wrapVisible`) now wrap at the right column width; frame tests pin widths 100 and 72.
- **The conflict group and every package counter are keyed by package identity, not by a short
  name.** pi distinguishes installed packages by `getPackageIdentity`: for npm the scope is part of
  the name, for git it is `host/path` without a ref. So `npm:pi-open-tui` and
  `npm:@wangjq4214/pi-open-tui` are two different packages (they live in different
  `npm/node_modules/` directories), not two sources of one name. The old key (last segment of the
  declaration, `@` stripped) treated them as one package, so `S` would have removed one
  publisher's package from the shared root and installed the other publisher's package into every
  environment of the group. Now `settings.packages` declarations, the `<store>/settings.json`
  registry, the «N envs» counter, the orphan marker and the conflict are all compared through
  `pkgIdentity` (`npm:<scoped name>`, `git:<host>/<path>`, `path:<declaration>`), and
  `rewritePackages` takes an identity and never touches another package's declaration. Only
  different declarations of the same package are a conflict: a pinned version against the floating
  one, a ref against HEAD. Fixed along the way: `npm:pkg@1.2.3` looked for
  `npm/node_modules/pkg@1.2.3`, so a pinned package disappeared from the tab altogether.
- Tests: `test/store.test.ts` (root link states, enable/disable/rollback, store snapshots,
  `rewritePackages` by identity — another package's declaration is left alone),
  `test/catalog.test.ts` (a pinned version and a scoped name resolve to their
  `node_modules`),
  `test/environments.test.ts` (`rootLinks`, `missingPackages`, `packageConflicts`, `conflictSources`,
  `storePackageUsage`, `storeOrphanNames`), `test/env-cache.test.ts` (registry and shared manifest in the signature),
  `test/state-ext.test.ts` (the `S` sub-screen: conflict-only opening, the cursor over unique sources,
  `resolving` as a process screen), `test/render-ext.test.ts` and `test/render-store.test.ts` (the tab as the store registry, the
  form row aggregate, the conflict hint and the chooser frame), `test/run-side.test.ts` (operations in the store directory, the combined
  storage dialog, the install queue, one `doResolveConflict` per transition), `test/app-store.test.ts`
  and `test/app-main-row.test.ts`
  (a real `run()`: `PI_CODING_AGENT_DIR=<store>`, the main agent linked on first enable, a conflict
  resolved end to end — declarations on disk, `pi remove`/`pi install` arguments, `Esc` mid-operation).

### Shared artifact roots (slice 2b)

- **The artifacts of an environment are shared too.** `extensions/`, `skills/`, `prompts/`,
  `themes/` and `agents/` join `npm/` and `git/`: `STORE_ROOTS` is now seven roots derived as
  `[...PACKAGE_ROOTS, ...ARTIFACT_ROOTS]` — the roots are listed in one place, helpers
  `isArtifactRoot` and `isComposedRoot` (which four roots have a composition of `settings.<root>`
  entries), enabling storage links all of them onto `<store>/<root>`, `R` repairs all of them,
  and disabling hands each root back as a
  copy. pi reads those roots through a symlinked agent directory (verified on 1.6.1 and 1.7.0 by
  running `DefaultPackageManager.resolve()`/`resourceLoader()` from the installed dist), so no
  feature ticket against pi is needed; the note «Extensions are skipped … Run `pi update
  --extensions`» only concerns package roots, which pi-env never runs against artifact roots.
- **Visibility is kept by pi's own composition entries, not by copies.** pi treats an item of an
  artifact root as visible when none of that root's settings entries match its path, and an entry
  resolves relative to the agent directory. So an environment that enabled the store keeps its
  previous set with entries written by pi-env (`disableEntry`), and never with store-absolute
  ones — an absolute path of another root never matches, and the shared artifact would stay
  visible. The entry names an item the way pi *matches* it, not the top-level directory:
  `artifactItems` returns the entry file of a directory extension (`extensions/pkg/index.ts`, per
  pi's `resolveExtensionEntries`) and the directory that directly holds `SKILL.md` for a skill
  (`skills/nested/inner` for a nested skill, per `collectSkillEntries`) — a plain
  `-extensions/pkg` or `-skills/nested` matches nothing and silently leaves the shared artifact
  enabled. A picker mark may name the top level, so selection is compared by item path and by top
  level (`compositionOf`, `coversItem`), and a mark that came from the shared catalog is saved
  verbatim instead of being folded into a directory name. On enable pi-env snapshots what the
  environment had, and on save the marks of the form become entries. pi-env itself only emits
  `+path`/`-path`, but it does not destroy what the user wrote: `!pattern` globs, `+path`
  force-includes and ordinary path entries survive enabling and saving, and pi-env recomputes only
  its own `-<item>` disables. A `!` entry is read the way Pi reads it — a glob against the resolved
  file, its parent directory and its base name, with `+`/`-` exact paths applied after the
  exclusions — so an item the user hid with a glob stays hidden after the store is enabled, and
  marking it in the form adds `+<path>` instead of a duplicate `-`. The glob subset Pi uses
  (`**`, `*`, `?`, `{a,b}`, `[abc]`, no dot matches) is checked against Pi's own `minimatch` by
  enumeration. Object entries of `settings.<root>` are still not read.
- **An artifact that is in the shared store but was not in this environment does not appear on
  its own.** After an environment's content moves in, every other linked agent (the main agent
  included) gets a disable entry for the newly moved items (`markAddedForOthers`) — and only for
  the items that really moved (`RootMover.moved`): marking an item whose name was taken would
  remove that item from its owner. A completed partial link does not rewrite the entries of roots
  that were already linked, so the repeat is idempotent.
- **A busy artifact name is never overwritten, and nobody silently sees someone else's file.**
  While the store already has that root, a second environment merges item by item: free names move
  into the store, occupied ones stay untouched and the copy goes to
  `<store>/<root>.from-<env>-<ms>`, and the environment is marked `⚠` with the list
  (`EnvDetails.artifactConflicts`, `storeRootConflicts`, `envs.problem.artifact`). The owner of the
  name keeps seeing its own item; the environment that lost the name gets a disable entry for it,
  because under that name the shared catalog now holds a foreign file while its own copy is in the
  snapshot. The whole directory move (the first enable) stays intact for artifact roots, so an
  enabled environment never receives a foreign artifact as an "own" file. The `⚠` lasts only while
  the name is still occupied in the shared catalog — resolving the conflict by hand clears the
  marker — and the conflict snapshots are pruned to the five newest per root and environment
  (`pruneRootSnapshots`), so repeated enables no longer accumulate copies forever.
- **A conflict snapshot belongs to exactly one environment.** Snapshot names are parsed exactly
  (`parseStoreRootSnapshot`: root, environment, and the milliseconds in the last `-<digits>` group),
  never looked up by the prefix `from-<env>-`. The clone screen names its copy `⟨name⟩-copy`, and a
  prefix lookup gave `dev` a warning for `dev-copy`'s snapshot and — worse — pruning deleted those
  foreign copies. Pruning also never removes the last copy of a still-unresolved name: while the
  shared catalog holds a foreign file under that name and no newer snapshot has the environment's
  copy, the snapshot survives, so pruning can no longer destroy the only copy of an artifact along
  with its warning. Growth stays bounded — one newest copy per unresolved name, resolved names beyond
  the window are removed.
- **The owner key in a snapshot name distinguishes environments.** The environment part folded
  `[/@\\s]`: as a regex literal that class is `/`, `@`, a backslash and the letter `s`, so every `s`
  in a name became `-`. `asb` and `a-b` then shared one key, which brought back the bug the previous
  fix had just closed - one environment got another's conflict `⚠`, and pruning deleted foreign
  copies. The class is now exactly `/`, `@` and whitespace. Snapshots that builds of this unreleased
  branch already wrote under a mangled name stay inert: they mark nothing, are never pruned and touch
  no other environment. Pruning also runs on every merge instead of only after a conflict, otherwise
  history whose conflicts were resolved waited for the next occupied name to disappear.
- **`agents/` is shared as a folder and no longer pretends to have a composition.** pi's
  `RESOURCE_TYPES` are `extensions`, `skills`, `prompts` and `themes`: it never reads `<agent>/agents`
  and never applies `settings.agents`. Running `DefaultPackageManager.resolve()` from pi 1.7.0 on a
  fixture holding `agents/sub/` and `agents/loose.md` with the entries `-agents/sub` and
  `-agents/loose.md` returned nothing from `agents/` and changed nothing, while `-skills/alpha` did
  take effect. The folder is still shared as a whole - link, per-name merge, snapshot and `⚠` for an
  occupied name - but pi-env writes no composition entries for it, and the environment info panel
  says the folder is shared wholesale (`envs.artifacts.agents`).
- **Renaming an environment keeps its conflict history.** The store snapshots are renamed together
  with the directory (`renameStoreRootSnapshots`). Before, renaming dropped the `⚠` of a live
  conflict, left the copies unowned and hid them from pruning.
- **A snapshot belongs to an agent's directory, not to a name.** The owner key used to be the
  directory basename, so the main agent (`PI_CODING_AGENT_DIR`, by default `~/.pi/agent` — basename
  `agent`) and an environment `<root>/agent` shared one key: renaming the environment moved the main
  agent's snapshots under the environment's key, and the main agent silently lost the `⚠` of its own
  live conflict together with the pruning window of its copy. Now one key — `storeAgentKey(dir)`,
  i.e. `<basename>.h<6 hex digits of the absolute path>` — labels a snapshot (`rootsOwn` /
  `mergeRootContents`), is looked up by `storeRootConflicts` and the environment scan, is honored by
  `pruneRootSnapshots`, and is recomputed from the old directory to the new one on rename. The hash
  also keeps one directory at one key in any role: an environment that is also the main agent must
  still find its own snapshots. Snapshots already written under a bare-name key stay inert (no
  marker, no pruning) and are not migrated — a name key is ambiguous, `asb` could have been folded
  from `a-b`.
- **The glob boundary is stated where it is enforced.** The supported subset - `**`, `*`, `?`,
  `{a,b}`, `[abc]` and `\`-escaped literals - is pinned by a golden table of
  pattern/path/expected rows captured once from the `minimatch` of pi 1.7.0 (`test/glob-golden.ts`,
  no runtime dependency). extglob groups (`?(`, `*(`, `+(`, `@(`, `!(`) are detected by
  `globSupported` and never reported as a match, and an exclusion pi-env cannot read is never relied
  upon: an unmarked item still gets its `-`, a marked one gets `+`.
- **Package snapshots are pruned, and an environment deleted forever leaves nothing behind.**
  `<store>/npm.from-<agent>-<ms>` and `git.from-…` — the redundant copy of an environment's own
  package tree, written whenever the shared package root was already filled — grew without any
  bound. `prunePackageSnapshots` keeps the five newest per (root, agent) pair and runs before the
  copy is moved in, for any state of the shared root: while the fresh copy is not in the store yet,
  no pruning can delete the very copy `own.undo` must give back on rollback (older snapshots can
  carry an `at` newer than “now” — a clock change, a `<store>` restored from a backup or from another
  machine), and a free shared root still has to shrink the history the pair accumulated earlier.
  When the shared root is busy, one window slot is reserved for the copy about to be created. The «never delete the last copy» guard that artifact snapshots need cannot exist for
  package roots: their top-level names (`node_modules`, manifests) are always occupied in the
  shared catalog, so the guard would delete nothing — and the function refuses artifact roots, so
  the guarded path stays the only one. `pruneAgentSnapshots` removes the whole history of an
  environment whose trash entry was deleted forever (pruning is tied to enabling, which a deleted
  environment never does again), bounded on both sides: `minAt < at <= maxAt`, where `maxAt` is the
  deleted entry's timestamp (an environment that later took the same name lives at the same path and
  carries the same owner key) and `minAt` is the newest timestamp of the trash entries with that name
  that remain. Without the lower bound, deleting the newest entry forever destroyed the history of an
  environment still sitting in the trash — the copy of an artifact that never moved into the shared
  catalog, and its `⚠`. A sibling entry without a timestamp (only a hand-edited `.trash` name gives
  that) disables the cleanup: its age cannot be determined and the copy may be the only one. While
  the environment sits in the trash its snapshots stay — restoring must bring the conflict history
  back.
- **The conflict `⚠` belongs to the link, not to the snapshot.** `storeRootConflicts` is filtered
  by the link state of each root: an environment that switched the store off lives on its own
  copies again and no longer shows the marker (nor the `envs.problem.artifact` line) for names
  occupied in a shared catalog it does not read. The snapshot itself is kept, so enabling again
  reports the same conflict, and a broken link still shows it — `R` repairs links, not content.
- Tests: `test/artifacts.test.ts` (entry parsing, pi's matching semantics, item detection per root,
  `compositionOf`, ordinary `+path` entries are preserved, `!` globs and the `!` → `+` → `-`
  precedence, `globSupported` and escaped literals), `test/glob-golden.ts` (the `minimatch` golden
  table), `test/store.test.ts`
  (seven roots on enable/repair/disable, `mergeRootContents` conflict and snapshot,
  `storeRootConflicts` including the freed-name case, `pruneRootSnapshots`,
  `storeAgentKey` and the separate markers/pruning/rename of the main agent and an environment with
  the same basename `agent`),
  `test/create.test.ts` (a linked environment writes entries instead of files, `updateEnvironmentAt`
  keeps shared files), `test/environments.test.ts` (`artifactConflicts`, `⚠`), `test/app-store.test.ts`
  (a real `run()`: seven roots linked, visibility preserved by entries, a busy name goes to the
  snapshot with a status line and `⚠`, saving a linked form deletes nothing shared, completing a
  partial link changes nothing, the user's `!` and `+` entries survive enabling and saving and a
  glob-hidden item stays hidden, renaming an environment keeps the conflict marker and moves the
  snapshots, `agents/` is shared without composition entries), `test/environments.test.ts` (the
  conflict marker disappears once
  the name is freed, and the main agent and an environment both named `agent` keep separate markers
  and separate histories; `⚠` is absent while the root is `off` and returns when the root is
  symlinked again, and stays for a broken link), `test/app-trash.test.ts` (a permanently deleted
  environment loses its snapshots of every root, while another environment's and a newer same-named
  one survive; an environment in the trash keeps them), and the PTY regression now checks all seven
  roots plus the main agent's disable entries (83 checks).

### Cursor of the environments list

- **«Trash (N)» is reachable again.** The environments list numbers its rows by the whole list —
  the main agent is one of them — while the reducer counted only the real environments
  (`realEnvNames`). With the main agent as a separate row the screen had one row more than the
  reducer knew about: ↓ stopped on «Create», «Trash» was unreachable, and Enter opened the action
  one row above the cursor (the last environment opened the create form). `ReducerCtx.envNames` is
  now the row space (main entry included) and `ReducerCtx.realNames` — the names for uniqueness
  checks (`realNamesOf`), which is what `realEnvNames` had always been used for.
- Tests: `test/app-main-row.test.ts` (a real `run()` cycle: ↓ reaches «Trash (2)» and Enter opens it,
  Enter on «Create» opens the form and not the trash), `test/state.test.ts` (the row/Enter mapping
  with a separate main row), `test/state-clone.test.ts` (the cursor lands on the copy by row, the
  copy name is validated against `realNames`), `test/state-trash.test.ts` (after a restore the cursor
  stays on the «Trash» row when the main agent is a row of its own). Each new test is verified to be
  red on `45cc9a4` and red again under a mutation that puts the old index space back.

### A rebuilt binary stays runnable

- **`pi-env` no longer answers «Permission denied» after a rebuild.** `tsc` never sets the executable
  bit on the file it emits, while `bin` points straight at `dist/index.js` — and a tree linked with
  `npm link` runs exactly that file, so `rm -rf dist && npm run build` left the global command
  non-executable. `chmod +x dist/index.js` is now part of the `build` script, and `test/ci.test.ts`
  checks both the script and the mode of the built bin.

### Letter shortcuts: one case for both registers

- **The hint now tells the truth about case.** The screen prints «E — edit», «C — create a copy»,
  «X — delete», «R — refresh», but `Shift+E` arrives from the terminal as `'E'`, so capital `E`
  and `C` did nothing at all, while `S` and some `R` sites accepted only the capital form: eleven
  letter comparisons across five files each interpreted case their own way. They are replaced by
  one predicate, `hotkey(action, letter)` in `src/keys.ts` — a letter shortcut is compared
  case-insensitively. Typed input is untouched: what keeps `E` inside a name field, a clone name,
  a package search or the MCP form is the existing guards (`sub`/`ext`/`mcp`/`trash`/`clone`, the
  current tab), which were not changed by a single character.
- Tests: `test/keys.test.ts` (the predicate: both registers, cyrillic look-alikes and service
  actions are not shortcuts), `test/app-keys-case.test.ts` (a real `run()` cycle: `E`/`e` open the
  edit form, `C`/`c` the clone sub-screen, `R`/`r` repair the store link, capital letters typed in
  a name field stay letters, and on a sub-screen or another tab they stay non-hot), parity tests in
  `test/state.test.ts`, `test/state-ext.test.ts`, `test/state-update.test.ts`,
  `test/state-trash.test.ts`, `test/state-create-mcp.test.ts`. The PTY regression of the built
  binary (`demo/ptycheck.py`) now types its edit-form step as capital `E` — on the old code that
  take fails on this step, which proves the check is not vacuous.

### Text fields: typing is not ASCII-only

- **A typed character now reaches the screen.** `isPrintable` (`src/state-mcp.ts`) accepted only
  `0x21..0x7e`, so a Cyrillic letter in an environment name, a clone name, a package search or an
  MCP form field disappeared without a trace: the frame did not change and nothing was said, which
  reads as a dead keyboard — the same class of defect as a shortcut whose hint the code ignores. The
  predicate now takes any single keypress that is not a control code. The terminal layer
  (`src/terminal.ts`) has always decoded UTF-8 itself, so Cyrillic, accented Latin, CJK and
  characters outside the BMP reach the field and show up in the frame. Service actions (`enter`,
  `space`, `backspace`, arrows — several code points each) and control codes stay non-characters,
  and the caret advances past the whole inserted character.
- **The caret moves and deletes by code point, not by UTF-16 block.** A character outside the BMP is
  two code units, so deleting one block after an emoji left a lone surrogate in the field
  (`isWellFormed()` became false, the frame drew replacement glyphs instead of the character, and an
  invisible remainder kept a package search from matching), and `←` could put the caret inside the
  pair so the next keystroke cut the character in half. `src/text.ts` — `clampCaret`, `caretPrev`,
  `caretNext`, `backspaceBefore` — is now the single place where a text caret moves: clone name,
  form name, MCP form fields and both package searches. Backspace erases the character before the
  caret; in the MCP form it used to erase the last character of the value no matter where the caret
  stood.
- **A limit and an invisible character answer too.** Reaching the name limit used to drop the
  keystroke without a trace: the frame did not change and nothing explained it. The field now answers
  «Name: at most 40 characters» (`err.name-too-long`), and the limit counts characters — code points —
  not UTF-16 blocks, so an emoji costs one rather than two. Separators and format code points (NBSP,
  soft hyphen, zero-width space, U+2028, ideographic space) are not printable either: the predicate
  takes the Unicode categories `\p{Cc}\p{Cf}\p{Zs}\p{Zl}\p{Zp}` instead of a numeric range, which let
  those through, and in a field without validation — the package search — an invisible remainder
  emptied the list with no reason given. They behave the way the space key does.
- **The reason comes from validation, not from an input filter.** Names of environments and MCP
  servers stay restricted where the filesystem and `pi` require it: Enter or «Save» answers with
  «Name: Latin letters, digits, "_" and "-" only» (`err.name-invalid`, `err.mcp-name-invalid`)
  instead of the field silently dropping the letter.
- Tests: the `isPrintable` matrix in `test/state-mcp.test.ts` (non-ASCII passes; service actions,
  space, `0x7f`, C1 and object actions do not) plus a cyrillic MCP name rejected on submit, and the
  caret boundary — `test/text.test.ts` walks every caret position of a string with two emoji and
  asserts that neither a step, nor a clamp, nor a delete splits a surrogate pair; the same boundary
  is asserted per field (clone name, form name, MCP name, both package searches). Mutating the step
  or the deletion back to one code unit, and mutating `+ action.length` into `+ 1`, each drop a test
  in every one of those fields. The name limit is covered for the clone, the form and a real `run()`
  frame (the reason is visible, no copy starts) and `charCount` for character counting; putting the
  numeric range back into `isPrintable` drops the matrix plus the MCP-name and package-search field
  tests. Also `test/state-clone.test.ts` (cyrillic in the clone name,
  `err.name-invalid` on Enter, a character outside the BMP kept whole with the caret behind it), `test/state.test.ts` and
  `test/state-ext.test.ts`/`test/state-create.test.ts` (cyrillic in a form name and in a package
  search), `test/render-clone.test.ts` (the frame invariant on a name with cyrillic and a character
  outside the BMP), `test/app-keys-case.test.ts` (a real `run()` cycle: the typed cyrillic is visible
  in the frame and Enter prints the reason without copying anything). The PTY regression types
  cyrillic into the clone name field of the built `dist/index.js`: the frame must show
  `e0-copyхплохо` and Enter must print the reason. Put the old ASCII range back and the run breaks at
  that step — the name stays `e0-copy` and the clone really starts — so the check is not vacuous.

### Escape sequences: no junk in text fields

- **`Delete` no longer types `~`.** After `ESC [` `parseKeys` (`src/terminal.ts`) recognized only
  the arrows `A`..`D` and dropped the rest one byte at a time, printing whatever was left as
  characters: `Delete` (`ESC [ 3 ~`) and `PageUp` (`ESC [ 5 ~`) inserted `~` into a value,
  `Shift+Right` (`ESC [ 1 ; 5 C`) — `;`, `5`, `C`, and a terminal reply (`ESC [ ? 1 ; 2 c`) — `1`,
  `;`, `2`, `c`. The environment name, the clone name, the package search and the MCP form fields
  ended up holding characters the user never pressed, and the refusal on Enter («Name: Latin
  letters, digits, "_" and "-" only») looked like a lie. Same class of dishonest input as the
  letter-case and the non-ASCII cards fixed.
- **CSI is read to its end.** Parameter bytes (0x20..0x3f) accumulate in `PrevState.csi` and
  survive chunk boundaries; the final byte (0x40..0x7e) closes the sequence. `~` keys 1..8 give
  `home`/`insert`/`delete`/`end`/`pageup`/`pagedown` (a modifier sits in the second parameter and
  does not change the key — `ESC [ 3 ; 5 ~` is still `Delete`), `H` and `F` without parameters give
  `home` and `end`, `A`..`D` without parameters give the arrows. Everything else — modified arrows,
  CUP/ED/EL masks (`ESC [ 1 ; 2 H`, `ESC [ 2 J`, `ESC [ K`), focus events, the kitty protocol and
  terminal replies — gives nothing. No byte of a CSI becomes printable. A new ESC or a control byte
  inside a CSI aborts the broken sequence, and the byte that aborted it is parsed again as ordinary
  input: otherwise `ESC [ 3` followed by Enter, Tab, Backspace or a UTF-8 character lost that key
  press with the sequence. ESC also aborts an unfinished UTF-8 run, which used to
  survive to the next stdin read and fuse with the next character's first byte (a phantom in the
  field).
- **The named keys are not bound to anything yet.** `delete`, `insert`, `home`, `end`, `pageup`,
  `pagedown` reach the reducer and no screen handles them: the key does nothing instead of corrupting
  a value. That is safe by construction — `Key = ControlKey | string`, `isPrintable` requires exactly
  one code point and `hotkey` one Latin letter, so a long action name becomes neither a field
  character nor a hotkey. Binding them (say `Delete` = delete the character after the caret) is a
  separate task.
- **A lone `ESC` at a chunk boundary is pending, not junk.** The parser cannot decide on its own
  whether an `ESC` ending a chunk is the Esc key or the start of a sequence split across two stdin
  reads (a slow channel — ssh, a slow paste). `PrevState.esc = 1` survives between calls and the
  next chunk continues the sequence from the same state: `ESC` + `[ 3 ~` in two reads is `delete`,
  not printable `[`, `3`, `~`. If no bytes arrive within `ESCAPE_TIMEOUT_MS` (30 ms, the
  `escape-time` range of readline/terminfo), the `Term` layer timer resolves the pending as the Esc
  key through the pure `flushEsc` — `parseKeys` stays pure and holds no timer. Cancelling the timer
  on a new chunk is a reference safeguard: `flushEsc` with `prev.esc !== 1` is a no-op, so even a
  stale timer cannot emit an extra `esc`; `stop()` cancels the timer.
- **Tests.** The matrix in `test/terminal.test.ts`: `~` keys and `H`/`F` → a named action; modified
  arrows, CUP/ED/EL masks, focus, kitty and CSI u → empty `keys`; parameters carried across chunks;
  an aborted CSI (and the byte that aborted it: `ESC [ 3` + Enter → `enter`, + `я` → `я`); 200
  parameter bytes; ESC aborting an unfinished UTF-8 run. Review follow-ups: the `ESC [ 1 ~` → `home`
  mapping is in the matrix (deleting it from the map used to pass green), and «drop the byte that
  aborted the CSI» now drops a test too. `test/csi-input.ts`
  lists the sequences, and each of the five fields (clone name, form name, the package search in the
  form, the “Extensions” tab search, the MCP form fields) gets a chain test: bytes → `parseKeys` →
  `reducer` → the value did not change. Mutating the parser back to `A`..`D`-only drops 12 new
  asserts and all five fields; mutating «ESC does not reset the UTF-8 run» and «`csi` is not carried
  across chunks» each drop one test. The PTY regression types `ESC [ 3 ~`, `ESC [ 1;5C` and
  `ESC [ 5 ~` into the clone name field of the built `dist/index.js`, and `csi_checks` is a negative
  check: the stream never shows `e0-copyхплохо` immediately followed by `~`, `;`, `5` or `C` (a
  positive marker would not catch the junk — a name with junk contains the marker as a substring).
  Put the old fallthrough back and the run fails with «кадр показывает «e0-copyхплохо~»», so the
  check is not vacuous. The ESC chunk-boundary tests: pending carry-over, «split == whole»
  equivalence, `flushEsc`, and the `Term` timer on a fake stream (a lone `ESC` → `esc` on timeout;
  a continuation chunk cancels the timer; `stop()` cancels it). The PTY regression types `ESC` +
  the `[3~` tail as two separate records (pause shorter than the escape delay) and `csi_checks`
  counts `[` among the junk bytes; putting the old end-of-chunk `esc` emission back drops six tests
  and fails the PTY run (the clone screen closes and Enter launches pi), while «do not arm the
  timer» drops the timeout test.

### SS3: application-mode arrows and F1..F4 no longer type letters

- **F1 no longer types `P`.** After `ESC`, `parseKeys` (`src/terminal.ts`) recognized only `[`
  (CSI), so SS3 — `ESC O` plus a final byte — fell apart: F1 (`ESC O P`) gave `esc` + `P` (the
  `O` was swallowed by the ESC+character rule), and application cursor mode arrows (`ESC O A`,
  `ESC O B`, …) gave `esc` + `A`. In a sub-screen the `esc` closed it and the letter reached the
  next screen; where there is no sub-screen it was the same junk in a field value that the
  escape-sequences card fixed.
- **SS3 is consumed like CSI.** `ESC O A`..`D` give `up`/`down`/`right`/`left`; any other final
  byte (`P`..`S`, F1..F4 and the rest of 0x40..0x7e) gives nothing. Parameters do not accumulate
  and no byte of the sequence becomes printable. Alt keys are sent as ESC + character, so SS3 is
  accepted only when `ESC`, `O` and a single final byte come one after another: `ESC O` without a
  following final byte is handled as before (esc, the character swallowed by the ESC+character
  rule), and nothing past the final byte is eaten.

### Bound keys: Delete, Home, End, PgUp, PgDn

- **Named escape actions now do something.** `parseKeys` already emitted `delete`/`home`/`end`/
  `pageup`/`pagedown` (the «junk in fields» card made sure they never become printable), but no
  screen handled them. Now: `deleteAfter` (`src/text.ts`) — the mirror of Backspace that erases the
  codepoint AFTER the caret (surrogate pairs whole, no-op at end of line and on empty value); in
  the three caret fields (clone name, environment form name, MCP form fields) Delete erases the
  character after the caret and Home/End moves the caret to the start/end of the value (in the main
  agent's name the caret moves, but Delete does not erase the non-editable name). In fields without
  a caret (catalog search — the extensions tab and the install window) Backspace already erased
  «before the caret» = end of string, so Delete/Home/End leave the query untouched — the boundary is
  pinned by a test in each of the five fields.
- **PgUp/PgDn walks a list by a page.** `pageJump` (`src/state.ts`, `PAGE_SIZE` = 10) clamps at the
  edges (no wrap-around, unlike the arrows): tab lists, the environment form rows and its pickers
  (tools, models, the MCP list, the pi.dev catalog), the MCP add form, the trash sub-screen, the
  resolve/gap sub-screens and the «Update» tab. On confirmation screens (`confirm-orphans`, MCP
  `confirm-remove`) the machine hands the page to the common machine, and a `reducerMain` guard
  keeps the hidden list cursor (`selected`) from moving — it would resurface after the screen closes
  and Enter would act on another row.
- **The mutations are not vacuous.** «Delete == Backspace» drops 5 tests across four files (`text`,
  `state-clone`, `state-create`, `state-mcp`); removing the guard drops its test (`state.test.ts`).
  `insert` stays unbound.

## [0.2.6] — 2026-11-19

### Responsiveness of long operations

- **A long `pi` command is no longer a frozen screen.** `pi install`/`update`/`remove`,
  `pi mcp add` and `pi mcp list` run in the background while the interface keeps responding: the
  screen that owns the operation shows an elapsed counter «⏳ N s» (`src/ticker.ts` ticks once a
  second, `run.ts` converts `opStartedAt` into whole seconds as `AppState.opSeconds`, `render` and
  `sections` only print it and stay pure). `⏳` is in `WIDE_CHARS`, so the column borders stay put
  on both 1-cell and 2-cell terminals.
- **`Esc` interrupts the process that owns the current screen.** The set of such screens is
  `busyProcessView`/`PROCESS_VIEWS` (installing/updating/removing in the “Extensions” tab and in the
  environment form, submitting an MCP addition, removing an MCP server); the hint on those screens
  changed from «Esc — back» to «Esc — cancel» (`hint.kill`). Cancellation travels as an
  `AbortSignal` through `runCmd`, so the child is really killed: processes are launched
  `detached` and the whole process group is signalled, which also takes the grandchildren with it.
  Filesystem operations (copying an MCP entry, moving an environment to the trash) are not affected.
- **`Ctrl+C` still exits, but never leaves orphans.** Before breaking the loop, the cycle aborts
  every unfinished process of the run (`cancelAll`). The live MCP check (`pi mcp list`) keeps its
  counter but is deliberately not `Esc`-cancelable.
- **A timeout is no longer an anonymous failure.** `CmdResult` distinguishes `cancelled`,
  `timedOut` and the `timeoutMs` the command was started with, and `cmdFailureText` turns them into
  a status line: «Cancelled: <package>», «<package> did not finish within 300 s — stopped» or the
  command's own `stderr`.
- Tests: `test/cmd.test.ts` (abort → `cancelled`, a timeout that is distinguishable from a
  cancellation, the whole process tree killed), `test/pi-actions.test.ts` (the signal reaches every
  wrapper, failure texts), `test/ticker.test.ts` (the timer chain), `test/app-cancel.test.ts` (the
  real `run()` loop: `Esc` cancels `pi mcp add`, the status says «Cancelled», the frame shows
  «⏳ 0 s», `Ctrl+C` leaves with the process aborted).

### Environment snapshot cache

- **`scan()` and `listTrash()` run once per action.** The environment list, its details and the
  trash used to be re-read several times per key press (in `applyKey`, in the repaint, in the
  reducer context). `src/env-cache.ts` keeps one snapshot guarded by a stat signature — the root
  mtime, every environment directory, its `settings.json`, `mcp.json`, `extensions/` and `skills/`,
  plus the `.trash` directory; the snapshot is re-read when that signature changes or when pi-env
  invalidates it itself. Every mutation invalidates: creating, saving or renaming an environment,
  trash operations, MCP edits, the return of the child `pi`, and the end of any external command
  (success, failure, cancellation or timeout). An unreadable root is never cached.
  Measured on 50 environments: `scan()` 1.425 ms → `cache.get()` 0.429 ms, one scan per 20 `get()`.
- Tests: `test/env-cache.test.ts` (signature of a real tree, cache hit, invalidation, an unavailable
  root not sticking), `test/run-side.test.ts` (every mutation calls `invalidate`).

### Environment cloning (`C`)

- **A variation of an existing environment no longer starts from scratch.** `C` on an
  environment row opens a «Clone environment» sub-screen with a prefilled name
  (`⟨name⟩-copy`): printable keys and Backspace edit it, `←`/`→` move the caret, `Enter`
  copies, `Esc` cancels, and `TAB` does not leave the screen. `Enter` copies the environment
  directory verbatim — `settings.json`, `mcp.json`, `extensions/`, `skills/`, the model files
  and any file the environment owns that is not in the main agent's catalog; nothing is
  rebuilt from the main agent, so custom files survive.
- Keys that collide with the tab hotkeys stay printable inside the name field: `e` types `e`
  instead of opening the edit form, `c` types `c` instead of starting another clone — `C` and
  `E` only act when the clone sub-screen is closed.
- While the copy runs the screen shows `clone.copying` instead of the Enter hint: an
  environment directory can be hundreds of megabytes and the copy is a blocking file
  operation of its own (not a child process), so the frame is painted before it starts.
- On success the cursor moves onto the copy and the status line shows
  `status.env-cloned`; an invalid, empty or already-taken name keeps the sub-screen open
  with `⚠` and the text, and touches no files. A copy that fails halfway is deleted, so no
  partial environment is left behind (`cloneEnvironment` in `src/create.ts`).
- The env details panel gained the `envs.hint.clone` hint. Tests:
  `test/create.test.ts` (`cloneEnvironment`: whole tree copied, taken/invalid names, a
  failed copy leaves nothing), `test/state-clone.test.ts` (sub-screen machine),
  `test/render-clone.test.ts` (frame and column borders on both width models),
  `test/app-clone.test.ts` (end-to-end `run()`: `C` → `Enter` → copy on disk; `C` on
  «Create»/«Trash» and on other tabs does nothing; a taken name reports in the status line).

## [0.2.5] — 2026-11-10

### pi.dev package catalog

- **Catalog strings are cleaned at the parser boundary.** The name, types, description and author
  read from `https://pi.dev/packages` go through `cleanText`: control characters (ESC included)
  are dropped, and line breaks, tabs and repeated spaces collapse into a single space. Before, a
  control character or a line break inside a description reached the frame: `visibleWidth` counts it
  as one cell, while the line break added a row to the frame — the layout slid and the line-by-line
  repaint diff was invalidated; an ESC in a package name would have moved the terminal cursor. A card
  whose name is only control characters is skipped, and an empty-after-cleaning description or author
  becomes `null` (the info panel draws no empty line). `src/catalog.ts` (`cleanText`/`cleanOrNull` in
  `parsePackageCatalog`), tests in `test/catalog.test.ts`.

### Diagnostics and the debug journal

- **A broken configuration is no longer invisible.** `settings.json` and `mcp.json` are read
  through `readJsonFileDetailed`/`readMcpServersDetailed`, which return the failure text along
  with the value, and `scan()` carries it in `EnvDetails` (`settingsError`, `mcpError`,
  `mcpSkipped`). An environment with such a problem gets a `⚠` next to its name in the
  environment list, its info panel shows `settings.json ⚠` (a broken file is no longer the same
  as a missing one) and the error text below. Before, a broken `settings.json` looked exactly
  like an environment without a model, and an unreadable `mcp.json` simply produced an empty
  server list.
- **`PI_ENV_DEBUG=1` writes `<root>/.pi-env.log`.** Failures that used to vanish into `catch {}`
  are logged instead: an unreadable root, every environment's broken settings/MCP file, a failed
  catalog reload, a failed pi.dev catalog download, a failed version check and changelog load.
  One line per problem (`2026-11-09 19:40:12 env demo: settings.json — …`), deduplicated by
  `(tag, text)` for the run — necessary because `scan()` runs twice per key press — and a log
  that cannot be written never breaks the app. Without the variable `run()` creates no files.
  `src/debuglog.ts` (`debugEnabled`/`formatLogLine`/`dedupedLog`/`fileLogger`), wired through
  `RunDeps.debugLog`.
- Tests: `test/debuglog.test.ts`, `test/app-debug.test.ts` (the real `run()` loop: the broken
  environment produces exactly one log line after several key presses), `test/render-envs.test.ts`
  (the `⚠` row keeps the frame exactly `height` rows wide `width` on 1- and 2-cell terminals).
  pi-env still does not repair configuration files — it only reports them.


## [0.2.4] — 2026-10-25

### Self-update: the «Update» tab

- **A sixth tab, «Update», appears only when a newer pi-env exists.** On launch the app makes
  one background request to `https://registry.npmjs.org/@devmaksi%2Fpi-env/latest`; when the
  registry offers a newer version, the tab joins the tab bar between «Settings» and «About».
  It shows the installed and the available version, how this instance was installed (`npm -g`,
  npx cache, pi package, source checkout, unknown — detected from the real module path) and the
  update command for that way; `Enter` copies the command to the clipboard (OSC 52), `R`
  re-reads the registry and the changelog. Below the commands — the changelog of the releases
  between the installed and the available version, in the interface language with a fallback to
  the other one.
- **The application never updates, downloads or restarts itself** — that is the design
  decision: pi-env shows the right command for your install method and nothing more. A source
  checkout is recognised and never queried against npm, `PI_ENV_NO_UPDATE_CHECK=1` switches the
  check off, and there is no cache and no Settings toggle (a failed check simply shows no tab).
- **The install method is read from the install itself:** a checkout is the directory whose own root
  holds `.git` (working tree, `npm link`, git worktree). A `.git` further up the path — a
  dotfiles-managed `$HOME` or a wrapper repository — no longer turns an npm install into a checkout,
  so those users keep both the check and the tab.
- **The tab bar adapts to the terminal width:** full names, then short names (`tab.*.short`)
  with a two-space separator, then «active tab N/M» — six tabs no longer overflow a narrow
  terminal. Long changelog lines wrap by visible width (`wrapVisible`); a word wider than the
  column is cut by cells.
- **Bilingual changelog:** `CHANGELOG.md` became the English canonical file, the Russian text
  moved to `CHANGELOG.ru.md`, and every release is written to both. `test/docs.test.ts` checks
  that the two files describe the same set of versions and that each README links its own.
- Tests: `test/selfupdate.test.ts`, `test/selfupdate-net.test.ts`, `test/state-update.test.ts`,
  `test/render-update.test.ts`, `test/app-update.test.ts` (the real `run()` loop: tab → Enter →
  copied command). The demo take pins `PI_ENV_NO_UPDATE_CHECK=1`, so the GIF never depends on
  the registry answer.

### MCP add form

- **Enumerated values change with arrows right on the row.** Changing «Type» or «Exposure»
  used to need two Enter presses and a jumping cursor: Enter opened the value list,
  `form.cursor` temporarily became an index in that list, Enter committed the value and put
  the cursor back on the form row. Now the cursor stays on the enum row, `←`/`→` cycle
  through the values and change them at once, `↑`/`↓` still move between rows, and Enter is
  only submit (the «Add» row). Same behaviour in the «MCP» tab and in the create/edit form;
  the right column hints «←/→ — value» while the cursor is on an enum row
  (`src/state-mcp.ts` — `MCP_ENUM_ROWS`/`enumValues`, the `select` UI field removed;
  `src/sections.ts`, `src/locales/ru.json`, `src/locales/en.json`).

### Environment trash

- **Deleting an environment is no longer `rm -rf`.** It used to be irreversible: a typo at
  the confirmation step cost the whole configuration. Now deletion moves the directory to
  `<root>/.trash/<name>@<unix-ms>` (`src/trash.ts`, `fs.rename` — one rename on one disk).
  The trash is the service folder `.trash`, and so it can neither be named an environment
  nor shadow one, `scan()` now skips directories starting with `.` (`validateName` already
  rejected such names).
- **The «Trash» sub-screen** in the environment list: a «Trash (N)» row after «Create»
  (always visible), entries as «<name> · date» (newest on top), an info panel for the
  selected one. Enter restores (refuses with a rename hint when the name is taken), X asks
  “delete X forever?” + Enter confirms, Esc cancels, TAB/Esc goes back to the list.
  `scan()` no longer treats a dot-prefixed folder as an environment, so `.trash` never
  shows up in the list.
- Deleting the same name twice produces a second trash entry (the newer one above);
  restoring takes the last one. Entries deleted forever cannot be restored — that is the
  only path to a real deletion.

## [0.2.3] — 2026-10-24

### Package showcase (npm, pi.dev)

- **Images and documentation links no longer 404 on the package page.** Showcases rewrite
  relative README paths into `https://cdn.jsdelivr.net/npm/@devmaksi/pi-env@<version>/<path>`,
  i.e. they serve them from the npm tarball instead of the repository. `files` used to hold
  only `dist` and `pi`, so `docs/demo.gif`, `docs/installation.md` and `docs/development.md`
  lived in the repository and were absent from the package: the demo GIF and the guide links
  on pi.dev and npm did not open (404) while everything was fine on GitHub. Now `docs` is in
  `files`; the tarball grew from ≈200 KB to ≈1.2 MB — almost all of it is the two demo GIFs
  (`demo.gif`, `demo.ru.gif`).
- **`CHANGELOG.md` and `AGENTS.md` links in README are absolute GitHub links:** those files
  stay in the repository and are not part of the package, and relative links broke the same
  way.
- **Showcase regression test:** `test/docs.test.ts` checks that every relative README link
  lands in `files`. The “works on GitHub, broken in npm” mismatch can no longer slip through
  silently.

## [0.2.2] — 2026-10-24

### Reliability

- **The terminal is restored on any failure.** An unhandled throw (for example saving into
  an environment you are not allowed to write: `EACCES`) or a rejected background pi command
  used to leave the terminal in raw mode on the alternate screen with a hidden cursor — the
  user lost their shell. Now the whole terminal section of the loop is wrapped in
  `withShutdown` (`src/shutdown.ts`): terminal output happens exactly once on a normal exit,
  an exception, a rejection from a background command and on `SIGINT`/`SIGTERM`/`SIGHUP`; a
  failure is reported by the `crash.terminal` line plus a stack in stderr (exit code 1).
  `start()/stop()` are idempotent, so a failure while a child `pi` owns the terminal writes
  no escape codes into its screen.

- **Publishing is gated by tests.** New reusable workflow `.github/workflows/tests.yml`
  (`on: workflow_call`): `npm ci` → build → `npm test` on Node 22 and 24 (`ubuntu-24.04`) —
  the single place where the check steps and the supported Node list live. `ci.yml` (push to
  `master`/`main` and pull request) and `publish.yml` (tag `v*`) now only call it, and the
  publish job got `needs: test`: a tag cannot reach `npm publish` while tests are not green.
  Previously `publish.yml` ran no tests, and pushing a tag does not trigger `ci.yml` — an
  unverified commit could get out.
- **Agreement between `engines`, the CI matrix and the docs** is guarded by the new
  `test/ci.test.ts`: the check matrix is not below `engines`, the reusable-workflow calls are
  in place and their own matrices are forbidden, `tests.yml` carries no extra permissions
  (`contents: read`, no `id-token`), and the publishing traps (`--provenance --access public`,
  `id-token: write`, `npm@11`, `ubuntu-24.04`) are not lost.

### Compatibility

- **Minimum Node is 22.19.0** (`engines` in `package.json` and `package-lock.json`,
  `README.md` and `README.ru.md`, `docs/installation.md` and `docs/installation.ru.md`,
  `docs/development.md` and `docs/development.ru.md`, `AGENTS.md`). pi itself requires the
  same: `@earendil-works/pi-coding-agent` 1.3/1.4 needs Node `>=22.19.0`; Node 20 has a
  separate legacy line for pi (dist-tag `legacy-node20` → 0.74.2). The CI matrix is 22 and 24
  instead of 20/22/24 — the active LTS lines.

### Rendering and performance

- **The frame is repainted by a line diff.** Every repaint used to clear the screen and draw
  the whole frame (4743 bytes for a 100×40 frame): visible lag when moving through a list and
  flicker while the pi.dev catalog loads. Now `diffFrames`/`paintFrame` (`src/diff.ts`)
  compare frames line by line (byte comparison, ANSI codes included) and write only the
  changed lines (CUP + `[K`): moving the cursor in a list 4743 → 1483 bytes per repaint
  (−69%), switching tabs 4366 → 3148 (−28%), and repainting identical state gives one repaint
  instead of three (14229 → 4743 bytes). A full frame remains where it is needed: the first
  frame, a change of `width`/`height`/`twoColumns`, a frame of a different layout and the
  return from a child `pi` (`Term.screenKnown()` is `false` again after `start()`); a frame of
  a different layout is detected by `frameKey`, not by eye.
- **`Term.paint` instead of a blind `clear()`.** `paint(full)` writes the screen clear itself,
  `paint(rows)` patches only changed lines, `screenKnown()` knows whether the current frame is
  drawn (right after `start()` and after returning from a child `pi` it is `false` again). The
  dead `Term.clear()` is removed; `Term` has no separate `clear()`. The frame must stay exactly
  `height` lines of a fixed visible width — otherwise the line diff is invalidated.
- **Throttle for long progress.** `src/throttle.ts` is a pure leading-edge throttle that
  collapses intermediate repaints into one window: the pi.dev catalog progress is drawn no more
  than once per `PROGRESS_THROTTLE_MS` = 70 ms, the final result without a delay
  (4163 → 325 bytes per repaint, −92%).
- **Measurement — `npm run bench`** (`bench/paint-bench.ts`, not shipped in `dist` or the npm
  tarball): real frames through the real `render()`, mode “full” (the old path: clear plus the
  whole frame) against “diff”, 100×40.
- Tests: `test/diff.test.ts` (line diff), `test/paint.test.ts` (`paint`/`screenKnown`),
  `test/throttle.test.ts` (collapsing progress repaints), `test/app-paint.test.ts` (the real
  `run()` loop on a fake terminal — how many bytes a repaint actually cost).

### Showcase and demo

- **English by default.** `README.md`, `docs/installation.md`, `docs/development.md` are
  English texts without a suffix, Russian moved to `README.ru.md`, `docs/installation.ru.md`,
  `docs/development.ru.md`; there are no `.en.md` files left in the repository and every one
  of the six documents has a language switch line. The showcase layout, the absence of the
  Russian GIF in the English README and the liveness of all relative links are guarded by the
  new `test/docs.test.ts`; `DOCS` in `test/ci.test.ts` moved to the new layout.
- **A demo GIF instead of a screenshot.** `docs/demo.gif` and `docs/demo.ru.gif` (883×739,
  42 frames, ~17 s, ~0.6 MB) — the same take in two interface languages; both READMEs embed
  only the GIF, `docs/screenshot.png` stayed the preview of the `pi` manifest. The take shows:
  the environment list → starting `dev-supo` (16 superpowers skills, 5 extension packages,
  `(strata) qwen3.8-flash…`) → `/quit` → starting `Test` (6 own skills, 0 packages,
  `(llama.cpp) Qwen3.8-27B`) → `/quit` → exit. Re-shooting is `npm run demo`: the Python 3
  stand `demo/` (PTY + asciinema cast + rendering through `agg`), pinning the language and
  `lastChangelogVersion` for the duration of the take (settings are restored byte for byte),
  checking that no pi-env is already open, a postmortem cast of a broken take, killing the
  whole process group on timeout, and tests `demo/test_ptycast.py` / `demo/test_capture.py`.
  `demo/` is not in package.json `files` — it does not get into the npm tarball.

## [0.2.1] — 2026-10-22

### Distribution and documentation

- **Listing in the pi.dev/packages gallery**: `keywords` gained `pi-package` (per the pi docs
  that is what makes an npm package available in the gallery), and the `pi` manifest got
  `skills` and `image` for the preview. The package can now be installed as a pi package:
  `pi install npm:@devmaksi/pi-env`.
- **The `pi-env` skill**: `pi/skills/pi-env/SKILL.md` — the agent can create environments,
  run them and explain the `settings.json`/`mcp.json` layout. The `pi/` catalog is added to
  `files`, the skill travels in the npm tarball.
- **CI**: `.github/workflows/ci.yml` — build and `npm test` on push to `main` and on pull
  requests, matrix Node 20/22/24 (previously Actions only had publishing).
- **README (ru/en)**: badges (version, npm downloads, CI, license, Node), the first screen
  rewritten — one-line pitch, quick start, a “why, when `PI_CODING_AGENT_DIR` already exists”
  section, a warning not to confuse it with `@earendil-works/pi-env`, tabs (MCP) updated and
  the CHANGELOG link refreshed.

## [0.2.0] — 2026-10-20 (changes after v0.1.2)

### New features

- **MCP — the «MCP» tab**: list of main-agent servers, info panel of the selected one,
  «＋ Add» (a 9-field stdio/http form: name, type, command, arguments, URL, variables,
  working directory, description, exposure) with validation, deletion with confirmation (X).
  Adding goes through `pi mcp add`, deletion is a clean `mcp.json` write (last entry → the
  file is removed).
- **MCP in the environment form**: the «MCP» row in create and in edit. In edit — the
  “environment + main” union: copying main-agent servers into the environment, removing
  environment entries, «Add new»; in create — marking servers from main, `mcp.json` is written
  together with the environment.
- **MCP in the environment details**: the environment info panel shows the servers of its own
  `mcp.json` (`catalog.mcp` / `details.mcp`).
- **«About» — supporting the author**: the «Support the author:» line and the link
  `https://boosty.to/devmaksi` (the URL on its own line — visible in narrow mode too).
- v1 limits (deliberate): `headers`/oauth/`timeout` only in a manual `mcp.json`; editing an
  existing server means remove + add; live connection status was deferred.

### Fixes

- **readJsonFile used to cut commas inside JSON strings**: the trailing-commas regex corrupted
  values like `{"a":"hello, }world"}` in a fully valid file. A string literal is now the first
  alternative — commas outside strings are the only ones touched.
- **Package skill collisions corrupted settings.json while editing**: two packages with a skill
  of the same name were indistinguishable in the form — `freshEdit` pre-marked both,
  `updateEnvironment` removed one by name, the unticked skill stayed as a directory and got
  back into settings.json. Skill identity is the environment's directory name
  (`envSkillDirName`: `pkg-b/dup` → `pkg-b-dup`) in create, update and freshEdit; `listSkills`
  returns unique names (`uniqueName`). Limitation: legacy `foo-2` directories in existing
  environments are not migrated.
- **The version in «About»** is no longer hardcoded (`pi-env 0.1.0`): it comes from
  `package.json`.

### Refactoring

- Shrinks from the audit (~−54 lines): a shared `readJsonFile` instead of three copies,
  `listEntries` instead of `listFiles`/`listDirs`, a shared `busySection` instead of
  `createBusy`/`extBusy`/`mcpTabBusy`, `basename`/`dirname`/`osHomedir` from standard modules
  instead of hand-written ones, a single `TEXT_ROWS`, `isPrintable`.
- `render.ts` split into sections (`renderCreate`, `renderExtTab`, `renderEnvList`,
  `renderSettings`, `renderAbout`, `renderFooter`); `render()` is only a dispatcher.
