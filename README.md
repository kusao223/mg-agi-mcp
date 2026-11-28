# AIMCP V10.1.4 — npm public bridge (Windows / macOS / Linux)

Windows / macOS / Linux, Node.js 20+, Python 3 with venv (3.12 recommended), Git for GitHub installs.

On Windows: install Node.js 20+ (`winget install OpenJS.NodeJS.LTS`), Python 3 with "Add python.exe to PATH" enabled, and Git. `aimcp` checks the Node version first and stops with upgrade instructions when it is older than 20. Only the public V10.1 client is included. The private engine and provider keys stay on the operator's cloud. No npm lifecycle scripts are used; setup is explicit.

macOS / Linux (bash, zsh):

```sh
npm install -g 'github:YOUR-ORG/aimcp-mcp#v10.1.4'
aimcp setup
aimcp activate --server 'https://YOUR-STAGING-HOST' --email 'poc@example.com'
aimcp status
aimcp tools
claude mcp add --transport stdio --scope user aimcp -- "$(command -v aimcp)" mcp
codex mcp add aimcp -- "$(command -v aimcp)" mcp
```

Windows (PowerShell or Command Prompt) — **the quoting is different**. `cmd.exe` does not
treat `'` as a quote character and `$(...)` is POSIX shell syntax, so use `"` and `cmd /c`:

```bat
npm install -g "github:YOUR-ORG/aimcp-mcp#v10.1.4"
aimcp setup
aimcp activate --server "https://YOUR-STAGING-HOST" --email "poc@example.com"
aimcp status
aimcp tools
claude mcp add --transport stdio --scope user aimcp -- cmd /c aimcp mcp
codex mcp add aimcp -- cmd /c aimcp mcp
```

`aimcp activate` strips a matching pair of surrounding quotes from `--server`, `--email`,
`--token` and `--label`, and says so on stderr. `cmd.exe` leaves `'...'` in the value, which
previously surfaced as a misleading "AIMCP requires HTTPS" error.

The password prompt hides what you type. Add `--show-password` to type it visibly, or skip
the prompt entirely with a portal-issued activation key:

```bat
aimcp activate --server "https://YOUR-HOST" --email "you@example.com" --token "mgk_..."
```

The key is single-use and expires 15 minutes after it is issued. The customer portal shows
the whole command with the key already embedded, so there is nothing to assemble by hand.

On Windows an MCP host cannot launch `aimcp` directly (npm installs it as `aimcp.cmd`, and
Node refuses to spawn `.cmd` without a shell), so the stdio command must go through `cmd /c`.
If `claude mcp list` shows the server failing to start, check that the stored args are
`["/c", "aimcp", "mcp"]`.

## Key storage permissions

NTFS ignores POSIX mode bits, so `0600` alone does not protect the device key on Windows.
`aimcp activate` therefore resets the ACL on `%USERPROFILE%\.aimcp-client`: inheritance is
removed and only the current user's SID keeps full control. If that step cannot run, the
client prints a warning instead of failing silently.

```sh
aimcp harden     # re-apply owner-only permissions and print the resulting ACL / mode bits
```

`aimcp harden` is a purely local command; it works before activation and makes no network call.
On macOS/Linux it reports the POSIX mode bits (`0700` folder, `0600` files), which are already
effective there.

## Device signing keys

| `--key-type` | Platform | Where the private key lives |
|---|---|---|
| `ed25519` (default) | Windows / macOS / Linux | PKCS#8 file, `0600` + owner-only ACL |
| `secure-enclave` | macOS only | Apple Secure Enclave, non-exportable |
| `windows-tpm` | Windows only | TPM 2.0 via CNG "Microsoft Platform Crypto Provider", non-exportable |

```sh
aimcp activate --server https://YOUR-HOST --email YOU@example.com --key-type windows-tpm
```

Hardware-backed key types are opt-in. Before any registration is sent, the client signs a
random challenge locally and verifies it against the exported public key; if that self-test
fails, nothing is registered and the device slot is not consumed. `windows-tpm` requires a
TPM 2.0 chip exposed through the Platform Crypto Provider; where it is unavailable, use the
default `ed25519`. The server verifies both hardware types as wire type `p256` and cannot
attest that a key is hardware-backed.

## Project-local installation

`aimcp-bootstrap --project` writes a launcher under `.aimcp/`. On Windows it is `mg.cmd`
(a batch wrapper); on macOS/Linux it is `mg` (`#!/bin/sh`, mode `0755`).

Replace placeholders with operator-issued values. Activation asks for the account password interactively. It stores device credentials outside the project (`~/.aimcp-client` by default); do not delete or share them. Existing device registrations may require administrator-assisted migration. The inherited client automatically installs/checks the AIMCP-authored OmniRoute skill on status/tools/MCP startup; it refuses collisions and does not install the upstream router. The npm installation itself does not modify agent configuration. Do not point hosts directly at `/v1/mcp/execute`: it uses an AIMCP-specific signed HTTPS protocol, not a standard remote MCP transport. The local bridge presents stdio MCP. Normal host conversations are not automatically verified. Only share synthetic or explicitly authorized sources during PoC. Provider calls can incur charges. Actual cloud and model acceptance remain unverified. Package name is proposed, npm registry availability is not checked, and no repository or registry publication has been performed.
