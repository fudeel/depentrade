use crate::{forecast, train::TARGET, workspace::Workspace};
use anyhow::{Result, ensure};
use chrono::{NaiveDate, Utc};
use reqwest::Url;
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Read, net::SocketAddr, path::Path};
use tiny_http::{Header, Method, Request, Response, Server, StatusCode};

fn route(home: &Path, path: &str) -> Result<(u16, Value)> {
    let url = Url::parse(&format!("http://localhost{path}"))?;
    if url.path() != "/v1/companies/nvidia/forecast" {
        return Ok((404, json!({"error":"unknown_route_or_company"})));
    }
    let pairs: Vec<_> = url.query_pairs().collect();
    let q: BTreeMap<_, _> = pairs.iter().cloned().collect();
    let Some(as_of) = q.get("as_of").and_then(|v| v.parse::<NaiveDate>().ok()) else {
        return Ok((400, json!({"error":"invalid_as_of"})));
    };
    if pairs.len() != 2
        || q.get("target").map(|v| v.as_ref()) != Some(TARGET)
        || as_of > Utc::now().date_naive()
    {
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
