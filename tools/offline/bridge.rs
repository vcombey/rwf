// One owner serialises requests in the worker. A future yields at each sql!
// and resumes with PostgreSQL text cells after the asynchronous PGlite call.
use crate::encoding::{quote, Encode};
use crate::host::Map;
use crate::json::Value;
use crate::rwf::{Failure, RefreshEvent, Task, WatchSpec};
use std::collections::VecDeque;
use std::sync::Arc;
use std::cell::RefCell;
use std::future::{poll_fn, Future};
use std::pin::Pin;
use std::task::{Context, Poll, Waker};

#[derive(Default)]
pub struct Response {
    pub watches: Vec<WatchSpec>,
}
#[derive(Default)]
pub struct Action {
    pub response: Response,
    pub fields: Map,
    pub issues: Vec<(String, String, String)>,
    watched: bool,
    user: String,
    key: String,
    version: String,
    shared: usize,
    status: u32,
    kind: String,
    body: String,
    sql: Option<String>,
    result: Option<Value>,
}

// Shared workers serve multiple documents. A cache miss (including after a
// worker restart or server navigation) must run the full GET.
#[derive(PartialEq)]
struct Page {
    document: String,
    user: String,
    path: String,
    query: String,
}

thread_local! {
    static PAGES: RefCell<VecDeque<(Page, Vec<WatchSpec>)>> = RefCell::default();
    static ACTION: RefCell<Action> = RefCell::default();
    static REQUEST: RefCell<Option<Pin<Box<dyn Future<Output = ()>>>>> = RefCell::default();
    static INPUT: RefCell<Vec<u8>> = RefCell::default();
    static OUTPUT: RefCell<String> = RefCell::default();
}

pub fn current<T>(f: impl FnOnce(&mut Action) -> T) -> T {
    ACTION.with_borrow_mut(f)
}
pub fn is_offline() -> bool { true }
pub fn expected_version() -> Option<String> {
    current(|a| (!a.version.is_empty()).then(|| a.version.clone()))
}
pub fn request_identity() -> (String,String) {
    current(|a| (a.user.clone(), a.key.clone()))
}
pub fn finish(code: u32, kind: &str, body: String, _: String) {
    current(|a| {
        a.status = code;
        a.kind = kind.into();
        a.body = body;
    });
}
pub fn reply(code: u32, kind: &str, body: String) {
    finish(code, kind, body, String::new());
}

pub async fn query(name: &str, params: &[Option<String>]) -> Task<Vec<Vec<Option<String>>>> {
    let (sql, _, count) = crate::generated::statement(name).ok_or(Failure::Database)?;
    current(|a| a.sql = Some(format!(r#"{{"sql":{},"params":{}}}"#, quote(sql), params.to_vec().encode())));
    let result = poll_fn(|_| current(|a| match a.result.take() {
        Some(value) => Poll::Ready(value),
        None => Poll::Pending,
    })).await;
    let Value::List(rows) = result else { return Err(Failure::Database) };
    count.check(rows.len()).map_err(|_| Failure::Database)?;
    rows.into_iter().map(|row| {
        let Value::List(cells) = row else { return Err(Failure::Database) };
        cells.into_iter().map(|cell| match cell {
            Value::Text(s) => Ok(Some(s)),
            Value::Null => Ok(None),
            _ => Err(Failure::Database),
        }).collect()
    }).collect()
}

async fn start(data: Value) {
    current(|a| *a = Action::default());
    let get = |key| data.get(key).and_then(|v| v.text().ok()).unwrap_or("");
    let routes = crate::generated::routes();
    let path = get("path");
    let Some(route) = routes.iter().find(|r| r.method == get("method") && crate::host::matches(path,r.path)) else {
        return reply(503,"unavailable",String::new());
    };
    if route.access == "signed" && get("user").is_empty() {
        return reply(401,"unavailable",String::new());
    }
    let h = Map::from([("hx-current-url".into(),get("current").into()),("host".into(),get("host").into())]);
    let mut input = Incoming::new(route.name,get("user"),get("fragment")=="true",false,get("locale"),&h);
    if get("boosted") == "true" {
        input.shared = crate::host::shared_layouts(&routes,route,path,&h).unwrap_or(0);
    }
    input.path = path.into();
    input.query = get("query").into();
    input.form = !route.media.is_empty();
    input.body = get("body").into();
    current(|a| {
        a.user = get("user").into();
        a.key = get("key").into();
        a.version = get("version").into();
        a.shared = input.shared;
    });
    let csrf = get("csrf").to_string();
    let locale = get("locale").to_string();
    let page = Page {
        document: get("document").into(), user: get("user").into(),
        path: path.into(), query: input.query.clone(),
    };
    let track = route.method == "GET" && !input.fragment && !page.document.is_empty();
    if track {
        if let Value::Map(mut fields) = data {
            if let Some(Value::List(rows)) = fields.remove("events") {
                let events: Vec<_> = rows.into_iter().map(|row| {
                    let table = row.get("table").and_then(|v| v.text().ok()).unwrap_or("").to_owned();
                    Arc::new(RefreshEvent { table, payload: Some(row), bytes: 0 })
                }).collect();
                let skip = PAGES.with_borrow(|pages| pages.iter().any(|(key, watches)|
                    key == &page && !watches.iter().any(|w| w.matches(&events))));
                if skip { return reply(204, "unchanged", String::new()); }
            }
        }
        PAGES.with_borrow_mut(|pages| pages.retain(|(key, _)| key.document != page.document));
    }
    crate::generated::dispatch(input).await;
    current(|a| {
        if a.kind == "html" {
            a.watched = !a.response.watches.is_empty();
            if track && a.status == 200 {
                PAGES.with_borrow_mut(|pages| {
                    if pages.len() >= 128 { pages.pop_front(); }
                    pages.push_back((page, std::mem::take(&mut a.response.watches)));
                });
            }
            a.body = crate::forms::decorate(&a.body,&csrf);
            if a.body.starts_with("<html") { a.body = crate::forms::layout(&a.body,&locale); }
        }
    });
}

#[no_mangle]
pub extern "C" fn reserve(size: usize) -> *mut u8 {
    INPUT.with_borrow_mut(|b| { b.resize(size,0); b.as_mut_ptr() })
}
#[no_mangle]
pub extern "C" fn length() -> usize { OUTPUT.with_borrow(|s| s.len()) }

#[no_mangle]
pub extern "C" fn step(first: bool) -> *const u8 {
    let value = INPUT.with_borrow(|b| crate::json::contract(std::str::from_utf8(b).unwrap()).unwrap());
    REQUEST.with_borrow_mut(|slot| {
        if first { *slot = Some(Box::pin(start(value))); }
        else { current(|a| a.result = Some(value)); }
        let done = slot.as_mut().unwrap().as_mut().poll(&mut Context::from_waker(Waker::noop())).is_ready();
        if done { *slot = None; }
    });
    OUTPUT.with_borrow_mut(|s| {
        *s = current(|a| a.sql.take().unwrap_or_else(|| {
            let error = a.issues.first().map(|i| i.2.as_str()).unwrap_or("");
            format!(r#"{{"status":{},"shared":{},"watched":{},"kind":{},"body":{},"error":{}}}"#,
                a.status,a.shared,a.watched,quote(&a.kind),quote(&a.body),quote(error))
        }));
        s.as_ptr()
    })
}
