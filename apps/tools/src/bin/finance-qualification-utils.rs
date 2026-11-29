fn main() -> std::process::ExitCode {
    match finance_tools::qualification::cli() {
        Ok(()) => std::process::ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("FAIL: {message}");
            std::process::ExitCode::FAILURE
        }
    }
}
