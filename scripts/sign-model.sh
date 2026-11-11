#!/bin/bash
# Sign a model file for a hot update: writes <model>.sig (ed25519, detached). The guardian on the target verifies it
# with the public key compiled into it (qnx/model_sig.hpp) and refuses any model without a valid signature.
#   scripts/sign-model.sh <private key.pem> models/v2.vlm [...]
# The private key is not in the repository; with your own key, put its public half into qnx/model_sig.hpp:
#   openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | xxd -i
# Before signing, each model must pass the falsification check of docs/pccp.md 2.3 (build/falsify --model <file> 2000 7,
# about 15 s; FALSIFY=<path> for another build): a model that fails it is not signed. The other 2.3 checks run on Pulse
# and are not run here.
set -eo pipefail
key=${1:?usage: sign-model.sh <private key.pem> <model.vlm>...}; shift
falsify=${FALSIFY:-$(dirname "$0")/../build/falsify}
[ -x "$falsify" ] || { echo "no $falsify: build first (cmake --build build --target falsify)" >&2; exit 1; }
for m in "$@"; do
    if ! out=$("$falsify" --model "$m" 2000 7); then
        echo "$out" >&2; echo "NOT signed $m: it fails the falsification check (docs/pccp.md 2.3)" >&2; exit 1
    fi
    echo "$out" | grep -E '^(guardian on: lowest|PCCP check)'
    openssl pkeyutl -sign -inkey "$key" -rawin -in "$m" -out "$m.sig"; echo "signed $m"
done
