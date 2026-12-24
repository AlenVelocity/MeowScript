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

`sniff` compares one value with several and runs the block that matches. List more than one value to share a block, and end with `meowtually` for everything else. A name works too, and stands for the value that it holds. Values compare the way `==` does. There is no falling through, so nothing needs a `hiss`: inside a loop, `hiss` leaves the loop.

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

## Types

A variable, a parameter and what a pawction gives can each have a type, after a `:`. You never have to write one.

```meow
scratch lives: whole = 9;

pawction feed(name: whiskers, grams: number = 40): whiskers {
    `${grams} grams for ${name}`
}

purr(feed("Tom"));
curious { feed(3); } caught err { purr(err's message); }
curious { amew lives = "none"; } caught err { purr(err's message); }
```

The types are the ones that `furreal` gives, and two for whole numbers:

| Type | Takes |
| --- | --- |
| `number` `whiskers` `boolean` `mew` `furrball` `object` `pawction` | what `furreal` calls by that name |
| `whole` | whole numbers from -2⁴⁸ + 1 to 2⁴⁸ - 1 |
| `whole32` | whole numbers from -2³¹ + 1 to 2³¹ - 1 |

With a `?` after it, a type takes `mew` as well, as in `scratch owner: whiskers? = mew;`.

A type is checked while the program runs, each time a value gets there. A value of another type is an error of the kind `"type"`, which `curious` can catch, and the variable keeps what it had. Only the value itself is looked at, so a `furrball` can hold anything.

A name keeps its type for as long as its scope lasts. `scratch`ing it again there with another type is a syntax error, except on a later line of the REPL.

[Compiled programs](#compiling) can be faster with types. The compiler works out most of them by itself, so they help where it can't: with numbers from a furrball that also has whiskers in it, for example.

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

`from_json(text)` reads one JSON value. Objects keep their key order, and a repeated key keeps its last value. Numbers have the same precision as any number in MeowScript, so keep long IDs in quotes. Between backticks, JSON needs no `\"`.

```meow
pawckage "nya:jsonya";

scratch bowl = from_json(`{ "flavour": "tuna", "full": false }`);
amew bowl's full = purrfect;
purr(to_json(bowl));       // {"flavour":"tuna","full":true}
purr(to_json(bowl, 2));    // the same over several lines, indented by 2
```

JSON has no pawctions, no infinity, and no way for a furrball to hold itself, so writing one of those is an error.

### HTTP with nya:prowl

`fetch(url)` gets a page over HTTP or HTTPS and waits for it. It works on the command line. The playground has no network access.

```meow
pawckage "nya:prowl";
pawckage "nya:jsonya";

curious {
    scratch reply = fetch("https://api.github.com/repos/rust-lang/rust");
    scratch repo = from_json(reply's body);
    purr(`${repo's full_name} has ${repo's stargazers_count} stars`);
} caught err {
    purr("No luck:", err's message);
}
```

What comes back has a `status`, `ok` (whether the status is 200 to 299), `headers` and a `body` of UTF-8 text. Header names are in lowercase, as in `reply's headers["content-type"]`. If a header came more than once, its values are joined with commas.

A second argument says more about the request:

| Key | What it does |
| --- | --- |
| `method` | `"GET"` unless you say otherwise, or `"POST"` if there is a body |
| `headers` | an object of whiskers |
| `body` | whiskers, sent as they are, or an object or furrball, sent as JSON |
| `timeout` | how many milliseconds to wait, 30,000 by default |

A 404 is an answer like any other, so check `ok`. These are errors of the kind `"io"`: no connection, too slow, more than five redirects, or a body that isn't UTF-8.

Redirects work as in a browser. After a 307 or 308, the next request is the same as yours. After a 303 it is a `GET` without the body, unless yours was a `HEAD`. A `POST` also becomes a `GET` after a 301 or 302. Another site doesn't get your `authorization` and `cookie` headers.

### Regular expressions with nya:hunt

Give the text first and the pattern second. `regex_test` says whether it matches, `regex_find` gives the first match or `mew`, and `regex_all` gives a furrball of all of them.

```meow
pawckage "nya:hunt";

scratch hit = regex_find("🐾 cat 12", "cat (?<id>\\d+)");
purr(hit's text, hit's index);                // cat 12 2
purr(hit's named's id, hit's groups[1]);      // 12 12
purr(regex_split("a, b;c", "[,;] *"));        // ["a", "b", "c"]
```

`index` counts characters. `groups[0]` is the whole match, `groups[1]` the first group, and so on. A group that took no part is `mew`.

`regex_replace` puts whiskers in place of every match, exactly as they are. Give it a pawction instead to build them from the match:

```meow
pawckage "nya:hunt";

purr(regex_replace("a1b2", "\\d", "#"));     // a#b#
purr(regex_replace("Tom Cat", "(\\w+) (\\w+)", pawction(m) {
    `${m's groups[2]}, ${m's groups[1]}`
}));                                         // Cat, Tom
```

Write each backslash twice in whiskers. Patterns use the [regex-lite syntax](https://docs.rs/regex-lite/latest/regex_lite/#syntax): `\w`, `\d` and `(?i)` only know ASCII letters and digits, and there are no backreferences or lookarounds.

### Dates with nya:meowment

A date is a number: the milliseconds since the start of 1970 in UTC, as `now()` in `nya:clawtility` gives them.

```meow
pawckage "nya:meowment";

scratch t = parse_date("2024-02-29T23:30:00-02:00");
purr(format_date(t));                       // 2024-03-01T01:30:00.000Z
purr(format_date(t, "%A %d %B, %H:%M"));    // Friday 01 March, 01:30

scratch parts = date_parts(t);
amew parts's hour = 9;
purr(format_date(make_date(parts), "%Y-%m-%d %H:%M"));    // 2024-03-01 09:30
```

`parse_date` reads ISO dates, with or without a time. Without a time zone, they are in UTC. `date_parts` gives `year`, `month`, `day`, `hour`, `minute`, `second`, `millisecond` and `weekday`. Months start at 1, and so does the week, with Monday. `make_date` goes the other way. It needs the year, month and day, and takes the rest as zero. Years go from 0 to 9999.

`format_date` writes ISO text, or follows a format: `%Y`, `%m`, `%d`, `%H`, `%M` and `%S` for the numbers, `%A` and `%B` for the names of the day and month, and [more](https://docs.rs/chrono/latest/chrono/format/strftime/).

Pass `purrfect` as the last argument of `date_parts`, `make_date` or `format_date` to use the time zone of the computer. When the clocks go back, an hour happens twice, and `make_date` picks the first. When they go forward, the hour that is skipped is an error.

## Many at once

`map_together` in `nya:clowder` gives the same as `map`. In a [compiled program](#compiling) it works on several items at once, one for each core of the computer.

```meow
pawckage "nya:clowder";
pawckage "nya:furrball";

pawction count_primes(from) {
    scratch found = 0;
    fur i ~ 1000 {
        scratch n = from + i;
        scratch prime = n > 1;
        scratch d = 2;
        furrever prime && d * d <= n {
            amew prime = n % d != 0;
            amew d += 1;
        }
        purrhaps prime { amew found += 1; }
    }
    found
}

scratch starts = map(range(20), pawction(i) { i * 1000 });
purr(map_together(starts, count_primes));
```

You can't tell from the results that this happened. They come in the order of the items, and if several items fail, you get the error of the first. The compiler only does it when the pawction can't print, read, draw random numbers, or change something that was there before the call. If it isn't sure, it works on one item after the other and `meowscript build` says what stood in the way.

The interpreter always works on one item after the other.

When the work has to change things, `litter` does it in copies of the whole program. `litter(n, pawction)` calls the pawction with 0, 1, 2 and so on up to `n - 1`, and gives a furrball of what came out. Each call has a copy to itself, so what it changes is gone afterwards, and the others never see it. In a compiled program they all run at once.

```meow
pawckage "nya:clowder";
pawckage "nya:furrball";

scratch bowls = [30, 5, 80, 45, 10, 60, 25];
scratch eaten = 0;

pawction eat(cat) {
    scratch next = dibs();
    furrever next < length(bowls) {
        amew eaten += bowls[next];
        amew next = dibs();
    }
    eaten
}

purr(reduce(litter(3, eat), pawction(a, b) { a + b }));    // 255, whoever got what
purr(eaten);                                              // 0, for only the copies ate
```

`dibs` gives the next number that no other copy has had, which is how they share out work when nobody knows how long each piece takes. `cores` says how many things the computer can do at once. A kitten can bring back anything but a pawction. It can't use `kibble`, and what it prints comes out when it's done, in the order of the numbers.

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

If yours has a `message` too, one `caught` can treat both alike. Leave out the name when you don't need it. `curious` is also an expression, so it can supply a value for when something fails:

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
meowscript build hello.meow  # compile it into a program of its own
meowscript eval "1 + 2"      # evaluate a snippet
meowscript packages          # list the nya: pawckages
```

The REPL keeps reading lines while a block is open, prints the value of each expression, and leaves when you type `scram`.

`args` is in `nya:clawtility`. A file may start with a `#!/usr/bin/env meowscript` line, so you can make it executable and run it by name.

### Compiling

`meowscript build hello.meow` writes a program called `hello` that runs without MeowScript, often many times faster. `-o` picks another name. It needs a C compiler, `clang` or `gcc`, and works on macOS and Linux. On a Mac, `xcode-select --install` gets you one.

A program can get faster still if the compiler sees it at work first. Put `--practice` and the arguments for one run at the end:

```
meowscript build hello.meow --practice a b
```

That builds the program, runs it once with `a b`, and builds it again with what it was busy with in mind. It really runs, so whatever it writes gets written. The type checker in `examples/ts_checker` gains about 10% from this.

A compiled program does what the interpreter does with the same file. What the compiler can't do that for, it turns down with an error:

- JSON, HTTP, regular expressions and dates (`nya:jsonya`, `nya:prowl`, `nya:hunt` and `nya:meowment`).
- Importing a file anywhere but at the top level, or below a pawction that uses something from it.
- A name that could mean two different variables, depending on when a pawction is called.

A few things differ:

- Calls can go deeper than 10,000, as far as 512 MB of stack lasts.
- An error shows where it happened, but not the calls that led there or a "did you mean".
- `==` can call two pawctions equal if the same line made both and they use the same variables around them.

## Limits

A program that asks for too much gets an error instead of taking the computer down with it.

| What | At most |
| --- | --- |
| Calls inside calls | 10,000 |
| Brackets, blocks and other parts inside each other | about 200, or 60 in the playground |
| JSON inside JSON | the same |
| Values that `from_json` reads from one text | 10 million |
| Matches from one `regex_all` | 1 million, or fewer if the pattern has more than nine groups |
| Pawckages importing pawckages | 32 |
| Whiskers, and so a page from `fetch` | 256 MB |
| Numbers from one `range`, or pieces from one `split`, `chars` or `regex_split` | 10 million |
| Built-ins calling pawctions that call built-ins, such as `map` in `map` | the stack there is; 40 in the playground |
