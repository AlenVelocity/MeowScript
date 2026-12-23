# Contributing to MeowScript

How the project fits together, and how to change it without breaking anything.

## Setup

You need a Rust toolchain (stable, 1.88 or newer) and, for the site, Node 22 with pnpm. On Windows the GNU toolchain works without Visual Studio: `rustup-init --default-host x86_64-pc-windows-gnu`.

```bash
git clone https://github.com/AlenVelocity/MeowScript
cd MeowScript
cargo test --workspace
```

## Where things live

| Path | What |
| --- | --- |
| `crates/meowscript/src/lexer.rs` | text to tokens, with byte spans |
| `crates/meowscript/src/parser.rs` | tokens to AST (`ast.rs`); Pratt parser for operators |
| `crates/meowscript/src/compile.rs` | AST to instructions (`code.rs`); works out where each variable lives |
| `crates/meowscript/src/interpreter.rs` | runs the instructions; calls and values live on its own stacks, not Rust's |
| `crates/meowscript/src/value.rs` | runtime values and how they print |
| `crates/meowscript/src/text.rs` | whiskers: shared text that finds a character by its position quickly |
| `crates/meowscript/src/module.rs` | files that have been imported |
| `crates/meowscript/src/stdlib/` | the prelude and the `nya:` pawckages, one file each |
| `crates/meowscript/src/host.rs` | the `Host` trait: printing, files, sleeping, randomness |
| `crates/meowscript-cli` | the `meowscript` binary |
| `crates/meowscript-native/src/` | `meowscript build`: the AST with its variables found (`lower.rs`), what each can hold (`infer.rs`, `types.rs`, `ranges.rs`), what can run at once (`together.rs`), then C (`emit.rs`, `builtins.rs`) |
| `crates/meowscript-native/runtime/meow.c` | what every compiled program starts with: memory, values, errors |
| `crates/meowscript-cli/tests/build.rs` | programs that must do the same compiled as interpreted |
| `crates/meowscript-wasm` | the browser entry point (`run`, `version`, `keywords`) |
| `crates/meowscript/tests/hardening.rs` | programs that ask for too much, and random ones: none may crash |
| `examples/` | programs run by the test suite; a `.out` file is a snapshot |
| `examples/ts_scanner/` | a port of TypeScript's scanner, with its own checks |
| `examples/ts_parser/` | a port of TypeScript's parser, which shows how fast a compiled program is |
| `examples/ts_checker/` | TypeScript's checker. `checker.meow` is written by the program in `port/`, so change that instead |
| `site/` | the Next.js playground and docs |

## Making changes

**Keywords and syntax.** Add the token in `token.rs` (both `keyword()` and `KEYWORDS`), lex it, parse it, compile it, and add a test next to the others in each file. Then add it to the reference in `site/content/docs.md` and the highlighter's keyword list in `site/src/lib/meowscript-language.ts`.

**Built-in functions.** Add a row to the right pawckage's table in `crates/meowscript/src/stdlib/`. The `arity` is checked before your function runs, so indexing `args` inside it is safe. The helpers in `stdlib/mod.rs` (`number`, `string`, `array`, `callable`) pull typed arguments with consistent error messages. Functions that take callbacks call `interp.call(f, args, None)`. The docs site generates its library reference from these tables, so the `doc` string is what people read. Compiled programs have their own version of each one, in `crates/meowscript-native/src/builtins.rs`; without it, `meowscript build` turns down programs that use yours.

**Examples.** Drop a `.meow` file in `examples/`. Run `UPDATE_SNAPSHOTS=1 cargo test -p meowscript --test examples` to write its `.out` file, then read the `.out` to check it is what you meant. Programs that sleep or read input get a `// test: skip` comment instead. To show it in the playground, add its name to `ORDER` in `site/scripts/sync-examples.mjs`.

**Nothing a program does may crash the interpreter.** No panic, no running out of stack, no taking all the memory. Recurse over a program's values with a worklist or a depth limit, and check sizes before allocating (`check_text_size` and `check_item_count` in `value.rs`). In the browser there's far less stack than you'd think: Safari gives a worker room for about a hundred nested Rust evaluator calls.

**Error messages.** They start with a cat exclamation chosen by `ErrorKind`, then say what went wrong and, where possible, what to do instead.

**Comments.** Only where the code can't say why. A comment that repeats the function name or the next line gets removed in review.

## Before you push

```bash
cargo fmt --all
cargo clippy --workspace --all-targets -- -D warnings
cargo clippy -p meowscript-wasm --target wasm32-unknown-unknown -- -D warnings
cargo test --workspace
```

If you touched the interpreter or the standard library, also refresh what the site ships:

```bash
cd site
pnpm build:wasm     # needs wasm-pack
pnpm sync           # regenerates src/generated/*
pnpm typecheck && pnpm lint && pnpm build
```

and commit the results in `site/public/wasm` and `site/src/generated`. CI checks that the generated tables match the code.

## Pull requests

Say what changed and why. If it changes the language, show a before and after.

## Releasing

1. Set the new version in `Cargo.toml` (the `[workspace.package]` entry and the `meowscript` dependency) and in `site/package.json`, then run `cargo build` so `Cargo.lock` follows.
2. In `site/`, run `pnpm build:wasm && pnpm sync`, so the playground and docs report the new version.
3. Add a section to `CHANGELOG.md` headed `## X.Y.Z (YYYY-MM-DD)`. The release workflow uses it as the release notes.
4. Merge to master, then tag it: `git tag vX.Y.Z && git push origin vX.Y.Z`.

The Release workflow builds the CLI for Windows x64, macOS (both chips), and Linux (x64 and arm64), and publishes a GitHub release with the archives and a `SHA256SUMS.txt`. It refuses a tag whose version differs from `Cargo.toml`. The download page links to `releases/latest/download/<asset>`, so the asset names must stay the same across releases.
