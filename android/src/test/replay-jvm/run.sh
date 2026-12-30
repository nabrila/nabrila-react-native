#!/usr/bin/env bash
# Run after compileDebugKotlin. Keep these Android doubles off the normal unit test classpath.
set -eu
cd "$(dirname "$0")/../../.."
classes="$PWD/build/tmp/kotlin-classes/debug"
test -d "$classes" || { echo "Compile the Android debug library first" >&2; exit 1; }
sdk="$ANDROID_HOME/platforms/android-36/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
src=src/main/java/com/nabrila/reactnative
# The Gradle distribution already includes Kotlin. No dependency download or device required.
compiler=$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/wrapper/dists" -name 'kotlin-compiler-embeddable-*.jar' | sort -V | tail -1)
test -n "$compiler" || { echo "Missing Gradle Kotlin compiler" >&2; exit 1; }
lib=$(dirname "$compiler")
stdlib=("$lib"/kotlin-stdlib-[0-9]*.jar)
cp="$classes:$sdk:${stdlib[0]}"
java -cp "$lib/*" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -jvm-target 17 \
  -Xfriend-paths="$classes" -classpath "$cp" -d "$out" src/test/replay-jvm/*.kt \
  "$src"/{ReplayRecorder,ReplayTake,ReplayMotion,ReplayPace,ScrollWatch,ListMark}.kt
java -cp "$out:$cp" com.nabrila.reactnative.FailuresKt
