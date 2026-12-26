// Narrow C boundary for SMTP (SMTPS / mandatory STARTTLS / loopback dev) and
// Resend HTTPS API via libcurl (OpenSSL backend).
// The Rattle ABI passes each byte slice as (address, length). No borrowed data
// survives any call. Output buffers begin with a 4-byte little-endian length.
#include <curl/curl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

static pthread_once_t mail_once = PTHREAD_ONCE_INIT;
static int mail_ready;

static void start_mail_curl(void) {
    if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) return;
    const curl_version_info_data *version = curl_version_info(CURLVERSION_NOW);
    mail_ready = version && version->ssl_version &&
        strncmp(version->ssl_version, "OpenSSL/", 8) == 0;
}

static void store_output(unsigned char *out, size_t cap, const unsigned char *src, size_t len) {
    if (!out || cap < 4) return;
    size_t max_body = cap - 4;
    if (len > max_body) len = max_body;
    uint32_t n = (uint32_t)len;
    out[0] = (unsigned char)(n & 0xff);
    out[1] = (unsigned char)((n >> 8) & 0xff);
    out[2] = (unsigned char)((n >> 16) & 0xff);
    out[3] = (unsigned char)((n >> 24) & 0xff);
    if (len) memcpy(out + 4, src, len);
}

static void store_msg(unsigned char *out, size_t cap, const char *msg) {
    if (!msg) msg = "";
    store_output(out, cap, (const unsigned char *)msg, strlen(msg));
}

static char *copy_ascii(const unsigned char *data, size_t len, size_t max_len) {
    if (!len || len > max_len) return NULL;
    for (size_t i = 0; i < len; ++i) {
        if (data[i] < 32 || data[i] > 126) return NULL;
    }
    char *copy = malloc(len + 1);
    if (copy) {
        memcpy(copy, data, len);
        copy[len] = 0;
    }
    return copy;
}

static int is_loopback_smtp_url(const char *url) {
    const char *rest = NULL;
    if (strncmp(url, "smtp://127.0.0.1", 16) == 0) rest = url + 16;
    else if (strncmp(url, "smtp://localhost", 16) == 0) rest = url + 16;
    else return 0;
    return *rest == 0 || *rest == ':' || *rest == '/';
}

struct upload_state {
    const unsigned char *data;
    size_t len;
    size_t pos;
};

static size_t read_upload(char *dst, size_t size, size_t nmemb, void *userdata) {
    struct upload_state *st = userdata;
    if (!size || !nmemb || st->pos >= st->len) return 0;
    size_t avail = st->len - st->pos;
    size_t room = size * nmemb;
    size_t n = avail < room ? avail : room;
    memcpy(dst, st->data + st->pos, n);
    st->pos += n;
    return n;
}

struct recv_buf {
    unsigned char *data;
    size_t len;
    size_t cap;
};

static size_t write_recv(char *chunk, size_t width, size_t count, void *userdata) {
    struct recv_buf *buf = userdata;
    if (!width || count > (buf->cap - buf->len) / width) return 0;
    size_t n = width * count;
    memcpy(buf->data + buf->len, chunk, n);
    buf->len += n;
    return n;
}

int32_t rwf_mail_smtp(
    const unsigned char *url, size_t url_len,
    int32_t use_tls,
    const unsigned char *username, size_t username_len,
    const unsigned char *password, size_t password_len,
    const unsigned char *mail_from, size_t mail_from_len,
    const unsigned char *rcpts, size_t rcpts_len,
    const unsigned char *mime, size_t mime_len,
    unsigned char *out, size_t out_cap
) {
    store_msg(out, out_cap, "");
    if (pthread_once(&mail_once, start_mail_curl) || !mail_ready) {
        store_msg(out, out_cap, "libcurl with OpenSSL backend unavailable");
        return -1;
    }
    if (!mime_len || mime_len > 20971520 || !rcpts_len || rcpts_len > 32768) {
        store_msg(out, out_cap, "invalid MIME or recipient payload size");
        return -1;
    }

    int32_t result = -1;
    char *endpoint = copy_ascii(url, url_len, 2048);
    char *user = username_len ? copy_ascii(username, username_len, 1024) : NULL;
    char *pass = password_len ? copy_ascii(password, password_len, 1024) : NULL;
    char *from = copy_ascii(mail_from, mail_from_len, 512);
    struct curl_slist *rcpt_list = NULL;
    CURL *curl = NULL;
    char errbuf[CURL_ERROR_SIZE];
    errbuf[0] = 0;

    if (!endpoint || !from || (username_len && !user) || (password_len && !pass)) {
        store_msg(out, out_cap, "invalid SMTP parameters");
        goto done;
    }
    int is_smtps = strncmp(endpoint, "smtps://", 8) == 0;
    int is_smtp = strncmp(endpoint, "smtp://", 7) == 0;
    if (!is_smtps && !is_smtp) {
        store_msg(out, out_cap, "SMTP URL must use smtp:// or smtps://");
        goto done;
    }
    if (!use_tls && !is_loopback_smtp_url(endpoint)) {
        store_msg(out, out_cap, "plaintext SMTP is restricted to loopback");
        goto done;
    }
    if (is_smtps && !use_tls) {
        store_msg(out, out_cap, "smtps:// requires TLS");
        goto done;
    }

    // Split newline-delimited recipient addresses into curl_slist.
    size_t count = 0;
    size_t start = 0;
    while (start < rcpts_len) {
        size_t end = start;
        while (end < rcpts_len && rcpts[end] != '\n') ++end;
        size_t n = end - start;
        if (!n || n > 512 || count >= 50) {
            store_msg(out, out_cap, "invalid recipient list");
            goto done;
        }
        char *addr = copy_ascii(rcpts + start, n, 512);
        if (!addr) {
            store_msg(out, out_cap, "invalid recipient address");
            goto done;
        }
        struct curl_slist *next = curl_slist_append(rcpt_list, addr);
        free(addr);
        if (!next) {
            store_msg(out, out_cap, "out of memory");
            goto done;
        }
        rcpt_list = next;
        count += 1;
        start = end < rcpts_len ? end + 1 : rcpts_len;
    }
    if (!count) {
        store_msg(out, out_cap, "missing recipients");
        goto done;
    }

    curl = curl_easy_init();
    if (!curl) {
        store_msg(out, out_cap, "curl_easy_init failed");
        goto done;
    }

    struct upload_state upload = { mime, mime_len, 0 };
#define SET(opt, val) if (curl_easy_setopt(curl, opt, val) != CURLE_OK) { store_msg(out, out_cap, "curl_easy_setopt failed"); goto done; }
    SET(CURLOPT_URL, endpoint);
    SET(CURLOPT_PROTOCOLS_STR, is_smtps ? "smtps" : "smtp");
    SET(CURLOPT_DISALLOW_USERNAME_IN_URL, 1L);
    SET(CURLOPT_PROXY, "");
    SET(CURLOPT_NOSIGNAL, 1L);
    SET(CURLOPT_CONNECTTIMEOUT_MS, 5000L);
    SET(CURLOPT_TIMEOUT_MS, 15000L);
    SET(CURLOPT_ERRORBUFFER, errbuf);
    if (use_tls) {
        SET(CURLOPT_USE_SSL, (long)CURLUSESSL_ALL);
        SET(CURLOPT_SSL_VERIFYPEER, 1L);
        SET(CURLOPT_SSL_VERIFYHOST, 2L);
        SET(CURLOPT_SSLVERSION, (long)CURL_SSLVERSION_TLSv1_2);
        const char *ca = getenv("SSL_CERT_FILE");
        if (ca && *ca) { SET(CURLOPT_CAINFO, ca); }
    } else {
        SET(CURLOPT_USE_SSL, (long)CURLUSESSL_NONE);
    }
    if (user) { SET(CURLOPT_USERNAME, user); }
    if (pass) { SET(CURLOPT_PASSWORD, pass); }
    SET(CURLOPT_MAIL_FROM, from);
    SET(CURLOPT_MAIL_RCPT, rcpt_list);
    SET(CURLOPT_UPLOAD, 1L);
    SET(CURLOPT_READFUNCTION, read_upload);
    SET(CURLOPT_READDATA, &upload);
    SET(CURLOPT_INFILESIZE_LARGE, (curl_off_t)mime_len);
#undef SET

    CURLcode rc = curl_easy_perform(curl);
    if (rc == CURLE_OK) {
        result = 0;
    } else {
        long smtp_code = 0;
        if (curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &smtp_code) == CURLE_OK && smtp_code >= 400 && smtp_code <= 599) {
            store_msg(out, out_cap, errbuf[0] ? errbuf : curl_easy_strerror(rc));
            result = (int32_t)smtp_code;
        } else {
            store_msg(out, out_cap, errbuf[0] ? errbuf : curl_easy_strerror(rc));
            result = -2;
        }
    }

done:
    if (curl) curl_easy_cleanup(curl);
    curl_slist_free_all(rcpt_list);
    free(from);
    if (pass) { memset(pass, 0, password_len); free(pass); }
    free(user);
    free(endpoint);
    return result;
}

int32_t rwf_mail_resend(
    const unsigned char *url, size_t url_len,
    const unsigned char *api_key, size_t api_key_len,
    const unsigned char *body, size_t body_len,
    unsigned char *out, size_t out_cap
) {
    store_msg(out, out_cap, "");
    if (pthread_once(&mail_once, start_mail_curl) || !mail_ready) {
        store_msg(out, out_cap, "libcurl with OpenSSL backend unavailable");
        return -1;
    }
    if (!body_len || body_len > 20971520 || out_cap < 8 || out_cap > 1048576) {
        store_msg(out, out_cap, "invalid Resend request or output buffer");
        return -1;
    }

    int32_t result = -1;
    char *endpoint = copy_ascii(url, url_len, 2048);
    char *key = copy_ascii(api_key, api_key_len, 1024);
    char *auth_hdr = NULL;
    struct curl_slist *headers = NULL;
    CURL *curl = NULL;
    char errbuf[CURL_ERROR_SIZE];
    errbuf[0] = 0;

    if (!endpoint || !key || strncmp(endpoint, "https://", 8) != 0) {
        store_msg(out, out_cap, "Resend requires an https:// endpoint and valid API key");
        goto done;
    }
    size_t auth_len = 22 + api_key_len;
    auth_hdr = malloc(auth_len + 1);
    if (!auth_hdr) {
        store_msg(out, out_cap, "out of memory");
        goto done;
    }
    memcpy(auth_hdr, "Authorization: Bearer ", 22);
    memcpy(auth_hdr + 22, key, api_key_len + 1);

    headers = curl_slist_append(NULL, "Accept: application/json");
    if (!headers) goto done;
    struct curl_slist *h2 = curl_slist_append(headers, "Content-Type: application/json");
    if (!h2) goto done;
    headers = h2;
    struct curl_slist *h3 = curl_slist_append(headers, auth_hdr);
    if (!h3) goto done;
    headers = h3;

    curl = curl_easy_init();
    if (!curl) {
        store_msg(out, out_cap, "curl_easy_init failed");
        goto done;
    }

    struct recv_buf recv = { out + 4, 0, out_cap - 4 };
#define SET(opt, val) if (curl_easy_setopt(curl, opt, val) != CURLE_OK) { store_msg(out, out_cap, "curl_easy_setopt failed"); goto done; }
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
    SET(CURLOPT_CONNECTTIMEOUT_MS, 5000L);
    SET(CURLOPT_TIMEOUT_MS, 15000L);
    SET(CURLOPT_ERRORBUFFER, errbuf);
    SET(CURLOPT_HTTPHEADER, headers);
    SET(CURLOPT_WRITEFUNCTION, write_recv);
    SET(CURLOPT_WRITEDATA, &recv);
    SET(CURLOPT_POSTFIELDSIZE_LARGE, (curl_off_t)body_len);
    SET(CURLOPT_POSTFIELDS, (const char *)body);
#undef SET

    CURLcode rc = curl_easy_perform(curl);
    if (rc == CURLE_OK) {
        long status = 0;
        if (curl_easy_getinfo(curl, CURLINFO_RESPONSE_CODE, &status) == CURLE_OK && status >= 100 && status <= 599) {
            uint32_t n = (uint32_t)recv.len;
            out[0] = (unsigned char)(n & 0xff);
            out[1] = (unsigned char)((n >> 8) & 0xff);
            out[2] = (unsigned char)((n >> 16) & 0xff);
            out[3] = (unsigned char)((n >> 24) & 0xff);
            result = (int32_t)status;
        } else {
            store_msg(out, out_cap, "missing HTTP response status");
            result = -2;
        }
    } else {
        store_msg(out, out_cap, errbuf[0] ? errbuf : curl_easy_strerror(rc));
        result = -2;
    }

done:
    if (curl) curl_easy_cleanup(curl);
    curl_slist_free_all(headers);
    if (auth_hdr) { memset(auth_hdr, 0, auth_len); free(auth_hdr); }
    if (key) { memset(key, 0, api_key_len); free(key); }
    free(endpoint);
    return result;
}
