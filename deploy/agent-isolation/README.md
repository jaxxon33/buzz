# Agent isolation pilots

This operator deployment runs an existing `buzz-acp` + `buzz-agent` +
`buzz-dev-mcp` installation inside one non-root container. It changes no Buzz
wire protocol and does not rely on the launch-prefix hook being supported by
an older deployed binary. The harness, every worker, MCP server and shell run
inside the same boundary.

## Host credentials

The optional [host secrets store](SECRETS.md) provides age-encrypted credentials
and per-agent read-only tmpfs delivery. Its owner-terminal CLI is `hive-secret`;
no credential is entered through Buzz. Installation and live restarts require
a separate approved rollout.

## Scope

### New VM workers

`pilot.py --agent NAME provision --env-file /absolute/buzz-acp-NAME.env
--image sha256:COMMON_BASE_ID` provisions a new **buzz-agent** worker using the
existing OpenAI-compatible or OpenRouter backend. Native adapters are refused;
this command does not provision their authentication or images. The calling
service/operator must select a trusted, credential-free common image and supply
the new worker's own complete mode-0600 environment file. No provider account,
membership, admin role, SSH key or desktop access is created by this command.

The host registry `~/.config/buzz-agent-isolation/profiles/` holds private,
atomic per-name records. A process lock serializes reservation and activation.
Record updates use private unique temporary files, so a crashed write cannot
block later recovery updates. Provisioning has a 12-minute operation deadline;
failed service cleanup has its own 30-second bound, within Hive's 15-minute
caller timeout. A failed init helper is removed by its exact reserved name,
with 15-second bounds for discovery and removal; killing the Docker client
alone does not remove a daemon-side container. Cleanup failures are attached to the original error for
operator inspection; an abrupt kill can still leave a reserved preparing record.
New worker UIDs/GIDs come from 62000–64999, excluding host accounts/groups and
all retained reservations. The controller builds a credential-free derivative
with that worker identity, pins its actual image ID in the service and registry,
and checks that the fresh workspace volume is empty, correctly owned and writable.
It uses the same confinement arguments as existing workers, with exactly one
private workspace mount. Existing names, nonempty workspaces, units (including
dangling symlinks), volumes, containers and active/enabled host copies are refused.

Provisioning never starts a `buzz-acp@` host service. A failed operation retains
its UID/name reservation, image and private storage for deliberate operator
recovery, and attempts to stop/disable only its own replacement service. Do not
delete a reservation or reuse a failed name until the operator has inspected
its service/container/storage. Successfully provisioned workers support `run`
through their installed isolated unit; use systemd to stop/start that unit.
They cannot invoke the legacy migration/rollback commands that restore host
services. A successful provision means the container started; a real
relay/model/file/Git workflow must still be verified before declaring it usable.

This is VM-side provisioning only. Desktop-local drafts launch through the
Desktop's managed-agent runtime directly; a systemd host-service guard does not
cover that separate execution path. The Hive caller must refuse unsupported
backends before creating identities, use relay `member` privileges and channel
`bot` membership, and keep creation unavailable until its rollout is verified.

Full-package verification includes a synthetic, networkless real Docker
derivative/storage journey when `PILOT_IMAGE` is set. That journey substitutes
systemd; it does not register an agent, start a live harness or prove the Hive
creation flow. It independently reads the resulting bytes from the private
volume. Other tests cover reservation collisions, failed starts, incorrect
image identity/pins and unsafe base configurations.

### New Claude workers with their own login

The fresh provisioner also accepts `BUZZ_ACP_AGENT_COMMAND=claude-agent-acp`,
`BUZZ_ACP_MODEL=claude-fable-5-2` (or another explicit Claude model ID) and the
new worker's own Buzz identity/relay settings. Select the reviewed credential-free
Claude runtime image for `--image`. It creates a fresh per-UID image, private
workspace and private login-home volume; it imports no host Claude state and
adds no SSH, desktop, host home, host process or control-socket mount.

Preparation stops at `awaiting-login`. Its unit is installed but never enabled.
In the owner's own terminal, run the same pinned controller with
`--agent NAME claude-login`. This runs the official `claude auth login --claudeai`
in a contained terminal with that worker's private home. URLs/codes stay in the
owner's terminal: never paste login credentials or codes into Buzz messages.
The login helper has a 10-minute deadline and its exact container is cleaned up.
No shared token, host credential file or API-billing fallback is supplied.

Then run `--agent NAME claude-activate`. It checks the pending environment hash,
requires the CLI to report its own `claude.ai` subscription login, verifies the
exact requested model through ACP with real MCP/file/Git work, and independently
reads the resulting bytes/UID/Git blob from a read-only worker. Only then can
its unit become enabled. Actual Docker authority/mounts are audited before
success; failures never start a host service and keep private login state for
operator recovery. A final signed relay task remains required after activation.
The unique `REPOS/claude-profile-ID` preflight repository is retained for
independent inspection. It contains only the synthetic 370-newline test artifact;
the owner can delete that exact repository after verifying the live workflow.

The selected model is pinned in a root-owned, read-only managed policy in the
per-UID image. Only that model is allowed; availability fallback is empty and
content-based model switching is disabled. Changing this profile's model needs
a newly verified profile/image, not an unchecked environment edit. See the
official [model policy documentation](https://code.claude.com/docs/en/model-config)
and [fresh-login documentation](https://code.claude.com/docs/en/authentication).
The new CLI path has no host API/OAuth-token forwarding. Its public outbound
networking remains the existing container policy; it does not add an egress broker.

UI creation must remain gated until the new controller/image and owner-login
workflow are deployed and verified. A pending-login result is not a running or
usable agent. `CLAUDE_NEW_IMAGE` enables the full-package real fresh-home/UID/
policy/unauthenticated-CLI journey, using synthetic configuration and no real
credentials. That test does not prove subscription access or Fable generation.

### New agy (Antigravity CLI / Gemini) workers with their own login

`BUZZ_ACP_AGENT_COMMAND=agy` (optionally `BUZZ_ACP_AGENT_ARGS=acp`) with an
explicit `BUZZ_ACP_MODEL` such as `gemini-4-neon-medium` selects the agy family.
Claude (`claude-opus-5-5-medium`) and GPT-OSS (`gpt-oss-120b-medium`) IDs offered by
the same Google plan are accepted too; activation still requires the login to offer the exact model.
Use the credential-free image labelled `buzz.isolation.native=agy`, built with
`native_build.py --family agy --agy-sha512 <verified release digest>` (no Node
stage; the adapter is `agy acp --disable-telemetry`). Gemini API keys, Vertex,
ADC, Google Cloud project variables and every other provider's auth are refused.
No D-Bus or keyring is reachable, so agy keeps its Google login as a file in the
private login-home volume.

Preparation stops at `awaiting-login`. In the owner's own terminal run the
pinned controller with `--agent NAME agy-login`: the official `agy acp --login`
prints a Google URL and reads the pasted code in that terminal only. Then
`--agent NAME agy-activate` requires an authenticated ACP `session/new` that
offers the exact model, runs the same real model/MCP/file/Git probe as the
Claude family, independently re-reads the result, audits the launch and only
then enables the unit. The model is not pinned by a managed policy inside agy:
`run` refuses to start when the environment model differs from the verified
profile record, and Hive refuses model edits for this family.

### Migrating existing pilots

The supported pilots are Gemma (UID/GID 61021) and Fizz (UID/GID 61022). Each has
its own service, container, private named workspace volume,
a read-only image and private PID/mount/network namespaces. No host home,
Docker socket, SSH agent, host D-Bus, privileged capabilities or host repository
is mounted. Fizz alone now has an explicitly provisioned read-only credential
volume containing only its own SSH key. Repository work starts with one local repo in the private volume;
no shared GitHub or machine-admin credential is supplied. The image is selected
by its immutable ID. The host systemd service supervises the Docker client;
there is no worker-side Docker access. Docker's default seccomp profile remains
in force. Process, CPU and memory limits bound resource use.

This is the first containment step, not keyless execution. The pilot still has
its **own** Buzz and provider credentials and ordinary outbound networking. It
can act with its own Buzz memberships and can send information it can read to
the network. It cannot read other agents' credentials through host paths.
Host administrators and agents still running with host Docker access remain
trusted and can inspect the pilot. Isolating one worker does not isolate the
remaining fleet or protect against a kernel/container-runtime exploit.

A later broker must authenticate each worker and authorize semantic operations,
identities and destinations before signing. Merely offering arbitrary signing
would not enforce those permissions. Audience-separated memory and complete
network mediation are separate follow-ups; this pilot claims neither.

## Build and verify

Use a dedicated worktree. Build context contains exactly the four runtime
binaries, their hashes, this Dockerfile and the operator's shared instructions.
Never copy an environment file, home directory or credentials into that context.

```bash
python3 deploy/agent-isolation/pilot.py build \
  --context /tmp/buzz-isolation-build \
  --binary-dir /path/to/current/runtime/bin \
  --prompt /path/to/shared-base-prompt.md
PILOT_IMAGE=sha256:THE_PRINTED_IMAGE_ID \
  python3 -m unittest discover -s deploy/agent-isolation -v
```

The Docker journey uses the production launch arguments and real MCP shell.
It checks that an intentionally world-readable synthetic host secret is absent,
host processes/control sockets cannot be reached, image writes fail, and a
local repository can be created and committed. It never reads real sibling keys.

## Activate, check, roll back

Activation is host-side and requires access to the existing user service manager
and Docker. Check that the pilot is idle before stopping it. Keep the existing
service's environment file in place; the controller forwards an explicit list
of only that agent's settings, using variable **names**, not values, in argv.
Its HOME, PATH and commands come from the image. The base prompt comes from
`/home/paul/.config/buzz-shared-prompt/base-prompt.md`, bind-mounted read-only at
`/opt/buzz/shared` on every live launch, so editing that one real file reaches an
agent on its next restart without a rebuild. Replace it by rename; never symlink
it. If the directory or file is missing, empty or a symlink, the launch keeps the
image's baked prompt and logs a warning. No credentials
are printed or written to a new file by this controller. The host resolves the
configured relay hostname at each launch. Because Tailscale binds its listener
to its own interface, the host forwards opaque TCP bytes from an ephemeral
docker0-only port to that one relay. An unprivileged loopback hop inside the
container connects to it. The original relay URL, TLS name and certificate
verification remain unchanged. No host network namespace is shared with Gemma.
The forwarding code limits concurrent connections to 16 and never decrypts TLS.

```bash
python3 deploy/agent-isolation/pilot.py activate \
  --image sha256:THE_PRINTED_IMAGE_ID \
  --env-file /path/to/buzz-acp-gemma.env
```

Activation stops and disables the old service before starting the replacement;
a failed replacement restores the original service. The replacement is enabled on boot.
The host service uses an immutable image ID; it does not follow image tags.
Inspect `systemctl --user status buzz-isolated-gemma.service` and the container
state. Verify relay reads from inside the container and exercise a normal chat
request before expanding to any other agent. A healthy service alone is not
proof of a successful model reply.

```bash
python3 deploy/agent-isolation/pilot.py rollback
```

Rollback stops and disables the pilot before restoring the original service,
and retains its named workspace. Do not run both versions of the same identity.
Audit shared credentials and old copies now; rotate affected credentials only
after removing the old shared access. Existing backups also need that treatment.


## Model and effort settings

Set the model with `BUZZ_ACP_MODEL` and the effort with `BUZZ_ACP_EFFORT_LEVEL`
in the agent's env file. Leave the effort out where it is part of the model name
(agy, Cursor) and use the full name the CLI lists there.

`buzz-acp` applies both to every new session and reads back what the adapter
reports. If they differ, or the adapter rejects them, the turn is refused with a
note in the thread and one alert in `BUZZ_ACP_ALERT_CHANNEL`. The agent must be a
member of that channel.

For Cursor on standard-speed Grok 4.7, set
`BUZZ_ACP_MODEL=grok-4.7[context=256k,reasoning_effort=high,fast=false]` exactly
and leave `BUZZ_ACP_EFFORT_LEVEL` unset. Only this value enables Cursor's
parameterized picker. Buzz and the native preflight set the model first and
verify all four values together before prompting. Other values, including
the previous `fast=true` variant, keep the combined model ID protocol.
Cursor can persist the selections, so use a temporary Cursor profile for
a preview while the agent is running.

Check a setting before restarting an agent. This opens a throwaway session and
makes no model call:

```bash
docker exec -e BUZZ_ACP_MODEL=opus -e BUZZ_ACP_EFFORT_LEVEL=high \
  buzz-isolated-<agent> /opt/buzz/bin/buzz-acp models --check
```

`model_audit.py` is the independent check: it compares what each CLI logged for
real Buzz sessions with the settings. Run it daily and after any update.

## Fizz

Use `--agent fizz` before the `build`, `activate`, `run` or `rollback` command.
This changes only the explicit Fizz service/container/volume names and worker UID;
Gemma remains the default for existing service files. Build a separate Fizz image
using the same runtime binaries and prompt. Run its tests with
`PILOT_AGENT=fizz PILOT_IMAGE=sha256:... python3 -m unittest discover -s deploy/agent-isolation -v`.

Fizz's existing HTTP model proxy is at 127.0.0.1:8100/v1 on the host. The host
controller forwards only that destination through another bounded docker0-only
TCP hop, and a loopback listener in the worker retains the existing provider URL.
This local HTTP traffic crosses only the host's Docker bridge. No arbitrary
forwarding endpoint, host networking or host MCP server is exposed by these tunnels.

The pilot uses the isolated buzz-dev-mcp shell/repo tools. Fizz's existing desktop
MCP merger is deliberately excluded because it can control machines outside the
boundary. The old service, custom MCP configuration and original nest are retained
for rollback; the pilot starts with a separate workspace and does not migrate old
worktrees, secret files, caches or symlink targets. It can create local test repos.
The same provider/model, reply guard, context/output limits and team instructions
are forwarded from Fizz's existing environment; no new account or billing is set up.


## Fizz SSH / GitHub workflow (phase 1)

Fizz's image includes openssh-client and an immutable SSH configuration for ag.
Build with `--ag-host <ag IP> --known-hosts <public pin file>`; the pin file must
contain exactly one `ag ssh-ed25519 ...` record derived from existing trusted
known_hosts, never a private key. The image/build context contains no private key.

The separate `buzz-isolated-fizz-ssh` credential volume contains only Fizz's
provisioned key, owned by UID/GID 61022, mode 0400 inside a mode-0500 directory.
It is mounted at /run/fizz-ssh with `readonly`. A trusted one-time helper copies
only the single Fizz key into that volume; Paul's SSH directory, shared key,
agent socket, SSH configuration and credential stores are never mounted.
SSH uses IdentitiesOnly, IdentityAgent none, strict pinned host verification,
BatchMode, no password/interactive fallback and no forwarding. Only ag is
configured; it uses Fizz's key at /run/fizz-ssh/id_ed25519.

This restores the existing explicitly accepted phase-1 authority: Fizz logs
into ag as paul and GitHub writes there use jaxxon33's existing credential.
That remains a powerful remote account; a separate key gives attribution and
revocation, not remote per-agent OS isolation. It is not a claim that ag's files,
keys or privileges are isolated from Fizz. The key is still readable by Fizz
and could be copied by a compromised worker; the read-only mount prevents edits,
not extraction. Remote account separation and the key broker remain later work.

Keep old image IDs for rollback. To rotate Fizz's key, reprovision only its
credential volume while the pilot is stopped and verify the public fingerprint
before restarting. Do not change shared SSH credentials or weaken host-key checks.

## Fizz desktop pilot

Extend the verified Fizz SSH image with `build_desktop.py`. Supply an immutable
local `--base` image ID, a digest-pinned `--node node@sha256:...` image,
fresh compiled broker `--compiled` output and a `--pin-file` containing one
trusted `hive-desk ssh-ed25519 ...` record. `--context` must not exist. The
builder copies only the desktop client's JavaScript dependency closure,
module metadata, fixed transport configuration and merge helper. Private keys,
broker state, host MCP configuration and owner/watch credentials never enter
the build context. The local base tag is derived from the supplied image ID
and verified after the build; its immutable identity is kept in the manifest.

The desktop image sets its own MCP command to `fizz-mcp`, combining the existing
contained buzz-dev-mcp with desktop-mcp. Node and both command wrappers are in
the read-only image. A dead child fails the merge so pending initialization or
tool discovery cannot silently hang. Message length and pending counts are
bounded; merge termination stops both children.

Provision only Fizz's existing desktop key into `buzz-isolated-fizz-desktop`,
owner 61022, file mode 0400 and directory mode 0500. Set restrictive modes
before transferring ownership when provisioning with dropped capabilities.
The immutable image label `buzz.isolation.desktop=fizz` makes the controller
mount that volume read-only at `/run/fizz-desktop`, in addition to the unchanged
workspace and separate ag key. Other image profiles receive no desktop key.

Desktop SSH uses a separate pinned host key, fixed `hive-desktop@10.0.64.160:22`
and the existing VM-side forced command `cu-exec --agent fizz`. The daemon
remains the authority for identity, lease, tools and Stop. Do not mount an
owner/watch key or replace the remote forced command with a general shell.
The existing bridge and model/relay/ag routes are retained. This does not add
an outbound firewall to the container: its previously documented open egress
remains; the VM's own desktop egress proxy/firewall remains authoritative.

Before cutover, run the full package with `PILOT_AGENT=fizz`, `PILOT_IMAGE` and
`PILOT_DESKTOP_IMAGE` set to the new immutable ID. Verify real merged shell and
desktop discovery, both SSH paths, public key fingerprint and owner-method
denial. Confirm the agent is idle, retain its workspace volume and previous
service/image for rollback, and exercise a disposable screenshot/inspect/click
task after restart. Finish by testing Hive's owner Stop and verifying further
agent input and lease acquisition are refused. Mac control is outside this pilot.

## Approved remaining buzz-agent batch

The controller also recognises the fifteen explicitly approved profiles from
bolt through venice in `PROFILES`, each with a distinct fixed UID and volume.
m5 and native adapters are excluded pending separate dependency review.
Max is approved separately after checking its existing model-server path from
inside a container; it has its own fixed UID and workspace, without SSH keys.
Only Fizz can receive SSH/desktop credential mounts. OpenAI-compatible and
OpenRouter provider settings are preserved independently, including sender
allowlists; target-undeclared forwarded variables are explicitly unset in the
unit so manager credentials cannot leak into a different identity.
The controller resolves the configured provider hostname on the host and adds
only that address to the container hosts table. Its URL and TLS hostname stay
unchanged; no host DNS configuration or network namespace is mounted. Addresses
are refreshed when the service starts.

Check actual workflow and idle state before each move. Activation validates the
selected image UID, stops the original and proves its PID is gone, then copies
only `/home/paul/buzz/nests/<selected-agent>` through a network-disabled,
temporary provisioning container. The source remains untouched. No host bind
mount is used. External symlinks and special files require a migration plan;
safe relative links are retained. An existing nonempty isolated volume is never
overwritten. File/link/directory content digests must match before the worker
starts. Failures restore the old service only after proving the replacement is
stopped. Validate the agent's actual new tools, chat and work before proceeding.

## Whole native-agent containers

The separate `native.py` controller adds the explicitly selected Claude, Codex,
Cursor and Omp agents. This supersedes the earlier native-agent exclusion only
for those profiles; `pilot.py` still controls the simpler buzz-agent family.
This is an operator rollout, not a new desktop deployment control plane.

`native_build.py` packages the installed adapter and native runtime without
upgrading either. It records code hashes and immutable base/image identities.
`reprofile()` reuses a verified runtime image and changes only its worker UID.
Build contexts contain runtime code and shared instructions, never auth state.

`native_prepare.py` copies the selected agent's workspace, its own runtime
home/project memory, and its separate SSH key into private named volumes. The
worker mounts the key read-only, with strict host verification and no shared
key fallback. Claude-Opus also retains its own desktop key in a separate
read-only volume. No host home, source repository, control socket or host
namespace is mounted. The workspace volume is mounted at both `/workspace`
and the original nest path so saved project and worktree paths remain valid.

This preserves the existing approved remote-account authority: SSH access as
paul on other machines remains powerful. Separate worker keys provide
attribution and revocation; they do not isolate that remote account or prevent
a compromised worker from reading its own key. Provider and Buzz credentials
also remain available to their selected runtime. Egress is not fully mediated.

Before activation:

1. Confirm every channel session of the selected identity is idle. Do not
   interrupt a tool job merely because its process looks like a watcher.
2. Prepare private copies and an agent/image/PID/settings/workspace snapshot.
   A previous failed preparation is not a usable snapshot. Inspect retained
   partial volumes and preserve work before deliberately reconciling them.
3. Resolve external Git worktree metadata into private copies. Copy object
   data without shared alternates/hardlinks, retain the exact HEAD/index and
   working files, and verify Git status and object connectivity inside the
   worker. Never mount the common host repository.
4. Run `native_check.py` with the unchanged model and a fresh probe label.
   It drives the real adapter and native shell, independently verifies written
   bytes and the Git index, and checks an authenticated relay read. Use
   `--ssh-host ag`, `m2` or `m4` to verify the selected existing remote login.
   The preflight does not start a second relay-listening identity.
5. Refresh and verify project memory after in-flight work finishes. Verify
   additional configured tools separately; listing desktop tools proves
   discovery, not remote desktop interaction.

Activate with the immutable image and snapshot:

```bash
python3 deploy/agent-isolation/native.py --agent NAME activate \
  --image sha256:IMAGE_ID --env-file /path/to/existing-agent.env \
  --snapshot /path/to/verified-snapshot.json
```

Activation refuses a changed original PID, settings file or workspace. It
stops/disables the original before starting the replacement, rechecks the
workspace after the stop, and restores the original on failure only after
proving that the replacement is gone. Inspect the actual launch with
`native.audit()` and exercise a normal relay-driven task after switching.
A healthy process or a direct adapter preflight alone is not that final check.

Rollback uses `native.py --agent NAME rollback`. Recover any new work from the
private volumes before resuming editing in the original host workspace.
Never run both copies of one identity. Moving the active operator's own agent
requires an independent controller and a verified continuation path.

Full package verification uses the existing `unittest discover` command with
`PILOT_IMAGE` and `NATIVE_IMAGE` set to the exact images being checked. Set
`PILOT_AGENT`/`NATIVE_AGENT` to their matching profiles. Native negative controls
use disposable empty volumes, not production credentials. Workspace validation
and hashing must fail on unreadable directories instead of silently omitting
saved work. Timed-out copy helpers are removed by exact disposable container
name; source files and copied volumes are retained.

Max separately requires an image labelled `buzz.isolation.max_app=1` containing
its existing Node server. `max_contained.py` supervises that server alongside
the harness, and the controller retains its existing published port 8080. Its
unchanged model must work on the host and in the prepared container before a
service switch; an advertised model listing is not a generation check.

## Starting an eligible agent whose original service is already stopped

Deep and Nectar can use `pilot.py --agent NAME activate --from-stopped
--snapshot /path/to/reviewed.json --image sha256:IMAGE --env-file /path/to/existing.env`
after separate exact-operation approval. This path requires the original
service inactive, disabled and PID 0, an absent replacement unit/container,
and an unused prepared private workspace volume. It never starts the old host
service, including on failure. Other profiles do not accept this mode.

Prepare and test the private workspace before review. The snapshot binds
`agent`, `image`, `environment_file_sha256`, the original `workspace` digest
and the tested `private_workspace` digest. Both digests have `sha256` and
`entries` fields from `workspace.digest`. Startup rechecks these fields and
the stopped service before writing a unit and again immediately before
enabling the replacement. Existing private work is never recopied or
overwritten during startup. Retain the original and any older private volumes.

Use `pilot.py --agent NAME rollback --keep-original-stopped` to return the
selected agent to its prior off state. This stops/disables the replacement,
proves it is gone, checks the original remains inactive/disabled/PID 0, and
retains private work. Ordinary activation/rollback defaults remain unchanged.
GLM Flash's external virtual-environment links still need a separate saved-state
portability plan; it is not included in this initial stopped-service mode.

## Explicit Codex/Sol inner-sandbox policy

The default launch remains unchanged. Only Codex and Sol accept the explicit
`--codex-sandbox` option on native preparation, preflight and activation. It
requires a separately reviewed administrator installation of the exact
`codex-apparmor-v1.profile` and `codex-seccomp-v1.json` bytes under
`/etc/buzz-agent-isolation`, plus the identical AppArmor profile at
`/etc/apparmor.d/buzz-native-codex-v1` for boot persistence. Directories and
files must be root-owned, not group/world writable, and not symlinks. The
controller hashes the files before use and refuses missing or changed bytes.
The administrator must load the exact named profile in enforcing mode.

This is an exception to the earlier stock-profile contract, requiring explicit
approval before installation or credential-bearing tests. The seccomp candidate
retains its reviewed upstream base and adds the exact user/mount/PID/network
namespace flag combinations needed by the native sandbox, plus mount, umount2,
pivot_root and chroot. The named AppArmor derivative permits mount and pivot_root
and retains the other rendered upstream rules. Its upstream comparison has not
been proven identical to the installed Docker engine's compiled default. Mount
authority is broader inside these selected containers; this is not a claim of
equivalence to Docker's defaults. No outer capability, privileged mode, host
namespace, bind mount, worker Docker access or full-access Codex mode is added.

Policy selection is bound into the preparation snapshot and generated service
command. Activation refuses a mismatched or omitted selection; Docker refuses
an unavailable named profile. Audit compares Docker's recorded seccomp JSON to
the verified installed policy and requires the exact AppArmor name, alongside
the existing UID, mount, namespace, read-only-root and capability checks.

`native_check.py --volume-prefix NAME` can test fresh separate private volumes
without altering the retained production/rollback copies. These copies and any
credential provisioning require their own authorization. A preflight never
starts a second relay-listening harness. It is not a cutover snapshot.

After explicit administrator installation, run the full package with the
matching images and `NATIVE_AGENT=codex NATIVE_SANDBOX=1`. The native boundary
journey then also drives the actual built-in Codex sandbox. It proves parent
write/connect controls work, file/UID/Git work succeeds, and the inner sandbox
denies the same outside write and network connection. Keep the real configured
model/file/Git/relay/SSH preflight, preservation/idle checks, exact switch review
and post-switch relay workflow as separate remaining gates. Existing agents
do not acquire this policy unless explicitly selected at their own restart.
Max's private workspace volume also appears at its original nest path so saved
absolute Git worktree links keep working. This mounts the same private volume
at two paths; it does not mount the original host workspace or host home.

### Messaging edits after provisioning

Generated units clear all forwarded keys with empty Environment defaults; the
private EnvironmentFile overrides them on every start. Empty defaults are never
forwarded to a worker. This permits later Hive edits and clears removed settings
without inheriting another identity from the user manager. Do not freeze a
creation-time UnsetEnvironment list: it also erases later env-file additions.
Existing units need these defaults and a controller with empty-value filtering.
