# MeowScript reference

MeowScript is a small, dynamically typed scripting language. Its keywords are cat puns, its values are the usual ones under different names, and its interpreter is written in Rust. This page is the whole language.

If you just want to poke at it, the [playground](/#playground) runs everything on this page. Every listing has a *Try it* button.

## A first program

```meow
scratch cat = { name: "Whiskers", lives: 9 };

pawction describe(c) {
    tail c's name + " has " + c's lives + " lives";
}

meow(describe(cat));
```

Statements end with a semicolon. You may leave it off before a closing `}` and at the very end of a file, and after anything that already ends in a `}` such as a `purrhaps` or a `pawction` declaration.

Comments are `// to the end of the line` or `/* anywhere in between */`.

## Printing

`meow` prints its arguments separated by spaces, announced with `Meow!`. `purr` prints them without the announcement. `log` is the same as `purr`, for people who miss JavaScript.

```meow
meow("hello", 42, purrfect);   // Meow! hello 42 purrfect
purr("hello", 42, purrfect);   //       hello 42 purrfect
```

## Values

| Type | Called | Looks like |
| --- | --- | --- |
| number | `number` | `42`, `3.5`, `1_000`, `2e3` |
| string | `whiskers` | `"meow"` |
| boolean | `boolean` | `purrfect`, `clawful` |
| null | `mew` | `mew` |
| array | `furrball` | `[1, 2, 3]` |
| object | `object` | `{ name: "Tom", age: 3 }` |
| function | `pawction` | `pawction(a, b) { tail a + b; }` |

`furreal` tells you which one you have: `furreal []` is `"furrball"`.

### Numbers

All numbers are 64-bit floats. Whole numbers print without a decimal point. Dividing by zero is an error rather than infinity.

### Whiskers

Strings use double quotes and understand `\n`, `\t`, `\"`, `\\`, and `\u{1F431}`. They may span lines. A string can hold up to 256 MB.

`+` joins whiskers with anything, converting the other side the way `meow` would print it. `*` repeats.

```meow
purr("cats: " + 3);        // cats: 3
purr("=^.^= " * 3);        // =^.^= =^.^= =^.^=
purr("meow"[0]);           // m
purr("meow"[-1]);          // w
```

Backticks make whiskers with values in them. Anything can go inside `${ }`, and is written the way `meow` would print it. For the characters themselves, write `` \` `` and `\$`.

```meow
scratch cat = { name: "Tom", lives: 9 };
purr(`${cat's name} has ${cat's lives - 1} lives left`);    // Tom has 8 lives left
```

### Furrballs

Furrballs are arrays. Indexes start at 0 and negative indexes count from the end. Reading past either end is an error, not `mew`.

```meow
scratch toys = ["yarn", "box"];
purr(toys[0], toys[-1]);     // yarn box
amew toys[1] = "sunbeam";
purr(toys);                  // ["yarn", "sunbeam"]
```

Furrballs and objects are shared, not copied. Two variables pointing at the same furrball see the same changes, like in JavaScript or Python. `==` compares contents, though, so `[1, 2] == [1, 2]` is `purrfect`.

### Objects

Objects are ordered maps from whiskers to values. Keys can be written bare or quoted; `{ name }` is short for `{ name: name }`; `[expr]` computes a key.

Read a key with `obj's key` or `obj["key"]`. A key that isn't there gives `mew`. Write one with `amew`.

```meow
scratch cat = { name: "Tom", "fur color": "grey" };
purr(cat's name, cat["fur color"]);
amew cat's age = 4;
purr("age" ~ cat);          // purrfect
```

A keyword can be a key too, as in `{ tail: "fluffy" }` and `cat's tail`.

## Variables

`scratch` declares a variable in the current scope. `amew` changes one that already exists, searching outward through enclosing scopes. Using `amew` on a name that was never scratched is an error, and so is reading one, with a *did you mean* hint when there's a close match.

```meow
scratch lives = 9;
purrhaps purrfect {
    amew lives = lives - 1;    // changes the outer `lives`
    scratch lives = 100;       // a new, inner `lives`
}
purr(lives);                   // 8
```

Blocks, loops, and pawction calls each open a new scope.

To change a variable by some amount, put the operator in front of the `=`. This works with `+ - * / % & | ^ << >>`, and with keys and indexes as well.

```meow
scratch cat = { naps: 2, toys: ["yarn"] };
amew cat's naps += 1;
amew cat's toys[0] += " ball";
purr(cat);                     // {naps: 3, toys: ["yarn ball"]}
```

## Operators

From loosest to tightest binding. Operators on the same row are applied left to right.

| Operators | Meaning |
| --- | --- |
| `\|\|` | or (short-circuits, returns the deciding value) |
| `&&` | and (short-circuits, returns the deciding value) |
| `==` `!=` | equal, not equal (by contents) |
| `<` `>` `<=` `>=` `~` | compare; `~` is "is in" |
| `\|` | bitwise or |
| `^` | bitwise xor |
| `&` | bitwise and |
| `<<` `>>` | shift |
| `+` `-` | add, subtract (and join whiskers or furrballs) |
| `*` `/` `%` | multiply, divide, remainder (and repeat whiskers) |
| `-x` `!x` `furreal x` | negate, not, type of |
| `f(x)` `a[i]` `a's b` | call, index, property |

This is the ordering Python and Rust use, so `6 & 3 == 2` means `(6 & 3) == 2`.

The bitwise operators and shifts drop any fraction and work on 64-bit integers. A number too big for that is an error, and so is a shift by less than 0 or more than 63.

`~` works on all three containers: `2 ~ [1, 2]`, `"age" ~ cat`, and `"ow" ~ "meow"`.

Only `mew` and `clawful` are falsy. `0`, `""`, and `[]` are all truthy, so `purrhaps count { ... }` doesn't skip zero.

## Conditions

`purrhaps` is if, `meowtually` is else. Parentheses around the condition are optional. Chains work as you'd expect.

```meow
purrhaps hour < 6 {
    meow("too early");
} meowtually purrhaps hour < 12 {
    meow("breakfast time");
} meowtually {
    meow("second breakfast time");
}
```

`purrhaps` is an expression. A block's value is the value of its last statement, so you can use it on the right of a `scratch` or as the last line of a pawction.

```meow
scratch mood = purrhaps fed { "purring" } meowtually { "plotting" };
```

### Sniffing

`sniff` compares one value with several and runs the block that matches. List more than one value to share a block, and end with `meowtually` for everything else. Values compare the way `==` does. There is no falling through, so nothing needs a `hiss`: inside a loop, `hiss` leaves the loop.

```meow
pawction sound(animal) {
    tail sniff animal {
        "cat", "kitten" { "meow" }
        "cow" { "moo" }
        meowtually { "..." }
    };
}

purr(sound("kitten"), sound("fox"));    // meow ...
```

Like `purrhaps`, it's an expression. If nothing matches and there's no `meowtually`, it gives `mew`.

## Loops

`furrever` loops forever, or while a condition holds if you give one. `hiss` breaks out; `continue` skips to the next round.

```meow
scratch n = 0;
furrever {
    amew n = n + 1;
    purrhaps n % 2 == 0 { continue; }
    purrhaps n > 7 { hiss; }
    purr(n);
}

furrever n > 0 {
    amew n = n - 3;
}
```

`fur` walks over something: the items of a furrball, the characters of whiskers, the keys of an object, or the numbers from 0 up to (not including) a number.

```meow
fur toy ~ ["yarn", "box"] { purr(toy); }
fur letter ~ "cat"        { purr(letter); }
fur key ~ { a: 1, b: 2 }  { purr(key); }
fur i ~ 3                 { purr(i); }       // 0 1 2
```

## Pawctions

Declare a named pawction, or make an anonymous one and keep it in a variable. Either way they are values: pass them around, return them, put them in furrballs.

```meow
pawction add(a, b) {
    tail a + b;
}

scratch double = pawction(x) { x * 2 };

purr(add(2, 3), double(4));
```

`tail` returns. If a pawction runs off the end, it returns the value of its last statement, which is why `double` above works without one. A pawction with no useful last statement returns `mew`.

Pawctions close over the scope they were made in:

```meow
pawction counter() {
    scratch n = 0;
    tail pawction() {
        amew n = n + 1;
        tail n;
    };
}

scratch next = counter();
next(); next();
purr(next());    // 3
```

A parameter can have a default, which is used when a call leaves that argument out. It is worked out again for each call, and may use the parameters before it. Parameters with a default come after the ones without.

```meow
pawction feed(name, grams = 40, who = `for ${name}`) {
    purr(grams, "grams", who);
}

feed("Tom");          // 40 grams for Tom
feed("Luna", 25);     // 25 grams for Luna
```

Calling with the wrong number of arguments is an error. So is nesting calls more than ten thousand deep, which usually means a recursion with no way out.

### Pawctions in objects

A pawction that is called through an object finds that object in `self`.

```meow
scratch cat = {
    name: "Tom",
    lives: 9,
    fall: pawction() {
        amew self's lives -= 1;
        tail `${self's name} has ${self's lives} lives left`;
    },
};

purr(cat's fall());    // Tom has 8 lives left
```

`self` depends on the call, not on where the pawction was written. After `scratch luna = { name: "Luna", lives: 3, fall: cat's fall };`, calling `luna's fall()` is about Luna. A pawction written inside another one shares its `self`, so you can use it in what you pass to `map` or `each`. Anywhere else, `self` is an error.

## Pawckages

`pawckage` pulls in a library. The built-in ones start with `nya:` and are listed under [Standard library](#standard-library).

```meow
pawckage "nya:furrball";
pawckage "nya:catculator";

purr(map(range(5), pawction(n) { round(sqrt(n)) }));
```

Any `.meow` file is also a pawckage. Everything `scratch`ed or declared at its top level becomes available to whoever imports it. Paths are relative to the importing file, and the `.meow` can be left off. A file runs once, however many others import it, so they share its furrballs, objects and pawctions. A name that holds a number, whiskers or a boolean is copied when you import it: if the file changes it later, you keep the value you got. Two files can't import each other.

```meow
pawckage "./lib/kitty_math";
purr(lives_left(2));
```

File pawckages need a filesystem, so they work from the command line but not in the browser playground.

## JSON, HTTP, patterns and dates

### JSON with nya:jsonya

`from_json(text)` reads one JSON value. Objects keep their key order. A repeated key keeps its last value. Numbers have the same precision as other MeowScript numbers, so keep long IDs in quotes.

```meow
pawckage "nya:jsonya";

scratch bowl = from_json("{\"flavour\":\"tuna\",\"full\":false}");
amew bowl's full = purrfect;
purr(to_json(bowl, 2));
```

`to_json(value)` writes compact JSON. Give it 1 to 10 spaces for indentation, or 0 for compact output. Leave out pawctions, infinities, NaN and containers that hold themselves. Nesting stops at 48 levels. The reader accepts up to 500,000 values.

### HTTP with nya:prowl

On the command line, `fetch(url)` waits for a GET request over HTTP or HTTPS. For example, `scratch reply = fetch("https://example.com");` gives an object with `status`, `ok` (200 through 299), `headers` and a UTF-8 `body`. Read a header with `reply's headers["content-type"]`. Names are lowercase and the last value wins.

Pass an object as the second argument to set `method`, `headers` (whiskers for each value), `body` or `timeout` (whole milliseconds from 1 to 86,400,000). A body changes the default method to POST. Whiskers go as written. An object or furrball goes as JSON with `Content-Type: application/json` unless you set that header yourself.

A 404 is a reply. A failed connection, a timeout (30 seconds by default), more than five redirects or a response over 16 MB raises an IO error. The playground has no network access.

### Regular expressions with nya:hunt

Give the text first and the pattern second. `regex_test` answers yes or no. `regex_find` gives the first match or `mew`, and `regex_all` gives a furrball of non-overlapping matches.

```meow
pawckage "nya:hunt";

scratch hit = regex_find("🐾 cat 12", "cat (?<id>\\d+)");
purr(hit's text, hit's index);    // cat 12 2
purr(hit's named's id);            // 12
purr(regex_split("a, b;c", "[,;] *"));
purr(regex_replace("a1b2", "\\d", "#"));  // a#b#
```

The index counts characters from zero. `groups[0]` holds the whole match, `groups[1]` the first capture, and so on. An optional group that didn't match gives `mew`. Replacement text is literal, including dollar signs.

Patterns use [regex-lite syntax](https://docs.rs/regex-lite/latest/regex_lite/#syntax). Double each backslash in a whiskers literal. A dot matches one character except a newline. Shorthands like `\w` and `\d` and case folding with `(?i)` cover ASCII. There are no backreferences or lookarounds. Patterns allow 4 KB of text, 32 captures and 128 KB of compiled instructions. For long inputs with many matches, search smaller pieces to stay within the repeated search budget.

### Dates with nya:meowment

Dates are milliseconds since midnight on 1 January 1970 UTC, just like `now()` in `nya:clawtility`. Years run from 0000 to 9999. Months start at 1.

```meow
pawckage "nya:meowment";

scratch t = parse_date("2024-02-29T23:30:00-02:00");
purr(format_date(t));                  // 2024-03-01T01:30:00.000Z
scratch parts = date_parts(t);
amew parts's hour = 9;
purr(format_date(make_date(parts), "%Y-%m-%d %H:%M"));  // 2024-03-01 09:30
```

`parse_date` reads an ISO calendar date or timestamp with seconds. A missing time zone means UTC. `make_date` needs `year`, `month` and `day`. The other fields from `date_parts` are `hour`, `minute`, `second` and `millisecond`, each zero by default.

`format_date` writes ISO text by default. In a custom format, use `%Y`, `%m`, `%d` for the date, `%H`, `%M`, `%S` for the time, `%3f` for milliseconds and `%%` for a percent sign.

Pass `purrfect` last to `date_parts`, `make_date` or `format_date` to use the computer's local time zone. If a clock change repeats an hour, `make_date` picks the earlier one. If it skips an hour, that time is an error.

## Errors

Every error says what went wrong and points at where:

```
Furbidden! type error: `-` doesn't work between whiskers and a number
  --> toys.meow:4:12
   |
 4 | scratch n = "nine" - 1;
   |             ^^^^^^^^^^
```

An error inside a pawction also says how the program got there, one line for each call, and an error in a pawckage points into that file:

```
Hiss! runtime error: can't divide by zero
  --> lib/bowls.meow:2:10
   |
 2 |     tail food / cats;
   |          ^^^^^^^^^^^
   = in `share`, called at dinner.meow:3:6
```

The exclamation tells you the kind: *Meowch!* for syntax, *Meow-sterious!* for an unknown name, *Furbidden!* for a type mismatch, *Paws off!* for the wrong number of arguments, *Lost kitten!* for a pawckage that can't be found, *Scratched!* for file trouble, *Hiss!* for everything else at run time, and *Yowl!* for a `yowl` that nothing caught.

## Catching errors

`curious` runs a block. If something in it goes wrong, the rest of the block is skipped and the `caught` block runs instead, with the error in the name you give after `caught`.

```meow
curious {
    scratch n = "nine" - 1;
    meow("never printed");
} caught err {
    meow(err's kind, "error on line", err's line + ":", err's message);
}
```

An error from the interpreter arrives as an object with four keys:

| Key | What it holds |
| --- | --- |
| `kind` | `"name"`, `"type"`, `"arity"`, `"import"`, `"io"` or `"runtime"` |
| `message` | what went wrong, in the words the error would print |
| `line` | the line where it happened |
| `file` | the file that line is in, or `mew` in the playground and at the prompt |

The whole file is read before any of it runs, so a syntax error in it stops the program before `curious` gets a chance.

`yowl` raises trouble of your own. It takes any value, and `caught` receives that value unchanged.

```meow
pawction feed(grams) {
    purrhaps grams > 80 {
        yowl { reason: "too much kibble", grams };
    }
    meow("Serving", grams, "grams");
}

curious {
    feed(40);
    feed(200);
} caught problem {
    meow("Refused", problem's grams, "grams:", problem's reason);
}
```

Leave out the name when you don't need it. `curious` is also an expression, so it can supply a value for when something fails:

```meow
pawction share(food, cats) { food / cats }

scratch each_gets = curious { share(100, 0) } caught { 0 };
purr(each_gets);    // 0
```

A `yowl` that nothing catches stops the program with *Yowl!* and the value, like any other error. `tail`, `hiss`, and `continue` pass through a `curious` block untouched. An error inside `caught` goes to the next `curious` out, if there is one. To pass on an error that you don't want to handle, `yowl` it again.

## The command line

Prebuilt binaries are on the [download page](/download). With a Rust toolchain you can also build it yourself:

```
cargo install --git https://github.com/AlenVelocity/MeowScript meowscript-cli

meowscript                   # start the REPL
meowscript hello.meow        # run a file
meowscript hello.meow a b    # run it with arguments, which args() returns
meowscript eval "1 + 2"      # evaluate a snippet
meowscript packages          # list the nya: pawckages
```

The REPL keeps reading lines while a block is open, prints the value of each expression, and leaves when you type `scram`.

`args` is in `nya:clawtility`. A file may start with a `#!/usr/bin/env meowscript` line, so you can make it executable and run it by name.

## Limits

A program that asks for too much gets an error instead of taking the computer down with it.

| What | At most |
| --- | --- |
| Calls inside calls | 10,000 |
| Brackets, blocks and other parts inside each other | about 200, or 60 in the playground |
| Pawckages importing pawckages | 32 |
| Whiskers | 256 MB |
| Numbers from one `range` | 10 million |
| Built-ins calling pawctions that call built-ins, such as `map` in `map` | the stack there is; 40 in the playground |
