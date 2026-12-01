use crate::{forecast, train::TARGET, workspace::Workspace};
use anyhow::{Result, ensure};
use chrono::{NaiveDate, Utc};
use reqwest::Url;
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Read, net::SocketAddr, path::Path};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

/// Largest sentiment CSV accepted from the console.
const UPLOAD_LIMIT: u64 = 2 * 1024 * 1024;

fn route(home: &Path, path: &str) -> Result<(u16, Value)> {
    let url = Url::parse(&format!("http://localhost{path}"))?;
    let root = forecast::root_id(home);
    let segments: Vec<_> = url.path().trim_matches('/').split('/').collect();
    let path_route = match segments.as_slice() {
        ["v1", "companies", id, "forecast"] if *id == root => false,
        ["v1", "companies", id, "forecast", "path"] if *id == root => true,
        _ => return Ok((404, json!({"error":"unknown_route_or_company"}))),
    };
    let pairs: Vec<_> = url.query_pairs().collect();
    let q: BTreeMap<_, _> = pairs.iter().cloned().collect();
    let Some(as_of) = q.get("as_of").and_then(|v| v.parse::<NaiveDate>().ok()) else {
        return Ok((400, json!({"error":"invalid_as_of"})));
    };
    if as_of > Utc::now().date_naive() {
        return Ok((400, json!({"error":"invalid_target_or_cutoff"})));
    }
    if path_route {
        if pairs.len() != 1 {
            return Ok((400, json!({"error":"invalid_target_or_cutoff"})));
        }
        return Ok((200, forecast::predict_path(home, Some(as_of), Utc::now())?));
    }
    if pairs.len() != 2 || q.get("target").map(|v| v.as_ref()) != Some(TARGET) {
        return Ok((400, json!({"error":"invalid_target_or_cutoff"})));
    }
    Ok((200, forecast::predict(home, Some(as_of), Utc::now())?))
}
fn workspace_route(
    home: &Path,
    workspace: &Workspace,
    request: &mut Request,
) -> Result<(u16, Value)> {
    // Only server-side clients use these routes. A browser on another origin must
    // never be able to submit a job, even when loopback authentication is disabled.
    let header = |name| {
        request
            .headers()
            .iter()
            .find(|h| h.field.equiv(name))
            .map(|h| h.value.as_str())
    };
    let local_host = header("Host")
        .and_then(|v| Url::parse(&format!("http://{v}/")).ok())
        .and_then(|url| url.host_str().map(str::to_owned))
        .is_some_and(|host| matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]"));
    if !local_host || header("Origin").is_some() {
        return Ok((403, json!({"error":"local_server_client_required"})));
    }
    if request.method() == &Method::Get {
        return workspace.read(home, request.url());
    }
    if request.method() == &Method::Post && request.url() == "/v1/workspace/sentiment/upload" {
        if !header("Content-Type").is_some_and(|v| v.starts_with("text/csv")) {
            return Ok((415, json!({"error":"csv_required"})));
        }
        let mut body = Vec::new();
        request
            .as_reader()
            .take(UPLOAD_LIMIT + 1)
            .read_to_end(&mut body)?;
        if body.len() as u64 > UPLOAD_LIMIT {
            return Ok((413, json!({"error":"body_too_large"})));
        }
        return Ok(
            match crate::sentiment::import_csv(home, body.as_slice(), Utc::now()) {
                Ok(report) => (200, json!(report)),
                Err(e) => (
                    400,
                    json!({"error":"invalid_csv","detail":format!("{e:#}")}),
                ),
            },
        );
    }
    if request.method() != &Method::Post || request.url() != "/v1/workspace/job" {
        return Ok((405, json!({"error":"method_not_allowed"})));
    }
    if header("Content-Type") != Some("application/json") {
        return Ok((415, json!({"error":"json_required"})));
    }
    let mut body = Vec::new();
    request.as_reader().take(4097).read_to_end(&mut body)?;
    if body.len() > 4096 {
        return Ok((413, json!({"error":"body_too_large"})));
    }
    workspace.start(home, &body)
}

pub fn serve(home: &Path, bind: SocketAddr, console_api: bool) -> Result<()> {
    let token = std::env::var("DEPENTRADE_ML_TOKEN")
        .ok()
        .filter(|s| !s.is_empty());
    ensure!(
        bind.ip().is_loopback() || token.is_some(),
        "set DEPENTRADE_ML_TOKEN for a non-loopback listener"
    );
    let bearer = token.map(|s| format!("Bearer {s}"));
    ensure!(
        !console_api || bind.ip().is_loopback(),
        "the console API requires a loopback listener"
    );
    let workspace = Workspace::default();
    let server = Server::http(bind).map_err(|e| anyhow::anyhow!("{e}"))?;
    eprintln!("Listening on http://{}", server.server_addr());
    for mut request in server.incoming_requests() {
        let auth = request
            .headers()
            .iter()
            .find(|h| h.field.equiv("Authorization"))
            .map(|h| h.value.as_str());
        let (status, body) = if bearer
            .as_deref()
            .is_some_and(|required| Some(required) != auth)
        {
            (401, json!({"error":"unauthorized"}))
        } else if request.url().starts_with("/v1/workspace") && console_api {
            workspace_route(home, &workspace, &mut request).unwrap_or_else(|e| {
                eprintln!("workspace request failed: {e:#}");
                (503, json!({"error":"workspace_unavailable"}))
            })
        } else if request.method() != &Method::Get {
            (405, json!({"error":"method_not_allowed"}))
        } else {
            route(home, request.url()).unwrap_or_else(|e| {
                eprintln!("forecast read failed: {e:#}");
                (503, json!({"error":"forecast_service_unavailable"}))
            })
        };
        let response = Response::from_string(body.to_string())
            .with_status_code(StatusCode(status))
            .with_header(Header::from_bytes("Content-Type", "application/json").unwrap())
            .with_header(Header::from_bytes("Cache-Control", "private, no-store").unwrap());
        if let Err(e) = request.respond(response) {
            eprintln!("response delivery: {e}");
        }
    }
    Ok(())
}
