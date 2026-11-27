# AIMCP V10.1.1 — npm public bridge (Windows / macOS / Linux)

Windows / macOS / Linux, Node.js 20+, Python 3 with venv (3.12 recommended), Git for GitHub installs.

On Windows: install Node.js 20+ (`winget install OpenJS.NodeJS.LTS`), Python 3 with "Add python.exe to PATH" enabled, and Git. `aimcp` checks the Node version first and stops with upgrade instructions when it is older than 20. File permissions (0600 key files) are not enforced by NTFS; protect `%USERPROFILE%\.aimcp-client` with folder ACLs. Only the public V10.1 client is included. The private engine and provider keys stay on the operator's cloud. No npm lifecycle scripts are used; setup is explicit.

```sh
npm install -g 'github:YOUR-ORG/aimcp-mcp#v10.1.1'
aimcp setup
aimcp activate --server https://YOUR-STAGING-HOST --email poc@example.com
aimcp status
aimcp tools
claude mcp add --transport stdio --scope user aimcp -- "$(command -v aimcp)" mcp
codex mcp add aimcp -- "$(command -v aimcp)" mcp
```

Replace placeholders with operator-issued values. Activation asks for the account password interactively. It stores device credentials outside the project (`~/.aimcp-client` by default); do not delete or share them. Existing device registrations may require administrator-assisted migration. The inherited client automatically installs/checks the AIMCP-authored OmniRoute skill on status/tools/MCP startup; it refuses collisions and does not install the upstream router. The npm installation itself does not modify agent configuration. Do not point hosts directly at `/v1/mcp/execute`: it uses an AIMCP-specific signed HTTPS protocol, not a standard remote MCP transport. The local bridge presents stdio MCP. Normal host conversations are not automatically verified. Only share synthetic or explicitly authorized sources during PoC. Provider calls can incur charges. Actual cloud and model acceptance remain unverified. Package name is proposed, npm registry availability is not checked, and no repository or registry publication has been performed.
