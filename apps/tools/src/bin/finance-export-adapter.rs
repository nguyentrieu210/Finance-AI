fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if finance_tools::office::export_cli(
        &args,
        &mut std::io::stdin().lock(),
        &mut std::io::stdout().lock(),
    )
    .is_err()
    {
        std::process::exit(65);
    }
}
