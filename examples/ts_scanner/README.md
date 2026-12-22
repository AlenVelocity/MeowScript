# A TypeScript scanner in MeowScript

The first stage of the TypeScript compiler, which turns source text into tokens. It's a port of the scanner in [ts-rattle](https://github.com/pingdotgg/ts-rattle), which is a port of the one in TypeScript 7.

```
$ meowscript examples/ts_scanner/scan.meow cat.ts
1:1       ConstKeyword                   const
1:7       Identifier                     greet
1:13      EqualsToken                    =
1:15      TemplateHead                   `hello ${
...
```

| File | What it does |
| --- | --- |
| `scanner.meow` | The scanner: `make_scanner(text, options)` |
| `tokens.meow` | Reads a whole file with it, without a parser |
| `jsnum.meow` | Reads and prints numbers the way JavaScript does |
| `unicode.meow` | Which characters may be in an identifier |
| `scan.meow` | The program above |
| `test/` | 1,400 checks against what TypeScript says |

## What it covers

Everything `scan` does in the original, with the same token kinds, flags, values, and errors. Also the readings a parser asks for: `>>` or `>`, a regular expression or a division, the next part of a template, JSX text, names and attributes, JSDoc comments, `// @ts-ignore` notes, merge conflict markers, and `mark` and `rewind`.

`tokens.meow` has no parser to ask, so it guesses from the token before a `/` whether a regular expression starts there. After a `)` or `}` it takes the `/` for a division. It doesn't read the text between JSX tags either.

## What it leaves out

- Checking what's inside a regular expression. It finds where one ends and checks its flags, but doesn't report `/(/`.
- Flags that an older `target` doesn't have. It reads for the latest one.
- Half of a surrogate pair, such as `"\uD83D"`. Whiskers can't hold one, so it becomes `U+FFFD`.
- Offsets in bytes or UTF-16. Positions count characters.

## License

MIT, like ts-rattle. The code it comes from is under the Apache License 2.0. See [NOTICE.md](NOTICE.md).
