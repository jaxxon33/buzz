//! Opt-in terminal reply delivery. Only completed message text is published;
//! thoughts, tool narration, cancelled turns and truncated output are excluded.
use crate::acp::{AcpClient, AcpError, StopReason};
use crate::queue::parse_thread_tags;
use crate::relay::RestClient;
use nostr::{Event, Tag};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Read;
use std::path::Path;
use std::time::{Duration, Instant};
use uuid::Uuid;

pub(crate) const MAX_REPLY_BYTES: usize = 64 * 1024;

/// ACP output capture is reset for each request. Tool starts retire preceding
/// commentary; chunk IDs keep only the most recent assistant message.
#[derive(Default)]
pub(crate) struct TurnText {
    pub(crate) text: String,
    message_id: Option<String>,
    pub(crate) overflowed: bool,
}
impl TurnText {
    pub(crate) fn message(&mut self, text: &str, id: Option<&str>) {
        if id.is_some() && self.message_id.as_deref() != id {
            self.text.clear();
            self.message_id = id.map(str::to_string);
        }
        if self.text.len().saturating_add(text.len()) > MAX_REPLY_BYTES {
            self.overflowed = true;
        } else {
            self.text.push_str(text);
        }
    }
    pub(crate) fn tool_started(&mut self) {
        self.text.clear();
        self.message_id = None;
    }
}

/// Authoritative routing selected by the same code that renders the prompt.
pub(crate) struct ReplyRoute {
    pub(crate) channel: Uuid,
    pub(crate) request_id: String,
    pub(crate) recipient: String,
    pub(crate) thread: Option<buzz_sdk::ThreadRef>,
}
impl ReplyRoute {
    fn matches(&self, event: &Event, rest: &RestClient) -> bool {
        if event.pubkey != rest.keys.public_key()
            || event.kind.as_u16() != 9
            || event.verify().is_err()
        {
            return false;
        }
        if !event.tags.iter().any(|t| {
            let v = t.as_slice();
            v.first().is_some_and(|s| s == "h") && v.get(1) == Some(&self.channel.to_string())
        }) {
            return false;
        }
        let tags = parse_thread_tags(event);
        match &self.thread {
            Some(thread) => {
                tags.root_event_id.as_deref() == Some(thread.root_event_id.to_hex().as_str())
                    && tags.parent_event_id.as_deref().unwrap_or("")
                        == thread.parent_event_id.to_hex()
            }
            None => tags.root_event_id.is_none(),
        }
    }
    async fn messages(
        &self,
        rest: &RestClient,
        since: Option<u64>,
        marker: bool,
    ) -> Result<Vec<Event>, AcpError> {
        let mut filter = json!({"authors":[rest.keys.public_key().to_hex()],"kinds":[9],"#h":[self.channel.to_string()],"limit":100,"consistency":"strong"});
        if marker {
            filter["#x"] = json!([self.request_id]);
        }
        if let Some(at) = since {
            filter["since"] = json!(at);
        }
        if let Some(thread) = &self.thread {
            filter["#e"] = json!([thread.root_event_id.to_hex()]);
        }
        let result = rest
            .query_raw(&[filter])
            .await
            .map_err(|e| failed(&e.to_string()))?;
        let array = result
            .as_array()
            .ok_or_else(|| failed("relay readback was not an event list"))?;
        if array.len() >= 100 {
            return Err(failed("reply readback exceeded its safe bound"));
        }
        let mut events = Vec::new();
        for value in array {
            let event: Event = serde_json::from_value(value.clone())
                .map_err(|_| failed("invalid reply event in readback"))?;
            if self.matches(&event, rest) {
                events.push(event);
            }
        }
        Ok(events)
    }
}

fn failed(message: &str) -> AcpError {
    AcpError::ReplyDelivery(message.to_string())
}

/// Runs inside the pool's cancellation select, including readback and delivery.
/// Empty output is prompted once; a second empty completion is terminal.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn prompt(
    client: &mut AcpClient,
    session: &str,
    blocks: &[&str],
    idle: Duration,
    maximum: Duration,
    rest: &RestClient,
    route: Option<&ReplyRoute>,
    cwd: &str,
) -> Result<StopReason, AcpError> {
    if route.is_none() {
        return client
            .session_prompt_blocks_with_idle_timeout(session, blocks, idle, maximum)
            .await;
    }
    match tokio::time::timeout(
        maximum,
        prompt_inner(client, session, blocks, idle, maximum, rest, route, cwd),
    )
    .await
    {
        Ok(result) => result,
        Err(_) => Err(AcpError::HardTimeout {
            silence: Duration::ZERO,
        }),
    }
}

#[allow(clippy::too_many_arguments)]
async fn prompt_inner(
    client: &mut AcpClient,
    session: &str,
    blocks: &[&str],
    idle: Duration,
    maximum: Duration,
    rest: &RestClient,
    route: Option<&ReplyRoute>,
    cwd: &str,
) -> Result<StopReason, AcpError> {
    let Some(route) = route else {
        return client
            .session_prompt_blocks_with_idle_timeout(session, blocks, idle, maximum)
            .await;
    };
    let started = Instant::now();
    let since = nostr::Timestamp::now().as_secs().saturating_sub(1);
    let outbox = Path::new(cwd).join(".buzz-reply-outbox");
    let path = outbox.join(format!("{}.json", route.request_id));
    if !route.messages(rest, None, true).await?.is_empty() {
        // A crash after acceptance but before cleanup must not strand a
        // delivered record in the bounded unresolved outbox.
        if path.exists() {
            std::fs::remove_file(&path).map_err(|e| failed(&e.to_string()))?;
        }
        return Ok(StopReason::EndTurn);
    }
    let baseline: HashSet<_> = route
        .messages(rest, Some(since), false)
        .await?
        .into_iter()
        .map(|e| e.id)
        .collect();

    // A lost acknowledgement must retry the exact signed event, not regenerate
    // a different answer/event. Files exist only while delivery is unresolved.
    if path.exists() {
        let mut data = Vec::new();
        std::fs::File::open(&path)
            .map_err(|e| failed(&e.to_string()))?
            .take((MAX_REPLY_BYTES + 8193) as u64)
            .read_to_end(&mut data)
            .map_err(|e| failed(&e.to_string()))?;
        if data.len() > MAX_REPLY_BYTES + 8192 {
            return Err(failed("reply outbox event too large"));
        }
        let event: Event =
            serde_json::from_slice(&data).map_err(|_| failed("invalid reply outbox record"))?;
        if !route.matches(&event, rest) {
            return Err(failed("reply outbox destination mismatch"));
        }
        publish(rest, route, &event).await?;
        std::fs::remove_file(&path).map_err(|e| failed(&e.to_string()))?;
        return Ok(StopReason::EndTurn);
    }
    let mut stop = client
        .session_prompt_blocks_with_idle_timeout(
            session,
            blocks,
            idle,
            maximum.saturating_sub(started.elapsed()),
        )
        .await?;
    for attempt in 0..=1 {
        if stop == StopReason::MaxTokens {
            return Err(failed("model output remained truncated after recovery"));
        }
        if stop != StopReason::EndTurn {
            return Ok(stop);
        }
        let text = client.take_reply_text();
        if !route
            .messages(rest, Some(since), false)
            .await?
            .iter()
            .all(|e| baseline.contains(&e.id))
        {
            return Ok(stop); // An actual stored, signed tool reply already exists.
        }
        if text.overflowed {
            return Err(failed("terminal reply exceeded its safe size"));
        }
        if !text.text.trim().is_empty() {
            let marker =
                Tag::parse(["x", route.request_id.as_str()]).map_err(|e| failed(&e.to_string()))?;
            let builder = buzz_sdk::build_message(
                route.channel,
                &text.text,
                route.thread.as_ref(),
                &[route.recipient.as_str()],
                false,
                &[],
                &[],
            )
            .map_err(|e| failed(&e.to_string()))?
            .tags([marker]);
            // Match CLI identity semantics: keep the verified owner attestation
            // on the signed event, not only on the HTTP authentication header.
            let builder = if let Some(raw) = &rest.auth_tag_json {
                buzz_sdk::nip_oa::verify_auth_tag(raw, &rest.keys.public_key())
                    .map_err(|e| failed(&e.to_string()))?;
                let parts: Vec<String> =
                    serde_json::from_str(raw).map_err(|e| failed(&e.to_string()))?;
                builder.tags([Tag::parse(parts).map_err(|e| failed(&e.to_string()))?])
            } else {
                builder
            };
            let event = builder
                .sign_with_keys(&rest.keys)
                .map_err(|e| failed(&e.to_string()))?;
            std::fs::create_dir_all(&outbox).map_err(|e| failed(&e.to_string()))?;
            if std::fs::read_dir(&outbox)
                .map_err(|e| failed(&e.to_string()))?
                .take(1025)
                .count()
                >= 1024
            {
                return Err(failed(
                    "reply outbox is full; unresolved deliveries need attention",
                ));
            }
            let mut file =
                tempfile::NamedTempFile::new_in(&outbox).map_err(|e| failed(&e.to_string()))?;
            serde_json::to_writer(file.as_file_mut(), &event)
                .map_err(|e| failed(&e.to_string()))?;
            file.as_file()
                .sync_all()
                .map_err(|e| failed(&e.to_string()))?;
            file.persist_noclobber(&path)
                .map_err(|e| failed(&e.to_string()))?;
            publish(rest, route, &event).await?;
            std::fs::remove_file(&path).map_err(|e| failed(&e.to_string()))?;
            return Ok(stop);
        }
        if attempt == 1 {
            return Err(failed(
                "model returned no reply after one empty-response retry",
            ));
        }
        stop = client.session_prompt_blocks_with_idle_timeout(session,
            &["Your previous response was empty. Give a short final reply to the request, or explain why you cannot answer. Do not stay silent."],
            idle, maximum.saturating_sub(started.elapsed())).await?;
    }
    Err(failed("reply delivery did not finish"))
}

async fn publish(rest: &RestClient, route: &ReplyRoute, event: &Event) -> Result<(), AcpError> {
    let response = rest.submit_event(event).await;
    if let Ok(value) = &response {
        if value.get("accepted").and_then(Value::as_bool) == Some(true)
            && value.get("event_id").and_then(Value::as_str) == Some(event.id.to_hex().as_str())
        {
            return Ok(());
        }
    }
    // An HTTP error/timeout may be a lost acknowledgement. Verify this exact
    // ID against the writer, never a latest-event or content-prefix heuristic.
    let filter = json!({"ids":[event.id.to_hex()],"consistency":"strong","limit":1});
    let stored = rest
        .query_raw(&[filter])
        .await
        .map_err(|e| failed(&e.to_string()))?;
    if stored.as_array().is_some_and(|items| {
        items.iter().any(|v| {
            serde_json::from_value::<Event>(v.clone())
                .ok()
                .is_some_and(|e| {
                    e.id == event.id && route.matches(&e, rest) && e.content == event.content
                })
        })
    }) {
        return Ok(());
    }
    Err(failed(
        "relay did not confirm acceptance of the reply; signed event retained for retry",
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tool_narration_is_not_a_final_reply() {
        let mut text = TurnText::default();
        text.message("I will check it", Some("first"));
        text.tool_started();
        text.message("The answer", Some("second"));
        text.message(" is 42", Some("second"));
        assert_eq!(text.text, "The answer is 42");
        text.message("Final", Some("third"));
        assert_eq!(text.text, "Final");
    }
}

#[cfg(all(test, unix))]
#[path = "reply_delivery_tests.rs"]
mod integration_tests;
