# TypeScript's type checker in MeowScript

The third stage of the TypeScript compiler, which says what's wrong with a program. It's the checker of TypeScript 7, translated from Go by a program in `port`, with the parser of `../ts_parser` in front of it.

```
$ meowscript build examples/ts_checker/main.meow -o checker
$ ./checker --lib=node_modules/typescript/lib -p my-project
$ ./checker --lib=node_modules/typescript/lib -p my-project --watch
```

`--lib` is the directory with TypeScript's `lib.*.d.ts` files. `--checkers=N` says how many copies of the program share the work, instead of up to 8.

| File | What it does |
| --- | --- |
| `main.meow` | The command line |
| `watch.meow` | Checks a project, and with `--watch` again after each change |
| `config.meow` | Reads `tsconfig.json` |
| `checker.meow` | The checker. A program wrote it, so don't edit it |
| `trees.meow` | The parser, with only what the checker needs from it |
| `port/` | The translator, what it changes in the Go source, and `runtime.meow`, the part written by hand |
| `test/` | Compares the answers with TypeScript's |

## How right it is

| What was checked | The same as TypeScript 7.1.2 |
| --- | --- |
| VS Code's `src/vs/editor` and what it imports, 1,408 files | all 4,368 errors |
| VS Code's `src/vs`, 11,819 files | all 108,885 errors, and 16 too many because it can't import JSON |
| 11,852 of TypeScript's own test cases | 11,682 of them, or 98.6% |

An error is the same if it's in the same place and has the same number. In a few of them, long types are cut off at another point. VS Code has that many errors here because its packages weren't installed. The test cases are the ones without JavaScript, JSON, links, `paths` or `typeRoots`. Of the 170 that differ, 2 take longer than 20 seconds.

While it watched VS Code's editor, random changes to files got the same answer as checking everything again, each of 227 times.

## How fast it is

On an Apple M6 with 24 GB, all with the same `tsconfig.json`. Each time is the median of 5 to 15 runs, with the programs taking turns.

| | `vs/base`, 608 files | `vs/editor`, 1,408 files | all of `vs`, 11,819 files |
| --- | --- | --- | --- |
| This checker | 0.22 s | 0.57 s | 10.5 s |
| This checker, built with `--practice` | 0.20 s | 0.52 s | 10.0 s |
| TypeScript 7.1.2, in Go | 0.26 s | 0.66 s | 8.5 s |
| [tsrs](https://github.com/oxc-project/tsrs) 7.1.0, in Rust | 0.09 s | 0.24 s | 3.2 s |
| [tsc-rs](https://github.com/pingdotgg/ts-rust) 0.9.0, in Rust | 0.07 s | 0.18 s | 2.4 s |

So it's about as fast as TypeScript 7, and the ports to Rust are 2 to 4 times faster. Their `--fast` is faster still. The practice run was on `vs/editor`.

On Linux, use `gcc` for that (`CC=gcc meowscript build …`). clang 19 needs more than ten minutes to compile it with `--practice`, where gcc 14 needs about one.

It also takes more memory, since its copies can't share what they find out: 2 GB for `vs/editor`, where TypeScript takes 0.6 and tsrs 0.2, and about 11 GB for all of `vs`, where they take 7.5 and 3.5. With less memory than that, `--checkers=2` is faster than running out.

With `--watch`, this is how long it takes from saving a file of `vs/editor` to the new answer:

| What changed | This checker | TypeScript 7.1.2 | tsrs | tsc-rs |
| --- | --- | --- | --- | --- |
| The inside of a function | 40 ms | 113 ms | 115 ms | 110 ms |
| What a file exports that nobody imports | 40 ms | 113 ms | 90 ms | 110 ms |
| What a file exports that 197 files depend on | 203 ms | 205 ms | 145 ms | 102 ms |
| What a file exports that nearly all depend on | 408 ms | 471 ms | 158 ms | 165 ms |

A good part of a small change is waiting to notice it. This checker looks at the files that changed lately every 3 ms, which the others don't.

It starts from a copy of the program that has read everything and checked nothing, so an old answer is never in the way. If the change can't be seen from outside the file, it checks that file. If it can, it checks all that import it, directly or not.

## What it leaves out

- Writing JavaScript. It only checks.
- An exit code that says whether there were errors. It's 0 either way.
- JavaScript files, and importing JSON.
- Project references, `rootDirs` and `typeRoots`.
- Some of `node16` and `nodenext`: what `imports` in a `package.json` leads to, and which files are CommonJS.
- Where `jsxImportSource` and `importHelpers` look for their packages.
- A few checks of regular expressions and of options that don't go together.
- Names through `paths` in messages. It says `"./cats"` where TypeScript says `"@cats"`.

## Changing it

`checker.meow` comes from the source of TypeScript 7.1.2. To write it again, with Go 1.27:

```
$ git clone https://github.com/microsoft/TypeScript && git -C TypeScript checkout 715a8bf8d11b6ffac48be74167ea8caefa09e7a7
$ cd examples/ts_checker/port
$ go run . ../../../TypeScript/tsc patches runtime.meow ../../ts_parser/kinds.meow ../checker.meow
```

`patches` has whole pawctions that replace the ones in the Go source, and `edits.txt` has smaller changes. To compare with TypeScript, whose own program is `tsc` here:

```
$ python3 test/cases.py prepare TypeScript/tsc/testdata/tests/cases work
$ python3 test/cases.py expect work tsc
$ python3 test/cases.py run work ./checker TypeScript/tsc/internal/bundled/libs
$ python3 test/watch.py ./checker TypeScript/tsc/internal/bundled/libs my-project 200
```

The last one changes the files of `my-project`, so give it a copy.

## License

The checker comes from code under the Apache License 2.0. See [NOTICE.md](NOTICE.md).
