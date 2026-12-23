//! Where the keys of an object go in its memory.
//!
//! Objects that can be in the same spot share a type, and a syntax tree has a hundred kinds of
//! them. So each kind of literal, a shape, gets room for its own keys only. A key has the same
//! place in every shape that has it, and keys that are never together can have the same one. What
//! tells them apart is the number of the shape, which comes first.
//!
//! A shape may be given a key later that only others have from the start. Those keys get no room,
//! for it hardly ever happens. The shape has a pointer to where they are if it does.

use crate::hir::Text;
use crate::types::{NodeId, ObjId, Rep, Shape, Types};
use std::collections::HashMap;

pub struct Layout {
    pub shapes: Vec<Shape>,
    /// How many bytes an object of each shape takes.
    pub sizes: Vec<usize>,
    /// Whether objects have the number of their shape.
    pub tagged: bool,
    pub places: HashMap<Text, Place>,
    pub late: Option<Late>,
}

/// Keys that some shapes only get later.
pub struct Late {
    /// Where the pointer to them is, in the shapes that have one.
    pub offset: usize,
    pub shapes: Vec<usize>,
    /// Where each of them is, seen from there.
    pub places: Vec<(Text, NodeId, usize)>,
    pub size: usize,
}

pub struct Place {
    pub node: NodeId,
    pub offset: usize,
    /// The shapes that have room for it. `None` if all of them do.
    pub only_in: Option<Vec<usize>>,
}

/// How many bytes a whole number needs.
pub fn bytes_of_int(types: &Types, node: NodeId) -> usize {
    match types.reach.get(&types.find(node)) {
        Some(reach) if *reach < 32_768.0 => 2,
        Some(reach) if *reach < 2_147_483_648.0 => 4,
        _ => 8,
    }
}

/// How many bytes a value takes inside a furrball or an object.
pub fn bytes_of(types: &Types, node: NodeId) -> usize {
    match types.rep(node) {
        Rep::Bool => 2,
        Rep::Letter => 4,
        Rep::Int => bytes_of_int(types, node),
        Rep::Num | Rep::Str | Rep::Arr(_) | Rep::Rec(_) | Rep::Dict(_) => 8,
        Rep::Fun(_) | Rep::Any => 16,
    }
}

struct Key {
    name: Text,
    node: NodeId,
    size: usize,
    shapes: Vec<usize>,
    stored: bool,
    always: bool,
}

/// Stands for the pointer to the keys that come later.
const LATE: Text = Text::MAX;

pub fn layout(types: &Types, obj: ObjId) -> Layout {
    let shapes: Vec<Shape> = types.shapes(obj).iter().cloned().collect();
    let mut holders: HashMap<Text, Vec<usize>> = HashMap::new();
    for (i, shape) in shapes.iter().enumerate() {
        for name in shape {
            holders.entry(*name).or_default().push(i);
        }
    }
    let keys = types.fields(obj).iter().filter_map(|(name, node)| {
        let shapes = holders.remove(name).unwrap_or_default();
        let stored = types.is_stored(obj, *name);
        // One that is only ever looked for is never there.
        (stored || !shapes.is_empty()).then(|| Key {
            name: *name,
            node: *node,
            size: bytes_of(types, *node),
            always: (stored && shapes.is_empty()) || shapes.len() == types.shapes(obj).len(),
            stored,
            shapes,
        })
    });
    let mut keys: Vec<Key> = keys.collect();
    let whole = types.is_whole(obj);
    if shapes.len() > 1 && shapes.len() <= crate::types::MOST_SHAPES {
        let is_late = |key: &&Key| key.stored && !key.always;
        let lacks_some = |i: &usize| {
            keys.iter()
                .filter(is_late)
                .any(|key| !key.shapes.contains(i))
        };
        let late: Vec<usize> = (0..shapes.len()).filter(lacks_some).collect();
        let tight = place(&mut keys, &shapes, &late, true);
        let roomy: usize = keys.iter().map(|key| key.size).sum();
        let average = tight.sizes.iter().sum::<usize>() / shapes.len();
        // Looking at the shape takes time, so it has to be worth it.
        if whole || (roomy > 48 && average * 5 <= roomy * 4) {
            return tight;
        }
    }
    keys.iter_mut().for_each(|key| key.always = true);
    place(&mut keys, &shapes, &[], false)
}

/// `late` has the shapes that need a pointer to keys that come later.
fn place(keys: &mut Vec<Key>, shapes: &[Shape], late: &[usize], tagged: bool) -> Layout {
    if !late.is_empty() {
        keys.push(Key {
            name: LATE,
            node: 0,
            size: 8,
            shapes: late.to_vec(),
            stored: false,
            always: late.len() == shapes.len(),
        });
    }
    keys.sort_by_key(|key| {
        let rarity = usize::MAX - key.shapes.len();
        (!key.always, usize::MAX - key.size, rarity, key.name)
    });
    // The bytes that are taken in every shape, and in each.
    let mut taken: Vec<Vec<bool>> = vec![Vec::new(); shapes.len().max(1)];
    let is_free = |taken: &[bool], from: usize, size: usize| {
        let end = taken.len().min(from + size);
        from >= end || !taken[from..end].contains(&true)
    };
    let take = |taken: &mut Vec<bool>, from: usize, size: usize| {
        if taken.len() < from + size {
            taken.resize(from + size, false);
        }
        taken[from..from + size].fill(true);
    };
    if tagged {
        taken.iter_mut().for_each(|taken| take(taken, 0, 2));
    }
    let all: Vec<usize> = (0..taken.len()).collect();
    let mut places = HashMap::new();
    for key in keys.iter() {
        let within = if key.always { &all } else { &key.shapes };
        let align = key.size.min(8);
        let mut offset = 0;
        while !within.iter().all(|i| is_free(&taken[*i], offset, key.size)) {
            offset += align;
        }
        for i in within {
            take(&mut taken[*i], offset, key.size);
        }
        let place = Place {
            node: key.node,
            offset,
            only_in: (!key.always).then(|| key.shapes.clone()),
        };
        places.insert(key.name, place);
    }
    let pointer = places.remove(&LATE);
    let shapes_with_pointer = late.to_vec();
    keys.retain(|key| key.name != LATE);
    let late = pointer.map(|pointer| {
        let mut size: usize = 0;
        let late = keys.iter().filter(|key| key.stored && !key.always);
        let places = late.map(|key| {
            let offset = size.next_multiple_of(key.size.min(8));
            size = offset + key.size;
            (key.name, key.node, offset)
        });
        Late {
            offset: pointer.offset,
            shapes: shapes_with_pointer,
            places: places.collect(),
            size,
        }
    });
    let size = |taken: &Vec<bool>| taken.len().next_multiple_of(8).max(8);
    Layout {
        shapes: shapes.to_vec(),
        sizes: taken.iter().map(size).collect(),
        tagged,
        places,
        late,
    }
}
