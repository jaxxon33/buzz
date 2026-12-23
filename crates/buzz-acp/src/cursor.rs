//! Cursor's default ACP catalogue only exposes Fast for Grok 4.7. Opt in
//! with this exact variant. Other Cursor models need the combined-ID API.
use crate::acp::{AcpClient, AcpError};
use serde_json::Value;

pub(crate) const STANDARD: &str = "grok-4.7[context=256k,reasoning_effort=high,fast=false]";

// Setting the model rebuilds its options. Set speed last, then check all
// four together in case a later change reset an earlier selection.
const SETTINGS: [(&str, &str); 4] = [
    ("model", "grok-4.7"),
    ("context", "256k"),
    ("reasoning_effort", "high"),
    ("fast", "false"),
];

pub(crate) async fn apply(acp: &mut AcpClient, session: &str) -> Result<Value, AcpError> {
    let mut reply = Value::Null;
    for (id, value) in SETTINGS {
        // Each setter can take seconds. Avoid redundant writes, but always
        // explicitly select Fast off and verify its fresh response.
        if id != "fast" && confirmed(&reply, id, value) {
            continue;
        }
        reply = acp.session_set_config_option(session, id, value).await?;
    }
    Ok(reply)
}

fn confirmed(reply: &Value, id: &str, expected: &str) -> bool {
    let mut matches = reply["configOptions"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|opt| {
            opt.get("configId")
                .or_else(|| opt.get("id"))
                .and_then(Value::as_str)
                == Some(id)
        });
    let current = matches.next().and_then(|opt| opt["currentValue"].as_str());
    current == Some(expected) && matches.next().is_none()
}

pub(crate) fn verify(reply: &Value) -> Result<(), String> {
    for (id, expected) in SETTINGS {
        if !confirmed(reply, id, expected) {
            return Err(format!("Cursor did not confirm {id}={expected}"));
        }
    }
    Ok(())
}

// Applying an independent effort after verification could invalidate it.
pub(crate) fn separate_effort<'a>(
    model: Option<&str>,
    effort: Option<&'a str>,
) -> Result<Option<&'a str>, AcpError> {
    if model != Some(STANDARD) {
        return Ok(effort);
    }
    if let Some(wanted) = effort.filter(|v| *v != "high") {
        return Err(AcpError::SettingUnapplied {
            setting: "effort",
            wanted: wanted.to_string(),
            reason: "the selected Cursor model requires high effort".into(),
        });
    }
    Ok(None)
}
