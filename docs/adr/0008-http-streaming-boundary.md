# Keep agent protocols outside the HTTP streaming primitives

Elron uses IHP’s response escape hatch and WAI’s streaming writer to implement its own SSE protocol. To preserve that separation, RWF should let a route choose the status and headers, write bytes and flush, while the underlying HTTP client library should let applications read response bodies incrementally. Applications or separate libraries own SSE framing, provider decoding, agent execution, persistence, resumption, approval and MCP client behavior, leaving RWF’s existing MCP server unchanged.
