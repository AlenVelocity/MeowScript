//! What the compiler knows about the values that each spot in a program can hold.
//!
//! A [`Node`] is such a spot: a variable, the items of a furrball, what a pawction returns. Values
//! flow from node to node and only ever add to what a node holds. Two furrballs that can be in the
//! same spot are the same type from then on, so their items share one node, and likewise for
//! objects and pawctions.

use crate::hir::{FnId, Text};
use meowscript::types::{Kind, Type};
use std::collections::{BTreeSet, HashMap, HashSet};

pub type NodeId = usize;
pub type ArrId = usize;
pub type ObjId = usize;
pub type FunId = usize;

pub const NULL: u16 = 1;
pub const BOOL: u16 = 2;
/// Whole numbers that certainly stay below 2^53.
pub const INT: u16 = 4;
pub const NUM: u16 = 8;
/// Whiskers of at most one character.
pub const LETTER: u16 = 16;
pub const STR: u16 = 32;
pub const ARR: u16 = 64;
pub const OBJ: u16 = 128;
pub const FUN: u16 = 256;
/// Something that is only known when the program runs.
pub const ANY: u16 = 512;

pub const NUMBERS: u16 = INT | NUM;
pub const WHISKERS: u16 = LETTER | STR;
const FAMILIES: [u16; 6] = [BOOL, NUMBERS, WHISKERS, ARR, OBJ, FUN];

#[derive(Clone, Default)]
struct Node {
    /// Another node that this one turned out to be the same as.
    same: Option<NodeId>,
    bits: u16,
    arr: Option<ArrId>,
    obj: Option<ObjId>,
    fun: Option<FunId>,
    /// Only values of this type get here, as the program checks the others when it runs.
    ty: Option<Type>,
}

struct Arr {
    same: Option<ArrId>,
    item: NodeId,
    /// Something changes items that are already in it, or takes them out.
    changes: bool,
}

/// The most kinds of literals that objects can be told apart by.
pub const MOST_SHAPES: usize = 1 << 16;

/// The keys that an object literal has, in order.
pub type Shape = Vec<Text>;

struct Obj {
    same: Option<ObjId>,
    fields: Vec<(Text, NodeId)>,
    shapes: BTreeSet<Shape>,
    /// Keys that are set in objects which are already there.
    stored: BTreeSet<Text>,
    /// Keys are looked up when the program runs, instead of being places in a struct.
    dict: bool,
    /// Something goes over all of its keys.
    whole: bool,
    /// Something asks whether two of them are the same one.
    is_told_apart: bool,
    /// What the values of a `dict` are.
    value: NodeId,
}

struct Fun {
    same: Option<FunId>,
    params: Vec<NodeId>,
    ret: NodeId,
    itself: NodeId,
    fns: BTreeSet<FnId>,
    used: bool,
    dynamic: bool,
}

/// How values in a node are stored.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Rep {
    Bool,
    Int,
    Num,
    Letter,
    Str,
    Arr(ArrId),
    Rec(ObjId),
    Dict(ObjId),
    Fun(FunId),
    Any,
}

#[derive(Default)]
pub struct Types {
    nodes: Vec<Node>,
    arrs: Vec<Arr>,
    objs: Vec<Obj>,
    funs: Vec<Fun>,
    pub changed: bool,
    /// Which whole numbers came from which, noted once nothing changes any more.
    pub flows: Option<Vec<(NodeId, NodeId)>>,
    /// How far from 0 the whole numbers in a node can be.
    pub reach: HashMap<NodeId, f64>,
}

impl Types {
    pub fn node(&mut self) -> NodeId {
        self.nodes.push(Node::default());
        self.nodes.len() - 1
    }

    pub fn find(&self, mut node: NodeId) -> NodeId {
        while let Some(same) = self.nodes[node].same {
            node = same;
        }
        node
    }

    pub fn bits(&self, node: NodeId) -> u16 {
        self.nodes[self.find(node)].bits
    }

    /// Lets only values of a type into a node from now on.
    pub fn restrict(&mut self, node: NodeId, ty: Type) {
        self.nodes[node].ty = Some(ty);
    }

    /// Which of some kinds of values a node lets in, and as what.
    fn let_in(&self, node: NodeId, bits: u16) -> u16 {
        let Some(ty) = self.nodes[node].ty else {
            return bits;
        };
        let (own, unknown) = match ty.kind {
            Kind::Number => (NUMBERS, NUM),
            Kind::Whole | Kind::Whole32 => (NUMBERS, INT),
            Kind::Whiskers => (WHISKERS, STR),
            Kind::Boolean => (BOOL, BOOL),
            Kind::Mew => (NULL, NULL),
            Kind::Furrball => (ARR, ANY),
            Kind::Object => (OBJ, ANY),
            Kind::Pawction => (FUN, ANY),
        };
        let mut allowed = bits & own;
        if bits & ANY != 0 {
            allowed |= unknown;
        }
        if ty.kind.most().is_some() && allowed != 0 {
            allowed = INT;
        }
        if ty.or_mew && bits & (NULL | ANY) != 0 {
            allowed |= NULL;
        }
        allowed
    }

    pub fn add(&mut self, node: NodeId, bits: u16) {
        let node = self.find(node);
        let bits = self.let_in(node, bits);
        let now = self.nodes[node].bits;
        if now | bits != now {
            self.nodes[node].bits |= bits;
            self.changed = true;
        }
        self.settle(node);
    }

    /// Whether values of more than one kind can be here.
    pub fn is_any(&self, node: NodeId) -> bool {
        let bits = self.bits(node);
        bits & ANY != 0 || FAMILIES.iter().filter(|f| bits & **f != 0).count() > 1
    }

    pub fn is_null(&self, node: NodeId) -> bool {
        self.bits(node) & !NULL == 0
    }

    pub fn may_be_null(&self, node: NodeId) -> bool {
        self.bits(node) & NULL != 0
    }

    /// What is inside something that can be anything can be anything too.
    fn settle(&mut self, node: NodeId) {
        if !self.is_any(node) {
            return;
        }
        let Node { arr, obj, fun, .. } = self.nodes[node];
        if let Some(arr) = arr {
            let item = self.item(arr);
            if self.bits(item) & ANY == 0 {
                self.add(item, ANY);
            }
        }
        if let Some(obj) = obj {
            self.make_dict(obj);
            let value = self.value(obj);
            if self.bits(value) & ANY == 0 {
                self.add(value, ANY);
            }
        }
        if let Some(fun) = fun {
            let fun = self.find_fun(fun);
            if !self.funs[fun].dynamic {
                self.funs[fun].dynamic = true;
                self.funs[fun].used = true;
                self.changed = true;
            }
            let Fun { ret, itself, .. } = self.funs[fun];
            let params = self.funs[fun].params.clone();
            for node in params.into_iter().chain([ret, itself]) {
                if self.bits(node) & ANY == 0 {
                    self.add(node, ANY);
                }
            }
        }
    }

    pub fn rep(&self, node: NodeId) -> Rep {
        let node = self.find(node);
        if self.is_any(node) {
            return Rep::Any;
        }
        let Node {
            bits,
            arr,
            obj,
            fun,
            ..
        } = self.nodes[node];
        match bits & !NULL {
            b if b & FUN != 0 => Rep::Fun(self.find_fun(fun.expect("it was given with the bit"))),
            b if b & OBJ != 0 => {
                let obj = self.find_obj(obj.expect("it was given with the bit"));
                match self.objs[obj].dict {
                    true => Rep::Dict(obj),
                    false => Rep::Rec(obj),
                }
            }
            b if b & ARR != 0 => Rep::Arr(self.find_arr(arr.expect("it was given with the bit"))),
            b if b & STR != 0 => Rep::Str,
            b if b & LETTER != 0 => Rep::Letter,
            b if b & NUM != 0 => Rep::Num,
            b if b & INT != 0 => Rep::Int,
            _ => Rep::Bool,
        }
    }

    /// Whatever can be in `from` can be in `to`.
    pub fn flow(&mut self, from: NodeId, to: NodeId) {
        self.flow_part(from, to, !0);
    }

    /// The same for only some kinds of values.
    pub fn flow_part(&mut self, from: NodeId, to: NodeId, mask: u16) {
        let (from, to) = (self.find(from), self.find(to));
        if from == to {
            return;
        }
        let Node {
            bits,
            arr,
            obj,
            fun,
            ..
        } = self.nodes[from];
        let bits = match bits & ANY {
            0 => bits & mask,
            _ => bits,
        };
        let bits = self.let_in(to, bits);
        let is_checked = self.nodes[to].ty.is_some_and(|ty| ty.kind.most().is_some());
        if bits & INT != 0
            && !is_checked
            && let Some(flows) = &mut self.flows
        {
            flows.push((from, to));
        }
        if let Some(arr) = arr.filter(|_| bits & ARR != 0) {
            match self.nodes[to].arr {
                Some(other) => self.unify_arrs(arr, other),
                None => self.nodes[to].arr = Some(arr),
            }
        }
        // Unifying may have made `to` the same as another node.
        let to = self.find(to);
        if let Some(obj) = obj.filter(|_| bits & OBJ != 0) {
            match self.nodes[to].obj {
                Some(other) => self.unify_objs(obj, other),
                None => self.nodes[to].obj = Some(obj),
            }
        }
        let to = self.find(to);
        if let Some(fun) = fun.filter(|_| bits & FUN != 0) {
            match self.nodes[to].fun {
                Some(other) => self.unify_funs(fun, other),
                None => self.nodes[to].fun = Some(fun),
            }
        }
        self.add(to, bits);
    }

    pub fn unify(&mut self, a: NodeId, b: NodeId) {
        let (a, b) = (self.find(a), self.find(b));
        if a == b {
            return;
        }
        self.changed = true;
        self.nodes[a].same = Some(b);
        let Node {
            bits,
            arr,
            obj,
            fun,
            ..
        } = self.nodes[a];
        self.nodes[b].bits |= bits;
        match (arr, self.nodes[b].arr) {
            (Some(x), Some(y)) => self.unify_arrs(x, y),
            (x, y) => self.nodes[b].arr = y.or(x),
        }
        let b = self.find(b);
        match (obj, self.nodes[b].obj) {
            (Some(x), Some(y)) => self.unify_objs(x, y),
            (x, y) => self.nodes[b].obj = y.or(x),
        }
        let b = self.find(b);
        match (fun, self.nodes[b].fun) {
            (Some(x), Some(y)) => self.unify_funs(x, y),
            (x, y) => self.nodes[b].fun = y.or(x),
        }
        let b = self.find(b);
        self.settle(b);
    }

    // ---- Furrballs --------------------------------------------------------------------------

    pub fn new_arr(&mut self) -> ArrId {
        let item = self.node();
        self.arrs.push(Arr {
            same: None,
            item,
            changes: false,
        });
        self.arrs.len() - 1
    }

    pub fn find_arr(&self, mut arr: ArrId) -> ArrId {
        while let Some(same) = self.arrs[arr].same {
            arr = same;
        }
        arr
    }

    fn unify_arrs(&mut self, a: ArrId, b: ArrId) {
        let (a, b) = (self.find_arr(a), self.find_arr(b));
        if a != b {
            self.changed = true;
            self.arrs[a].same = Some(b);
            self.arrs[b].changes |= self.arrs[a].changes;
            self.unify(self.arrs[a].item, self.arrs[b].item);
        }
    }

    pub fn add_arr(&mut self, node: NodeId, arr: ArrId) {
        let node = self.find(node);
        match self.nodes[node].arr {
            Some(other) => self.unify_arrs(arr, other),
            None => self.nodes[node].arr = Some(arr),
        }
        self.add(node, ARR);
    }

    pub fn arr_of(&self, node: NodeId) -> Option<ArrId> {
        self.nodes[self.find(node)].arr
    }

    pub fn change_items(&mut self, node: NodeId) {
        if let Some(arr) = self.arr_of(node) {
            let arr = self.find_arr(arr);
            self.arrs[arr].changes = true;
        }
    }

    pub fn has_changes(&self, arr: ArrId) -> bool {
        self.arrs[self.find_arr(arr)].changes
    }

    pub fn item(&self, arr: ArrId) -> NodeId {
        self.find(self.arrs[self.find_arr(arr)].item)
    }

    // ---- Objects ----------------------------------------------------------------------------

    pub fn new_obj(&mut self) -> ObjId {
        let value = self.node();
        self.objs.push(Obj {
            same: None,
            fields: Vec::new(),
            shapes: BTreeSet::new(),
            stored: BTreeSet::new(),
            dict: false,
            whole: false,
            is_told_apart: false,
            value,
        });
        self.objs.len() - 1
    }

    pub fn find_obj(&self, mut obj: ObjId) -> ObjId {
        while let Some(same) = self.objs[obj].same {
            obj = same;
        }
        obj
    }

    fn unify_objs(&mut self, a: ObjId, b: ObjId) {
        let (a, b) = (self.find_obj(a), self.find_obj(b));
        if a == b {
            return;
        }
        self.changed = true;
        self.objs[a].same = Some(b);
        let fields = std::mem::take(&mut self.objs[a].fields);
        let shapes = std::mem::take(&mut self.objs[a].shapes);
        self.objs[b].shapes.extend(shapes);
        let stored = std::mem::take(&mut self.objs[a].stored);
        self.objs[b].stored.extend(stored);
        self.objs[b].whole |= self.objs[a].whole;
        self.objs[b].is_told_apart |= self.objs[a].is_told_apart;
        let dict = self.objs[a].dict | self.objs[b].dict;
        for (name, node) in fields {
            let b = self.find_obj(b);
            let known = self.objs[b].fields.iter().find(|(n, _)| *n == name);
            match known.map(|(_, n)| *n) {
                Some(other) => self.unify(node, other),
                None => self.objs[b].fields.push((name, node)),
            }
        }
        self.unify(self.objs[a].value, self.objs[b].value);
        if dict {
            let b = self.find_obj(b);
            self.objs[b].dict = false;
            self.make_dict(b);
        }
    }

    pub fn add_obj(&mut self, node: NodeId, obj: ObjId) {
        let node = self.find(node);
        match self.nodes[node].obj {
            Some(other) => self.unify_objs(obj, other),
            None => self.nodes[node].obj = Some(obj),
        }
        self.add(node, OBJ);
    }

    pub fn obj_of(&self, node: NodeId) -> Option<ObjId> {
        self.nodes[self.find(node)].obj
    }

    pub fn add_shape(&mut self, obj: ObjId, shape: Shape) {
        let obj = self.find_obj(obj);
        self.changed |= self.objs[obj].shapes.insert(shape);
    }

    pub fn store_field(&mut self, obj: ObjId, name: Text) {
        let obj = self.find_obj(obj);
        self.changed |= self.objs[obj].stored.insert(name);
    }

    pub fn make_dict(&mut self, obj: ObjId) {
        let obj = self.find_obj(obj);
        if self.objs[obj].dict {
            return;
        }
        self.objs[obj].dict = true;
        self.changed = true;
        let value = self.objs[obj].value;
        for (_, node) in self.objs[obj].fields.clone() {
            self.unify(node, value);
        }
    }

    pub fn is_dict(&self, obj: ObjId) -> bool {
        self.objs[self.find_obj(obj)].dict
    }

    pub fn value(&self, obj: ObjId) -> NodeId {
        self.find(self.objs[self.find_obj(obj)].value)
    }

    /// The node of one key.
    pub fn field(&mut self, obj: ObjId, name: Text) -> NodeId {
        let obj = self.find_obj(obj);
        if self.objs[obj].dict {
            return self.value(obj);
        }
        if let Some((_, node)) = self.objs[obj].fields.iter().find(|(n, _)| *n == name) {
            return self.find(*node);
        }
        let node = self.node();
        self.objs[obj].fields.push((name, node));
        self.changed = true;
        node
    }

    pub fn fields(&self, obj: ObjId) -> &[(Text, NodeId)] {
        &self.objs[self.find_obj(obj)].fields
    }

    /// The keys that each kind of literal of an object has.
    pub fn shapes(&self, obj: ObjId) -> &BTreeSet<Shape> {
        &self.objs[self.find_obj(obj)].shapes
    }

    pub fn is_stored(&self, obj: ObjId, name: Text) -> bool {
        self.objs[self.find_obj(obj)].stored.contains(&name)
    }

    pub fn is_whole(&self, obj: ObjId) -> bool {
        self.objs[self.find_obj(obj)].whole
    }

    pub fn tell_apart(&mut self, node: NodeId) {
        if let Some(obj) = self.nodes[self.find(node)].obj {
            let obj = self.find_obj(obj);
            self.changed |= !std::mem::replace(&mut self.objs[obj].is_told_apart, true);
        }
    }

    /// The objects that need no memory of their own, since nobody could tell a copy from the
    /// original: they never change, and only variables and pawctions have them.
    pub fn passed_as_copies(&self) -> HashSet<ObjId> {
        let mut out: HashSet<ObjId> = (0..self.objs.len())
            .filter(|obj| {
                let obj = &self.objs[*obj];
                let is_known = obj.same.is_none() && !obj.dict && obj.shapes.len() == 1;
                let has_all = (obj.shapes.iter())
                    .all(|shape| obj.fields.iter().all(|(name, _)| shape.contains(name)));
                is_known && has_all && !obj.whole && !obj.is_told_apart && obj.stored.is_empty()
            })
            .collect();
        let mut keep = |node: NodeId| {
            if let Rep::Rec(obj) = self.rep(node) {
                out.remove(&obj);
            }
        };
        for (id, node) in self.nodes.iter().enumerate() {
            if node.same.is_none() && node.bits & NULL != 0 {
                keep(id);
            }
        }
        for arr in self.arrs.iter().filter(|arr| arr.same.is_none()) {
            keep(arr.item);
        }
        for obj in self.objs.iter().filter(|obj| obj.same.is_none()) {
            keep(obj.value);
            obj.fields.iter().for_each(|(_, node)| keep(*node));
        }
        out
    }

    /// Something shows, compares or goes through the whole of what is in here.
    pub fn use_whole(&mut self, node: NodeId) {
        let mut todo = vec![node];
        let mut seen = BTreeSet::new();
        while let Some(node) = todo.pop() {
            let node = self.find(node);
            if !seen.insert(node) {
                continue;
            }
            if let Some(arr) = self.nodes[node].arr {
                todo.push(self.item(arr));
            }
            if let Some(obj) = self.nodes[node].obj {
                let obj = self.find_obj(obj);
                self.changed |= !std::mem::replace(&mut self.objs[obj].whole, true);
                todo.push(self.value(obj));
                todo.extend(self.objs[obj].fields.iter().map(|(_, node)| *node));
            }
        }
    }

    /// Settles what can only be seen once every use of the objects is known: which keys may be
    /// missing, and which objects need to remember the order of theirs.
    pub fn settle_objects(&mut self) {
        for obj in 0..self.objs.len() {
            if self.objs[obj].same.is_some() || self.objs[obj].dict {
                continue;
            }
            let fields = &self.objs[obj].fields;
            let shapes = &self.objs[obj].shapes;
            let grows = self.objs[obj]
                .stored
                .iter()
                .any(|name| !shapes.iter().all(|shape| shape.contains(name)));
            if self.objs[obj].whole && (grows || shapes.len() > MOST_SHAPES) {
                self.make_dict(obj);
                continue;
            }
            let missing: Vec<NodeId> = fields
                .iter()
                .filter(|(name, _)| !shapes.iter().all(|shape| shape.contains(name)))
                .map(|(_, node)| *node)
                .collect();
            for node in missing {
                self.add(node, NULL);
            }
        }
    }

    // ---- Pawctions --------------------------------------------------------------------------

    pub fn new_fun(&mut self, params: Vec<NodeId>, ret: NodeId, itself: NodeId) -> FunId {
        self.funs.push(Fun {
            same: None,
            params,
            ret,
            itself,
            fns: BTreeSet::new(),
            used: false,
            dynamic: false,
        });
        self.funs.len() - 1
    }

    pub fn find_fun(&self, mut fun: FunId) -> FunId {
        while let Some(same) = self.funs[fun].same {
            fun = same;
        }
        fun
    }

    fn unify_funs(&mut self, a: FunId, b: FunId) {
        let (a, b) = (self.find_fun(a), self.find_fun(b));
        if a == b {
            return;
        }
        self.changed = true;
        self.funs[a].same = Some(b);
        let fns = std::mem::take(&mut self.funs[a].fns);
        self.funs[b].fns.extend(fns);
        self.funs[b].used |= self.funs[a].used;
        self.funs[b].dynamic |= self.funs[a].dynamic;
        let params = std::mem::take(&mut self.funs[a].params);
        for (i, node) in params.into_iter().enumerate() {
            let b = self.find_fun(b);
            match self.funs[b].params.get(i) {
                Some(&other) => self.unify(node, other),
                None => self.funs[b].params.push(node),
            }
        }
        self.unify(self.funs[a].ret, self.funs[b].ret);
        self.unify(self.funs[a].itself, self.funs[b].itself);
        let b = self.find_fun(b);
        if self.funs[b].dynamic {
            let Fun { ret, itself, .. } = self.funs[b];
            for node in self.funs[b].params.clone().into_iter().chain([ret, itself]) {
                self.add(node, ANY);
            }
        }
    }

    pub fn add_fun(&mut self, node: NodeId, fun: FunId) {
        let node = self.find(node);
        match self.nodes[node].fun {
            Some(other) => self.unify_funs(fun, other),
            None => self.nodes[node].fun = Some(fun),
        }
        self.add(node, FUN);
    }

    pub fn fun_of(&self, node: NodeId) -> Option<FunId> {
        self.nodes[self.find(node)].fun
    }

    pub fn add_fn(&mut self, fun: FunId, func: FnId) {
        let fun = self.find_fun(fun);
        self.changed |= self.funs[fun].fns.insert(func);
    }

    pub fn fns(&self, fun: FunId) -> &BTreeSet<FnId> {
        &self.funs[self.find_fun(fun)].fns
    }

    pub fn param(&mut self, fun: FunId, i: usize) -> NodeId {
        let fun = self.find_fun(fun);
        while self.funs[fun].params.len() <= i {
            let node = self.node();
            self.funs[fun].params.push(node);
            self.changed = true;
            if self.funs[fun].dynamic {
                self.add(node, ANY);
            }
        }
        self.find(self.funs[fun].params[i])
    }

    pub fn params(&self, fun: FunId) -> &[NodeId] {
        &self.funs[self.find_fun(fun)].params
    }

    pub fn ret(&self, fun: FunId) -> NodeId {
        self.find(self.funs[self.find_fun(fun)].ret)
    }

    pub fn itself(&self, fun: FunId) -> NodeId {
        self.find(self.funs[self.find_fun(fun)].itself)
    }

    pub fn is_dynamic(&self, fun: FunId) -> bool {
        self.funs[self.find_fun(fun)].dynamic
    }

    pub fn is_used(&self, fun: FunId) -> bool {
        self.funs[self.find_fun(fun)].used
    }

    pub fn use_result(&mut self, fun: FunId) {
        let fun = self.find_fun(fun);
        self.changed |= !std::mem::replace(&mut self.funs[fun].used, true);
    }
}
