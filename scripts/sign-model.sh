#!/bin/bash
# Sign a model file for a hot update: writes <model>.sig (ed25519, detached). The guardian on the target verifies it
# with the public key compiled into it (qnx/model_sig.hpp) and refuses any model without a valid signature.
#   scripts/sign-model.sh <private key.pem> models/v2.vlm [...]
# The private key is not in the repository; with your own key, put its public half into qnx/model_sig.hpp:
#   openssl pkey -in key.pem -pubout -outform DER | tail -c 32 | xxd -i
set -eo pipefail
key=${1:?usage: sign-model.sh <private key.pem> <model.vlm>...}; shift
for m in "$@"; do openssl pkeyutl -sign -inkey "$key" -rawin -in "$m" -out "$m.sig"; echo "signed $m"; done
