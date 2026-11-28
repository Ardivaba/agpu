#!/bin/sh
# Starts the JVM extension host (hosts.json runs this). Finds a JDK 21+, compiles the host and the SDK with javac on
# first use or after their sources changed (no Gradle involved; output on stderr, which the editor shows), then
# becomes the host process.
# The usual path (host compiled, nothing changed) starts no other process: every millisecond here is start-up time.
case $0 in /*) here=${0%/*} ;; *) here=$PWD/${0%/*} ;; esac

out=$here/build/host
missing="[jvm host] a JDK 21 or newer was not found: install one (\`brew install openjdk@21\`), or set AGPU_JAVA to its java executable. Looked at AGPU_JAVA, JAVA_HOME, PATH, Homebrew's openjdk and /usr/libexec/java_home."

# Prints the major version of a java executable, or nothing.
major() { "$1" -version 2>&1 | sed -n '1s/.*version "\([0-9]*\).*/\1/p'; }

# The first JDK that is 21 or newer. Asking each candidate its version costs a JVM start, so the answer is kept in
# build/host/java and reused while that file's JDK exists.
find_java() {
  for candidate in "${AGPU_JAVA:-}" "${JAVA_HOME:+$JAVA_HOME/bin/java}" "$(command -v java 2>/dev/null)" \
      /opt/homebrew/opt/openjdk@21/bin/java /opt/homebrew/opt/openjdk/bin/java /usr/local/opt/openjdk@21/bin/java /usr/local/opt/openjdk/bin/java \
      "$(/usr/libexec/java_home -v 21+ 2>/dev/null)/bin/java"; do
    [ -n "$candidate" ] && [ -x "$candidate" ] && [ -x "${candidate%/*}/javac" ] || continue
    [ "$candidate" = /usr/bin/java ] && continue   # macOS's launcher stub: slower to start; java_home below names the real one
    m=$(major "$candidate")
    if [ -n "$m" ] && [ "$m" -ge 21 ]; then echo "$candidate"; return 0; fi
    [ -n "${AGPU_JAVA:-}" ] && [ "$candidate" = "$AGPU_JAVA" ] && echo "[jvm host] AGPU_JAVA=$AGPU_JAVA is not a JDK 21 or newer, looking further" >&2
  done
  return 1
}

java=
if [ -n "${AGPU_JAVA:-}" ] && ! [ -x "$AGPU_JAVA" ]; then echo "[jvm host] AGPU_JAVA=$AGPU_JAVA is not an executable, looking further" >&2; fi
if [ -z "${AGPU_JAVA:-}" ] && [ -f "$out/java" ]; then read -r java < "$out/java"; [ -x "$java" ] || java=; fi
if [ -z "$java" ]; then
  java=$(find_java) || { echo "$missing" >&2; exit 127; }
  mkdir -p "$out" && [ -z "${AGPU_JAVA:-}" ] && echo "$java" > "$out/java"
fi

if [ "$1" = "--version" ]; then "$java" -version 2>&1 | head -1; exit 0; fi

jar=$out/agpu-host.jar
sdk=$here/../../sdk/jvm/src/main/java
stale=
if [ ! -f "$jar" ]; then stale=1; else
  for source in "$here"/src/main/java/dev/agpu/host/*.java "$sdk"/dev/agpu/editor/*.java "$sdk"/dev/agpu/editor/hosting/*.java; do
    if [ "$source" -nt "$jar" ]; then stale=1; break; fi
  done
fi
if [ -n "$stale" ]; then
  echo "[jvm host] compiling the host" >&2
  bin=${java%/*}
  rm -rf "$out/classes" "$out/agpu-host.jsa" && mkdir -p "$out/classes"
  if ! find "$here/src/main/java" "$sdk" -name '*.java' -print0 | xargs -0 "$bin/javac" --release 21 -encoding UTF-8 -nowarn -d "$out/classes" >&2; then
    echo "[jvm host] the host failed to compile (it needs JDK 21 or newer; this is $("$java" -version 2>&1 | head -1))" >&2
    exit 1
  fi
  "$bin/jar" --create --file "$jar.tmp" -C "$out/classes" . >&2 && mv "$jar.tmp" "$jar" || exit 1
fi

# Start-up: see README.md, "Start-up time". The class-data archive is written by the JVM itself on first exit.
exec "$java" -XX:SharedArchiveFile="$out/agpu-host.jsa" -XX:+AutoCreateSharedArchive -Xshare:auto \
  -XX:TieredStopAtLevel=1 -XX:+UseSerialGC -XX:-UsePerfData -Xss512k -Dfile.encoding=UTF-8 \
  ${AGPU_JAVA_OPTS:-} -cp "$jar" dev.agpu.host.Main
