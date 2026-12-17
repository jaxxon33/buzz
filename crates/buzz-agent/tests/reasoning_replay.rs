//! `BUZZ_AGENT_REPLAY_REASONING` / `BUZZ_AGENT_TEMPERATURE` through the real ACP loop.
mod common;

use common::{openai_text, openai_tool_call, spawn_capturing_llm, Harness};
use serde_json::{json, Value};

fn thinking(mut response: Value, text: &str) -> Value {
    response["choices"][0]["message"]["reasoning_content"] = json!(text);
    response
}

fn truncated(mut response: Value) -> Value {
    response["choices"][0]["finish_reason"] = json!("length");
    response
}

/// One job (tool call, truncated reply, answer) followed by a second prompt.
/// Returns the four captured request bodies.
async fn run_two_prompts(env: &[(&str, &str)]) -> Vec<Value> {
    let llm = spawn_capturing_llm(vec![
        thinking(
            openai_tool_call("call-1", "probe__tool_0", json!({})),
            "first thought",
        ),
        truncated(thinking(openai_text("partial"), "runaway thought")),
        thinking(openai_text("done"), "final thought"),
        openai_text("second answer"),
    ])
    .await;
    let mut h = Harness::spawn_with_env(&llm.url, env).await;
    let id = h
        .send(
            "initialize",
            json!({"protocolVersion":1,"clientCapabilities":{}}),
        )
        .await;
    h.recv_until(|v| v["id"] == id).await;
    let id = h
        .send(
            "session/new",
            json!({"cwd":"/tmp","mcpServers":[{
                "name":"probe", "command":env!("CARGO_BIN_EXE_fake-mcp"), "args":[], "env":[]
            }]}),
        )
        .await;
    let sid = h.recv_until(|v| v["id"] == id).await["result"]["sessionId"]
        .as_str()
        .unwrap()
        .to_owned();
    for text in ["job one", "job two"] {
        let id = h
            .send(
                "session/prompt",
                json!({"sessionId":sid,"prompt":[{"type":"text","text":text}]}),
            )
            .await;
        let reply = h.recv_until_approving(|v| v["id"] == id).await;
        assert_eq!(reply["result"]["stopReason"], "end_turn", "{reply}");
    }
    let requests = llm.captured.lock().await.clone();
    h.shutdown().await;
    assert_eq!(requests.len(), 4);
    requests
}

/// `reasoning_content` of every assistant message in a request, in order.
fn replayed(request: &Value) -> Vec<Option<&str>> {
    request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] == "assistant")
        .map(|m| m.get("reasoning_content").and_then(Value::as_str))
        .collect()
}

#[tokio::test]
async fn replays_reasoning_within_a_prompt_and_drops_it_at_the_next() {
    let requests = run_two_prompts(&[
        ("BUZZ_AGENT_REPLAY_REASONING", "1"),
        ("BUZZ_AGENT_TEMPERATURE", "0.6"),
    ])
    .await;
    assert_eq!(replayed(&requests[1]), [Some("first thought")]);
    // The synthetic "continue in smaller steps" user message is not a new job,
    // so the first thought survives it; the truncated one is never replayed.
    assert_eq!(replayed(&requests[2]), [Some("first thought"), None]);
    assert_eq!(replayed(&requests[3]), [None, None, None]);
    for request in &requests {
        assert_eq!(request["temperature"], json!(0.6));
    }
}

#[tokio::test]
async fn both_settings_are_off_by_default() {
    for request in run_two_prompts(&[]).await {
        assert!(replayed(&request).iter().all(Option::is_none), "{request}");
        assert!(request.get("temperature").is_none(), "{request}");
    }
}
