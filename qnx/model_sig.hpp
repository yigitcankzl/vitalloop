// Model signature check for hot updates: ed25519 over the whole model file, verified with OpenSSL's libcrypto
// (part of QNX 8.0) against the public key below. Only the guardian (trusted) calls this.
#pragma once
#include <openssl/evp.h>

#include <string>

namespace vl::qnx {

// Public half of the model-signing key (scripts/sign-model.sh).
constexpr unsigned char kModelKey[32] = {
    0xf5, 0xc2, 0x40, 0xe0, 0x07, 0x19, 0xf3, 0x11, 0xc3, 0x50, 0x9f, 0x45, 0x32, 0xbd, 0xd7, 0x3d,
    0x88, 0xda, 0x56, 0x77, 0x03, 0xed, 0x1a, 0x39, 0x47, 0x50, 0xca, 0xcd, 0xc8, 0xeb, 0xbe, 0x47};

inline bool signature_ok(const std::string& data, const std::string& sig) {
    if (sig.size() != 64) return false;
    EVP_PKEY* key = EVP_PKEY_new_raw_public_key(EVP_PKEY_ED25519, nullptr, kModelKey, sizeof kModelKey);
    EVP_MD_CTX* ctx = EVP_MD_CTX_new();
    bool ok = key && ctx && EVP_DigestVerifyInit(ctx, nullptr, nullptr, nullptr, key) == 1 &&
              EVP_DigestVerify(ctx, reinterpret_cast<const unsigned char*>(sig.data()), sig.size(),
                               reinterpret_cast<const unsigned char*>(data.data()), data.size()) == 1;
    EVP_MD_CTX_free(ctx);
    EVP_PKEY_free(key);
    return ok;
}

}  // namespace vl::qnx
