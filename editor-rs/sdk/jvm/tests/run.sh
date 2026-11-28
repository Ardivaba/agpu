#!/bin/sh
# The JVM SDK's tests: compiles the SDK, tests/readme (the README's java blocks) and tests/sdk with javac, then runs
# them. No Gradle, nothing from the network. From editor-rs/: lockf -k .build.lock sh sdk/jvm/tests/run.sh
set -e
here=$(cd "$(dirname "$0")" && pwd)
sdk=$(dirname "$here")
java=${AGPU_JAVA:-$(command -v java)}
bin=$(dirname "$java")
out=$(mktemp -d "${TMPDIR:-/tmp}/agpu-jvm-tests.XXXXXX")
trap 'rm -rf "$out"' EXIT
find "$sdk/src/main/java" "$here/readme" "$here/sdk" -name '*.java' -print0 | xargs -0 "$bin/javac" --release 21 -encoding UTF-8 -Xlint:-options -d "$out"
"$java" -cp "$out" sdk.SdkTest "$sdk"
