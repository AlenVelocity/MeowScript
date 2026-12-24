# Changelog

Each release has a section here. The release workflow uses the matching section as the GitHub release notes.

## 0.2.1 (2026-12-24)

MeowScript programs can be compiled now. `meowscript build` turns one into a program of its own, fast enough that TypeScript's scanner, parser and type checker run in MeowScript. And the cat on the site has a voice.

### Language

- New: types that you can leave out, as in `scratch lives: whole = 9;` and `pawction feed(name: whiskers, grams: number = 40): whiskers?`. They are checked while the program runs.
- `sniff` takes names as labels, as in `sniff token { OPEN, CLOSE { "bracket" } }`.

### Standard library

- New: `map_together` in `nya:clowder` is a `map` that compiled programs run on every core, if that can't change what comes out.
- New: `skip_to` and `skip_past` in `nya:whiskers` find the next character that is one of some letters, or isn't. `make_room` in `nya:furrball` gets a furrball ready for a lot of items.
- New: `litter` in `nya:clowder` runs a pawction in several copies of the program at once, which can change what they like. `dibs` shares out work among them, and `cores` says how many are worth it.
- New: `list_files`, `full_path` and `changed_at` in `nya:scratchpad`.
- New: `is_same` in `nya:clawtility` says whether two values are the same furrball or object, and not just equal.

### Command line

- New: `meowscript build FILE` compiles a program into one that runs on its own, on macOS and Linux with a C compiler. TypeScript's scanner in `examples/ts_scanner` runs about 30 times faster that way, and faster than the original does in Node. Programs that use JSON, HTTP, regular expressions or dates can't be compiled yet.
- New: `meowscript build FILE --practice ARGS` runs the program once and makes it faster at what it did.

### Examples

- `examples/ts_parser` is TypeScript's parser in MeowScript. Compiled, it reads the 11,948 TypeScript files of VS Code in 0.1 seconds, about four times faster than TypeScript 7 and 9% slower than tsrs, a port to Rust. [How that was measured](examples/ts_parser/README.md#how-fast-it-is).
- `examples/ts_checker` is TypeScript's type checker, translated from Go. It finds the same 4,368 errors as TypeScript 7 in the 1,408 files of VS Code's editor in about the same time, and after a small change it has the new answer in 40 ms. [How right and how fast it is](examples/ts_checker/README.md#how-right-it-is).

### Site

- The cat on the roof reacts to your program. It meows, purrs, sleeps through a `nap`, hisses at errors, and has opinions about yarn, treats and dogs.
- The cat has a real voice, from recordings that are credited on the credits page.
- On a phone, "Let go" stops where you can see the cat and the Run button at once.
- It lands at the end of the docs and the credits.
- The first screen loads sooner, with something to look at until then.
- The labels on the download page are easier to read.
- Four of the example programs are new.

## 0.2.0 (2026-12-23)

Error handling, text templates, `self`, default arguments and `+=`, and pawckages for JSON, HTTP, regular expressions and dates. And hardening: a program that asks for too much gets an error where it used to crash the interpreter, and most run two to four times faster. Building whiskers or furrballs piece by piece gains far more.

### Interpreter

- The interpreter now compiles a program to instructions and runs them on a stack of its own. Recursion can go 10,000 calls deep, up from 1,000, and behaves the same everywhere. The playground used to crash after as few as 44 calls in WebKit (Safari) and 265 in Chromium.
- Asking for too much is an error: whiskers over 256 MB, a `range` or `split` into more than 10 million, code nested over 200 levels. These used to take all the memory or abort.
- Furrballs and objects may contain themselves. Comparing and printing them ends, and so does freeing very deep ones.
- `sort` accepts a comparison that contradicts itself and puts `NaN` last, `clamp` turns down bounds that aren't numbers, and `apply` can't recurse without end. Each of these used to crash.
- A pawction that refers to itself is freed when nothing else uses it, and so is what a pawckage made before it failed.
- Files may start with a byte order mark or a `#!` line.

### Language

- New: `curious { ... } caught err { ... }` catches errors, and `yowl value;` raises one of your own. An error from the interpreter arrives as an object with `kind`, `message`, `line` and `file`. A yowled value arrives unchanged.
- New: `` `${cat's name} is ${age + 1}` `` makes whiskers with values in them.
- New: `self` is the object that a pawction is called through, as in `cat's speak()`.
- New: parameters can have defaults, as in `pawction feed(name, grams = 40)`.
- New: `amew x += 1`, and the same with `- * / % & | ^ << >>`, for variables, keys and indexes.
- New: `sniff` compares a value with several, like `switch`.
- `curious`, `caught`, `yowl`, `self` and `sniff` are keywords now, so a variable can't have one of those names. A key can: every keyword works in `{ tail: 1 }` and `cat's tail`.
- A file pawckage runs once, however many files import it. It used to run again for each one.
- An error inside a pawction lists the calls that led there, and an error in a pawckage points into the right file.
- Shifting by less than 0 or more than 63 is an error, and so are bitwise operators and shifts whose numbers don't fit in 64 bits. `1 << 64` used to be `1`.
- A program that is imported by one of its own pawckages is an error. It used to run a second time first.
- A `pawckage` inside a pawction is looked for next to the file that the pawction is written in, whoever calls it.

### Standard library

- New: `nya:jsonya` reads and writes JSON.
- New: `nya:prowl` gets pages over HTTP and HTTPS, on the command line.
- New: `nya:hunt` finds, splits and replaces with regular expressions.
- New: `nya:meowment` reads, builds and formats dates, in UTC or local time.
- New: `args` in `nya:clawtility`, and `code_at` and `from_code` in `nya:whiskers`.

### Command line

- `meowscript FILE a b` passes `a` and `b` to the program.
- `meowscript eval` accepts code that starts with a minus sign.
- The prebuilt binaries are here. 0.1.0 said it had them, but they were never published.

### Examples

- `examples/ts_scanner` is TypeScript's scanner in MeowScript, a port of the one in ts-rattle. It gives the same tokens as TypeScript 7.1.2.

### Playground

- The site is new. It is one long fall, with the playground on a television at the bottom.

## 0.1.0 (2026-10-08)

The first release of the rewritten interpreter. The previous code, kept in git history, was a learning project that had stopped compiling; this is a new implementation with the same keywords.

### Language

- `scratch`, `amew`, `pawction`, `purrhaps`/`meowtually`, `tail`, `furrever`, `hiss`, `continue`, `furreal`, `pawckage`, `purrfect`, `clawful`, and the `'s` possessive, as before.
- New: `mew` (null), `&&` and `||`, `fur item ~ things` loops, `furrever` with a condition, named `pawction` declarations, `amew` into object keys and furrball elements, string escapes, block comments, and `purrhaps` as an expression.
- Furrballs and objects are reference types. Blocks, loops, and calls each open a scope.
- Operators use Python's precedence. Only `mew` and `clawful` are falsy. Dividing by zero is an error.
- Errors report a line and column with a caret, and unknown names get a "did you mean" hint.

### Standard library

- Always available: `meow`, `purr`, `log`, `length`.
- `nya:clawtility`, `nya:furrball`, `nya:whiskers`, `nya:catculator`, `nya:rundamn`, and `nya:scratchpad`, about 70 functions in all, every one with an arity check.
- `pawckage "./file.meow"` imports another file, resolved relative to the importing file.

### Command line

- `meowscript FILE`, `meowscript eval CODE`, `meowscript packages`, and a REPL that keeps reading while a block is open.
- Prebuilt binaries for Windows x64, macOS (Apple silicon and Intel), and Linux (x64 and arm64). They are not code-signed, so Windows and macOS show a warning on first run.

### Playground

- The interpreter runs in the browser as WebAssembly inside a Web Worker, with a Stop button, streamed output, and a docs page whose library reference comes from the interpreter itself.

### Known limits

- `kibble` (input) and file pawckages don't work in the browser.
- Reference cycles between closures and their scopes are never freed; long REPL sessions grow.
