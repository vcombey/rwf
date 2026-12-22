"""Deterministic team dashboards with per-route SQL and shared Journal policies."""

import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CARD = """#![dialect(Rust)]
use crate::rwf::*;

pub fn card(title: &str, team: &str) -> Html {
    html! { <article><h2>{title}</h2><p>{team}</p></article> }
}
"""
ACTION = """#![dialect(Rust)]
use crate::rwf::*;
use crate::generated::*;
use crate::components::board::card;

pub async fn action(_config: Config) -> Action<Board@Response> {
    let board = @i32;
    let rows = sql!("SELECT t.title, g.label
        FROM tickets t JOIN groups_list g ON t.group_id = g.id
        WHERE t.board = {board} ORDER BY t.id DESC LIMIT 20").await?;
    let mut items = html! {};
    for row in rows {
        if policy::draft(row.title.len() as u32) == 200 {
            items = html! { {items}<Card title={&row.title} team={&row.label} /> };
        }
    }
    Ok(Board@Response::Status200(html! {
        <section><h1>{"Board @ v0"}</h1>{items}</section>
    }))
}
"""
DDL = """CREATE TABLE groups_list(id integer PRIMARY KEY, label text NOT NULL);
CREATE TABLE tickets(id integer PRIMARY KEY, group_id integer NOT NULL REFERENCES groups_list,
                     board integer NOT NULL, title text NOT NULL CHECK(length(title)>0));
CREATE INDEX queue ON tickets(board,id);
"""


def fixture(app, n, distinct=False):
    app.mkdir()
    for folder in ("routes", "components", "Migrations"):
        (app / folder).mkdir()
    for folder in ("specs", "proofs"):
        shutil.copytree(ROOT / "examples/journal" / folder, app / folder)
    shutil.copy(ROOT / "starter/routes/layout.rt", app / "routes")
    (app / "components/board.rt").write_text(CARD)
    (app / "Migrations/001.sql").write_text(DDL)
    (app / "Fixtures.sql").write_text(f"""INSERT INTO groups_list VALUES (1,'Support');
INSERT INTO tickets SELECT i,1,i,'Ticket ' || i FROM generate_series(1,{n}) i;
""")
    paths = {}
    for i in range(1, n + 1):
        route = f"board{i}"
        paths["/" + route] = {
            "get": {
                "operationId": route,
                "responses": {
                    "200": {
                        "description": "Queue",
                        "content": {"text/html": {"schema": {"type": "string"}}},
                    },
                    "500": {"description": "Database failure"},
                },
            }
        }
        path = app / "routes" / route
        path.mkdir()
        action = ACTION.replace("@", str(i))
        if distinct:
            action = action.replace("ORDER BY", f"AND t.id >= {i} ORDER BY")
        (path / "get.rt").write_text(action)
    contract = {
        "openapi": "3.2.1",
        "info": {"title": "Helpdesk", "version": "1.0.0"},
        "paths": paths,
    }
    (app / "openapi.yaml").write_text(json.dumps(contract, separators=(",", ":")))
