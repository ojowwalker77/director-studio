//! Water on and under the land: what the rain leaves after evaporation, how it splits between
//! running off and soaking in, the streams it gathers into month by month, the groundwater that
//! comes back up as springs where it meets rock it cannot pass, ponds in hollows, and marsh
//! where the ground stays wet.
//!
//! Worked out once from the rock, relief and climate. Same rule as the rest of the land:
//! `+ - * / sqrt` only, fixed order, integers stored.

use super::Land;
use super::grid::{Drainage, Grid, drain};
use super::rock::Rock;
use we_core::hash::StateHasher;

/// What water a cell holds. Bit flags.
pub mod kind {
    /// A stream runs here.
    pub const STREAM: u8 = 1 << 0;
    /// The stream stops in the dry months.
    pub const SEASONAL: u8 = 1 << 1;
    /// Standing water in a hollow.
    pub const POND: u8 = 1 << 2;
    /// Water with no way out: a salt lake, or the salt flat around it.
    pub const SALT: u8 = 1 << 3;
    /// Groundwater comes up here.
    pub const SPRING: u8 = 1 << 4;
    /// Waterlogged ground: reeds, sedge, peat.
    pub const MARSH: u8 = 1 << 5;
}
