"""Compares the checker with TypeScript on the test cases that TypeScript has.

    cases.py prepare CASES WORK          puts each case in a directory of its own
    cases.py expect WORK TSC             asks TypeScript what's wrong with each
    cases.py run WORK CHECKER LIBS [NAME ...]  asks the checker, and says where they differ

An error is the same when it's in the same place and has the same number. Its words are counted apart.
"""
import collections, concurrent.futures, json, os, re, resource, subprocess, sys

DIRECTIVE = re.compile(r"^\s*//\s*@(\w+)\s*:\s*(.*?)\s*$")
# What changes what the checker says, without what only matters to the files that TypeScript writes.
OPTIONS = {o.lower(): o for o in """target module moduleResolution moduleDetection lib jsx jsxFactory jsxFragmentFactory
jsxImportSource reactNamespace strict strictNullChecks strictFunctionTypes strictBindCallApply strictPropertyInitialization
strictBuiltinIteratorReturn noImplicitAny noImplicitThis useUnknownInCatchVariables alwaysStrict noUnusedLocals noUnusedParameters
exactOptionalPropertyTypes noImplicitReturns noFallthroughCasesInSwitch noUncheckedIndexedAccess noImplicitOverride
noPropertyAccessFromIndexSignature noUncheckedSideEffectImports allowUnreachableCode allowUnusedLabels allowUmdGlobalAccess
experimentalDecorators emitDecoratorMetadata useDefineForClassFields isolatedModules verbatimModuleSyntax esModuleInterop
allowSyntheticDefaultImports skipLibCheck skipDefaultLibCheck noLib preserveConstEnums downlevelIteration types
allowImportingTsExtensions erasableSyntaxOnly importHelpers noCheck stripInternal resolvePackageJsonExports
resolvePackageJsonImports allowArbitraryExtensions rewriteRelativeImportExtensions""".split()}
# TypeScript 7 stops at these without looking at the files.
REMOVED = {("target", "es5"), ("module", "amd"), ("module", "system"), ("module", "umd"), ("moduleresolution", "classic"), ("moduleresolution", "node10"),
           ("moduleresolution", "node"), ("alwaysstrict", "false"), ("esmoduleinterop", "false"), ("allowsyntheticdefaultimports", "false")}
SKIP = {"link", "symlink", "allowjs", "checkjs", "resolvejsonmodule", "typeroots", "baseurl", "paths", "rootdirs", "contentmapper"}


def prepare(cases, work):
    os.makedirs(work, exist_ok=True)
    count = 0
    for group in ("compiler", "conformance"):
        for base, _, names in sorted(os.walk(os.path.join(cases, group))):
            for name in sorted(names):
                if not name.endswith((".ts", ".tsx")):
                    continue
                text = open(os.path.join(base, name), encoding="utf-8", errors="replace", newline="").read()
                options, units, current = {}, [], None
                skip = False
                for line in text.split("\n"):
                    m = DIRECTIVE.match(line.rstrip("\r"))
                    if m:
                        key, value = m[1].lower(), m[2]
                        if key == "filename":
                            current = (value.strip().lstrip("/").replace("\\", "/"), [])
                            units.append(current)
                        else:
                            skip = skip or key in SKIP
                            if key in OPTIONS and key != "downleveliteration" and (key, value.split(",")[0].strip().lower()) not in REMOVED:
                                options[key] = value
                        continue
                    if current is None:
                        current = (name, [])
                        if line.strip():
                            units.append(current)
                    elif not units:
                        units.append(current)
                    current[1].append(line)
                units = [u for u in units if u[0]]
                files = [u[0] for u in units]
                if skip or not units or any(f.endswith((".json", ".js", ".jsx", ".mjs", ".cjs", ".vue")) or ".." in f for f in files):
                    if any(not f.endswith("package.json") and f.endswith((".json", ".js", ".jsx", ".mjs", ".cjs", ".vue")) for f in files) or skip or not units or any(".." in f for f in files):
                        continue
                place = os.path.join(work, re.sub(r"\W+", "_", os.path.relpath(os.path.join(base, name), cases)))
                config = {"noEmit": True, "skipDefaultLibCheck": True}
                for key, value in options.items():
                    first = value.split(",")[0].strip()
                    if key in ("lib", "types"):
                        config[OPTIONS[key]] = [v.strip().lower() if key == "lib" else v.strip() for v in value.split(",") if v.strip()]
                    elif first.lower() in ("true", "false"):
                        config[OPTIONS[key]] = first.lower() == "true"
                    elif first == "*" or not first:
                        continue
                    else:
                        config[OPTIONS[key]] = first
                for file, lines in units:
                    path = os.path.join(place, file)
                    os.makedirs(os.path.dirname(path), exist_ok=True)
                    with open(path, "w", encoding="utf-8", newline="") as f:
                        f.write("\n".join(lines))
                roots = [f for f in files if f.endswith((".ts", ".tsx", ".mts", ".cts")) and "node_modules/" not in f]
                with open(os.path.join(place, "tsconfig.json"), "w") as f:
                    json.dump({"compilerOptions": config, "files": roots}, f)
                count += 1
    print(count, "cases")


ERROR = re.compile(r"^(.*?)\((\d+),(\d+)\): error TS(\d+): (.*)")


def ask(command, place):
    def limit():
        resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
    try:
        r = subprocess.run(command, cwd=place, stdin=subprocess.DEVNULL, capture_output=True, timeout=60, preexec_fn=limit)
    except subprocess.TimeoutExpired:
        return [], "timed out"
    found = []
    for line in r.stdout.decode("utf-8", "replace").split("\n"):
        m = ERROR.match(line)
        if m:
            path = os.path.relpath(os.path.join(place, m[1]), place)
            found.append([path, int(m[2]), int(m[3]), int(m[4]), m[5]])
    error = r.stderr.decode("utf-8", "replace").strip()
    if r.returncode not in (0, 1, 2):
        error = error or f"exit {r.returncode}"
    return sorted(found), error


def places(work, names=()):
    return [os.path.join(work, n) for n in sorted(os.listdir(work)) if os.path.isdir(os.path.join(work, n)) and (not names or n in names)]


def each(work, one, names=(), workers=4):
    with concurrent.futures.ThreadPoolExecutor(workers) as pool:
        yield from pool.map(one, places(work, names))


def expect(work, tsc):
    out = {}
    for place, (found, error) in each(work, lambda p: (p, ask([tsc, "--pretty", "false", "-p", "."], p))):
        out[os.path.basename(place)] = found
    json.dump(out, open(os.path.join(work, "expected.json"), "w"))
    print(len(out), "cases,", sum(map(len, out.values())), "errors")


def run(work, checker, libs, names):
    expected = json.load(open(os.path.join(work, "expected.json")))

    def one(place):
        config = json.load(open(os.path.join(place, "tsconfig.json")))
        command = [checker, "--lib=" + libs]
        for key, value in config["compilerOptions"].items():
            value = ",".join(value) if isinstance(value, list) else str(value).lower() if isinstance(value, bool) else value
            command.append(f"--set={key}={value}")
        return place, ask(command + [os.path.join(place, f) for f in config["files"]], place)

    same = broken = worded = 0
    crashes, missing, extra = collections.Counter(), collections.Counter(), collections.Counter()
    lines = []
    total = clean = clean_same = 0
    for place, (found, error) in each(work, one, names):
        name = os.path.basename(place)
        want = expected[name]
        found_words, want_words = found, want
        found, want = sorted(e[:4] for e in found), sorted(e[:4] for e in want)
        total += 1
        clean += not want
        if error:
            broken += 1
            crashes[re.sub(r"\d+", "N", error.split("\n")[0])[:150]] += 1
            lines.append(f"BROKE {name}: " + " / ".join(l.strip() for l in error.split("\n")[:12])[:900])
        elif found == want:
            same += 1
            if sorted(found_words) == sorted(want_words):
                worded += 1
            else:
                a = next((a, b) for a, b in zip(sorted(found_words), sorted(want_words)) if a != b)
                lines.append(f"WORDS {name}: {a[0][1:3]} says {a[0][4]} / wants {a[1][4]}")
            clean_same += not want
        else:
            a, b = collections.Counter(map(tuple, want)), collections.Counter(map(tuple, found))
            for e in (a - b):
                missing[e[3]] += 1
            for e in (b - a):
                extra[e[3]] += 1
            lines.append(f"DIFFERS {name}: missing {[f'{e[0]}:{e[1]}:{e[2]} {e[3]}' for e in (a - b)][:8]} extra {[f'{e[0]}:{e[1]}:{e[2]} {e[3]}' for e in (b - a)][:8]}")
    open(os.path.join(work, "report.txt"), "w").write("\n".join(lines) + "\n")
    print(f"{same} of {total} the same ({100 * same / max(total, 1):.1f}%), {worded} to the letter, {broken} broke; of {clean} without errors {clean_same}")
    print("broke:", *[f"\n  {n} {what}" for what, n in crashes.most_common(25)])
    print("missing:", missing.most_common(30))
    print("extra:", extra.most_common(30))


if __name__ == "__main__":
    what, *rest = sys.argv[1:]
    {"prepare": prepare, "expect": expect, "run": lambda w, c, l, *n: run(w, c, l, n)}[what](*rest)
