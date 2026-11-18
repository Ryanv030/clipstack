#!/bin/sh
# One-time setup: creates a signing identity used only for ClipStack builds on
# this Mac, so macOS keeps recognising rebuilt copies as the same app (and the
# Accessibility permission survives rebuilds).
#
# Uses the openssl that ships with macOS (/usr/bin/openssl); newer OpenSSL
# builds write a file format the macOS keychain cannot import.
#
# It lives in its own keychain file, apart from your login keychain:
#   ~/Library/Application Support/ClipStack Signing/
# Delete that folder to undo this; builds then go back to ad-hoc signing.
set -eu

DIR="$HOME/Library/Application Support/ClipStack Signing"
KEYCHAIN="$DIR/signing.keychain-db"
NAME="ClipStack Local Signing"

if [ -f "$KEYCHAIN" ]; then
  echo "Signing identity already exists in $DIR"
  exit 0
fi

umask 077
mkdir -p "$DIR"
# Leave nothing behind if any step below fails.
DONE=0
cleanup() { rm -rf "$TMP"; [ "$DONE" = 1 ] || { security delete-keychain "$KEYCHAIN" 2>/dev/null; rm -rf "$DIR"; }; }
TMP=$(mktemp -d)
trap cleanup EXIT
PW=$(/usr/bin/openssl rand -hex 24)
printf '%s' "$PW" > "$DIR/password"

cat > "$TMP/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $NAME
[ext]
basicConstraints = critical, CA:false
keyUsage = critical, digitalSignature
extendedKeyUsage = critical, codeSigning
CNF

/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$TMP/cert.cnf" -keyout "$TMP/key.pem" -out "$TMP/cert.pem" 2>/dev/null
/usr/bin/openssl pkcs12 -export -inkey "$TMP/key.pem" -in "$TMP/cert.pem" -name "$NAME" -out "$TMP/identity.p12" -passout "pass:$PW"

security create-keychain -p "$PW" "$KEYCHAIN"
security set-keychain-settings "$KEYCHAIN"
security import "$TMP/identity.p12" -k "$KEYCHAIN" -P "$PW" -T /usr/bin/codesign >/dev/null
security set-key-partition-list -S apple-tool:,apple: -s -k "$PW" "$KEYCHAIN" >/dev/null

DONE=1
echo "Created signing identity \"$NAME\" in $DIR"
echo "Run 'npm run build' to sign the app with it."
