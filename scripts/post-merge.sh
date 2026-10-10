#!/bin/bash
set -euo pipefail
pnpm install --frozen-lockfile
# ScriptLaunch currently has no database models or database-backed app state.
# Add an explicit, reviewed migration step here when persistent models are added.
