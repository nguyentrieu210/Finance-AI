#[tokio::main]
async fn main() -> std::process::ExitCode {
    match finance_tools::s3_probe::run().await {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(label) => {
            eprintln!("FAIL: S3 capability: {label}");
            std::process::ExitCode::FAILURE
        }
    }
}
