//! The session format: sample files, metadata and Klipper CSV import. Pure codec modules build
//! natively and to wasm32 from one source.

pub mod bridge;
pub mod codec;
pub mod error;
#[cfg(feature = "fs")]
pub mod fs;
pub mod import;
pub mod meta;
pub mod moves;
#[cfg(feature = "fs")]
pub mod writer;

pub use error::SessionError;
