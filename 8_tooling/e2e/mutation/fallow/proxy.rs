use std::{env, fs::OpenOptions, io::Write, process::Command};

fn browser_case(key: &str) {
    let binary = env!("CARGO_BIN_EXE_aimap");
    if let Ok(path) = env::var("AIMAP_FALLOW_COLLECT") {
        let mut file = OpenOptions::new().append(true).open(path).expect("open native selection");
        writeln!(file, "{}", serde_json::json!([key, binary])).expect("record native selection");
        return;
    }
    let bridge = env::var_os("AIMAP_FALLOW_BRIDGE").expect("AIMAP mutation launcher");
    let result = Command::new(bridge).args(["reference", key, binary]).status().expect("run browser case");
    assert!(result.success(), "reference failed for {key}");
}
