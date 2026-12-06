#! /bin/bash

set -euo pipefail
set -x

REDLINE_ENV=bun mise exec -- bun bin/redline.mjs review \
  --repository "$(pwd -P)" \
  --base origin/main \
  --worktree all \
  --output "$HOME/.local/state/redline/reviews/openrouter-$(date +%Y%m%d-%H%M%S)" \
  --progress
