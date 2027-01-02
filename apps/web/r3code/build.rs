fn main() {
    let sdk = std::path::Path::new("auth/.build/release")
        .canonicalize()
        .expect("Build Connect first");
    println!("cargo:rustc-link-search=native={}", sdk.display());
    println!("cargo:rustc-link-lib=dylib=Connect");
    println!("cargo:rustc-link-arg=-Wl,-rpath,@executable_path/../Frameworks");
    println!("cargo:rerun-if-changed=auth/Sources");
    // Read only the public endpoint shipped by upstream, never a local .env.
    println!("cargo:rerun-if-changed=../../../.env.example");
    println!("cargo:rerun-if-changed=bridge.js.in");
    let relay = include_str!("../../../.env.example")
        .lines()
        .find_map(|line| line.strip_prefix("T3CODE_RELAY_URL="))
        .expect("Missing public relay");
    assert_eq!(
        relay, "https://relay.t3.codes",
        "Review the upstream relay before sending tokens"
    );
    let output = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
    std::fs::write(
        output.join("bridge.js"),
        include_str!("bridge.js.in")
            .replace("__R3_VERSION__", env!("CARGO_PKG_VERSION"))
            .replace("__PUBLIC_RELAY__", relay),
    )
    .unwrap();
    tauri_build::build();
}
