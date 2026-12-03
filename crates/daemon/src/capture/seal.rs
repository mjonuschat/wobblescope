//! How a test ends on disk. A capture is sealed, or abandoned when no segment finished.

use wobblescope_session::meta::{Outcome, SessionMeta};

use super::live::{FinishedOutcome, FinishedTest};
use super::meta::apply_summaries;
use super::recorder::ChipSummary;
use super::request::TestKind;
use crate::storage::capture::Capture;
use crate::storage::{Storage, run_blocking};

/// Discards a capture that holds no segment. The reason is the failure's, or a plain statement
/// that nothing finished.
pub(super) async fn abandon(
    storage: &Storage,
    id: &str,
    kind: TestKind,
    capture: Option<Capture>,
    reason: Option<String>,
) -> FinishedTest {
    if let Some(capture) = capture {
        let storage = storage.clone();
        let _ = run_blocking(move || storage.abandon_capture(capture)).await;
    }
    FinishedTest {
        id: id.to_owned(),
        kind,
        outcome: FinishedOutcome::NoSession,
        reason: Some(reason.unwrap_or_else(|| "no segment finished".to_owned())),
        session_id: None,
        code: None,
        motion_uncertain: false,
        needs_restart: false,
    }
}

pub(super) struct Sealing {
    pub id: String,
    pub kind: TestKind,
    pub meta: SessionMeta,
    pub summaries: Vec<ChipSummary>,
    pub reason: Option<String>,
    pub incomplete: Vec<String>,
}

fn record_outcome(
    meta: &mut SessionMeta,
    reason: &Option<String>,
    incomplete: &[String],
) -> FinishedOutcome {
    let (outcome, kind) = match reason {
        Some(r) => {
            meta.notes.push(r.clone());
            (
                Outcome::Failed { reason: r.clone() },
                FinishedOutcome::Failed,
            )
        }
        None if !incomplete.is_empty() => (
            Outcome::Incomplete {
                reason: incomplete.join("; "),
            },
            FinishedOutcome::Incomplete,
        ),
        None => (Outcome::Complete, FinishedOutcome::Complete),
    };
    meta.notes.extend(incomplete.iter().cloned());
    meta.outcome = outcome;
    kind
}

/// Writes the outcome into the metadata and seals the capture. A failure to seal is reported in
/// the result, since the next daemon start recovers the finished segments.
pub(super) async fn seal(
    storage: &Storage,
    capture: Option<Capture>,
    sealing: Sealing,
) -> FinishedTest {
    let Sealing {
        id,
        kind: test_kind,
        mut meta,
        summaries,
        reason,
        incomplete,
    } = sealing;
    apply_summaries(&mut meta, &summaries);
    let kind = record_outcome(&mut meta, &reason, &incomplete);
    let finished = |kind, reason: Option<String>, session: Option<String>| FinishedTest {
        id: id.clone(),
        kind: test_kind,
        outcome: kind,
        reason,
        session_id: session,
        code: None,
        motion_uncertain: false,
        needs_restart: false,
    };
    match seal_capture(storage, capture, meta).await {
        Ok(session) => finished(
            kind,
            reason.or_else(|| (kind == FinishedOutcome::Incomplete).then(|| incomplete.join("; "))),
            Some(session),
        ),
        Err(message) => finished(FinishedOutcome::Failed, Some(message), None),
    }
}

/// Seals the capture and returns the session id, or the reason it could not be sealed.
async fn seal_capture(
    storage: &Storage,
    capture: Option<Capture>,
    meta: SessionMeta,
) -> Result<String, String> {
    let Some(capture) = capture else {
        return Err("could not seal: the capture is not open".to_owned());
    };
    let storage = storage.clone();
    let sealed = run_blocking(move || {
        let result = storage.seal_capture(&capture, &meta);
        // The capture drops here, releasing its reservation either way.
        result.map(|summary| summary.id)
    })
    .await;
    match sealed {
        Ok(Ok(session)) => Ok(session),
        Ok(Err(e)) => Err(format!(
            "could not seal: {e}; the next daemon start recovers the finished segments"
        )),
        Err(e) => Err(format!("could not seal: {e}")),
    }
}
