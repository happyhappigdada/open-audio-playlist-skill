#!/usr/bin/env bash
set -euo pipefail

# One-step automated installer for open-audio-playlist standalone CLI + local SearXNG.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BIN_DIR="${HOME}/.local/bin"

echo "==> 1/3 Installing open-audio-playlist CLI into ${BIN_DIR}..."
chmod +x "${REPO_ROOT}/scripts/audio_playlist_cli.mjs"
mkdir -p "${BIN_DIR}"
ln -sfn "${REPO_ROOT}/scripts/audio_playlist_cli.mjs" "${BIN_DIR}/open-audio-playlist"

echo "==> 2/3 Running automated setup (local SearXNG + cloud target check)..."
node "${REPO_ROOT}/scripts/audio_playlist_cli.mjs" setup

echo "==> 3/3 Installation complete! Verify with:"
echo "    open-audio-playlist version"
echo "    open-audio-playlist searxng status"
