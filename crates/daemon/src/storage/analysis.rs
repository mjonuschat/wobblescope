//! The analysis the daemon makes of an input shaper session when its test ends, stored beside the
//! recordings so a browser can show the session without analysing it.
//!
//! The files count towards the session's size and go when the session goes.

use wobblescope_core::error::CoreError;
use wobblescope_core::fit::{Axis, FitParams};
use wobblescope_core::multichip::analyze;
use wobblescope_session::SessionError;
use wobblescope_session::bridge::{dataset_inputs, with_sweep};
use wobblescope_session::fs::Session;
use wobblescope_session::meta::{SessionKind, SessionMeta};

use super::admission::index_sealed;
use super::{Storage, StorageError};
use crate::results::record::{AxisSnapshot, Snippets};

/// Why an axis could not be analysed or its analysis stored.
#[derive(Debug, thiserror::Error)]
enum AnalysisError {
    #[error(transparent)]
    Session(#[from] SessionError),
    #[error(transparent)]
    Core(#[from] CoreError),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

/// The fit the browser starts from: the defaults with the corner velocity the printer had.
/// Must match `baselineFor` in `web/src/pages/session/fit.ts`.
fn baseline(meta: &SessionMeta) -> FitParams {
    let mut params = FitParams::default();
    if let Some(scv) = meta.printer.as_ref().and_then(|p| p.square_corner_velocity) {
        params.scv = scv;
    }
    params
}

fn analyse_axis(session: &Session, axis: Axis) -> Result<(), AnalysisError> {
    let meta = session.meta();
    let inputs = dataset_inputs(meta, axis, |file| session.load(file))?;
    let analysis = analyze(&inputs, &with_sweep(&baseline(meta), meta))?;
    let per_chip = analysis
        .per_chip
        .iter()
        .map(|chip| {
            let recommendation = chip.recommendation.as_ref()?;
            let snippet = |c| recommendation.config_snippet_for(c, axis, &chip.chip);
            Some(recommendation.all.iter().map(snippet).collect())
        })
        .collect();
    let snapshot = AxisSnapshot {
        axis,
        analysis,
        snippets: Snippets {
            worst_case: None,
            per_chip,
            worst_case_performance: None,
        },
    };
    session.write_analysis(axis, &serde_json::to_vec(&snapshot)?)?;
    Ok(())
}

impl Storage {
    /// Analyses each axis of an input shaper session and stores the results in the session. Does
    /// nothing for another kind of session. One axis is held in memory at a time. An axis that
    /// cannot be analysed is logged and left without a stored analysis, so the browser analyses it
    /// and shows why it fails.
    ///
    /// # Errors
    /// [`StorageError::NotFound`] for an unknown session, or an error from reading it.
    pub fn analyse_session(&self, id: &str) -> Result<(), StorageError> {
        let _lease = self.lease(id)?;
        let session = self.open_sealed(id)?;
        if session.meta().kind() != SessionKind::Axes {
            return Ok(());
        }
        for axis in [Axis::X, Axis::Y] {
            if !session
                .meta()
                .segments
                .iter()
                .any(|s| s.axis == axis.into())
            {
                continue;
            }
            if let Err(error) = analyse_axis(&session, axis) {
                tracing::warn!(session = id, ?axis, %error, "could not store the analysis");
            }
        }
        // The metadata is read again under the lock, since the session may have been renamed.
        let mut st = self.inner.lock();
        let session = self.open_sealed(id)?;
        index_sealed(&self.inner, &mut st, id, session.meta())?;
        Ok(())
    }

    /// The stored analysis of one axis.
    ///
    /// # Errors
    /// [`StorageError::NotFound`] for an unknown session, [`StorageError::NoAnalysis`] when the
    /// axis has no stored analysis this version can read, or an error from reading the session.
    pub fn stored_analysis(&self, id: &str, axis: Axis) -> Result<AxisSnapshot, StorageError> {
        let _lease = self.lease(id)?;
        let none = || StorageError::NoAnalysis {
            id: id.to_owned(),
            axis,
        };
        let json = match self.open_sealed(id)?.read_analysis(axis) {
            Ok(json) => json.ok_or_else(none)?,
            Err(error) => {
                tracing::warn!(session = id, ?axis, %error, "could not read the stored analysis");
                return Err(none());
            }
        };
        serde_json::from_slice(&json).map_err(|error| {
            tracing::warn!(session = id, ?axis, %error, "could not read the stored analysis");
            none()
        })
    }
}
