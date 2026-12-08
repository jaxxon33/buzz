//! Real ACP subprocess + HTTP relay seams for terminal delivery.
use super::*;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::{extract::State, routing::post, Json, Router};
use std::sync::{Arc, Mutex};

#[derive(Default)]
struct Data {
    events: Vec<Event>,
    reject: bool,
    lose_ack: bool,
    writes: usize,
}
struct Server {
    data: Arc<Mutex<Data>>,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}
fn matches(filter: &Value, e: &Event) -> bool {
    if filter
        .get("ids")
        .and_then(Value::as_array)
        .is_some_and(|ids| !ids.contains(&json!(e.id.to_hex())))
    {
        return false;
    }
    if filter
        .get("authors")
        .and_then(Value::as_array)
        .is_some_and(|ids| !ids.contains(&json!(e.pubkey.to_hex())))
    {
        return false;
    }
    if filter
        .get("since")
        .and_then(Value::as_u64)
        .is_some_and(|at| e.created_at.as_secs() < at)
    {
        return false;
    }
    for key in ["h", "e", "x"] {
        if let Some(values) = filter.get(format!("#{key}")).and_then(Value::as_array) {
            if !e.tags.iter().any(|t| {
                let parts = t.as_slice();
                parts.first().is_some_and(|k| k == key)
                    && parts.get(1).is_some_and(|v| values.contains(&json!(v)))
            }) {
                return false;
            }
        }
    }
    true
}
async fn query(
    State(data): State<Arc<Mutex<Data>>>,
    Json(filters): Json<Vec<Value>>,
) -> Json<Value> {
    // The production seam must explicitly request writer-consistent reads.
    assert!(filters.iter().all(|f| f["consistency"] == "strong"));
    Json(json!(data
        .lock()
        .unwrap()
        .events
        .iter()
        .filter(|e| filters.iter().any(|f| matches(f, e)))
        .collect::<Vec<_>>()))
}
async fn publish(
    State(data): State<Arc<Mutex<Data>>>,
    Json(event): Json<Event>,
) -> axum::response::Response {
    assert!(event.verify().is_ok());
    let mut data = data.lock().unwrap();
    data.writes += 1;
    if data.reject {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"restricted fixture"})),
        )
            .into_response();
    }
    if !data.events.iter().any(|old| old.id == event.id) {
        data.events.push(event.clone());
    }
    if data.lose_ack {
        return (
            StatusCode::BAD_GATEWAY,
            Json(json!({"error":"lost acknowledgement"})),
        )
            .into_response();
    }
    Json(json!({"accepted":true,"event_id":event.id.to_hex(),"message":""})).into_response()
}
async fn server(keys: &nostr::Keys) -> (Server, RestClient) {
    let data = Arc::new(Mutex::new(Data::default()));
    let app = Router::new()
        .route("/query", post(query))
        .route("/events", post(publish))
        .with_state(data.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let task = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    (
        Server { data, task },
        RestClient {
            http: reqwest::Client::new(),
            base_url: format!("http://{address}"),
            keys: keys.clone(),
            auth_tag_json: None,
        },
    )
}
fn route() -> ReplyRoute {
    let id = nostr::EventId::from_hex(&"11".repeat(32)).unwrap();
    ReplyRoute {
        channel: Uuid::new_v4(),
        request_id: "22".repeat(32),
        recipient: nostr::Keys::generate().public_key().to_hex(),
        thread: Some(buzz_sdk::ThreadRef {
            root_event_id: id,
            parent_event_id: id,
        }),
    }
}
async fn adapter(dir: &Path, plan: Value) -> AcpClient {
    let script = dir.join("adapter.py");
    std::fs::write(&script, r#"import sys,json,time,urllib.request
from pathlib import Path
plan=json.loads(Path(sys.argv[1]).read_text())
count=0
for line in sys.stdin:
 request=json.loads(line)
 if request.get('method') != 'session/prompt':
  continue
 count+=1
 Path(sys.argv[1]+'.count').write_text(str(count))
 time.sleep(plan.get('delay',0))
 if plan.get('tool'):
  print(json.dumps({'jsonrpc':'2.0','method':'session/update','params':{'update':{'sessionUpdate':'tool_call','title':'send_message','kind':'execute'}}}),flush=True)
  req=urllib.request.Request(plan['url']+'/events',data=json.dumps(plan['tool']).encode(),headers={'Content-Type':'application/json'})
  urllib.request.urlopen(req).read()
 text=plan.get('texts',['answer'])[min(count-1,len(plan.get('texts',['answer']))-1)]
 print(json.dumps({'jsonrpc':'2.0','method':'session/update','params':{'update':{'sessionUpdate':'agent_message_chunk','messageId':str(count),'content':{'type':'text','text':text}}}}),flush=True)
 stop=plan.get('stops',['end_turn'])[min(count-1,len(plan.get('stops',['end_turn']))-1)]
 print(json.dumps({'jsonrpc':'2.0','id':request['id'],'result':{'stopReason':stop}}),flush=True)
"#).unwrap();
    let path = dir.join("plan.json");
    std::fs::write(&path, plan.to_string()).unwrap();
    AcpClient::spawn(
        "python3",
        &[
            script.to_string_lossy().into_owned(),
            path.to_string_lossy().into_owned(),
        ],
        &[],
        false,
    )
    .await
    .unwrap()
}
async fn run(
    client: &mut AcpClient,
    rest: &RestClient,
    route: &ReplyRoute,
    dir: &Path,
) -> Result<StopReason, AcpError> {
    prompt(
        client,
        "fixture",
        &["A human request"],
        Duration::from_secs(5),
        Duration::from_secs(15),
        rest,
        Some(route),
        dir.to_str().unwrap(),
    )
    .await
}
#[tokio::test]
async fn plain_reply_routes_once_and_survives_a_new_client() {
    let keys = nostr::Keys::generate();
    let (server, rest) = server(&keys).await;
    let route = route();
    let dir = tempfile::tempdir().unwrap();
    let mut client = adapter(dir.path(), json!({"texts":["Here is the result."]})).await;
    assert!(run(&mut client, &rest, &route, dir.path()).await.is_ok());
    assert!(run(&mut client, &rest, &route, dir.path()).await.is_ok());
    assert_eq!(server.data.lock().unwrap().events.len(), 1);
    let event = server.data.lock().unwrap().events[0].clone();
    assert!(route.matches(&event, &rest));
    assert_eq!(event.content, "Here is the result.");
    assert!(event.tags.iter().any(|tag| {
        let values = tag.as_slice();
        values.first().is_some_and(|key| key == "p") && values.get(1) == Some(&route.recipient)
    }));
    assert_eq!(
        std::fs::read_to_string(dir.path().join("plan.json.count")).unwrap(),
        "1"
    );
    client.shutdown().await;
    let mut client = adapter(
        dir.path(),
        json!({"texts":["Different regenerated text must not publish"]}),
    )
    .await;
    assert!(run(&mut client, &rest, &route, dir.path()).await.is_ok());
    assert_eq!(server.data.lock().unwrap().events.len(), 1);
    client.shutdown().await;
}
#[tokio::test]
async fn stored_tool_reply_prevents_duplicate_final_text() {
    let keys = nostr::Keys::generate();
    let (server, rest) = server(&keys).await;
    let route = route();
    let dir = tempfile::tempdir().unwrap();
    let event = buzz_sdk::build_message(
        route.channel,
        "Already sent by tool",
        route.thread.as_ref(),
        &[],
        false,
        &[],
        &[],
    )
    .unwrap()
    .sign_with_keys(&keys)
    .unwrap();
    let mut client = adapter(
        dir.path(),
        json!({"texts":["I already sent it"],"tool":event,"url":rest.base_url}),
    )
    .await;
    assert!(run(&mut client, &rest, &route, dir.path()).await.is_ok());
    assert_eq!(server.data.lock().unwrap().events.len(), 1);
    assert_eq!(
        server.data.lock().unwrap().events[0].content,
        "Already sent by tool"
    );
    client.shutdown().await;
}
#[tokio::test]
async fn empty_retries_once_then_fails_without_a_silent_success() {
    let keys = nostr::Keys::generate();
    let (server, rest) = server(&keys).await;
    let route = route();
    let dir = tempfile::tempdir().unwrap();
    let mut client = adapter(dir.path(), json!({"texts":["",""]})).await;
    assert!(matches!(
        run(&mut client, &rest, &route, dir.path()).await,
        Err(AcpError::ReplyDelivery(_))
    ));
    assert_eq!(
        std::fs::read_to_string(dir.path().join("plan.json.count")).unwrap(),
        "2"
    );
    assert!(server.data.lock().unwrap().events.is_empty());
    client.shutdown().await;
}
#[tokio::test]
async fn lost_ack_and_rejected_send_keep_one_exact_event() {
    let keys = nostr::Keys::generate();
    let (server, rest) = server(&keys).await;
    let route = route();
    let dir = tempfile::tempdir().unwrap();
    server.data.lock().unwrap().reject = true;
    let mut client = adapter(dir.path(), json!({"texts":["Confirmed final answer"]})).await;
    assert!(matches!(
        run(&mut client, &rest, &route, dir.path()).await,
        Err(AcpError::ReplyDelivery(_))
    ));
    let path = dir
        .path()
        .join(".buzz-reply-outbox")
        .join(format!("{}.json", route.request_id));
    let pending: Event = serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
    let error = rest.submit_event(&pending).await.unwrap_err();
    assert!(error.to_string().contains("restricted fixture"));
    server.data.lock().unwrap().reject = false;
    server.data.lock().unwrap().lose_ack = true;
    assert!(run(&mut client, &rest, &route, dir.path()).await.is_ok());
    assert_eq!(server.data.lock().unwrap().events.len(), 1);
    assert_eq!(server.data.lock().unwrap().events[0].id, pending.id);
    assert!(!path.exists());
    client.shutdown().await;
}
#[tokio::test]
async fn cancelled_or_truncated_turns_never_publish_partial_text() {
    let keys = nostr::Keys::generate();
    let (server, rest) = server(&keys).await;
    let route = route();
    let dir = tempfile::tempdir().unwrap();
    let mut client = adapter(
        dir.path(),
        json!({"texts":["partial"],"stops":["max_tokens"]}),
    )
    .await;
    assert!(matches!(
        run(&mut client, &rest, &route, dir.path()).await,
        Err(AcpError::ReplyDelivery(_))
    ));
    client.shutdown().await;
    let mut client = adapter(dir.path(), json!({"texts":["late reply"],"delay":0.5})).await;
    assert!(tokio::time::timeout(
        Duration::from_millis(80),
        run(&mut client, &rest, &route, dir.path())
    )
    .await
    .is_err());
    client.shutdown().await;
    assert!(server.data.lock().unwrap().events.is_empty());
}
