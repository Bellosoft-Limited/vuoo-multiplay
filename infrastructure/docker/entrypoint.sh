#!/bin/sh
# Applies pending migrations (forward only, docs/stack.md §9) and then starts the server. A failed migration or an
# invalid configuration stops the container before it serves anything.
set -eu
node --enable-source-maps dist/migrate.js
exec node --enable-source-maps dist/main.js
