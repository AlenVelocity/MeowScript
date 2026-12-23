"""Changes files of a project while the checker watches it, and compares what it says with a check of everything.

    watch.py CHECKER LIBS PROJECT CHANGES [SEED]

PROJECT has a tsconfig.json and gets changed, so give it a copy. Every change is a small one in a file that
the project has: a line less, a name that's different, a type that's another one, the whole file gone, or back to what it was.
"""
import os, queue, random, re, statistics, subprocess, sys, threading, time

checker, libs, project, changes = sys.argv[1], sys.argv[2], os.path.realpath(sys.argv[3]), int(sys.argv[4])
rng = random.Random(int(sys.argv[5]) if len(sys.argv) > 5 else 1)
base = [checker, "--lib=" + libs, "-p", project]


def answer(last=None):
    """What the checker says next. If it has nothing to say for a while, what it said last still holds."""
    lines = []
    while True:
        try:
            line = printed.get(timeout=3 if last is not None else None)
        except queue.Empty:
            return last, "no answer"
        if line is None:
            sys.exit("the checker stopped:\n" + "\n".join(lines[-20:]) + process.stderr.read())
        if line.startswith("Purr. "):
            return lines, line.strip()
        lines.append(line.rstrip("\n"))


def listen():
    for line in process.stdout:
        printed.put(line)
    printed.put(None)


def everything():
    done = subprocess.run(base, capture_output=True, text=True, cwd=project)
    return done.stdout.splitlines()


def read(path):
    try:
        return open(os.path.join(project, path), encoding="utf-8").read()
    except FileNotFoundError:
        return None


def write(path, text):
    if text is None:
        os.remove(os.path.join(project, path))
    else:
        open(os.path.join(project, path), "w", encoding="utf-8").write(text)


def mutate(text):
    lines = text.split("\n")
    way = rng.choice(["drop", "type", "name", "body", "export", "comment", "add"])
    if way == "add":
        return text + "\nexport const added%d: number = 'x';\n" % rng.randrange(1000)
    if way == "comment":
        lines.insert(rng.randrange(len(lines)), "// hello")
        return "\n".join(lines)
    wanted = {"drop": r"^\s+\w.*;$", "type": r": (string|number|boolean)\b", "name": r"^\t(\w+)\(", "body": r"^\t\treturn ", "export": r"^export (class|interface|function|const) "}[way]
    places = [i for i, line in enumerate(lines) if re.search(wanted, line)]
    if not places:
        return text + "\n"
    i = rng.choice(places)
    if way == "drop":
        del lines[i]
    elif way == "type":
        lines[i] = re.sub(r": (string|number|boolean)\b", lambda m: ": " + rng.choice(["string", "number", "boolean"]), lines[i], count=1)
    elif way == "name":
        lines[i] = re.sub(r"^\t(\w+)\(", r"\t\1X(", lines[i])
    elif way == "body":
        lines[i] = "\t\treturn undefined!;"
    else:
        lines[i] = lines[i][len("export "):]
    return "\n".join(lines)


process = subprocess.Popen(base + ["--watch"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, cwd=project)
printed = queue.Queue()
threading.Thread(target=listen, daemon=True).start()
got, said = answer()
print("first:", said)
listed = subprocess.run(["find", "."] + ["-name", "*.ts"], capture_output=True, text=True, cwd=project).stdout.split()
known = sorted(p[2:] for p in listed if re.search(os.environ.get("FILES", "."), p))
time.sleep(1.5)
undo, times, wrong = [], [], 0
for n in range(changes):
    if undo and rng.random() < 0.4:
        path, text = undo.pop(rng.randrange(len(undo)))
        what = "undo"
    else:
        path = rng.choice(known)
        old = read(path)
        if old is None:
            continue
        text, what = (None, "remove") if rng.random() < 0.08 else (mutate(old), "change")
        if path not in [p for p, _ in undo]:
            undo.append((path, old))
    if read(path) == text:
        continue
    began = time.time()
    write(path, text)
    got, said = answer(got)
    took = (time.time() - began) * 1000
    # A file can be seen when only half of it is there, and then there's another answer.
    time.sleep(0.15)
    while not printed.empty():
        got, said = answer()
    if said == "no answer" and sorted(got) == sorted(everything()):
        continue
    times.append(took)
    wanted = everything()
    same = sorted(got) == sorted(wanted)
    wrong += not same
    print("%-7s %-70s %s, %.0f ms with the wait%s" % (what, path, said, times[-1], "" if same else "  DIFFERENT"), flush=True)
    if not same:
        for sign, some, other in (("-", got, wanted), ("+", wanted, got)):
            for line in [x for x in some if x not in set(other)][:4]:
                print("   ", sign, line[:220])
process.kill()
for path, text in undo:
    write(path, text)
print("%d changes, %d answered wrong, median %.0f ms, slowest %.0f ms" % (len(times), wrong, statistics.median(times), max(times)))
