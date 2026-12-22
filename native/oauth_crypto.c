// The Rattle ABI passes a byte slice as (address, length). No borrowed data
// survives either call. Return zero on any transport, key or signature error.
#include <curl/curl.h>
#include <openssl/core_names.h>
#include <openssl/evp.h>
#include <openssl/param_build.h>
#include <openssl/rsa.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static pthread_once_t once = PTHREAD_ONCE_INIT;
static int ready;

static void start_curl(void) {
    if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) return;
    const curl_version_info_data *version = curl_version_info(CURLVERSION_NOW);
    ready = version && version->ssl_version &&
        strncmp(version->ssl_version, "OpenSSL/", 8) == 0;
}

struct output {
    unsigned char *data;
    size_t length, capacity;
};

static size_t receive(char *chunk, size_t width, size_t count, void *target) {
    struct output *out = target;
    if (!width || count > (out->capacity - out->length) / width) return 0;
    size_t n = count * width;
    memcpy(out->data + out->length, chunk, n);
    out->length += n;
    return n;
}

// Endpoints and the optional Basic header arrive as length-delimited strings.
static char *string_copy(const unsigned char *data, size_t length) {
    if (!length || length > 16384) return NULL;
    for (size_t i = 0; i < length; ++i)
        if (data[i] < 32 || data[i] > 126) return NULL;
    char *result = malloc(length + 1);
    if (result) {
        memcpy(result, data, length);
        result[length] = 0;
    }
    return result;
}

// ASCII case-insensitive prefix comparison for HTTP media types.
static int ascii_eq_ci(const char *a, const char *b, size_t n) {
    for (size_t i = 0; i < n; ++i) {
        unsigned char x = (unsigned char)a[i];
        unsigned char y = (unsigned char)b[i];
        if (x >= 'A' && x <= 'Z') x = (unsigned char)(x - 'A' + 'a');
        if (y >= 'A' && y <= 'Z') y = (unsigned char)(y - 'A' + 'a');
        if (x != y) return 0;
    }
    return 1;
}

size_t rwf_https(const unsigned char *url, size_t url_len,
                 const unsigned char *body, size_t body_len,
                 const unsigned char *auth, size_t auth_len,
                 unsigned char *data, size_t capacity) {
    if (pthread_once(&once, start_curl) || !ready || body_len > 65536 ||
        !capacity || capacity > 1048576) return 0;
    size_t result = 0;
    struct output out = {data, 0, capacity};
    char *endpoint = string_copy(url, url_len);
    char *header = string_copy(auth, auth_len);
    struct curl_slist *headers = NULL;
    CURL *curl = curl_easy_init();
    long status = 0;
    char *type = NULL;
    if (!curl || !endpoint || strncmp(endpoint, "https://", 8)) goto done;
    if (auth_len && (!header || strncmp(header, "Authorization: Basic ", 21))) goto done;
    headers = curl_slist_append(NULL, "Accept: application/json");
    if (!headers) goto done;
    if (body_len) {
        struct curl_slist *next = curl_slist_append(headers, "Content-Type: application/x-www-form-urlencoded");
        if (!next) goto done;
        headers = next;
    }
    if (header) {
        struct curl_slist *both = curl_slist_append(headers, header);
        if (!both) goto done;
        headers = both;
    }
#define SET(option, value) if (curl_easy_setopt(curl, option, value) != CURLE_OK) goto done
    SET(CURLOPT_URL, endpoint);
    SET(CURLOPT_PROTOCOLS_STR, "https");
    SET(CURLOPT_FOLLOWLOCATION, 0L);
    SET(CURLOPT_DISALLOW_USERNAME_IN_URL, 1L);
    SET(CURLOPT_PROXY, "");
    SET(CURLOPT_SSL_VERIFYPEER, 1L);
    SET(CURLOPT_SSL_VERIFYHOST, 2L);
    SET(CURLOPT_SSLVERSION, (long)CURL_SSLVERSION_TLSv1_2);
    const char *ca = getenv("SSL_CERT_FILE");
    if (ca && *ca) { SET(CURLOPT_CAINFO, ca); }
    SET(CURLOPT_NOSIGNAL, 1L);
    SET(CURLOPT_CONNECTTIMEOUT_MS, 4000L);
    SET(CURLOPT_TIMEOUT_MS, 10000L);
    SET(CURLOPT_HTTPHEADER, headers);
    SET(CURLOPT_WRITEFUNCTION, receive);
    SET(CURLOPT_WRITEDATA, &out);
    if (body_len) {
        SET(CURLOPT_POSTFIELDSIZE, (long)body_len);
        SET(CURLOPT_POSTFIELDS, (const char *)body);
    }
#undef SET
    if (curl_easy_perform(curl) == CURLE_OK &&
        curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status) == CURLE_OK && status == 200 &&
        curl_easy_getinfo(curl, CURLINFO_CONTENT_TYPE, &type) == CURLE_OK && type) {
        size_t n = strcspn(type, "; \t");
        if ((n == 16 && ascii_eq_ci(type, "application/json", n)) ||
            (n == 24 && ascii_eq_ci(type, "application/jwk-set+json", n))) result = out.length;
    }
done:
    if (curl) curl_easy_cleanup(curl);
    curl_slist_free_all(headers);
    free(header);
    free(endpoint);
    return result;
}

int rwf_rs256(const unsigned char *modulus, size_t nlen,
              const unsigned char *exponent, size_t elen,
              const unsigned char *message, size_t length,
              const unsigned char *signature, size_t slen) {
    if (nlen < 256 || nlen > 1024 || !elen || elen > 8 || slen != nlen ||
        !length || !modulus[0] || !exponent[0]) return 0;
    BIGNUM *n = BN_bin2bn(modulus, (int)nlen, NULL);
    BIGNUM *e = BN_bin2bn(exponent, (int)elen, NULL);
    EVP_PKEY_CTX *build = EVP_PKEY_CTX_new_from_name(NULL, "RSA", NULL);
    OSSL_PARAM_BLD *fields = OSSL_PARAM_BLD_new();
    OSSL_PARAM *params = NULL;
    EVP_PKEY *key = NULL;
    EVP_MD_CTX *digest = EVP_MD_CTX_new();
    EVP_PKEY_CTX *verify = NULL;
    int valid = n && e && build && fields && digest && BN_num_bits(n) >= 2048 &&
        BN_is_odd(n) && BN_is_odd(e) && !BN_is_one(e) &&
        OSSL_PARAM_BLD_push_BN(fields, OSSL_PKEY_PARAM_RSA_N, n) &&
        OSSL_PARAM_BLD_push_BN(fields, OSSL_PKEY_PARAM_RSA_E, e) &&
        (params = OSSL_PARAM_BLD_to_param(fields)) &&
        EVP_PKEY_fromdata_init(build) == 1 &&
        EVP_PKEY_fromdata(build, &key, EVP_PKEY_PUBLIC_KEY, params) == 1 &&
        EVP_DigestVerifyInit(digest, &verify, EVP_sha256(), NULL, key) == 1 &&
        EVP_PKEY_CTX_set_rsa_padding(verify, RSA_PKCS1_PADDING) > 0 &&
        EVP_DigestVerify(digest, signature, slen, message, length) == 1;
    EVP_MD_CTX_free(digest);
    EVP_PKEY_free(key);
    OSSL_PARAM_free(params);
    OSSL_PARAM_BLD_free(fields);
    EVP_PKEY_CTX_free(build);
    BN_free(e);
    BN_free(n);
    return valid;
}
