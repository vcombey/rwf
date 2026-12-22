"""Requêtes brutes sur le binaire hors ligne, sans écoute HTTP."""
import json
import re
import secrets
import subprocess
from urllib.parse import urlencode


def check(cmd, src, variants):
    cookie = csrf = ""
    count = 0

    def request(method, path, status=200, data=None, api=False):
        nonlocal cookie, csrf, count
        count += 1
        headers = [f"{method} {path} HTTP/1.1", "Host: localhost", "Cookie: " + cookie,
                   "X-CSRF-Token: " + csrf]
        if api:
            headers.append("Accept: application/json")
        if isinstance(data, dict):
            headers.append("Content-Type: application/x-www-form-urlencoded")
            data = urlencode(data)
        elif data is not None:
            headers.append("Content-Type: application/json")
        body = (data or "").encode()
        headers.append(f"Content-Length: {len(body)}")
        raw = ("\r\n".join(headers) + "\r\n\r\n").encode() + body
        result = subprocess.run([*cmd, "bash", "-ec", "cd app && ./journal --request"],
                                input=raw, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=True)
        head, body = result.stdout.decode().split("\r\n\r\n", 1)
        actual = int(head.split()[1])
        assert actual == status, (method, path, actual, status)
        session = re.search(r"Set-Cookie: ([^;]+)", head)
        if session:
            cookie, csrf = session[1], ""
        token = re.search(r'name="rwf-csrf" content="([^"]+)"', body)
        if token:
            csrf = token[1]
        return json.loads(body) if api and body else body

    def rpc(method, **params):
        payload = dict(jsonrpc="2.0", id=1, method="tools/" + method, params=params)
        return request("POST", "/mcp", data=json.dumps(payload), api=True)

    if "query" in variants:
        generated = (src / "app/generated.rt").read_text()
        assert "HomeQuery{page:p0,feed:p1,tag:p2,}" in generated
        assert "FeedQuery{page:p0,feed:p1,tag:p2,}" in generated
        assert "The shortest map" in request("GET", "/feed?tag=maps&page=0")
    assert request("GET", "/healthz") == "ok"
    tools = rpc("list")["result"]["tools"]
    assert [t["name"] for t in tools] == ["article", "searchArticles", "createArticle"]
    assert tools[2]["inputSchema"]["required"] == ["body"]
    assert rpc("call", name="deleteComment")["error"]["code"] == -32602
    optional = "optional" in variants
    required = not optional or "mcp" not in variants
    assert tools[1]["inputSchema"]["required"] == (["body"] if required else [])
    args = rpc("call", name="searchArticles", arguments={})
    if required:
        assert args["error"]["code"] == -32602
    else:
        assert len(args["result"]["structuredContent"]["articles"]) == 20
    if optional:
        assert len(request("QUERY", "/articles", api=True)["articles"]) == 20
    articles = rpc("call", name="searchArticles", arguments={"body": {"authors": ["camille"]}})
    assert len(articles["result"]["structuredContent"]["articles"]) == 4
    print("MCP OK, corps obligatoire", required, flush=True)
    assert "The shortest map" in request("GET", "/?tag=maps&page=0")
    request("GET", "/?page=2&page=3", 400)
    request("GET", "/?page=100000", 400)
    request("GET", "/profile/inconnu/feed", 404)
    request("GET", "/profile/camille/feed")
    request("GET", "/register")
    account = dict(username="essai", email="essai@example.com", password=secrets.token_hex(12))
    request("POST", "/register", 422, dict(account, username="camille"))
    request("POST", "/register", 303, account)
    assert 'action="/articles"' in request("GET", "/editor")
    draft = dict(title="  Texte  ", description="  Court  ", body="  A & B  ", tags="arts")
    invalid = request("POST", "/articles", 422, dict(draft, title=""), True)
    assert invalid[0]["field"] == "title"
    slug = request("POST", "/articles", 201, draft, True)["slug"]
    edit = "/editor/" + slug
    page = request("GET", edit)
    assert f'action="{edit}"' in page and 'value="Texte"' in page and 'value="Court"' in page
    assert 'data-rwf-error-for="body"' in request("POST", edit, 422, dict(draft, body="   "))
    request("POST", edit, 303, dict(draft, title="  Modifié  "))
    post = request("GET", "/article/" + slug, api=True)
    assert (post["title"], post["description"], post["body"]) == ("Modifié", "Court", "  A & B  ")
    request("GET", "/settings")
    request("POST", "/settings", 422, dict(username="essai", email="camille@example.test"))
    request("POST", "/settings", 303, dict(username="essai", email="essai@example.com"))
    print("OK", count, "requêtes", flush=True)

    if {"query", "editor", "mcp", "sql"}.issubset(variants):
        # Comme tests/negative.sh, modifier uniquement le code généré jetable.
        for file, before, after, diagnostic in [
            ("route_home.rt", "HomeQuery { tag,", "HomeQuery { missing: tag,", "missing"),
            ("route_deleteComment.rt", "comment, user.id, slug", "slug, user.id, slug", "ArticleCommentId"),
            ("mcp.rt", "McpTool::Article", "McpTool::Login", "Login"),
        ]:
            path = src / "app" / file
            original = path.read_text()
            assert before in original
            try:
                path.write_text(original.replace(before, after, 1))
                proc = subprocess.run([*cmd, "bash", "-ec", "cd app && bash /work/compile.sh probe"],
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
                assert proc.returncode and diagnostic in proc.stdout, proc.stdout[:900]
                print("Rejet attendu", diagnostic, flush=True)
            finally:
                path.write_text(original)
