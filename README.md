# MG AGI V10.4.0 — npm public bridge (Windows / macOS / Linux)

Windows / macOS / Linux, Node.js 20+, Python 3 with venv (3.12 recommended), Git for GitHub installs.

On Windows: install Node.js 20+ (`winget install OpenJS.NodeJS.LTS`), Python 3 with "Add python.exe to PATH" enabled, and Git. `mgagi` checks the Node version first and stops with upgrade instructions when it is older than 20. Only the public V10.1 client is included. The private engine and provider keys stay on the operator's cloud. No npm lifecycle scripts are used; setup is explicit.

macOS / Linux (bash, zsh):

```sh
npm install -g 'github:YOUR-ORG/mg-agi-mcp#v10.4.0'
mgagi setup
mgagi activate --server 'https://YOUR-STAGING-HOST' --email 'poc@example.com'
mgagi status
mgagi tools
claude mcp add --transport stdio --scope user mgagi -- "$(command -v mgagi)" mcp
codex mcp add mgagi -- "$(command -v mgagi)" mcp
```

Windows (PowerShell or Command Prompt) — **the quoting is different**. `cmd.exe` does not
treat `'` as a quote character and `$(...)` is POSIX shell syntax, so use `"` and `cmd /c`:

```bat
npm install -g "github:YOUR-ORG/mg-agi-mcp#v10.4.0"
mgagi setup
mgagi activate --server "https://YOUR-STAGING-HOST" --email "poc@example.com"
mgagi status
mgagi tools
claude mcp add --transport stdio --scope user mgagi -- cmd /c mgagi mcp
codex mcp add mgagi -- cmd /c mgagi mcp
```

`mgagi activate` strips a matching pair of surrounding quotes from `--server`, `--email`,
`--token` and `--label`, and says so on stderr. `cmd.exe` leaves `'...'` in the value, which
previously surfaced as a misleading "MG AGI requires HTTPS" error.

The password prompt hides what you type. Add `--show-password` to type it visibly, or skip
the prompt entirely with a portal-issued activation key:

```bat
mgagi activate --server "https://YOUR-HOST" --email "you@example.com" --token "mgk_..."
```

The key is single-use and expires 15 minutes after it is issued. The customer portal shows
the whole command with the key already embedded, so there is nothing to assemble by hand.

On Windows an MCP host cannot launch `mgagi` directly (npm installs it as `mgagi.cmd`, and
Node refuses to spawn `.cmd` without a shell), so the stdio command must go through `cmd /c`.
If `claude mcp list` shows the server failing to start, check that the stored args are
`["/c", "mgagi", "mcp"]`.

## Upgrading

```sh
mgagi-upgrade            # install the newest published version, then re-run setup
mgagi-upgrade --check    # only report whether a newer version exists
mgagi upgrade            # same as mgagi-upgrade
```

It reads the published tags of `kusao223/mg-agi-mcp`, compares them with the installed
version, and stops when there is nothing to do. The device registration and the key folder
are untouched, so no re-activation is needed after an upgrade.

## Releasing this device

One account may hold one active device. To move to a new machine, release the old one first:

```sh
mgagi deactivate
```

It signs the request with the device key, so no password and no activation key are needed.
The server marks the registration inactive and only then are `config.json` and the private
key deleted locally — never the other way round, or the device slot would stay used with no
key left to release it.

The same thing can be done from the customer portal (Devices page), per device or for all of
them, and the portal can release the old device and issue a fresh activation key in one step.

`--local-only` deletes the local files **without** releasing the server registration. Use it
only when the server cannot be reached at all; the slot then has to be freed in the portal.

## Status line (optional)

`mgagi-statusline` renders the MG AGI version and the device state in the Claude Code
status line. Add it to `~/.claude/settings.json` (`%USERPROFILE%\.claude\settings.json`
on Windows):

```json
{
  "statusLine": { "type": "command", "command": "mgagi-statusline", "refreshInterval": 10 }
}
```

```
work │ Opus 5
🔧 MG AGI v10.3.0 ●mcp.your-host.example      registered, with the gateway host
🔧 MG AGI v10.3.0 ○未登録                      not activated yet
```

It reads only local files — no network call, so it does not poll the gateway. If CCAGI SDK
is installed, its status line is used as the base and the MG AGI part is appended to the
line that mentions MCP instead of replacing it. If the command cannot be resolved on
Windows, use `cmd /c mgagi-statusline`.

## Renamed from AIMCP (v10.2.0)

The product is **MG AGI**. The former `aimcp` naming is gone:

| Before (≤ v10.1.4) | Now (v10.2.0) |
|---|---|
| `aimcp` | **`mgagi`** |
| `@rigare-japan/aimcp` | **`@mgf/mg-agi`** |
| `github:kusao223/aimcp-mcp` | **`github:kusao223/mg-agi-mcp`** (the old URL redirects) |
| `~/.aimcp-client` | **`~/.mgagi-client`** — moved automatically on first run |
| MCP server name `aimcp` | **`mgagi`** |
| project-local `.aimcp/` | **`.mgagi/`** |

Coming from v10.1.x:

```bat
npm uninstall -g @rigare-japan/aimcp
npm install -g "github:kusao223/mg-agi-mcp#v10.4.0"
mgagi setup
mgagi status
claude mcp remove aimcp
claude mcp add --transport stdio --scope user mgagi -- cmd /c mgagi mcp
```

The device key is moved from `~/.aimcp-client` to `~/.mgagi-client` the first time `mgagi`
runs, so **the device does not have to be registered again**. Only the MCP host entry has to
be re-pointed, because the command name changed. The leftover `~/.aimcp-npm` folder holds the
old Python virtualenvs and can be deleted.

## Key storage permissions

NTFS ignores POSIX mode bits, so `0600` alone does not protect the device key on Windows.
`mgagi activate` therefore resets the ACL on `%USERPROFILE%\.mgagi-client`: inheritance is
removed and only the current user's SID keeps full control. If that step cannot run, the
client prints a warning instead of failing silently.

```sh
mgagi harden     # re-apply owner-only permissions and print the resulting ACL / mode bits
```

`mgagi harden` is a purely local command; it works before activation and makes no network call.
On macOS/Linux it reports the POSIX mode bits (`0700` folder, `0600` files), which are already
effective there.

## Device signing keys

| `--key-type` | Platform | Where the private key lives |
|---|---|---|
| `ed25519` (default) | Windows / macOS / Linux | PKCS#8 file, `0600` + owner-only ACL |
| `secure-enclave` | macOS only | Apple Secure Enclave, non-exportable |
| `windows-tpm` | Windows only | TPM 2.0 via CNG "Microsoft Platform Crypto Provider", non-exportable |

```sh
mgagi activate --server https://YOUR-HOST --email YOU@example.com --key-type windows-tpm
```

Hardware-backed key types are opt-in. Before any registration is sent, the client signs a
random challenge locally and verifies it against the exported public key; if that self-test
fails, nothing is registered and the device slot is not consumed. `windows-tpm` requires a
TPM 2.0 chip exposed through the Platform Crypto Provider; where it is unavailable, use the
default `ed25519`. The server verifies both hardware types as wire type `p256` and cannot
attest that a key is hardware-backed.

## Project-local installation

`mgagi-bootstrap --project` writes a launcher under `.mgagi/`. On Windows it is `mg.cmd`
(a batch wrapper); on macOS/Linux it is `mg` (`#!/bin/sh`, mode `0755`).

Replace placeholders with operator-issued values. Activation asks for the account password interactively. It stores device credentials outside the project (`~/.mgagi-client` by default); do not delete or share them. Existing device registrations may require administrator-assisted migration. The inherited client automatically installs/checks the MG AGI-authored OmniRoute skill on status/tools/MCP startup; it refuses collisions and does not install the upstream router. The npm installation itself does not modify agent configuration. Do not point hosts directly at `/v1/mcp/execute`: it uses an MG AGI-specific signed HTTPS protocol, not a standard remote MCP transport. The local bridge presents stdio MCP. Normal host conversations are not automatically verified. Only share synthetic or explicitly authorized sources during PoC. Provider calls can incur charges. The client is published as a public GitHub repository and installed with `npm install -g github:...`; it is not published to the npm registry.
