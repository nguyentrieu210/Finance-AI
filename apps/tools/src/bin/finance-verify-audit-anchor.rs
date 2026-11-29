fn main() -> std::process::ExitCode {
    match finance_tools::audit_anchor::cli(std::env::args().skip(1)) {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("checkpoint verification failed: {e}");
            std::process::ExitCode::FAILURE
        }
    }
}
