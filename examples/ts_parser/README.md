# TypeScript's parser in MeowScript

The second stage of the TypeScript compiler, which turns the tokens of a file into a tree. It's a port of the parser in TypeScript 7, made to be fast when it is [compiled](https://meow.alen.is/docs#compiling).

```
$ meowscript build examples/ts_parser/bench.meow
$ find ~/vscode/src -name '*.ts' > files.txt
$ ./bench files.txt together
```

| File | What it does |
| --- | --- |
| `parser.meow` | The parser: `parse_source_file(text, is_jsx, is_declaration)` |
| `tree.meow` | The tree, which is one furrball of numbers, and how to read it |
| `scanner.meow` | The scanner of `../ts_scanner`, rewritten for speed |
| `pragmas.meow` | Comments that say something to TypeScript, such as `/// <reference />` |
| `kinds.meow`, `messages.meow` | TypeScript's lists of kinds and errors |
| `bench.meow` | Times it on a list of files |
| `test/` | Compares trees and errors with those of [tsrs](https://github.com/oxc-project/tsrs), a port of TypeScript to Rust |

## How fast it is

The 11,948 TypeScript files of VS Code, 217 MB, on an Apple M6. The files are in memory before the clock starts. Each time is the median of 15 runs on a quiet computer, with the programs taking turns.

| | One thread | 12 threads | Memory |
| --- | --- | --- | --- |
| This parser | 686 ms | 99 ms | 1.1 GB |
| tsrs, in Rust | 656 ms | 91 ms | 1.4 GB |
| TypeScript 7.1.2, in Go | 1,514 ms | 386 ms | 2.6 GB |

The tsrs that you can download is faster than the one in the table, since its compiler was shown a practice run first. Built like that it takes 529 and 78 ms. The same trick brings this parser to 630 and 96 ms, but `meowscript build` can't do it yet.

tsrs and TypeScript also do the first two things in the list below. That is 1 or 2% of their time.

## What it leaves out

- What a `/** */` comment says. It notes that there is one and whether it has `@deprecated` in it. TypeScript leaves most of them for later too, but reads the ones with `@see` or `{@link}` right away.
- The list of what a file imports, which TypeScript makes at the end.
- JavaScript files.
- Half of a surrogate pair, such as `"\uD83D"`. Whiskers can't hold one, so it becomes `U+FFFD`. That's the only difference from tsrs in VS Code's 11,948 files and the 13,235 files that TypeScript is tested with.
- Offsets in bytes or UTF-16. Positions count characters.

## License

The code it comes from is under the Apache License 2.0 and the MIT License. See [NOTICE.md](NOTICE.md).
