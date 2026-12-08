# BadgeStyler v1.0.0 Distribution Architecture

**Status:** Proposed architecture  
**Contract:** [`DISTRIBUTION_CONTRACT_v1.0.0.md`](DISTRIBUTION_CONTRACT_v1.0.0.md)  
**Target:** Windows 10/11 x64, Equicord Desktop

This document describes a proposed architecture for producing and installing the BadgeStyler v1.0.0 prepared Equicord Desktop distribution. It separates current staging/build validation from packaging and installation components that do not yet exist. Requirements and support boundaries in the distribution contract remain authoritative.

## A. System overview

| Stage | Responsible component | Current state |
| --- | --- | --- |
| 1. Pin BadgeStyler and Equicord revisions | Release coordinator | `stageEquicord.mjs` requires full commit SHAs and validates them in isolated clones. |
| 2. Create isolated staging workspace | Release coordinator / `staging.mjs` | Owned workspace, protected-path checks and cleanup are implemented. |
| 3. Stage and validate BadgeStyler | `stageEquicord.mjs` / `staging.mjs` | Package, adapter, asset, lockfile and exact `badgeStyler` allowlist checks are implemented. `badgeStylerRB` is rejected. |
| 4. Build Equicord Desktop | Equicord `pnpm build --standalone` | E3.7 ran successfully at the pinned revision. |
| 5. Assemble and validate complete prepared payload | `scripts/release/assemblePayload.mjs` | Implemented in M2.1. It binds matching E3.3/E3.7 evidence and assembles the validated desktop ASAR with the pinned Equilotl executable. |
| 6. Generate embedded payload manifest | `scripts/release/assemblePayload.mjs` | Implemented in M2.1 as a deterministic payload inventory. It records integrity and build evidence; it does not authenticate itself. |
| 7. Build self-contained Windows installer | New installer application and packager | Not implemented. |
| 8. Generate and authenticate final release metadata | New release tooling | Not implemented; trust mechanism remains open. |
| 9. Run release acceptance tests | CI plus Windows test environments | No BadgeStyler release workflow exists. Required Windows 10 IoT LTSC and Windows 11 evidence is outstanding. |
| 10. Publish approved artifacts | GitHub Releases after human approval | No automated or completed v1.0.0 publication exists. |

The internal `badge-styler@1.0.0` tarball remains a build dependency. It is installed into the staged Equicord workspace and must not be a user-facing artifact. The prepared build must be generated from explicit, full source revisions in an isolated workspace; the developer's Equicord checkout is not a release workspace.

## B. Prepared Equicord payload

### Confirmed build behavior

At E3.7, `pnpm build --standalone` succeeded for BadgeStyler revision `bc58abb41a68b261b1f9f24c7b399fa18661e021` and Equicord revision `d4e64e006cc0c6172ff1069b598ddb76d9a94441`, using Node `26.14.0`, npm `11.21.3`, and pnpm `12.18.0`. The successful build evidence records 80 loaded assets, desktop renderer contribution, and `dist/desktop.asar`; it verifies that the ASAR's `renderer.js` matches `dist/desktop/renderer.js` byte for byte.

The pinned Equicord `scripts/build/build.mjs` defines desktop patcher, renderer and preload outputs (around lines 128–166), awaits the build loop (around line 230), writes `dist/desktop/package.json`, and packages `dist/desktop` into `dist/desktop.asar` (around lines 233–245). The recorded E3.7 `dist` inventory contained these desktop directory entries:

- `dist/desktop/`: `package.json`, `patcher.js`, `patcher.js.LEGAL.txt`, `patcher.js.map`, `preload.js`, `preload.js.map`, `renderer.css`, `renderer.css.map`, `renderer.js`, `renderer.js.LEGAL.txt`, and `renderer.js.map`.
- `dist/desktop.asar`.
- `dist/equibop/`: `main.js`, `main.js.LEGAL.txt`, `main.js.map`, `package.json`, `preload.js`, `preload.js.map`, `renderer.css`, `renderer.css.map`, `renderer.js`, `renderer.js.LEGAL.txt`, and `renderer.js.map`; also `dist/equibop.asar`.

The Equibop outputs are outside v1.0.0 scope and must not enter the release. The recorded `dist` tree did not contain a Discord/Electron executable, a complete Discord client directory, or a completed user installer. E3.7 establishes plugin integration and build output integrity. The user-observed M1 Canary test separately established that Equilotl could install the prepared `desktop.asar` in that tested configuration; neither result makes the ASAR a launchable client or validates the complete self-contained installer path.

The pinned Equicord `scripts/runInstaller.mjs` is a developer wrapper, not the release installation path: it fetches an architecture-selected Equilotl CLI from a `releases/latest/download` URL and passes the `dist/desktop` directory (around lines 25–114). M1 source investigation selected pinned Equilotl v2.3.1 and Strategy A. In the user-observed Canary test, `EquilotlCli.exe --install` with `EQUICORD_DEV_INSTALL=1` and `EQUICORD_DIRECTORY` pointing to a retained `desktop.asar` succeeded; the resulting loader referenced that file directly. The separate source-inspected directory form was not runtime-tested. The test validates this initial handoff on that installation, not all Equilotl versions, targets, or the future self-contained installer.

### Payload assembly and remaining integration validation

M2.1 implements `scripts/release/assemblePayload.mjs`. It consumes explicit E3.3 staging and E3.7 build-validation evidence, the staged `equicord/dist/desktop.asar`, and the approved Equilotl v2.3.1 Windows x64 executable. It binds the matching full source revisions and run/workspace identities, revalidates the staged package and source hashes, checks the exact `badgeStyler` allow-list and 80 artwork records, verifies renderer/ASAR integrity and instrumentation restoration, and checks Equilotl's SHA-256. It produces a new directory containing exactly `desktop.asar`, `EquilotlCli.exe`, and `payload-manifest.json`.

This is structural and integrity validation of the prepared inputs. It does not build Equicord, invoke Equilotl, prove that the future installer handles extraction and retained-path placement correctly, or validate installation from a packaged end-user executable. The payload depends on the user's existing Discord/Electron installation; it is not a complete launchable client. The M1 Canary result confirms the retained `.asar` handoff for the tested machine, while the directory-based source option and other targets remain untested.

Remaining integration work is to have the future self-contained installer verify and place the assembled `desktop.asar` at its stable retained location, invoke the pinned Equilotl with the tested Strategy A arguments, and verify the resulting installation without removing the referenced payload. The M1 test observed Equilotl offering Stable and Canary and the user selecting Canary; it did not establish a separate confirmation screen. The exact interaction within the future installer, packaged-installer behavior, and broader Windows/client acceptance remain to be tested. The Equilotl hash pins the executable bytes but does not establish publisher authenticity; the trust-chain work remains separate.

## C. Release packaging architecture

The installer executable must contain the prepared payload, embedded payload manifest, installer program and required Python runtime. Its build runs after payload validation. Runtime extraction, if required by the packaging tool, must use an installer-owned temporary workspace with identity and cleanup checks separate from the transaction backup. A crash must not remove the only verified payload or transaction recovery data.

No Python source, Python dependency manifest, or installer packaging configuration exists in the BadgeStyler repository. The repository is currently TypeScript/JavaScript with Node scripts; the Python installer is a contract requirement, not existing project infrastructure.

| Approach | Advantages | Costs and risks |
| --- | --- | --- |
| PyInstaller one-file executable | Direct fit for a Python installer; bundles the interpreter, modules and data in one EXE; comparatively small prototype path. | Extracts a temporary runtime directory at launch, adds startup and disk use, and may leave runtime temp files after a forced termination. A large embedded client payload increases size and extraction time. One-file packaging does not replace transaction recovery logic. |
| Nuitka one-file executable | Produces a standalone executable and can package non-Python data; offers a compiled application output. | Requires a compiler toolchain in the build environment and adds build complexity. One-file mode still has extraction/startup tradeoffs, and packaging plugins/data must be proven with a prototype. |
| Native setup wrapper around a Python application | Can provide familiar Windows setup behavior and may bundle files into one setup executable. | Adds a second packaging layer and can cause duplicate extraction, runtime, signing and recovery complexity. It must still contain a self-contained Python application and the prepared payload. |

**Recommendation:** prototype the installer as a small Python application, first in a folder/standalone form for diagnostic visibility, then as a one-file PyInstaller executable with the prepared payload bundled as data. PyInstaller's documented one-file behavior extracts bundled dependencies to a temporary directory and removes it at normal exit; forced termination can leave that directory behind. This makes it a plausible low-friction first prototype, not an approved final tool choice. Compare the generated size, startup time, cleanup behavior, Windows 10/11 compatibility, antivirus/SmartScreen response, and signed output against a Nuitka one-file prototype before approval. Do not store the only recovery copy in a packager-managed temporary directory.

The prototype must exercise large payloads, paths with spaces and non-ASCII characters, concurrent installer launches, normal exit, cancellation, forced termination and restart recovery. Antivirus and SmartScreen behavior must be evaluated on the actual signed release candidate; no current BadgeStyler executable or signing reputation exists to assess.

## D. Installer component architecture

Keep the installer divided into small components with explicit inputs and outputs:

1. **User interface and target selection:** show discovered candidates, support manual browsing, display the selected path and version, present the proposed changes, and collect explicit confirmation. It does not write installation files.
2. **Discovery:** locate candidate Discord installations using documented platform signals. Discovery returns candidates only; it never grants permission to modify them.
3. **Target identity and compatibility validator:** establish Equicord Desktop identity using multiple positive signals; check supported version/build and expected directory structure; classify incomplete, modified or ambiguous targets. It is read-only.
4. **Release and payload verifier:** authenticate release metadata, verify the embedded payload manifest and every payload file, and produce a validated payload handle. It rejects extra, missing, linked, traversal and mismatched entries.
5. **Installation planner:** compare the validated payload with the selected target; produce an immutable plan of replacements, new files, directories and required backups. The UI renders this plan before confirmation.
6. **Transaction journal and backup manager:** check storage capacity and write access; create protected backups; record prior state and progress durably before each mutation. It can resume detection after interruption.
7. **Installer:** apply only the confirmed plan, using same-directory temporary files and replace operations where supported. It checks target identity and expected content immediately before mutation.
8. **Post-install verifier:** verify every installed path and the resulting Equicord target identity against the release manifest and plan.
9. **Rollback/recovery manager:** restore prior files, remove newly created files and safe empty directories, verify the original state, and retain journal/backups on any conflict or incomplete restoration.
10. **Diagnostics and reporting:** provide a concise user-facing result and a local, redacted transaction log. Logs must not contain Discord credentials, tokens, cookies or unrelated personal data.

Use interfaces so target discovery and identity can be tested against temporary directory fixtures, while the planner/transaction engine accepts a filesystem abstraction or test root. Live Discord installs are required for integration testing, not every unit test.

## E. Installation transaction and recovery

### State machine

```text
START
  -> DISCOVERING
  -> TARGET_SELECTED
  -> TARGET_VALIDATED
  -> PAYLOAD_VERIFIED
  -> PLAN_READY
  -> AWAITING_CONFIRMATION
  -> BACKUP_PREPARING
  -> BACKUP_VERIFIED
  -> INSTALLING
  -> POST_INSTALL_VERIFY
  -> COMMITTED

Any pre-write failure -> ABORTED (target unchanged)
Any post-backup failure -> ROLLING_BACK
  -> ROLLBACK_VERIFY
  -> ROLLED_BACK (only after verified restoration)
  -> RECOVERY_REQUIRED (conflict or unverified/incomplete rollback)
```

No target writes occur before target validation, payload authentication, planning, explicit confirmation, and backup verification have succeeded. `RECOVERY_REQUIRED` preserves the journal and backups and gives the user a safe next action; it must never be reported as success.

### Journal and transaction behavior

The transaction record identifies the release, target identity, transaction ID and state. For every planned path it records whether the file existed before installation, its type, identity where available, size and SHA-256, backup location/hash if replaced, expected installed hash, and whether the installer created it. It separately records every directory created by the installer. Write and verify journal updates before progressing to the next destructive step.

Before replacement, recheck the target path and its pre-install identity/hash. Write new bytes to a safe temporary file in the same target directory, verify them, then atomically replace where the platform permits. On recovery, restore a prior file only if the current target still matches the installer-written hash/state. Remove a newly installed file only if it still matches the expected installed state. If another process changed the file, stop and retain recovery data rather than overwriting it. Remove installer-created directories only when they remain the same directories and are empty.

### Windows path and reparse-point safety

Windows symbolic links, junctions and other reparse points can redirect a path after a string-based containment check. The installer must validate canonical paths and containment for the selected installation root, backup root and temporary extraction root, and inspect every traversed path component. Reject unexpected symbolic links, junctions or other reparse points within any path the installer reads, writes, extracts, backs up, restores or removes. Never follow a reparse point and treat the resulting outside location as part of a validated root.

Path validation must not rely on ordinary string-prefix or canonical-path comparison alone. A path can be replaced or redirected after validation and before a write or rollback operation. Pin and recheck filesystem identity around operations; use Windows handle-based/no-follow operations or an equivalent mechanism that prevents redirection where available. Before every mutation and cleanup, confirm the root and relevant path components still resolve to the validated identities and remain within their canonical roots. If identity changes, a reparse point appears, containment cannot be proven, or the platform API cannot safely prevent a path race, stop without following the new path, preserve recovery data, and report the unresolved state. Apply the same rules to backup reads/deletes and temporary extraction cleanup, not only installation targets.

Estimate the temporary payload, backup and transaction-journal storage before writes. Insufficient space, a running client that prevents safe replacement, inaccessible target, invalid path, or backup verification failure aborts before mutation. After a crash, the next launch detects a nonterminal journal and offers recovery; it does not start a second installation over an unresolved transaction. Successful rollback means re-reading and verifying all original file hashes and confirming that newly created files are absent and removable directories are safely gone.

## F. Manifest and trust architecture

| Item | Contents and responsibility |
| --- | --- |
| Embedded payload manifest | Exact relative payload paths, file types, sizes and SHA-256 values. The installer checks extracted bytes and rejects unexpected entries. It does not authenticate itself merely by being embedded. |
| Installer executable | Contains installer code, bundled Python runtime, prepared payload, embedded manifest and required resources. Its authenticity needs a trust root outside replaceable payload data. |
| Final release manifest | Generated after the installer is complete; records installer final hash, prepared payload identity, source revisions, toolchain, target, artifact names/sizes/hashes and evidence references. |
| Authentication data | Authenticates the final release manifest and establishes the trust path for the embedded manifest. A key/public key shipped beside an unsigned manifest in the same replaceable executable is not a trust root. |
| Published checksums | Detect accidental or malicious byte mismatch only when compared with trusted metadata; they do not establish authenticity on their own. |
| Build and validation evidence | Links source revisions and build process to the payload and final installer; evidence itself is hashed and covered by authenticated release metadata. |

The final manifest is created after packaging and signing the completed installer, so it can contain the final installer hash without a circular dependency. If Authenticode is selected, sign the final executable after all payload/manifest resources are embedded and verify that signature in release validation. Authenticode can provide Windows publisher/integrity verification when the signing chain is trusted; it does not by itself define the format or verification procedure for an external release manifest. A detached signature or artifact provenance attestation can authenticate release metadata/provenance, but clients need an independently trusted verification path. Choose a coherent chain and document its trust anchor and key rotation/revocation behavior before implementation.

Practical options to prototype include:

- **Windows Authenticode signature:** familiar OS-level executable signature verification and publisher identity; requires a code-signing certificate/provider, protected signing key, signing workflow and verification policy. It can anchor trust in the installer, which can then validate an embedded payload manifest. It does not automatically authenticate a separately downloaded release manifest.
- **Detached signature over release metadata:** can authenticate a final manifest and its installer hash without changing the installer after hash calculation. The verifier still needs a public key obtained from an independently trusted source; shipping the key only beside the manifest is insufficient.
- **GitHub artifact attestation:** can provide build provenance tied to the producing workflow and artifact digest. It is useful evidence for release automation but is not, by itself, a user-friendly Windows executable signature; consumers need an explicit attestation-verification path.

Signing implementation, certificate/provider, key management, the trust mechanism for the embedded payload manifest and final metadata, and any attestation policy remain open decisions. No signing infrastructure is present in the repository.

## G. Release artifact layout

**Temporary release workspace (proposal):**

```text
release-work/<candidate-id>/
├── source/                         # Pinned, isolated source clones and internal .tgz
├── staging-manifest.json
├── build-evidence/                 # E3.7 evidence, logs and hashes
├── prepared-payload/                # Exact allowlisted desktop injection payload
├── payload-manifest.json            # Embedded in the installer
├── installer-unsigned.exe
├── BadgeStyler-Setup-1.0.0-Windows-x64.exe
├── release-manifest.json            # Generated after final EXE hash is known
├── release-manifest.sig             # Or other approved authentication material
└── SHA256SUMS.txt
```

The actual workspace layout is a design proposal. Internal source clones, npm tarball, node_modules, configuration files and temporary artifacts must not be copied into the prepared payload.

**GitHub Release assets (proposal):**

```text
BadgeStyler-Setup-1.0.0-Windows-x64.exe  # Self-contained; normal user entry point
release-manifest.json
release-manifest.sig (or approved equivalent)
SHA256SUMS.txt
release-evidence-1.0.0.zip                # Selected, non-secret evidence; optional publication format
```

The user launches the executable directly. If an optional ZIP is published, it contains the executable and supplemental verification material only; it does not require manual payload extraction or a separately managed payload directory. The `.tgz` remains internal and is excluded from GitHub Release assets.

## H. Test and validation architecture

| Level | What it covers | Existing support / additions needed |
| --- | --- | --- |
| Unit tests | Argument validation, manifest parsing, path rules, hash/signature verification, target classification, plan generation and state transitions. | Existing staging/build tests cover release inputs and build evidence; installer and release-manifest units are new. |
| Isolated filesystem tests | Exact payload allowlist, symlink/reparse rejection, backups, replacement/new-file tracking, interrupted journal recovery, rollback conflicts and cleanup. Add Windows tests for junctions and other reparse points, path replacement between validation and mutation, and attempted escape from the selected installation, backup and temporary extraction roots. | Current E3.3/E3.7 temporary-fixture patterns are reusable; installer transaction fixtures are new. Windows-specific cases require Windows runners and must not be silently skipped there. |
| Integration tests | Pinned Equicord build, payload assembly, actual injection tool, expected target changes, post-install verification and uninstallation by Equicord's own mechanism. | E3.7 proves plugin and renderer/ASAR integration. Equilotl input/output and complete prepared payload integration remain unverified. |
| Packaging tests | One-file build includes Python runtime, prepared payload and manifest; executable runs on clean Windows images without developer tools; extraction cleanup and interruption behavior are observed. | No installer packaging tests exist. |
| VM tests | Windows 10 IoT LTSC and Windows 11 x64; clean and existing Equicord targets, permission cases, client-running case, disk-space limits, reboot/interruption and rollback. | Infrastructure and exact image/build inventory are new; record edition, version and build in every result. |
| Real-client tests | Launch Discord/Equicord after installation; verify plugin enablement, all four categories, native fallback, settings persistence, and actual repair/recovery behavior. | No BadgeStyler installer/runtime installation evidence exists. E3.7 is build evidence, not client installation testing. |
| Release verification | Verify signature/attestation, final manifest, checksums, executable and evidence linkage from a clean consumer environment. | No release workflow or verifier exists. |

E3.7's passing evidence can be reused as build validation for its recorded source revisions only: plugin scanner entry, 80 asset loader/source/decoded hashes, renderer contributions, desktop ASAR hash and renderer equality, source restoration hashes, toolchain and build exit status. It must not be reused as proof of a later source revision or complete client installation. The current `npm test` command in `package.json` runs `tests/release/validateEquicordBuild.test.mjs` and `tests/release/assemblePayload.test.mjs`, alongside the core, resource and staging tests.

## I. Proposed implementation milestones

### M1 — Pin and audit the Equicord installation handoff

- Select an Equilotl version/revision or another approved injection mechanism; inspect its source, binary provenance, license and exact file operations.
- Explicitly investigate what `EQUICORD_DEV_INSTALL=1` changes and whether the developer-install path differs from normal production installation.
- Establish how production identifies and selects a user's Discord/Equicord installation, and document the exact CLI arguments and environment variables required for the intended release installation.
- Decide from source inspection and disposable-install testing whether the same injection mechanism is safe for a self-contained end-user installer. Do not infer suitability from the wrapper successfully invoking the CLI.
- Define target identification signals, compatible Equicord versions, target file writes and rollback responsibility.
- **Accept when:** the pinned Equilotl source explains the developer-install flag and production path; production arguments/environment and target-selection behavior are documented; success, failure and rollback are tested against a disposable installation; and a reviewed file-operation map identifies the consumed payload and changed Discord paths.

### M2 — Prepared desktop payload assembler

- **M2.1 implemented:** `scripts/release/assemblePayload.mjs` consumes explicit staging workspace/evidence, successful E3.7 evidence, the validated `equicord/dist/desktop.asar`, and the approved Equilotl v2.3.1 Windows x64 executable. It verifies their source revisions, run/workspace association, staged package and allowlist, 80 artwork records, renderer/ASAR integrity, restoration hashes, toolchain, and Equilotl SHA-256.
- It writes a new output directory containing only `desktop.asar`, `EquilotlCli.exe`, and `payload-manifest.json`. The manifest uses relative paths and records full source SHAs, sizes, SHA-256 values, run identifiers, toolchain and renderer/build evidence. Repeated assembly from the same evidence and bytes produces the same manifest.
- Run it with `node scripts/release/assemblePayload.mjs --workspace <path> --staging-evidence <path> --build-evidence <path> --desktop-asar <path> --equilotl-exe <path> --output <new-path>`.
- Assembly does not build Equicord, install Discord, invoke Equilotl, create the final installer, or authenticate the manifest or release metadata. Installer packaging and runtime installation acceptance remain later work.
- **M2.1 acceptance:** focused fixtures reject failed, mismatched or incomplete evidence and altered inputs; successful assembly produces the exact three-file output and accurate manifest hashes. Disposable Windows installation acceptance remains separate.

### M3 — Manifest and integrity prototype

- Define embedded payload manifest schema and final release manifest schema; implement strict parsing and content verification.
- Prototype a trust chain that authenticates the payload manifest and final metadata without a self-hash cycle.
- **Accept when:** tampering, missing entries, extra entries, path traversal, invalid signatures/untrusted metadata and mismatched hashes are rejected; trust roots and verification steps are documented.

### M4 — Self-contained installer packaging prototype

- Implement a small installer shell and compare PyInstaller one-file and Nuitka one-file packaging of the same tested payload.
- Measure output size/startup, temp extraction, cleanup after normal exit and crash, Windows 10/11 operation, and antivirus/SmartScreen behavior.
- **Accept when:** one executable contains all required resources, runs without Python/Node/pnpm/compiler or manual extraction, and the chosen package tool passes interruption and cleanup tests. Obtain approval for the tool before production integration.

### M5 — Target discovery and validation

- Implement candidate discovery, custom browse, positive Equicord identity, version/build compatibility and target structure checks.
- **Accept when:** fixture and Windows tests cover multiple installations, stock Discord, Equibop, incomplete, modified, unsupported and ambiguous targets; invalid targets remain unchanged.

### M6 — Transactional installation and recovery

- Implement planning, confirmation, backup, journaled writes, post-install checks, rollback and recovery-required flows.
- **Accept when:** injected failures and external concurrent changes prove both existing-file restoration and new-file removal; rollback is verified; conflicts retain recovery data; no target writes happen before verified backups.

### M7 — Windows acceptance and release pipeline

- Test the selected signed candidate on recorded Windows 10 IoT LTSC and Windows 11 x64 environments, then add CI for tests, staging, payload, package, trust verification and release evidence.
- Gate GitHub Release publication on explicit approval and publish the self-contained executable, manifest, authentication data, checksums and selected provenance.
- **Accept when:** all contract acceptance criteria pass, evidence records exact OS edition/version/build, independent release verification succeeds, and the publication job cannot publish without approval.

These milestones require separate review. M1 is a prerequisite to claiming a complete payload; M2 and M3 are prerequisites to packaging; M5 and M6 must pass before any user release candidate is considered installable.

## J. Open decisions and risks

### Open decisions

- Which exact Equicord Desktop versions/builds are eligible, and which positive identity signals establish compatibility?
- Which Equilotl revision or alternative injection mechanism is approved, and how will its source/binary and update policy be pinned and verified?
- Which exact files from `dist/desktop` are required by the selected injection tool? Are source maps and legal sidecar files needed in the deployed payload?
- Which Windows 10 editions and servicing/LTSC releases and minimum build are supported? Windows 10 IoT LTSC remains an intended validation environment; its exact release/build has not been supplied.
- Which installer UI toolkit and packaging approach will be selected after the prototype?
- Which Authenticode, detached-signature or other trust chain will authenticate the installer, embedded payload manifest and final release metadata? Which certificate/provider and key-management process will be used?
- What Windows elevation/privilege model, backup location/retention policy and recovery support model will be used?
- What update/repair behavior applies to existing installations? No automatic updating or custom BadgeStyler uninstall is defined by this architecture.
- Which release evidence is public versus retained as CI provenance, and who approves publication?

### Risks and gaps

- **Payload completeness is unproven.** E3.7 validates renderer and ASAR integration, not a complete installer payload or injected Discord filesystem state.
- **Installer dependency is unpinned in the developer wrapper.** `scripts/runInstaller.mjs` downloads the latest Equilotl binary at invocation and sets `EQUICORD_DEV_INSTALL=1`. The effect of that flag and differences from production behavior remain unverified. A release must not inherit that moving dependency or trust an unverified download.
- **Windows path races require native-level validation.** Reparse-point substitution can invalidate a prior path check; implementation must prevent or fail closed on redirection across target, backup and extraction roots.
- **No installer source exists.** The repo has no `.py` files, installer package configuration, Windows discovery implementation, transaction journal, release workflow or installer acceptance tests.
- **Output contains multiple targets and diagnostic files.** `pnpm build --standalone` emits both desktop and Equibop trees and ASARs, plus source maps and legal sidecars. A narrow desktop allowlist must be established; packing all of `dist` is unsafe and out of scope.
- **Trust is not implemented.** Current SHA-256 evidence establishes byte equality only. There is no signing certificate, key, signature verifier or provenance workflow in the repository.
- **One-file packagers have runtime extraction behavior.** Their temporary directories, crash cleanup, large embedded payload size, startup delay and antivirus/SmartScreen effects need tests on supported Windows versions.
- **Windows coverage is not yet established.** The E3.7 build ran in a Windows staging workspace, but it does not establish Windows 10 IoT LTSC or Windows 11 installer/client compatibility.
- **Test command coverage is incomplete for release validation.** `package.json` does not include the validator test file in its current `npm test` script; release CI must explicitly include it.
- **No permanent Equicord fork is needed.** Continue using isolated pinned source and temporary integration; do not modify the developer's protected checkout.

## References

Repository evidence:

- BadgeStyler `scripts/release/stageEquicord.mjs`, `scripts/release/staging.mjs`, and `scripts/release/validateEquicordBuild.mjs`.
- BadgeStyler `tests/release/stageEquicord.test.mjs` and `tests/release/validateEquicordBuild.test.mjs`.
- BadgeStyler `package.json` and `docs/release/DISTRIBUTION_CONTRACT_v1.0.0.md`.
- E3.7 successful build evidence for BadgeStyler `bc58abb41a68b261b1f9f24c7b399fa18661e021` and Equicord `d4e64e006cc0c6172ff1069b598ddb76d9a94441`, including the staging manifest, passing validation record, and `equicord/dist` inventory.
- Pinned Equicord source in the E3.7 isolated workspace: `scripts/build/build.mjs`, `scripts/build/common.mjs`, `scripts/runInstaller.mjs`, and `package.json`. The protected development checkout was not accessed.

Packaging and trust references:

- [PyInstaller one-file mode](https://pyinstaller.org/en/stable/operating-mode.html) documents the embedded archive, temporary extraction, normal cleanup, and crash leftovers.
- [Nuitka user manual](https://nuitka.net/user-documentation/user-manual.html) and [deployment tour](https://nuitka.net/tours/deployment.html) describe standalone/one-file packaging and its compilation and extraction tradeoffs.
- [Microsoft SignTool signing guidance](https://learn.microsoft.com/en-us/windows/win32/seccrypto/using-signtool-to-sign-a-file) describes signing and verification of executable artifacts and certificate/key prerequisites.
- [GitHub artifact attestations](https://docs.github.com/en/actions/how-tos/secure-your-work/use-artifact-attestations/use-artifact-attestations) describe build provenance attestations and verification; these still require an explicit consumer verification path.

