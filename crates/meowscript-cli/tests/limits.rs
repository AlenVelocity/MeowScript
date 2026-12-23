use std::{
    fs::{self, File},
    process::{Command, Stdio},
};

#[test]
fn input_is_no_longer_than_whiskers_can_be() {
    let path = std::env::temp_dir().join(format!("meowscript-{}.txt", std::process::id()));
    // Nothing is written, so it hardly takes any space on the disk.
    File::create(&path)
        .unwrap()
        .set_len((256 << 20) + 1)
        .unwrap();
    let script = r#"
        pawckage "nya:clawtility";
        pawckage "nya:scratchpad";
        curious { read_file(args()[0]); } caught e { purr(e's kind, e's message); }
        curious { kibble(); } caught e { purr(e's kind, e's message); }
    "#;
    let program = path.with_extension("meow");
    fs::write(&program, script).unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_meowscript"))
        .arg("run")
        .args([&program, &path])
        .stdin(Stdio::from(File::open(&path).unwrap()))
        .output()
        .unwrap();
    fs::remove_file(&path).unwrap();
    fs::remove_file(&program).unwrap();
    let said = String::from_utf8_lossy(&out.stdout);
    let lines: Vec<&str> = said.lines().collect();
    assert_eq!(lines.len(), 2, "{said}");
    for line in lines {
        assert!(
            line.starts_with("io ") && line.ends_with("256 MB"),
            "{line}"
        );
    }
}
