# Notices

`checker.meow` and the files in `port/patches` are a changed version of parts of another project.

- [TypeScript](https://github.com/microsoft/TypeScript) at commit `715a8bf8d11b6ffac48be74167ea8caefa09e7a7` (7.1.2), copyright (c) Microsoft Corporation, under the [Apache License 2.0](TypeScript-LICENSE.txt). `checker.meow` is its checker and binder, and what they need, translated from Go to MeowScript by the program in `port`. The files in `port/patches` replace or change parts of the Go source before that.

The parser comes from `../ts_parser`, which has [its own notices](../ts_parser/NOTICE.md).
