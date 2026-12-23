//! The built-in pawctions: what each gives, and the C that does it.

use crate::emit::{Emit, Spot, Val, put};
use crate::hir::*;
use crate::infer::{Infer, Want};
use crate::ranges::{EXACT, Fact};
use crate::types::*;
use meowscript::ast::BinaryOp;
use meowscript::stdlib;
use meowscript::value::Arity;

/// The most items or keys that anything has, and the most characters.
const MOST: f64 = 2_147_483_647.0;
const MOST_CHARS: f64 = 268_435_456.0;

pub fn arity(name: &str) -> Arity {
    let builtins = stdlib::PACKAGES.iter().flat_map(|p| p.builtins);
    let mut builtins = builtins.chain(stdlib::PRELUDE);
    let known = builtins.find(|b| b.name == name);
    known.expect("only built-ins get here").arity
}

/// What a call of a built-in gives.
pub fn infer(infer: &mut Infer, name: &'static str, args: &[Expr], call: &Expr) -> NodeId {
    let own = infer.own(call.id);
    let wants_truth = |i: usize| name == "assert" && i == 0;
    let nodes: Vec<NodeId> = args
        .iter()
        .enumerate()
        .map(|(i, arg)| {
            let want = match wants_truth(i) {
                true => Want::Truth,
                false => Want::Value,
            };
            infer.expr(arg, want)
        })
        .collect();
    if !arity(name).accepts(args.len()) {
        return own;
    }
    let bits = |infer: &Infer, i: usize| nodes.get(i).map_or(0, |n| infer.types.bits(*n));
    let is_any = |infer: &Infer, i: usize| nodes.get(i).is_some_and(|n| infer.types.is_any(*n));
    let item = |infer: &Infer, i: usize| match nodes.get(i) {
        Some(node) if infer.types.is_any(*node) => Some(infer.any),
        Some(node) => infer.types.arr_of(*node).map(|arr| infer.types.item(arr)),
        None => None,
    };
    // A new furrball with items that come from the one given.
    let same_arr = |infer: &mut Infer, i: usize| {
        if is_any(infer, i) {
            infer.types.add(own, ANY);
        } else if let Some(arr) = nodes.get(i).and_then(|n| infer.types.arr_of(*n)) {
            infer.types.add_arr(own, arr);
        }
    };
    let whole = |infer: &Infer| {
        (0..nodes.len()).all(|i| bits(infer, i) & (NUM | ANY) == 0 && !is_any(infer, i))
    };
    let most = |bits: u16| match bits & !(WHISKERS | NULL) {
        0 => MOST_CHARS,
        _ => MOST,
    };
    match name {
        "meow" | "purr" | "log" => {
            nodes.iter().for_each(|node| infer.types.use_whole(*node));
            infer.types.add(own, NULL);
        }
        "length" => {
            if let Some(obj) = nodes.first().and_then(|n| infer.types.obj_of(*n)) {
                infer.types.make_dict(obj);
            }
            infer.types.add(own, INT);
            infer.fact(Fact::AtMost(own, most(bits(infer, 0))));
        }
        "kibble" | "in_whiskers" => {
            nodes.iter().for_each(|node| infer.types.use_whole(*node));
            infer.types.add(own, STR);
        }
        "nap" | "seed" => infer.types.add(own, NULL),
        "now" | "random" | "uniform" | "sqrt" | "sin" | "cos" | "tan" | "log2" | "log10" | "ln"
        | "exp" | "pow" => infer.types.add(own, NUM),
        "keys" | "values" | "remove" => {
            let obj = nodes.first().and_then(|n| infer.types.obj_of(*n));
            if let Some(obj) = obj {
                infer.types.make_dict(obj);
            }
            let value = match is_any(infer, 0) {
                true => Some(infer.any),
                false => obj.map(|obj| infer.types.value(obj)),
            };
            if name == "remove" {
                value.into_iter().for_each(|v| infer.types.flow(v, own));
                infer.types.add(own, NULL);
            } else {
                let arr = infer.own_arr(call.id);
                let item = infer.types.item(arr);
                match (name, value) {
                    ("keys", _) => infer.types.add(item, STR),
                    (_, Some(value)) => infer.types.unify(item, value),
                    _ => {}
                }
                infer.types.add_arr(own, arr);
            }
        }
        "is_same" => {
            nodes.iter().for_each(|node| infer.types.tell_apart(*node));
            infer.types.add(own, BOOL);
        }
        "assert" => {
            nodes.iter().for_each(|node| infer.types.use_whole(*node));
            infer.types.add(own, NULL);
        }
        "apply" => {
            nodes
                .iter()
                .for_each(|node| infer.types.flow(*node, infer.any));
            infer.types.add(own, ANY);
        }
        "args" | "split" | "chars" | "list_files" => {
            let arr = infer.own_arr(call.id);
            let item = infer.types.item(arr);
            infer
                .types
                .add(item, if name == "chars" { LETTER } else { STR });
            infer.types.add_arr(own, arr);
        }
        "push" => {
            if let Some(item) = item(infer, 0) {
                for node in &nodes[1..] {
                    infer.types.flow(*node, item);
                }
            }
            return nodes[0];
        }
        "make_room" => return nodes[0],
        "pounce" | "top" | "last" | "choice" => {
            if name == "pounce" {
                infer.types.change_items(nodes[0]);
            }
            if let Some(item) = item(infer, 0) {
                infer.types.flow(item, own);
            }
            if name != "choice" {
                infer.types.add(own, NULL);
            }
        }
        "shuffle" => {
            infer.types.change_items(nodes[0]);
            return nodes[0];
        }
        "bottom" => same_arr(infer, 0),
        "slice" | "reverse" => {
            if bits(infer, 0) & WHISKERS != 0 {
                infer.types.add(own, STR);
            }
            same_arr(infer, 0);
        }
        "sort" => {
            if let (Some(item), Some(f)) = (item(infer, 0), nodes.get(1)) {
                infer.call_back(*f, &[item, item]);
            }
            same_arr(infer, 0);
        }
        "concat" => (0..nodes.len()).for_each(|i| same_arr(infer, i)),
        "includes" => {
            infer.compare(nodes[0], nodes[1]);
            infer.types.add(own, BOOL);
        }
        "index_of" => {
            infer.compare(nodes[0], nodes[1]);
            infer.types.add(own, INT);
            infer.fact(Fact::AtMost(own, most(bits(infer, 0))));
        }
        "map" | "map_together" => {
            let arr = infer.own_arr(call.id);
            if let Some(item) = item(infer, 0)
                && bits(infer, 1) & (FUN | ANY) != 0
            {
                let result = infer.call_back(nodes[1], &[item]);
                infer.types.flow(result, infer.types.item(arr));
            }
            infer.types.add_arr(own, arr);
        }
        "litter" => {
            let arr = infer.own_arr(call.id);
            if let ExprKind::Call { callee, .. } = &call.kind
                && bits(infer, 0) & (NUMBERS | ANY) != 0
                && bits(infer, 1) & (FUN | ANY) != 0
            {
                let number = infer.own(callee.id);
                infer.types.add(number, INT);
                infer.fact(Fact::AtMost(number, f64::from(u32::MAX)));
                let result = infer.call_back(nodes[1], &[number]);
                infer.types.use_whole(result);
                infer.types.flow(result, infer.types.item(arr));
            }
            infer.types.add_arr(own, arr);
        }
        "cores" => {
            infer.types.add(own, INT);
            infer.fact(Fact::AtMost(own, 1000.0));
        }
        "dibs" => {
            infer.types.add(own, INT);
            infer.fact(Fact::AtMost(own, f64::from(u32::MAX)));
        }
        "filter" | "each" | "find" => {
            if let Some(item) = item(infer, 0)
                && bits(infer, 1) & (FUN | ANY) != 0
            {
                infer.call_back(nodes[1], &[item]);
            }
            match name {
                "filter" => same_arr(infer, 0),
                "each" => infer.types.add(own, NULL),
                _ => {
                    if let Some(item) = item(infer, 0) {
                        infer.types.flow(item, own);
                    }
                    infer.types.add(own, NULL);
                }
            }
        }
        "reduce" => {
            if let Some(item) = item(infer, 0) {
                match nodes.get(2) {
                    Some(first) => infer.types.flow(*first, own),
                    None => infer.types.flow(item, own),
                }
                if bits(infer, 1) & (FUN | ANY) != 0 {
                    let result = infer.call_back(nodes[1], &[own, item]);
                    infer.types.flow(result, own);
                }
            }
        }
        "range" => {
            let arr = infer.own_arr(call.id);
            let item = infer.types.item(arr);
            infer.types.add(item, if whole(infer) { INT } else { NUM });
            nodes
                .iter()
                .for_each(|node| infer.fact(Fact::Same(*node, item)));
            infer.types.add_arr(own, arr);
        }
        "join" => {
            nodes.iter().for_each(|node| infer.types.use_whole(*node));
            infer.types.add(own, STR);
        }
        "pawrse" => {
            if bits(infer, 0) & INT != 0 && whole(infer) {
                infer.types.flow(nodes[0], own);
            } else {
                infer.types.add(own, NUM | NULL);
            }
        }
        "replace" | "upper" | "lower" | "trim" | "repeat" | "pad_start" | "pad_end"
        | "read_file" => infer.types.add(own, STR),
        "starts_with" | "ends_with" | "exists" => infer.types.add(own, BOOL),
        "skip_to" | "skip_past" => {
            infer.types.add(own, INT);
            infer.fact(Fact::AtMost(own, MOST_CHARS));
        }
        "full_path" => infer.types.add(own, STR | NULL),
        "changed_at" => {
            infer.types.add(own, INT | NULL);
            infer.fact(Fact::AtMost(own, EXACT));
        }
        "code_at" => {
            infer.types.add(own, INT | NULL);
            infer.fact(Fact::AtMost(own, f64::from(u32::from(char::MAX))));
        }
        "from_code" => infer.types.add(own, LETTER | NULL),
        "round" | "ceil" | "floor" | "trunc" => {
            // Dividing whole numbers never makes them larger.
            let quotient = match args.first().map(|arg| &arg.kind) {
                Some(ExprKind::Binary(BinaryOp::Div, a, b)) => {
                    let (a, b) = (infer.expr(a, Want::Value), infer.expr(b, Want::Value));
                    let is_int = |node| infer.types.bits(node) & !NULL == INT;
                    (is_int(a) && is_int(b)).then_some(a)
                }
                _ => None,
            };
            let from = quotient.or_else(|| whole(infer).then(|| nodes[0]));
            infer.types.add(own, if from.is_some() { INT } else { NUM });
            from.into_iter()
                .for_each(|from| infer.fact(Fact::Same(from, own)));
        }
        "abs" | "modulo" | "clamp" | "randint" => {
            infer.types.add(own, if whole(infer) { INT } else { NUM });
            let kept = if name == "modulo" {
                &nodes[1..]
            } else {
                &nodes[..]
            };
            kept.iter()
                .for_each(|node| infer.fact(Fact::Same(*node, own)));
        }
        "min" | "max" => match (nodes.as_slice(), item(infer, 0)) {
            ([_], Some(item)) => {
                let numbers = infer.types.bits(item) & (NUM | ANY) != 0 || infer.types.is_any(item);
                infer.types.add(own, NULL | if numbers { NUM } else { INT });
                infer.fact(Fact::Same(item, own));
            }
            _ => {
                infer.types.add(own, if whole(infer) { INT } else { NUM });
                nodes
                    .iter()
                    .for_each(|node| infer.fact(Fact::Same(*node, own)));
            }
        },
        "write_file" | "append_file" => {
            nodes.iter().for_each(|node| infer.types.use_whole(*node));
            infer.types.add(own, NULL);
        }
        _ => infer.refuse(
            format!("`{name}` doesn't work in compiled programs yet"),
            call.at,
        ),
    }
    own
}

// ---- Writing the C ------------------------------------------------------------------------------

/// A furrball that a built-in was given: the C for it and what its items are.
struct Items {
    c: String,
    node: NodeId,
}

/// The arguments of one call, checked as they are asked for.
struct Args<'e, 'a> {
    emit: &'e mut Emit<'a>,
    name: &'static str,
    exprs: &'e [Expr],
    vals: Vec<Val>,
    at: Spot,
}

/// Writes a call of a built-in.
pub fn emit(
    emit: &mut Emit,
    name: &'static str,
    args: &[Expr],
    call: &Expr,
    own: NodeId,
    at: Spot,
) -> Val {
    let arity = arity(name);
    if name == "assert" && arity.accepts(args.len()) {
        return assert(emit, args, own, at);
    }
    if arity.accepts(args.len())
        && let Some(quotient) = quotient(emit, name, args, own)
    {
        return quotient;
    }
    let mut vals = Vec::with_capacity(args.len());
    for arg in args {
        vals.push(emit.expr(arg, Want::Value));
    }
    if !arity.accepts(args.len()) {
        let (least, most) = match arity {
            Arity::Exact(count) => (count, count.to_string()),
            Arity::AtLeast(count) => (count, "INT32_MAX".to_string()),
            Arity::Between(least, most) => (least, most.to_string()),
        };
        let given = args.len();
        put!(
            emit,
            "mw_wrong_count(\"!{name}\", {least}, {most}, {given}, {at});"
        );
        return emit.nothing(own);
    }
    let fresh = args.iter().map(is_new).collect();
    let args = Args {
        emit,
        name,
        exprs: args,
        vals,
        at,
    };
    args.call(own, call.id, fresh)
}

/// Whether nobody else can have a furrball that this gives.
fn is_new(expr: &Expr) -> bool {
    match &expr.kind {
        ExprKind::Array(_) | ExprKind::Binary(BinaryOp::Add, ..) => true,
        ExprKind::Call { callee, .. } => matches!(
            callee.kind,
            ExprKind::Builtin(
                "slice"
                    | "bottom"
                    | "reverse"
                    | "sort"
                    | "concat"
                    | "map"
                    | "map_together"
                    | "litter"
                    | "filter"
                    | "range"
                    | "split"
                    | "list_files"
                    | "chars"
                    | "keys"
                    | "values"
            )
        ),
        _ => false,
    }
}

fn assert(emit: &mut Emit, args: &[Expr], own: NodeId, at: Spot) -> Val {
    let holds = emit.cond(&args[0]);
    let holds = emit.keep_as("bool ", &holds);
    let message = args.get(1).map(|arg| emit.expr(arg, Want::Value));
    put!(emit, "if (UNLIKELY(!{holds})) {{");
    let message = message.map_or("0".to_string(), |message| emit.shown(&message, at));
    put!(emit, "mw_assert_failed({message}, {at});");
    put!(emit, "}}");
    emit.nothing(own)
}

/// `floor(a / b)` and the like for whole numbers, without going through doubles.
fn quotient(emit: &mut Emit, name: &str, args: &[Expr], own: NodeId) -> Option<Val> {
    let how = match name {
        "floor" | "ceil" | "round" | "trunc" => name,
        _ => return None,
    };
    let ExprKind::Binary(BinaryOp::Div, a, b) = &args[0].kind else {
        return None;
    };
    let is_int = |node| emit.rep(node) == Rep::Int;
    if !is_int(own) || !is_int(emit.node(a)) || !is_int(emit.node(b)) {
        return None;
    }
    let at = emit.place(args[0].at);
    let (a, b) = (emit.expr(a, Want::Value), emit.expr(b, Want::Value));
    emit.guard_operands(BinaryOp::Div, &a, &b, at);
    Some(emit.keep(own, &format!("mw_div_{how}({}, {}, {at})", a.c, b.c)))
}

impl Args<'_, '_> {
    fn is(&self, i: usize, wanted: impl Fn(Rep) -> bool) -> bool {
        let node = self.vals[i].node;
        !self.emit.is_null(node) && wanted(self.emit.rep(node))
    }

    fn is_any(&self, i: usize) -> bool {
        self.is(i, |rep| rep == Rep::Any)
    }

    fn wrong(&mut self, i: usize, wanted: &str, test: Option<String>) {
        let (name, at) = (self.name, self.at);
        let got = self.emit.boxed(&self.vals[i]);
        let test = test.map_or(String::new(), |test| format!("if (UNLIKELY({test})) "));
        put!(
            self.emit,
            "{test}mw_wrong_type({at}, \"{name}\", {i}, \"{wanted}\", {got});"
        );
    }

    /// Stops the program if an argument is mew.
    fn guard(&mut self, i: usize, wanted: &str) {
        if let Some(mew) = self.emit.if_mew(&self.vals[i]) {
            self.wrong(i, wanted, Some(mew));
        }
    }

    /// The C for an argument that has to be a number, as a double.
    fn number(&mut self, i: usize) -> String {
        let val = self.vals[i].clone();
        if self.is_any(i) {
            let (name, at) = (self.name, self.at);
            let c = format!("mw_any_num({}, \"{name}\", {i}, {at})", val.c);
            return self.emit.keep_as("double ", &c);
        }
        if !self.is(i, |rep| matches!(rep, Rep::Int | Rep::Num)) {
            self.wrong(i, "a number", None);
            return "0.0".to_string();
        }
        self.guard(i, "a number");
        match self.emit.rep(val.node) {
            Rep::Int => format!("(double){}", val.c),
            _ => val.c,
        }
    }

    /// The C for an argument that has to be a whole number.
    fn integer(&mut self, i: usize) -> String {
        if self.is(i, |rep| rep == Rep::Int) {
            self.guard(i, "a number");
            return self.vals[i].c.clone();
        }
        let (name, at) = (self.name, self.at);
        let number = self.number(i);
        let c = format!("mw_whole({number}, \"{name}\", {i}, {at})");
        self.emit.keep_as("int64_t ", &c)
    }

    /// The C for one end of a slice.
    fn bound(&mut self, i: usize) -> String {
        if self.is(i, |rep| rep == Rep::Int) {
            return self.integer(i);
        }
        format!("mw_to_int({})", self.number(i))
    }

    /// The C for an argument that has to be whiskers.
    fn text(&mut self, i: usize) -> String {
        let val = self.vals[i].clone();
        if self.is_any(i) {
            return self.pointer(i, "T_STR", "Str *", "whiskers");
        }
        if !self.is(i, |rep| matches!(rep, Rep::Letter | Rep::Str)) {
            self.wrong(i, "whiskers", None);
            return "(&mw_empty)".to_string();
        }
        self.guard(i, "whiskers");
        match self.emit.rep(val.node) {
            Rep::Str => val.c,
            _ => {
                let c = format!("mw_letter_str({})", val.c);
                self.emit.keep_as("Str *", &c)
            }
        }
    }

    fn pointer(&mut self, i: usize, tag: &str, ctype: &str, wanted: &str) -> String {
        let (name, at) = (self.name, self.at);
        let c = &self.vals[i].c;
        let c = format!("mw_any_ptr({c}, {tag}, \"{wanted}\", \"{name}\", {i}, {at})");
        self.emit.keep_as(ctype, &c)
    }

    fn items(&mut self, i: usize) -> Option<Items> {
        if self.is_any(i) {
            let c = self.pointer(i, "T_ARR", "Arr *", "a furrball");
            let node = self.emit.inferred.any;
            return Some(Items { c, node });
        }
        let Rep::Arr(arr) = self.emit.rep(self.vals[i].node) else {
            self.wrong(i, "a furrball", None);
            return None;
        };
        self.guard(i, "a furrball");
        Some(Items {
            c: self.vals[i].c.clone(),
            node: self.emit.inferred.types.item(arr),
        })
    }

    /// The C for an object and the node of its values.
    fn dict(&mut self, i: usize) -> Option<Items> {
        if self.is_any(i) {
            let c = self.pointer(i, "T_OBJ", "Dict *", "an object");
            let node = self.emit.inferred.any;
            return Some(Items { c, node });
        }
        let Rep::Dict(obj) = self.emit.rep(self.vals[i].node) else {
            self.wrong(i, "an object", None);
            return None;
        };
        self.guard(i, "an object");
        Some(Items {
            c: self.vals[i].c.clone(),
            node: self.emit.inferred.types.value(obj),
        })
    }

    /// Checks that an argument is a pawction.
    fn callable(&mut self, i: usize) -> Option<Val> {
        if self.is_any(i) {
            let test = format!("{}.tag != T_FUN", self.vals[i].c);
            self.wrong(i, "a pawction", Some(test));
        } else if self.is(i, |rep| matches!(rep, Rep::Fun(_))) {
            self.guard(i, "a pawction");
        } else {
            self.wrong(i, "a pawction", None);
            return None;
        }
        Some(self.vals[i].clone())
    }

    fn shown(&mut self, i: usize) -> String {
        let val = self.vals[i].clone();
        let c = self.emit.shown(&val, self.at);
        self.emit.keep_as("Str *", &c)
    }

    /// A value of a kind that isn't in doubt, as the node of the call has it.
    fn give(&mut self, from: NodeId, c: &str, own: NodeId) -> Val {
        let c = c.to_string();
        let val = self.emit.keep(from, &c);
        let c = self.emit.convert(&val, own);
        match c == val.c {
            true => Val { c, node: own },
            false => self.emit.keep(own, &c),
        }
    }

    /// A new furrball with items of a kind that isn't in doubt.
    fn give_items(&mut self, item: NodeId, c: &str, own: NodeId) -> Val {
        let to = self.items_of(own);
        let mut made = self.emit.keep_as("Arr *", c);
        if self.emit.cell_type(to) != self.emit.cell_type(item) {
            let (from, ctype) = (made, self.emit.cell_type(item));
            made = self.new_items(to, &format!("{from}->len"));
            let i = self.emit.keep_as("uint32_t ", "0");
            put!(self.emit, "for (; {i} < {from}->len; {i}++) {{");
            let val = format!("(({ctype}*){from}->data)[{i}]");
            let val = self.emit.load(item, &val);
            let val = self.emit.keep(item, &val);
            self.push(&made, to, &val);
            put!(self.emit, "}}");
        }
        self.furrball(&made, own)
    }

    /// What the items of the furrball that the call gives are.
    fn items_of(&self, own: NodeId) -> NodeId {
        let types = &self.emit.inferred.types;
        types
            .arr_of(own)
            .map_or(self.emit.inferred.any, |arr| types.item(arr))
    }

    fn furrball(&mut self, c: &str, own: NodeId) -> Val {
        let c = match self.emit.rep(own) {
            Rep::Any => format!("V_ptr(T_ARR, {c})"),
            _ => c.to_string(),
        };
        self.emit.keep(own, &c)
    }

    fn new_items(&mut self, node: NodeId, count: &str) -> String {
        let (ctype, plain) = (self.emit.cell_type(node), self.emit.is_plain(node));
        let c = format!("mw_arr_new({count}, sizeof({ctype}), {plain})");
        self.emit.keep_as("Arr *", &c)
    }

    fn push(&mut self, to: &str, node: NodeId, val: &Val) {
        let (ctype, plain) = (self.emit.cell_type(node), self.emit.is_plain(node));
        let c = self.emit.convert(val, node);
        let c = self.emit.stored(node, &c);
        put!(self.emit, "PUSH({to}, {ctype}, {plain}, ({c}));");
    }

    /// The size and plainness of items, as the runtime takes them.
    fn sizes(&mut self, node: NodeId) -> String {
        let (ctype, plain) = (self.emit.cell_type(node), self.emit.is_plain(node));
        format!("sizeof({ctype}), {plain}")
    }

    /// Starts a loop over the items as they are now, and returns the one of the round. The caller
    /// closes it.
    fn each(&mut self, items: &Items, from: &str) -> Val {
        let changes = match self.emit.rep(self.vals[0].node) {
            Rep::Arr(arr) => self.emit.inferred.types.has_changes(arr),
            _ => true,
        };
        let c = match changes {
            true => {
                let copy = format!(
                    "mw_arr_slice({}, 0, INT64_MAX, {})",
                    items.c,
                    self.sizes(items.node)
                );
                self.emit.keep_as("Arr *", &copy)
            }
            false => items.c.clone(),
        };
        let ctype = self.emit.cell_type(items.node);
        let data = self
            .emit
            .keep_as(&format!("{ctype}*"), &format!("{c}->data"));
        let len = self.emit.keep_as("uint32_t ", &format!("{c}->len"));
        let i = self.emit.keep_as("uint32_t ", from);
        put!(self.emit, "for (; {i} < {len}; {i}++) {{");
        let item = self.emit.load(items.node, &format!("{data}[{i}]"));
        self.emit.keep(items.node, &item)
    }

    fn call(mut self, own: NodeId, call: usize, fresh: Vec<bool>) -> Val {
        let at = self.at;
        let (int, num, str) = (self.emit.int, self.emit.num, self.emit.str);
        let (letter, bool) = (self.emit.letter, self.emit.bool);
        let own_is_int = self.emit.rep(own) == Rep::Int;
        match self.name {
            "meow" | "purr" | "log" => {
                if self.name == "meow" {
                    put!(self.emit, "mw_put(&mw_screen, \"Meow!\", 5);");
                }
                for i in 0..self.vals.len() {
                    if i > 0 || self.name == "meow" {
                        put!(self.emit, "mw_put(&mw_screen, \" \", 1);");
                    }
                    let val = self.vals[i].clone();
                    if self.is(i, |rep| rep == Rep::Str) && self.emit.if_mew(&val).is_none() {
                        put!(self.emit, "mw_print_str({}, {at});", val.c);
                    } else {
                        let ty = self.emit.ty(val.node);
                        let val = self.emit.keep(val.node, &val.c);
                        put!(self.emit, "mw_print({ty}, &{}, {at});", val.c);
                    }
                }
                put!(self.emit, "mw_print_end();");
                self.emit.nothing(own)
            }
            "length" => {
                let wanted = "whiskers, a furrball, or an object";
                let val = self.vals[0].clone();
                let c = &val.c;
                let c = match self.emit.rep(val.node) {
                    _ if self.emit.is_null(val.node) => {
                        self.wrong(0, wanted, None);
                        "0".to_string()
                    }
                    Rep::Any => format!("mw_any_length({c}, {at})"),
                    rep => {
                        self.guard(0, wanted);
                        match rep {
                            Rep::Str => format!("(int64_t){c}->chars"),
                            Rep::Letter => format!("(int64_t)({c} >= 0)"),
                            Rep::Arr(_) | Rep::Dict(_) => format!("(int64_t){c}->len"),
                            _ => {
                                self.wrong(0, wanted, None);
                                "0".to_string()
                            }
                        }
                    }
                };
                self.give(int, &c, own)
            }
            "kibble" => {
                let prompt = match self.vals.is_empty() {
                    true => "(&mw_empty)".to_string(),
                    false => self.shown(0),
                };
                self.give(str, &format!("mw_kibble({prompt}, {at})"), own)
            }
            "in_whiskers" => {
                let shown = self.shown(0);
                self.give(str, &shown, own)
            }
            "nap" => {
                let time = self.number(0);
                put!(self.emit, "mw_nap({time}, {at});");
                self.emit.nothing(own)
            }
            "seed" => {
                let from = self.number(0);
                put!(self.emit, "mw_seed(mw_to_bits({from}));");
                self.emit.nothing(own)
            }
            "now" => self.give(num, "mw_now()", own),
            "random" | "uniform" => {
                let (from, to) = match self.vals.len() {
                    0 => ("0.0".to_string(), "1.0".to_string()),
                    1 => ("0.0".to_string(), self.number(0)),
                    _ => (self.number(0), self.number(1)),
                };
                self.give(num, &format!("mw_random_num({from}, {to})"), own)
            }
            "sqrt" | "sin" | "cos" | "tan" | "log2" | "log10" | "ln" | "exp" => {
                let of = self.number(0);
                let name = if self.name == "ln" { "log" } else { self.name };
                self.give(num, &format!("{name}({of})"), own)
            }
            "pow" => {
                let (a, b) = (self.number(0), self.number(1));
                self.give(num, &format!("pow({a}, {b})"), own)
            }
            "keys" => match self.dict(0) {
                Some(dict) => self.give_items(str, &format!("mw_keys({})", dict.c), own),
                None => self.emit.nothing(own),
            },
            "values" => match self.dict(0) {
                Some(dict) => {
                    let sizes = self.sizes(dict.node);
                    let c = format!("mw_values({}, {sizes})", dict.c);
                    self.give_items(dict.node, &c, own)
                }
                None => self.emit.nothing(own),
            },
            "remove" => {
                let dict = self.dict(0);
                let key = self.text(1);
                let Some(dict) = dict else {
                    return self.emit.nothing(own);
                };
                let mew = self.emit.mew(own);
                let result = self.emit.keep(own, &mew);
                let ctype = self.emit.cell_type(dict.node);
                let gone = self.emit.keep_as(&ctype, "{0}");
                let val = Val {
                    c: self.emit.load(dict.node, &gone),
                    node: dict.node,
                };
                let c = self.emit.convert(&val, own);
                put!(
                    self.emit,
                    "if (mw_dict_remove({}, {key}, sizeof({ctype}), &{})) {} = {c};",
                    dict.c,
                    gone,
                    result.c
                );
                result
            }
            "is_same" => {
                let (a, b) = (self.vals[0].clone(), self.vals[1].clone());
                let same = self.emit.same(&a, &b);
                self.give(bool, &format!("(Bool){same}"), own)
            }
            "apply" => {
                let any = self.emit.inferred.any;
                let f = self.callable(0);
                let args = self.items(1);
                let (Some(f), Some(args)) = (f, args) else {
                    return self.emit.nothing(own);
                };
                let args = args.c;
                let f = self.emit.boxed(&f);
                let c = format!("mw_any_call({f}, (int){args}->len, MEW, {args}->data, {at})");
                self.give(any, &c, own)
            }
            "args" => self.give_items(str, "mw_args()", own),
            "split" => {
                let text = self.text(0);
                let c = match self.vals.len() {
                    1 => format!("mw_split_blanks({text}, {at})"),
                    _ => format!("mw_split({text}, {}, {at})", self.text(1)),
                };
                self.give_items(str, &c, own)
            }
            "chars" => {
                let text = self.text(0);
                self.give_items(letter, &format!("mw_chars({text}, {at})"), own)
            }
            "push" => {
                if let Some(items) = self.items(0) {
                    let count = self.vals.len() - 1;
                    if count > 1 {
                        let sizes = self.sizes(items.node);
                        put!(self.emit, "mw_arr_room({}, {count}, {sizes});", items.c);
                    }
                    for i in 1..=count {
                        let val = self.vals[i].clone();
                        if count == 1 {
                            self.push(&items.c, items.node, &val);
                            continue;
                        }
                        let c = self.emit.convert(&val, items.node);
                        let c = self.emit.stored(items.node, &c);
                        let ctype = self.emit.cell_type(items.node);
                        put!(
                            self.emit,
                            "(({ctype}*){0}->data)[{0}->len++] = {c};",
                            items.c
                        );
                    }
                }
                self.vals[0].clone()
            }
            "make_room" => {
                if let Some(items) = self.items(0) {
                    let (count, sizes) = (self.bound(1), self.sizes(items.node));
                    put!(self.emit, "mw_make_room({}, {count}, {sizes});", items.c);
                }
                self.vals[0].clone()
            }
            "shuffle" => {
                if let Some(items) = self.items(0) {
                    let ctype = self.emit.cell_type(items.node);
                    put!(self.emit, "mw_shuffle({}, sizeof({ctype}));", items.c);
                }
                self.vals[0].clone()
            }
            "pounce" | "top" | "last" | "choice" => {
                let Some(items) = self.items(0) else {
                    return self.emit.nothing(own);
                };
                let (c, ctype) = (&items.c, self.emit.cell_type(items.node));
                let place = match self.name {
                    "pounce" => format!("--{c}->len"),
                    "top" => "0".to_string(),
                    "last" => format!("{c}->len - 1"),
                    _ => format!("mw_choice({c}, {at})"),
                };
                let place = format!("(({ctype}*){c}->data)[{place}]");
                let place = self.emit.load(items.node, &place);
                if self.name == "choice" {
                    return self.give(items.node, &place, own);
                }
                let mew = self.emit.mew(own);
                let result = self.emit.keep(own, &mew);
                put!(self.emit, "if ({c}->len) {{");
                let item = self.emit.keep(items.node, &place);
                let item = self.emit.convert(&item, own);
                put!(self.emit, "{} = {item};", result.c);
                put!(self.emit, "}}");
                result
            }
            "bottom" => match self.items(0) {
                Some(items) => {
                    let sizes = self.sizes(items.node);
                    let c = format!("mw_arr_slice({}, 1, INT64_MAX, {sizes})", items.c);
                    self.give_items(items.node, &c, own)
                }
                None => self.emit.nothing(own),
            },
            "slice" => {
                let any = self.emit.inferred.any;
                if self.is_any(0) {
                    let from = self.number(1);
                    let to = match self.vals.len() {
                        3 => self.number(2),
                        _ => "INFINITY".to_string(),
                    };
                    let c = format!("mw_any_slice({}, {from}, {to}, {at})", self.vals[0].c);
                    return self.give(any, &c, own);
                }
                let from = self.bound(1);
                let to = match self.vals.len() {
                    3 => self.bound(2),
                    _ => "INT64_MAX".to_string(),
                };
                if self.is(0, |rep| matches!(rep, Rep::Str | Rep::Letter)) {
                    self.guard(0, "a furrball or whiskers");
                    let text = self.text(0);
                    if self.emit.compared == Some(call) {
                        let part = self.emit.name();
                        put!(self.emit, "Str {part};");
                        let c = format!("mw_part(&{part}, {text}, {from}, {to})");
                        return self.give(str, &c, own);
                    }
                    return self.give(str, &format!("mw_slice({text}, {from}, {to})"), own);
                }
                if !self.is(0, |rep| matches!(rep, Rep::Arr(_))) {
                    self.wrong(0, "a furrball or whiskers", None);
                    return self.emit.nothing(own);
                }
                self.guard(0, "a furrball or whiskers");
                let items = self.items(0).expect("it was just checked");
                let sizes = self.sizes(items.node);
                let c = format!("mw_arr_slice({}, {from}, {to}, {sizes})", items.c);
                self.give_items(items.node, &c, own)
            }
            "reverse" => {
                let any = self.emit.inferred.any;
                if self.is_any(0) {
                    let c = format!("mw_any_reverse({}, {at})", self.vals[0].c);
                    return self.give(any, &c, own);
                }
                self.guard(0, "a furrball or whiskers");
                if self.is(0, |rep| matches!(rep, Rep::Str | Rep::Letter)) {
                    let text = self.text(0);
                    return self.give(str, &format!("mw_reverse_str({text})"), own);
                }
                if !self.is(0, |rep| matches!(rep, Rep::Arr(_))) {
                    self.wrong(0, "a furrball or whiskers", None);
                    return self.emit.nothing(own);
                }
                let items = self.items(0).expect("it was just checked");
                let sizes = self.sizes(items.node);
                let c = format!("mw_arr_reverse({}, {sizes})", items.c);
                self.give_items(items.node, &c, own)
            }
            "sort" => self.sort(own),
            "concat" => {
                let mut made: Option<Items> = None;
                for (i, fresh) in fresh.iter().enumerate() {
                    let Some(items) = self.items(i) else {
                        return self.emit.nothing(own);
                    };
                    let sizes = self.sizes(items.node);
                    match &made {
                        None if *fresh => made = Some(items),
                        None => {
                            let c = format!("mw_arr_slice({}, 0, INT64_MAX, {sizes})", items.c);
                            let c = self.emit.keep_as("Arr *", &c);
                            made = Some(Items {
                                c,
                                node: items.node,
                            });
                        }
                        Some(made) => {
                            put!(
                                self.emit,
                                "mw_extend({}, {}, {sizes}, {at});",
                                made.c,
                                items.c
                            );
                        }
                    }
                }
                let made = made.expect("it takes at least one");
                self.give_items(made.node, &made.c, own)
            }
            "includes" | "index_of" => self.look_for(own),
            "map_together" if self.emit.together.contains(&call) => self.map_together(own),
            "litter" => self.litter(own),
            "dibs" => {
                let c = format!("(int64_t)mw_dibs({})", self.at);
                self.give(int, &c, own)
            }
            "cores" => self.give(int, "(int64_t)mw_cores", own),
            "map" | "map_together" => {
                let items = self.items(0);
                let f = self.callable(1);
                let (Some(items), Some(f)) = (items, f) else {
                    return self.emit.nothing(own);
                };
                let to = self.items_of(own);
                let made = self.new_items(to, &format!("{}->len", items.c));
                let item = self.each(&items, "0");
                let result = self.emit.call_back(&f, &[&item], at);
                self.push(&made, to, &result);
                put!(self.emit, "}}");
                self.furrball(&made, own)
            }
            "filter" => {
                let items = self.items(0);
                let f = self.callable(1);
                let (Some(items), Some(f)) = (items, f) else {
                    return self.emit.nothing(own);
                };
                let made = self.new_items(items.node, "0");
                let item = self.each(&items, "0");
                let wanted = self.emit.call_back(&f, &[&item], at);
                let wanted = self.emit.truthy(&wanted);
                put!(self.emit, "if ({wanted})");
                self.push(&made, items.node, &item);
                put!(self.emit, "}}");
                self.furrball(&made, own)
            }
            "each" => {
                let items = self.items(0);
                let f = self.callable(1);
                if let (Some(items), Some(f)) = (items, f) {
                    let item = self.each(&items, "0");
                    self.emit.call_back(&f, &[&item], at);
                    put!(self.emit, "}}");
                }
                self.emit.nothing(own)
            }
            "find" => {
                let items = self.items(0);
                let f = self.callable(1);
                let (Some(items), Some(f)) = (items, f) else {
                    return self.emit.nothing(own);
                };
                let mew = self.emit.mew(own);
                let result = self.emit.keep(own, &mew);
                let item = self.each(&items, "0");
                let found = self.emit.call_back(&f, &[&item], at);
                let found = self.emit.truthy(&found);
                let item = self.emit.convert(&item, own);
                put!(
                    self.emit,
                    "if ({found}) {{ {} = {item}; break; }}",
                    result.c
                );
                put!(self.emit, "}}");
                result
            }
            "reduce" => {
                let items = self.items(0);
                let f = self.callable(1);
                let (Some(items), Some(f)) = (items, f) else {
                    return self.emit.nothing(own);
                };
                let from = match self.vals.len() {
                    3 => {
                        let first = self.vals[2].clone();
                        self.emit.convert(&first, own)
                    }
                    _ => {
                        let ctype = self.emit.cell_type(items.node);
                        put!(
                            self.emit,
                            "if (!{}->len) mw_nothing_to_reduce({at});",
                            items.c
                        );
                        let first = format!("(({ctype}*){}->data)[0]", items.c);
                        let first = self.emit.load(items.node, &first);
                        let first = self.emit.keep(items.node, &first);
                        self.emit.convert(&first, own)
                    }
                };
                let total = self.emit.keep(own, &from);
                let start = if self.vals.len() == 3 { "0" } else { "1" };
                let item = self.each(&items, start);
                let next = self.emit.call_back(&f, &[&total, &item], at);
                let next = self.emit.convert(&next, own);
                put!(self.emit, "{} = {next};", total.c);
                put!(self.emit, "}}");
                total
            }
            "range" => {
                let to = self.items_of(own);
                let whole = (0..self.vals.len()).all(|i| self.is(i, |rep| rep == Rep::Int));
                let (node, ctype) = if whole {
                    (int, "int64_t ")
                } else {
                    (num, "double ")
                };
                let mut parts = Vec::new();
                for i in 0..self.vals.len() {
                    let part = if whole {
                        self.integer(i)
                    } else {
                        self.number(i)
                    };
                    parts.push(self.emit.keep_as(ctype, &part));
                }
                let (from, end, step) = match parts.as_slice() {
                    [end] => ("0", end.as_str(), "1"),
                    [from, end] => (from.as_str(), end.as_str(), "1"),
                    [from, end, step, ..] => (from.as_str(), end.as_str(), step.as_str()),
                    [] => unreachable!("it takes at least one"),
                };
                let count = format!(
                    "(uint32_t)mw_range_count((double){from}, (double){end}, (double){step}, {at})"
                );
                let count = self.emit.keep_as("uint32_t ", &count);
                let made = self.new_items(to, &count);
                let i = self.emit.keep_as("uint32_t ", "0");
                put!(self.emit, "for (; {i} < {count}; {i}++) {{");
                let item = self
                    .emit
                    .keep(node, &format!("{from} + {step} * ({ctype}){i}"));
                self.push(&made, to, &item);
                put!(self.emit, "}}");
                self.furrball(&made, own)
            }
            "join" => {
                let items = self.items(0);
                let between = match self.vals.len() {
                    1 => "(&mw_empty)".to_string(),
                    _ => self.shown(1),
                };
                let Some(items) = items else {
                    return self.emit.nothing(own);
                };
                let ty = self.emit.cell_ty(items.node);
                let c = format!("mw_join_items({}, {ty}, {between}, {at})", items.c);
                self.give(str, &c, own)
            }
            "pawrse" => {
                let val = self.vals[0].clone();
                if self.is(0, |rep| matches!(rep, Rep::Int | Rep::Num)) {
                    let c = self.emit.convert(&val, own);
                    return self.emit.keep(own, &c);
                }
                let c = if self.is_any(0) {
                    format!("mw_any_pawrse({})", val.c)
                } else if self.is(0, |rep| matches!(rep, Rep::Str | Rep::Letter)) {
                    let text = self.emit.convert(&val, str);
                    match self.emit.if_mew(&val) {
                        Some(mew) => format!("({mew} ? NUM_MEW : mw_pawrse({text}))"),
                        None => format!("mw_pawrse({text})"),
                    }
                } else {
                    return self.emit.nothing(own);
                };
                match self.emit.rep(own) {
                    Rep::Any => self.emit.keep(own, &format!("V_num_or_mew({c})")),
                    _ => self.emit.keep(own, &c),
                }
            }
            "replace" => {
                let (text, from, to) = (self.text(0), self.text(1), self.text(2));
                self.give(str, &format!("mw_replace({text}, {from}, {to}, {at})"), own)
            }
            "upper" | "lower" => {
                let text = self.text(0);
                let upper = self.name == "upper";
                self.give(str, &format!("mw_recase({text}, {upper}, {at})"), own)
            }
            "trim" => {
                let text = self.text(0);
                self.give(str, &format!("mw_trim({text})"), own)
            }
            "repeat" => {
                let (text, times) = (self.text(0), self.integer(1));
                put!(self.emit, "if (UNLIKELY({times} < 0)) mw_bad_repeat({at});");
                self.give(
                    str,
                    &format!("mw_repeat({text}, (double){times}, {at})"),
                    own,
                )
            }
            "pad_start" | "pad_end" => {
                let (text, width) = (self.text(0), self.integer(1));
                let fill = match self.vals.len() {
                    3 => self.text(2),
                    _ => self.emit.text(" "),
                };
                let at_start = self.name == "pad_start";
                let c = format!("mw_pad({text}, {width}, {fill}, {at_start}, {at})");
                self.give(str, &c, own)
            }
            "starts_with" | "ends_with" => {
                let (text, part) = (self.text(0), self.text(1));
                let name = self.name;
                self.give(bool, &format!("(Bool)mw_{name}({text}, {part})"), own)
            }
            "skip_to" | "skip_past" => {
                let (text, letters) = (self.text(0), self.text(1));
                let from = match self.vals.len() {
                    3 => self.bound(2),
                    _ => "0".to_string(),
                };
                let set = self.emit.letter_set(&self.exprs[1], &letters);
                let past = self.name == "skip_past";
                let c = format!("mw_skip({text}, {letters}, {set}, {from}, {past})");
                self.give(self.emit.int, &c, own)
            }
            "code_at" => {
                let (text, i) = (self.text(0), self.integer(1));
                self.emit.keep(own, &format!("mw_code_at({text}, {i})"))
            }
            "from_code" => {
                let code = self.integer(0);
                self.emit.keep(own, &format!("mw_from_code({code})"))
            }
            "round" | "ceil" | "floor" | "trunc" | "abs" => {
                if own_is_int && self.is(0, |rep| rep == Rep::Int) {
                    let of = self.integer(0);
                    let c = match self.name {
                        "abs" => format!("({of} < 0 ? -{of} : {of})"),
                        _ => of,
                    };
                    return self.emit.keep(own, &c);
                }
                let of = self.number(0);
                let name = if self.name == "abs" {
                    "fabs"
                } else {
                    self.name
                };
                self.give_number(&format!("{name}({of})"), own)
            }
            "modulo" => {
                if own_is_int {
                    let (a, b) = (self.integer(0), self.integer(1));
                    return self
                        .emit
                        .keep(own, &format!("mw_modulo_int({a}, {b}, {at})"));
                }
                let (a, b) = (self.number(0), self.number(1));
                self.give_number(&format!("mw_modulo({a}, {b}, {at})"), own)
            }
            "clamp" => {
                let (x, low, high) = (self.number(0), self.number(1), self.number(2));
                self.give_number(&format!("mw_clamp({x}, {low}, {high}, {at})"), own)
            }
            "randint" => {
                let (low, high) = (self.integer(0), self.integer(1));
                self.give(int, &format!("mw_randint({low}, {high})"), own)
            }
            "min" | "max" => self.most(own),
            "read_file" => {
                let path = self.text(0);
                self.give(str, &format!("mw_read_file({path}, {at})"), own)
            }
            "write_file" | "append_file" => {
                let (path, contents) = (self.text(0), self.shown(1));
                let append = self.name == "append_file";
                put!(
                    self.emit,
                    "mw_write_file({path}, {contents}, {append}, {at});"
                );
                self.emit.nothing(own)
            }
            "exists" => {
                let path = self.text(0);
                self.give(bool, &format!("(Bool)mw_exists({path})"), own)
            }
            "list_files" => {
                let path = self.text(0);
                self.give_items(str, &format!("mw_list_files({path}, {at})"), own)
            }
            "full_path" => {
                let path = self.text(0);
                self.give(str, &format!("mw_full_path({path})"), own)
            }
            "changed_at" => {
                let path = self.text(0);
                self.emit.keep(own, &format!("mw_changed_at({path})"))
            }
            name => unreachable!("inference refuses `{name}`"),
        }
    }

    /// `map` with its loop in a pawction of its own, which threads call for the items they take.
    fn map_together(&mut self, own: NodeId) -> Val {
        let (Some(items), Some(f)) = (self.items(0), self.callable(1)) else {
            return self.emit.nothing(own);
        };
        let count = format!("{}->len", items.c);
        let (made, job) = self.job(Some(&items), &count, &f, own);
        put!(self.emit, "mw_run_all(&{job}.job);");
        self.furrball(&made, own)
    }

    /// The same for the numbers below one, each in a copy of the program.
    fn litter(&mut self, own: NodeId) -> Val {
        let at = self.at;
        let count = self.number(0);
        let Some(f) = self.callable(1) else {
            return self.emit.nothing(own);
        };
        let count = format!("mw_kitten_count({count}, {at})");
        let count = self.emit.keep_as("uint32_t ", &count);
        let (made, job) = self.job(None, &count, &f, own);
        let to = self.items_of(own);
        let ty = self.emit.cell_ty(to);
        put!(self.emit, "mw_litter(&{job}.job, {made}, {ty});");
        self.furrball(&made, own)
    }

    /// A pawction in C that puts what `f` makes of item `i` in place `i` of a new furrball. Returns
    /// that and the job that knows them all. Without items, `i` itself is the item.
    fn job(
        &mut self,
        items: Option<&Items>,
        count: &str,
        f: &Val,
        own: NodeId,
    ) -> (String, String) {
        let at = self.at;
        let to = self.items_of(own);
        let made = self.new_items(to, count);
        let id = self.emit.next_job();
        let to_type = self.emit.cell_type(to);
        let f_type = self.emit.ctype(f.node);

        let outside = std::mem::take(&mut self.emit.out);
        put!(
            self.emit,
            "struct J{id} {{ Job job; Arr *items, *made; {f_type}f; uint32_t at; }};"
        );
        put!(self.emit, "static void job{id}(Job *job, uint32_t i) {{");
        put!(self.emit, "struct J{id} *all = (struct J{id} *)job;");
        put!(self.emit, "uint32_t at MAYBE_UNUSED = all->at;");
        let item = match items {
            Some(items) => {
                let from_type = self.emit.cell_type(items.node);
                let place = format!("(({from_type}*)all->items->data)[i]");
                let item = self.emit.load(items.node, &place);
                self.emit.keep(items.node, &item)
            }
            None => self.emit.keep(self.emit.int, "(int64_t)i"),
        };
        let c = self.emit.keep_as(&f_type, "all->f");
        let result = self
            .emit
            .call_back(&Val { c, node: f.node }, &[&item], Spot::Caller);
        let result = self.emit.convert(&result, to);
        let result = self.emit.stored(to, &result);
        put!(self.emit, "(({to_type}*)all->made->data)[i] = {result};");
        put!(self.emit, "}}\n");
        let job = std::mem::replace(&mut self.emit.out, outside);
        self.emit.jobs.push_str(&job);

        let (items, f) = (items.map_or("0", |items| &items.c), &f.c);
        put!(self.emit, "{made}->len = {count};");
        put!(
            self.emit,
            "struct J{id} all{id} = {{{{.run = job{id}, .count = {count}, .at = {at}}}, {items}, {made}, {f}, {at}}};"
        );
        (made, format!("all{id}"))
    }

    /// A double that stands for a whole number if the call gives those.
    fn give_number(&mut self, c: &str, own: NodeId) -> Val {
        match self.emit.rep(own) {
            Rep::Int => self.emit.keep(own, &format!("(int64_t){c}")),
            _ => self.give(self.emit.num, c, own),
        }
    }

    fn most(&mut self, own: NodeId) -> Val {
        let at = self.at;
        let is_max = self.name == "max";
        let own_is_int = self.emit.rep(own) == Rep::Int;
        let wrap = |c: String| match own_is_int {
            true => format!("mw_num_int({c})"),
            false => c,
        };
        if self.vals.len() == 1 {
            let c = if self.is_any(0) {
                let (v, name) = (self.vals[0].c.clone(), self.name);
                format!(
                    "({v}.tag == T_ARR ? mw_most({v}.p, &mw_any_ty, {is_max}, {at}) \
                     : mw_any_num({v}, \"{name}\", 0, {at}))"
                )
            } else if self.is(0, |rep| matches!(rep, Rep::Arr(_))) {
                self.guard(0, "a number");
                let items = self.items(0).expect("it was just checked");
                let ty = self.emit.cell_ty(items.node);
                format!("mw_most({}, {ty}, {is_max}, {at})", items.c)
            } else {
                self.number(0)
            };
            return self.emit.keep(own, &wrap(c));
        }
        let whole = (0..self.vals.len()).all(|i| self.is(i, |rep| rep == Rep::Int));
        if own_is_int && whole {
            let op = if is_max { ">" } else { "<" };
            let first = self.integer(0);
            let best = self.emit.keep(own, &first);
            let mut others = Vec::new();
            for i in 1..self.vals.len() {
                others.push(self.integer(i));
            }
            for other in others {
                put!(
                    self.emit,
                    "if ({other} {op} {}) {} = {other};",
                    best.c,
                    best.c
                );
            }
            return best;
        }
        let first = self.number(0);
        let mut best = first;
        for i in 1..self.vals.len() {
            let next = self.number(i);
            best = format!("f{}({best}, {next})", self.name);
        }
        self.give_number(&best, own)
    }

    fn sort(&mut self, own: NodeId) -> Val {
        let at = self.at;
        let items = self.items(0);
        let f = match self.vals.len() {
            1 => None,
            _ => match self.callable(1) {
                None => return self.emit.nothing(own),
                f => f,
            },
        };
        let Some(items) = items else {
            return self.emit.nothing(own);
        };
        let Some(f) = f else {
            let ty = self.emit.cell_ty(items.node);
            let c = format!("mw_sort({}, {ty}, {at})", items.c);
            return self.give_items(items.node, &c, own);
        };
        let (sizes, ctype) = (self.sizes(items.node), self.emit.cell_type(items.node));
        let sorting = self
            .emit
            .keep_as("Sorting ", &format!("mw_sorting({}, {sizes})", items.c));
        put!(self.emit, "while (mw_sort_step(&{sorting})) {{");
        let a = format!("(*({ctype}*){sorting}.a)");
        let a = self.emit.load(items.node, &a);
        let a = self.emit.keep(items.node, &a);
        let b = format!("(*({ctype}*){sorting}.b)");
        let b = self.emit.load(items.node, &b);
        let b = self.emit.keep(items.node, &b);
        let order = self.emit.call_back(&f, &[&a, &b], at);
        let is_number = matches!(self.emit.rep(order.node), Rep::Int | Rep::Num);
        if is_number && !self.emit.is_null(order.node) {
            if let Some(mew) = self.emit.if_mew(&order) {
                put!(self.emit, "if (UNLIKELY({mew})) mw_bad_order(MEW, {at});");
            }
            put!(self.emit, "{sorting}.after = {} > 0;", order.c);
        } else {
            let order = self.emit.boxed(&order);
            let order = self.emit.keep_as("V ", &order);
            put!(
                self.emit,
                "if (UNLIKELY({order}.tag != T_NUM)) mw_bad_order({order}, {at});"
            );
            put!(self.emit, "{sorting}.after = {order}.n > 0;");
        }
        put!(self.emit, "}}");
        self.give_items(items.node, &format!("{sorting}.from"), own)
    }

    /// `includes` and `index_of`.
    fn look_for(&mut self, own: NodeId) -> Val {
        let at = self.at;
        let wants_place = self.name == "index_of";
        let from = if wants_place {
            self.emit.int
        } else {
            self.emit.bool
        };
        let (holder, item) = (self.vals[0].clone(), self.vals[1].clone());
        self.guard(0, "a furrball or whiskers");
        let is_text = |rep| matches!(rep, Rep::Str | Rep::Letter);
        let c = match self.emit.rep(holder.node) {
            Rep::Arr(arr) if !self.emit.is_null(holder.node) => match wants_place {
                false => self.emit.arr_has(&holder, arr, &item),
                true => {
                    let items = self.emit.inferred.types.item(arr);
                    let (items, ty) = (self.emit.cell_ty(items), self.emit.ty(item.node));
                    let item = self.emit.keep(item.node, &item.c);
                    format!("mw_arr_find({}, {items}, {ty}, &{})", holder.c, item.c)
                }
            },
            _ if self.is(0, is_text) && self.is(1, is_text) => {
                let (text, part) = (self.text(0), self.text(1));
                match wants_place {
                    true => format!("mw_str_index_of({text}, {part})"),
                    false => format!("(Bool)(mw_find_bytes({text}, {part}, 0) >= 0)"),
                }
            }
            _ => {
                let (holder, item) = (self.emit.boxed(&holder), self.emit.boxed(&item));
                let cast = if wants_place { "" } else { "(Bool)" };
                format!("{cast}mw_any_{}({holder}, {item}, {at})", self.name)
            }
        };
        self.give(from, &c, own)
    }
}
