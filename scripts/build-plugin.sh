#!/usr/bin/env bash
# Builds the plugin zip. Uses two SailPoint jars from your own IIQ; they are never committed.
# Usage: IIQ_HOME=/path/to/webapps/identityiq scripts/build-plugin.sh [-Piiq9]
#   default  IIQ 8.x with Java 8
#   -Piiq9   IIQ 9.0 with Java 17 or later; IIQ_HOME must then be a 9.0 installation (not tested)
set -euo pipefail
cd "$(dirname "$0")/../iiq-agent-diagnostics-plugin"
: "${IIQ_HOME:?Set IIQ_HOME to your webapps/identityiq folder}"
JAVA=1.8; ZIP=agent-diagnostics.zip; PROFILE=()
case "${1:-}" in
  '') ;;
  -Piiq9) JAVA=17; ZIP=agent-diagnostics-iiq9.zip; PROFILE=(-Piiq9) ;;
  *) echo "Unknown option: $1" >&2; exit 2 ;;
esac
# On macOS, pick the right Java. Elsewhere, set JAVA_HOME yourself; the build checks its version.
if [[ -x /usr/libexec/java_home ]]; then JAVA_HOME="$(/usr/libexec/java_home -v "$JAVA")"; export JAVA_HOME; fi

VERSION="$(unzip -p "$IIQ_HOME/WEB-INF/lib/identityiq.jar" META-INF/MANIFEST.MF | tr -d '\r' | sed -nE 's/^Implementation-Version: ([^ ]+).*/\1/p')"
[[ -n "$VERSION" ]] || { echo "Could not read the IIQ version from identityiq.jar" >&2; exit 1; }
for name in identityiq connector-bundle-identityiq; do
  file="$IIQ_HOME/WEB-INF/lib/$name.jar"
  if ! cmp -s "$file" "$HOME/.m2/repository/sailpoint/$name/$VERSION/$name-$VERSION.jar"; then
    ./mvnw -q -B -N org.apache.maven.plugins:maven-install-plugin:3.1.3:install-file \
      -Dfile="$file" -DgroupId=sailpoint -DartifactId="$name" -Dversion="$VERSION" -Dpackaging=jar -DgeneratePom=true
  fi
done
# Unit tests run against IIQ's real libraries.
LIBS="$(printf '%s,' "$IIQ_HOME"/WEB-INF/lib/*.jar)"
./mvnw -q -B clean package ${PROFILE[@]+"${PROFILE[@]}"} -Diiq.version="$VERSION" -Dmaven.test.additionalClasspath="${LIBS%,}"
echo "Built for IIQ $VERSION: $PWD/target/$ZIP"
