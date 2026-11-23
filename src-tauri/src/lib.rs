pub mod backup;
pub mod files;
pub mod import;
pub type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
fn fail<T>(message: &str) -> Result<T> {
    Err(message.into())
}
