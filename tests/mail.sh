#!/usr/bin/env bash
# Offline end-to-end test suite for RWF's transactional mail client (mail::*).
# Covers staging isolation, Address/Attachment/header validation, URL
# absolutization + MissingOrigin fail-closed, auto text/plain, RFC 5322/2047
# MIME + Bcc exclusion, dev/test sinks (file/memory/log), SMTP (plain loopback,
# STARTTLS, SMTPS, TLS rejection, 550 rejection), Resend HTTPS API, and
# non-blocking Coil concurrency.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd -P)
tests=$root/tests
starter=$root/starter
journal=$root/examples/journal
tmp=$(mktemp -d "${TMPDIR:-/tmp}/rwf-mail-XXXXXXXX")
server_pid=
app_pid=
cleanup() {
    if [[ -n $app_pid ]]; then kill "$app_pid" 2>/dev/null || :; wait "$app_pid" 2>/dev/null || :; fi
    if [[ -n $server_pid ]]; then kill "$server_pid" 2>/dev/null || :; wait "$server_pid" 2>/dev/null || :; fi
    rm -rf "$tmp"
}
trap cleanup EXIT

# 1. Verify conditional native staging isolation in tools/stage.sh.
bash "$root/tools/stage.sh" app "$tmp/stage_starter" "$starter" "$starter"
[[ ! -f $tmp/stage_starter/mail_native.c && ! -f $tmp/stage_starter/oauth_crypto.c ]]
[[ ! -f $tmp/stage_starter/mailer.rt && ! -f $tmp/stage_starter/mail_mime.rt && ! -f $tmp/stage_starter/mail_types.rt ]]
[[ $(<"$tmp/stage_starter/BUILD.bazel") != *cc_deps* ]]

bash "$root/tools/stage.sh" app "$tmp/stage_journal" "$journal" "$journal"
[[ -f $tmp/stage_journal/oauth_crypto.c && -f $tmp/stage_journal/mail_native.c ]]
grep -Fxq "pub mod mail_types;" "$tmp/stage_journal/rwf_support.rt"
grep -Fxq "pub mod mail_mime;" "$tmp/stage_journal/rwf_support.rt"
grep -Fq '":oauth_crypto", ":mail_native"' "$tmp/stage_journal/BUILD.bazel"
grep -Fq '"app::oauth_native::*", "app::mail_native::*"' "$tmp/stage_journal/BUILD.bazel"
echo "PASS staging isolation (pure starter vs oauth+mail journal)"

# 2. Start offline mock SMTP (plain / STARTTLS / SMTPS) + Resend HTTPS server.
mkdir -p "$tmp/mock"
python3 "$tests/mail_server.py" "$tmp/mock" &
server_pid=$!
for ((i=0; i<100; i++)); do
    if [[ -s $tmp/mock/ready.json ]]; then break; fi
    kill -0 "$server_pid" 2>/dev/null || { echo 'Mock mail server failed to start' >&2; exit 1; }
    sleep 0.05
done
[[ -s $tmp/mock/ready.json ]] || { echo 'Timed out waiting for mock mail server' >&2; exit 1; }

ca=$(jq -r .ca "$tmp/mock/ready.json")
smtp_plain=$(jq -r .smtp_plain_port "$tmp/mock/ready.json")
smtp_starttls=$(jq -r .smtp_starttls_port "$tmp/mock/ready.json")
smtps_port=$(jq -r .smtps_port "$tmp/mock/ready.json")
resend_port=$(jq -r .resend_port "$tmp/mock/ready.json")

# 3. Build the RWF generator and a dedicated DB-free test application using mail::*.
bash "$root/tools/stage.sh" generator "$tmp/generator"
(cd "$tmp/generator" && bash "$tests/compile.sh" generator)
generator=$tmp/generator/generator

mkdir -p "$tmp/app/mail" "$tmp/app/routes/unit" "$tmp/app/routes/send" "$tmp/app/routes/ping" "$tmp/app/routes/concurrent"
cat >"$tmp/app/openapi.yaml" <<'YAML'
openapi: 3.1.0
info: { title: MailTest, version: "1.0" }
paths:
  /unit:
    get:
      operationId: unit
      responses:
        "200":
          description: ok
          content:
            text/plain:
              schema: { type: string }
  /send:
    get:
      operationId: send
      responses:
        "200":
          description: ok
          content:
            text/plain:
              schema: { type: string }
  /ping:
    get:
      operationId: ping
      responses:
        "200":
          description: ok
          content:
            text/plain:
              schema: { type: string }
  /concurrent:
    get:
      operationId: concurrent
      responses:
        "200":
          description: ok
          content:
            text/plain:
              schema: { type: string }
YAML

cat >"$tmp/app/mail/layout.rt" <<'RT'
#![dialect(Rattle)]
use crate::rwf::*;

pub fn mail_layout(title: &str, children: Html) -> Html {
    html! {
      <html>
        <head>
          <meta charset="utf-8" />
          <title>{title}</title>
          <style>{"body { color: #111; }"}</style>
        </head>
        <body>
          <img src="/static/logo.png" alt="Logo" />
          {children}
        </body>
      </html>
    }
}
RT

cat >"$tmp/app/mail/welcome.rt" <<'RT'
#![dialect(Rattle)]
use crate::rwf::*;
use crate::mail::layout::mail_layout;

pub fn rich_welcome(to: Address, cc: Address, bcc: Address, reply: Address) -> Mail {
    let att = Attachment::new("note.txt", "text/plain", b"Hello PDF\n.leading dot".to_vec()).unwrap();
    Mail::new(to, "Bienvenue sur Journal — été")
        .cc(cc)
        .bcc(bcc)
        .reply_to(reply)
        .header("X-App-Tag", "welcome-v1")
        .attach(att)
        .html(html! {
          <MailLayout title="Bienvenue">
            <h1>{"Bonjour Camille & Ada"}</h1>
            <p>
              {"Ouvrez votre "}
              <a href={url!(/ping)}>{"tableau de bord"}</a>
              {" ou écrivez à "}
              <a href="mailto:help@example.test">{"help@example.test"}</a>
              {"."}
            </p>
            <p>{".Ligne commençant par un point"}</p>
          </MailLayout>
        })
}
RT

cat >"$tmp/app/routes/ping/get.rt" <<'RT'
#![dialect(Rattle)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context) -> Action<PingResponse> {
    Ok(PingResponse::Status200("pong".to_string()))
}
RT

cat >"$tmp/app/routes/concurrent/get.rt" <<'RT'
#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;
use std::rc::Rc;
use std::cell::Cell;
use std::time::{Duration, Instant};

pub async fn action(_ctx: Context) -> Action<ConcurrentResponse> {
    let handle = crate::channel::handle();
    let start = Instant::now();
    let ticks = Rc::new(Cell::new(0u32));
    let ticks_bg = ticks.clone();
    let first_tick_ms = Rc::new(Cell::new(9999u128));
    let first_bg = first_tick_ms.clone();
    let h2 = handle.clone();
    let ticker = handle.spawn(async move {
        for _ in 0..5 {
            h2.sleep(Duration::from_millis(20)).await;
            let n = ticks_bg.get() + 1;
            ticks_bg.set(n);
            if n == 1 {
                first_bg.set(start.elapsed().as_millis());
            }
        }
    });
    let to = Address::new("ada@example.test").unwrap();
    let msg = Mail::new(to, "Slow SMTP").text("delayed body");
    let sent = mail::send(msg).await.unwrap();
    let send_ms = start.elapsed().as_millis();
    ticker.await;
    let count = ticks.get();
    let first = first_tick_ms.get();
    assert!(send_ms >= 350, "expected slow SMTP >=350ms, got {send_ms}ms");
    assert!(count == 5 && first < 200, "Coil reactor was blocked! ticks={count} first_tick_ms={first} send_ms={send_ms}");
    Ok(ConcurrentResponse::Status200(format!("ok:{}:{first}:{send_ms}", sent.message_id)))
}
RT

cat >"$tmp/app/routes/unit/get.rt" <<'RT'
#![dialect(Rattle)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context) -> Action<UnitResponse> {
    // Address validation & anti-CRLF
    assert!(Address::new("camille@example.test").is_ok());
    assert!(Address::new("not-an-email").is_err());
    assert!(Address::new("a@b.test\r\nBcc: evil@x.test").is_err());
    assert!(Address::named("Camille\nEvil", "camille@example.test").is_err());
    assert!(Address::named("Camille <x>", "camille@example.test").is_err());
    let parsed = Address::parse("\"Élodie Martin\" <elodie@example.test>").unwrap();
    assert_eq!(parsed.name(), Some("Élodie Martin"));
    assert_eq!(parsed.email(), "elodie@example.test");

    // Attachment validation
    assert!(Attachment::new("ok.pdf", "application/pdf", vec![1, 2, 3]).is_ok());
    assert!(Attachment::new("../evil.pdf", "application/pdf", vec![1]).is_err());
    assert!(Attachment::new("a\r\nb.pdf", "application/pdf", vec![1]).is_err());
    assert!(Attachment::new("ok.pdf", "not-a-mime", vec![1]).is_err());

    // MissingOrigin fail-closed when HTML contains relative url!(...)
    let to = Address::new("ada@example.test").unwrap();
    let cc = Address::new("cc@example.test").unwrap();
    let bcc = Address::new("secret-bcc@example.test").unwrap();
    let reply = Address::named("Support", "support@example.test").unwrap();

    // Expect RWF_ORIGIN unset during /unit?mode=no_origin or checked via build()
    let from = Address::named("Équipe Journal", "noreply@example.test").unwrap();
    let rich = crate::mail::welcome::rich_welcome(to.clone(), cc.clone(), bcc.clone(), reply.clone()).from(from.clone());

    if std::env::var("EXPECT_MISSING_ORIGIN").ok().as_deref() == Some("1") {
        assert!(matches!(mail::build(&rich), Err(MailError::MissingOrigin)));
        // Plain-text email without HTML needs no origin.
        let plain = Mail::new(to.clone(), "Plain").from(from.clone()).text("Hello plain");
        assert!(mail::build(&plain).is_ok());
        return Ok(UnitResponse::Status200("missing-origin-ok".to_string()));
    }

    // Reserved & CRLF custom headers rejected
    let bad_hdr = Mail::new(to.clone(), "Sub").from(from.clone()).text("hi").header("Bcc", "evil@x.test");
    assert!(matches!(mail::build(&bad_hdr), Err(MailError::Invalid(_))));
    let bad_hdr2 = Mail::new(to.clone(), "Sub").from(from.clone()).text("hi").header("Content-Type", "text/html");
    assert!(matches!(mail::build(&bad_hdr2), Err(MailError::Invalid(_))));
    let bad_crlf = Mail::new(to.clone(), "Sub\r\nBcc: x@y.z").from(from.clone()).text("hi");
    assert!(matches!(mail::build(&bad_crlf), Err(MailError::Invalid(_))));
    let bad_val = Mail::new(to.clone(), "Sub").from(from.clone()).text("hi").header("X-Ok", "a\nb");
    assert!(matches!(mail::build(&bad_val), Err(MailError::Invalid(_))));
    let empty_body = Mail::new(to.clone(), "Sub").from(from.clone());
    assert!(matches!(mail::build(&empty_body), Err(MailError::Invalid(_))));

    // Script / protocol-relative URLs rejected
    let bad_js = Mail::new(to.clone(), "Sub").from(from.clone()).html(Html::trusted("<a href=\"javascript:alert(1)\">x</a>".to_string()));
    assert!(matches!(mail::build(&bad_js), Err(MailError::Invalid(_))));
    let bad_proto = Mail::new(to.clone(), "Sub").from(from.clone()).html(Html::trusted("<a href=\"//evil.test/x\">x</a>".to_string()));
    assert!(matches!(mail::build(&bad_proto), Err(MailError::Invalid(_))));

    // Full rich render with RWF_ORIGIN set
    let rendered = mail::build(&rich).unwrap();
    let html_out = rendered.html().unwrap();
    assert!(html_out.contains("href=\"https://journal.example.test/ping\""), "relative url! not absolutized: {html_out}");
    assert!(html_out.contains("src=\"https://journal.example.test/static/logo.png\""), "relative src not absolutized: {html_out}");
    assert!(html_out.contains("href=\"mailto:help@example.test\""));

    let text_out = rendered.text();
    assert!(text_out.contains("Bonjour Camille & Ada"), "text missing heading: {text_out}");
    assert!(text_out.contains("tableau de bord (https://journal.example.test/ping)"), "text missing link URL: {text_out}");
    assert!(!text_out.contains("font-family") && !text_out.contains("color: #111"), "style leaked into plain text: {text_out}");

    let mime = rendered.mime();
    assert!(mime.contains("MIME-Version: 1.0\r\n"));
    assert!(mime.contains("multipart/mixed;"));
    assert!(mime.contains("multipart/alternative;"));
    assert!(mime.contains("Subject: =?UTF-8?B?"));
    assert!(mime.contains("X-App-Tag: welcome-v1\r\n"));
    assert!(mime.contains("Reply-To: Support <support@example.test>\r\n"));
    assert!(mime.contains("Cc: cc@example.test\r\n"));
    assert!(mime.contains("Content-Disposition: attachment; filename=\"note.txt\"\r\n"));
    // CRITICAL: Bcc must NEVER appear in MIME headers or body.
    assert!(!mime.contains("secret-bcc@example.test"), "Bcc leaked into MIME!");
    assert!(!mime.to_ascii_lowercase().contains("\r\nbcc:"), "Bcc header emitted in MIME!");

    // Resend JSON includes bcc, headers, attachments.
    let rjson = rendered.resend_json();
    assert!(rjson.contains("secret-bcc@example.test"));
    assert!(rjson.contains("\"X-App-Tag\":\"welcome-v1\""));
    assert!(rjson.contains("\"filename\":\"note.txt\""));

    // Memory outbox test
    mail::test_outbox::clear();
    let sent = mail::send(rich).await.unwrap();
    assert!(sent.message_id.starts_with('<'));
    let captured = mail::test_outbox::take();
    assert_eq!(captured.len(), 1);
    assert_eq!(captured[0].message_id(), sent.message_id.as_str());
    assert_eq!(mail::test_outbox::len(), 0);

    Ok(UnitResponse::Status200("unit-ok".to_string()))
}
RT

cat >"$tmp/app/routes/send/get.rt" <<'RT'
#![dialect(Rattle)]
use crate::rwf::*;
use crate::generated::*;

pub async fn action(_ctx: Context) -> Action<SendResponse> {
    if !mail::configured() {
        return Ok(SendResponse::Status200("unconfigured".to_string()));
    }
    let to = Address::named("Ada", "ada@example.test").unwrap();
    let cc = Address::new("cc@example.test").unwrap();
    let bcc = Address::new("secret-bcc@example.test").unwrap();
    let reply = Address::named("Support", "support@example.test").unwrap();
    let msg = crate::mail::welcome::rich_welcome(to, cc, bcc, reply);
    match mail::send(msg).await {
        Ok(sent) => Ok(SendResponse::Status200(format!("ok:{}", sent.message_id))),
        Err(MailError::Unconfigured) => Ok(SendResponse::Status200("err:unconfigured".to_string())),
        Err(MailError::MissingOrigin) => Ok(SendResponse::Status200("err:missing_origin".to_string())),
        Err(MailError::Invalid(m)) => Ok(SendResponse::Status200(format!("err:invalid:{m}"))),
        Err(MailError::Rejected(code, m)) => Ok(SendResponse::Status200(format!("err:rejected:{code}:{m}"))),
        Err(MailError::Transport(m)) => Ok(SendResponse::Status200(format!("err:transport:{m}"))),
        Err(MailError::Overloaded) => Ok(SendResponse::Status200("err:overloaded".to_string())),
    }
}
RT

bash "$root/tools/stage.sh" app "$tmp/staged_app" "$tmp/app" "$tmp/app"
[[ -f $tmp/staged_app/mail_native.c && ! -f $tmp/staged_app/oauth_crypto.c ]]
(cd "$tmp/staged_app" && "$generator" && bash "$tests/compile.sh" mailtest)
bin=$tmp/staged_app/mailtest

http_get() {
    local path=$1
    printf 'GET %s HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 0\r\n\r\n' "$path" \
        | "$bin" --request >"$tmp/resp"
    local start
    start=$(LC_ALL=C sed -n $'/^\r$/q;s/\r$//;p' "$tmp/resp" | awk '{n+=length($0)+2} END {print n+3}')
    tail -c "+$start" "$tmp/resp"
}

# 4. Run unit/MIME/MissingOrigin/memory assertions.
(
    unset RWF_ORIGIN RWF_OAUTH_ORIGIN RWF_MAIL_TRANSPORT RWF_MAIL_FROM
    out=$(EXPECT_MISSING_ORIGIN=1 http_get /unit)
    [[ $out == "missing-origin-ok" ]]
)
(
    export RWF_ORIGIN="https://journal.example.test"
    export RWF_MAIL_TRANSPORT=memory
    out=$(http_get /unit)
    [[ $out == "unit-ok" ]]
)
echo "PASS unit, MIME, URL absolutization, auto text/plain, Bcc exclusion, memory sink"

# 5. Fail-closed unconfigured, invalid non-loopback origin, and file/log sinks.
(
    unset RWF_MAIL_TRANSPORT RWF_MAIL_FROM RWF_ORIGIN RWF_OAUTH_ORIGIN
    out=$(http_get /send)
    [[ $out == "unconfigured" ]]
)
(
    export RWF_MAIL_TRANSPORT=file RWF_MAIL_DIR="$tmp/file_outbox"
    export RWF_MAIL_FROM="Journal <noreply@example.test>"
    export RWF_ORIGIN="http://journal.example.test"
    out=$(http_get /send)
    [[ $out == err:invalid:* ]]
)
(
    export RWF_MAIL_TRANSPORT=file RWF_MAIL_DIR="$tmp/file_outbox"
    export RWF_MAIL_FROM="Journal <noreply@example.test>"
    export RWF_ORIGIN="https://journal.example.test"
    out=$(http_get /send)
    [[ $out == ok:\<* ]]
    [[ $(ls "$tmp/file_outbox"/*.eml | wc -l) == 1 ]]
    [[ $(ls "$tmp/file_outbox"/*.html | wc -l) == 1 ]]
    grep -Fq 'https://journal.example.test/ping' "$tmp/file_outbox"/*.html
    mime=$(cat "$tmp/file_outbox"/*.eml)
    [[ $mime != *secret-bcc@example.test* ]]
)
(
    export RWF_MAIL_TRANSPORT=log
    export RWF_MAIL_FROM="Journal <noreply@example.test>"
    export RWF_ORIGIN="https://journal.example.test"
    out=$(http_get /send 2>"$tmp/log.err")
    [[ $out == ok:\<* ]]
    grep -Fq '"event_name":"mail.logged"' "$tmp/log.err"
)
echo "PASS fail-closed, origin guard, file sink (.eml + .html), log sink"

# 6. SMTP plaintext loopback + non-loopback rejection + STARTTLS + SMTPS + 550 rejection.
(
    export RWF_MAIL_TRANSPORT=smtp
    export RWF_MAIL_SMTP_URL="smtp://mail.example.com:587"
    export RWF_MAIL_FROM="noreply@example.test"
    export RWF_ORIGIN="https://journal.example.test"
    # configured() must return false for invalid non-loopback plain SMTP!
    out=$(http_get /send)
    [[ $out == "unconfigured" ]]
)
(
    export RWF_MAIL_TRANSPORT=smtp
    export RWF_MAIL_SMTP_URL="smtp://127.0.0.1:$smtp_plain"
    export RWF_MAIL_FROM="Journal <noreply@example.test>"
    export RWF_ORIGIN="https://journal.example.test"
    out=$(http_get /send)
    [[ $out == ok:\<* ]]
    last=$(tail -n 1 "$tmp/mock/smtp_log.jsonl")
    [[ $(jq -r .mode <<<"$last") == "plain" ]]
    [[ $(jq -r .mail_from <<<"$last") == "noreply@example.test" ]]
    [[ $(jq -r '.rcpt_to | join(",")' <<<"$last") == "ada@example.test,cc@example.test,secret-bcc@example.test" ]]
    mime=$(jq -er .mime <<<"$last")
    [[ $mime == *'X-App-Tag: welcome-v1'* ]]
    [[ $mime == *'=2ELigne'* ]]
    [[ $mime != *secret-bcc@example.test* ]]
)
(
    # STARTTLS without trusted CA must fail closed with Transport error.
    unset SSL_CERT_FILE
    export RWF_MAIL_TRANSPORT=smtp
    export RWF_MAIL_SMTP_URL="smtp+starttls://127.0.0.1:$smtp_starttls"
    export RWF_MAIL_SMTP_USERNAME="alice"
    export RWF_MAIL_SMTP_PASSWORD="s3cr3t-password"
    export RWF_MAIL_FROM="noreply@example.test"
    export RWF_ORIGIN="https://journal.example.test"
    out=$(http_get /send)
    [[ $out == err:transport:* ]]
    # With trusted CA, STARTTLS + AUTH PLAIN succeeds!
    export SSL_CERT_FILE="$ca"
    out=$(http_get /send)
    [[ $out == ok:\<* ]]
    last=$(tail -n 1 "$tmp/mock/smtp_log.jsonl")
    [[ $(jq -r .mode <<<"$last") == "starttls" ]]
    [[ $(jq -r .tls <<<"$last") == "true" ]]
    jq -r .auth <<<"$last" | grep -Fq 'alice'
)
(
    # Implicit TLS (smtps://) with trusted CA succeeds!
    export SSL_CERT_FILE="$ca"
    export RWF_MAIL_TRANSPORT=smtp
    export RWF_MAIL_SMTP_URL="smtps://127.0.0.1:$smtps_port"
    export RWF_MAIL_FROM="noreply@example.test"
    export RWF_ORIGIN="https://journal.example.test"
    out=$(http_get /send)
    [[ $out == ok:\<* ]]
    last=$(tail -n 1 "$tmp/mock/smtp_log.jsonl")
    [[ $(jq -r .mode <<<"$last") == "smtps" ]]
    [[ $(jq -r .tls <<<"$last") == "true" ]]
)
(
    # SMTP 550 rejection maps to MailError::Rejected(550, ...).
    printf '{"smtp_reject_rcpt": 550}\n' >"$tmp/mock/control.json"
    export RWF_MAIL_TRANSPORT=smtp
    export RWF_MAIL_SMTP_URL="smtp://127.0.0.1:$smtp_plain"
    export RWF_MAIL_FROM="noreply@example.test"
    export RWF_ORIGIN="https://journal.example.test"
    out=$(http_get /send)
    [[ $out == err:rejected:550:* ]]
    rm -f "$tmp/mock/control.json"
)
echo "PASS SMTP (loopback plain, non-loopback rejected, STARTTLS+AUTH, SMTPS, TLS verify, 550 Rejected)"

# 7. Resend HTTPS API tests (success, 422 Rejected, untrusted CA Transport error).
(
    printf '{"resend_key": "re_secret_123"}\n' >"$tmp/mock/control.json"
    export RWF_MAIL_TRANSPORT=resend
    export RWF_MAIL_RESEND_KEY="re_secret_123"
    export RWF_MAIL_RESEND_ENDPOINT="https://127.0.0.1:$resend_port/emails"
    export RWF_MAIL_FROM="Journal <noreply@example.test>"
    export RWF_ORIGIN="https://journal.example.test"
    # Untrusted CA fails closed
    unset SSL_CERT_FILE
    out=$(http_get /send)
    [[ $out == err:transport:* ]]
    # Trusted CA succeeds and returns Resend message id
    export SSL_CERT_FILE="$ca"
    out=$(http_get /send)
    [[ $out == ok:re_test_* ]]
    last=$(tail -n 1 "$tmp/mock/resend_log.jsonl")
    [[ $(jq -r .auth <<<"$last") == "Bearer re_secret_123" ]]
    [[ $(jq -r '.body.bcc[0]' <<<"$last") == "secret-bcc@example.test" ]]
    [[ $(jq -r '.body.headers["X-App-Tag"]' <<<"$last") == "welcome-v1" ]]
    [[ $(jq -r '.body.attachments[0].filename' <<<"$last") == "note.txt" ]]
    # 422 maps to MailError::Rejected(422, ...)
    printf '{"resend_key": "re_secret_123", "resend_status": 422, "resend_error": "Domain not verified"}\n' >"$tmp/mock/control.json"
    out=$(http_get /send)
    [[ $out == "err:rejected:422:Domain not verified" ]]
    rm -f "$tmp/mock/control.json"
)
echo "PASS Resend HTTPS (Bearer auth, JSON payload, TLS verify, 422 Rejected)"

# 8. Non-blocking Coil concurrency test: a 400ms SMTP send must NOT stall
#    concurrent tasks running on the SAME single-threaded Coil reactor.
(
    printf '{"smtp_delay_ms": 400}\n' >"$tmp/mock/control.json"
    export RWF_MAIL_TRANSPORT=smtp
    export RWF_MAIL_SMTP_URL="smtp://127.0.0.1:$smtp_plain"
    export RWF_MAIL_FROM="noreply@example.test"
    out=$(http_get /concurrent)
    [[ $out == ok:\<* ]]
    echo "PASS non-blocking Coil concurrency ($out)"
    rm -f "$tmp/mock/control.json"
)

echo "ALL MAIL TESTS PASSED"
