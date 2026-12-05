//! The file name of a session download.

/// The longest slug, in characters.
const SLUG_LIMIT: usize = 60;

/// An ASCII slug of `name`: lowercase letters and digits, runs of anything else as one `-`, no
/// `-` at either end, at most 60 characters. Empty when nothing usable is left.
pub fn slug(name: &str) -> String {
    let mut slug = String::new();
    for c in deunicode::deunicode(name).chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c.to_ascii_lowercase());
        } else if !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.truncate(SLUG_LIMIT);
    slug.trim_matches('-').to_owned()
}

/// `<slug>.zip`, or `<id>.zip` when there is no name or its slug is empty.
pub fn download_file_name(name: Option<&str>, id: &str) -> String {
    match name.map(slug).filter(|s| !s.is_empty()) {
        Some(slug) => format!("{slug}.zip"),
        None => format!("{id}.zip"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_of_a_plain_name() {
        assert_eq!(slug("After belt swap"), "after-belt-swap");
    }

    #[test]
    fn slug_collapses_punctuation() {
        assert_eq!(slug("After belt swap (X/Y)"), "after-belt-swap-x-y");
    }

    #[test]
    fn slug_transliterates_accents() {
        assert_eq!(slug("Größe"), "grosse");
    }

    #[test]
    fn slug_of_a_non_latin_name_is_ascii_and_not_empty() {
        let s = slug("東京");
        assert!(!s.is_empty());
        assert!(
            s.chars()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
        );
    }

    #[test]
    fn slug_of_only_punctuation_is_empty() {
        assert_eq!(slug("///"), "");
        assert_eq!(slug("!!!"), "");
    }

    #[test]
    fn slug_trims_separators() {
        assert_eq!(slug("  -- a b --  "), "a-b");
    }

    #[test]
    fn slug_is_cut_to_60_without_a_trailing_dash() {
        let name = format!("{} b", "a".repeat(59));
        assert_eq!(slug(&name), "a".repeat(59));
    }

    #[test]
    fn download_file_name_falls_back_to_the_id() {
        assert_eq!(download_file_name(None, "s1"), "s1.zip");
        assert_eq!(download_file_name(Some("///"), "s1"), "s1.zip");
        assert_eq!(download_file_name(Some("Belt"), "s1"), "belt.zip");
    }
}
