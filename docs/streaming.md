# Streaming HTTP responses

## Write a response

Declare a single media type for all streamed successes. The extension belongs
on the response. A byte stream has no generated body schema. Ordinary error
variants are still available before the server sends headers.

```yaml
paths:
  /events:
    get:
      operationId: events
      responses:
        '200':
          description: Progress
          x-rwf-stream: true
          headers:
            Cache-Control:
              required: true
              schema: {type: string}
          content:
            text/event-stream: {}
```

See the [compiled action](../tests/streaming.rt). Choose the status with the
generated variant and pass its typed headers and a `StreamBody::new` callback.
Move owned values into the callback. It runs after the action returns, in a
fresh scope. Capture the context you need and check permissions in your
application before emitting sensitive data. The callback cannot change the
status or headers. Avoid holding a transaction while waiting for a reader.

Each `writer.write(bytes).await?` sends up to 16 KiB per HTTP chunk and
waits for the socket before sending more. `flush` checks the writer state
because there is no pending application buffer. Proxies may still buffer.
A write failure or a 30-second write timeout poisons the writer. Propagate
the error so the producer returns and drops its resources. An idle producer
detects a disconnect on a subsequent write. A producer error closes the
connection without the terminating chunk. Clients can distinguish that from
a clean end. The application owns SSE formatting, keepalives and resumption.

Use direct HTTP/1.1 requests. HEAD sends headers only. An incompatible Accept
header, internal dispatch, HTMX or a history restore returns 406. The compiler
excludes streaming operations from MCP tools and rejects direct Auto Refresh
calls in these routes. Use a separate buffered route for an HTML view.

## Read a response

The [HTTP client](../http-client/lib.rt) uses only the Rattle standard library.
Copy it as `http_client.rt` and declare `mod http_client;` in a standalone
program. Implement `Transport` for your async connection. Its read method
returns zero only at EOF. RWF exposes the same API as `client` with a
Coil adapter for plaintext IPv4, illustrated by the [loopback relay](../tests/relay.rt).
For HTTPS supply a TLS transport that verifies the server certificate and
hostname. The adapter does not provide TLS, DNS, redirects or retries.

`request` sends a single request with a known body length and returns the
status and lowercased header names as soon as the response headers arrive.
Read into a nonempty buffer until zero. A read may split a UTF-8 character,
a line or an event. The client handles chunked, fixed-length and close-delimited
bodies. It uses an 8 KiB input buffer and limits the response head to 32 KiB.
A missing final chunk or premature EOF in a fixed-length body is an error.
For close-delimited bodies EOF is the only end marker. Set deadlines and
overall response limits in the caller. Dropping the response drops the transport.
