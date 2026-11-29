fn main() {
    if finance_tools::office::probe_cli(&mut std::io::stdout().lock()).is_err() {
        eprintln!("Office synthetic qualification failed");
        std::process::exit(65);
    }
}
