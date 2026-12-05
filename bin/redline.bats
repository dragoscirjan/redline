#!/usr/bin/env bats

setup() {
  PROJECT_ROOT="$(cd "$BATS_TEST_DIRNAME/.." && pwd)"
  cd "$BATS_TEST_TMPDIR" || return 1
}

@test "help identifies local direct-runtime review execution" {
  run env REDLINE_ENV=bun bun "$PROJECT_ROOT/bin/redline.mjs" --help
  [ "$status" -eq 0 ]
  [[ "$output" == *"Bounded direct-runtime local Git reviews."* ]]
}

@test "JSON status distinguishes available and unimplemented capabilities" {
  run env REDLINE_ENV=bun bun "$PROJECT_ROOT/bin/redline.mjs" status --json
  [ "$status" -eq 0 ]
  [[ "$output" == *'"phase":"local-review"'* ]]
  [[ "$output" == *'"review":"local-git"'* ]]
  [[ "$output" == *'"publication":"not-implemented"'* ]]
}

@test "review requires explicit target arguments even with a configuration default" {
  run env REDLINE_ENV=bun bun "$PROJECT_ROOT/bin/redline.mjs" review
  [ "$status" -eq 2 ]
  [[ "$output" == *"invalid command or option"* ]]
}

@test "RPC fails explicitly rather than pretending to start a server" {
  run env REDLINE_ENV=bun bun "$PROJECT_ROOT/bin/redline.mjs" rpc
  [ "$status" -eq 2 ]
  [[ "$output" == *"rpc execution is not implemented"* ]]
}

@test "the alternate review executable also requires explicit arguments" {
  run env REDLINE_ENV=bun bun "$PROJECT_ROOT/bin/redline-review.mjs"
  [ "$status" -eq 2 ]
  [[ "$output" == *"invalid command or option"* ]]
}
