#[tokio::main]
async fn main() -> std::process::ExitCode {
    match finance_tools::profile::serve().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(label) => {
            eprintln!("Profile server failed: {label}");
            std::process::ExitCode::FAILURE
        }
    }
}
