//! Decides which numbers can be kept as 64-bit whole numbers. MeowScript's numbers are doubles,
//! which stop being exact at 2^53, so a number may only be whole here if it can't get there.
//!
//! One that goes up by a little at a time, such as a position in a text, would need years. Adding
//! up numbers that are large themselves, or multiplying again and again, gets there in no time, so
//! those stay doubles.

use crate::types::{INT, NULL, NUM, NodeId, Types};
use std::collections::{HashMap, HashSet};

/// Something that is known about the size of the whole numbers in a node, always the last one.
pub enum Fact {
    AtMost(NodeId, f64),
    /// It counts up from 0.
    Counter(NodeId),
    Same(NodeId, NodeId),
    Below(NodeId, NodeId),
    /// The sum or difference, with the id of the expression.
    Sum(NodeId, NodeId, NodeId, usize),
    Product(NodeId, NodeId, NodeId),
    /// `&` or `^`.
    Bits(NodeId, NodeId, NodeId),
    /// `|`.
    Or(NodeId, NodeId, NodeId),
    /// Times two to the power of this.
    Scaled(NodeId, f64, NodeId),
}

pub struct Judged {
    /// Nodes that can't be whole numbers after all.
    pub too_big: Vec<NodeId>,
    pub checked: HashSet<usize>,
    /// How far from 0 each node can be.
    pub most: HashMap<NodeId, f64>,
}

pub const EXACT: f64 = 9_007_199_254_740_992.0;
/// As far as anything counts: a step each nanosecond would take days.
const COUNTED: f64 = 281_474_976_710_656.0;
/// The largest step that something may count in, and the largest that needs no check.
const LARGEST_STEP: f64 = 4_294_967_296.0;
const SMALL_STEP: f64 = 1024.0;

pub fn judge(types: &Types, facts: Vec<Fact>, flows: Vec<(NodeId, NodeId)>) -> Judged {
    let find = |node: &NodeId| types.find(*node);
    let is_int = |node: NodeId| types.bits(node) & !NULL == INT;
    // The facts about each node, and the nodes that it depends on.
    let mut about: HashMap<NodeId, Vec<Fact>> = HashMap::new();
    for (from, to) in flows {
        let (from, to) = (find(&from), find(&to));
        if from != to {
            about.entry(to).or_default().push(Fact::Same(from, to));
        }
    }
    for fact in facts {
        let (fact, to) = match fact {
            Fact::AtMost(to, most) => (Fact::AtMost(find(&to), most), to),
            Fact::Counter(to) => (Fact::Counter(find(&to)), to),
            Fact::Same(a, to) => (Fact::Same(find(&a), find(&to)), to),
            Fact::Below(a, to) => (Fact::Below(find(&a), find(&to)), to),
            Fact::Sum(a, b, to, id) => (Fact::Sum(find(&a), find(&b), find(&to), id), to),
            Fact::Product(a, b, to) => (Fact::Product(find(&a), find(&b), find(&to)), to),
            Fact::Bits(a, b, to) => (Fact::Bits(find(&a), find(&b), find(&to)), to),
            Fact::Or(a, b, to) => (Fact::Or(find(&a), find(&b), find(&to)), to),
            Fact::Scaled(a, by, to) => (Fact::Scaled(find(&a), by, find(&to)), to),
        };
        about.entry(find(&to)).or_default().push(fact);
    }
    about.retain(|node, _| is_int(*node));

    let mut judged = Judged {
        too_big: Vec::new(),
        checked: HashSet::new(),
        most: HashMap::new(),
    };
    // Nodes that depend on one that is too big, which are judged once that one has changed.
    let mut unsettled: HashSet<NodeId> = HashSet::new();
    for group in groups(&about) {
        let inside: HashSet<NodeId> = group.iter().copied().collect();
        let size = |node: NodeId| match is_int(node) {
            true => judged.most.get(&node).copied().unwrap_or(f64::INFINITY),
            false => f64::INFINITY,
        };
        let own = |node: &NodeId| inside.contains(node);
        let facts = group.iter().filter_map(|node| about.get(node)).flatten();
        let mut limit: f64 = 0.0;
        let (mut counts, mut rounds, mut spare, mut waits) = (false, false, 1.0, false);
        let mut worked_out = Vec::new();
        let mut failed = Vec::new();
        let mut checked = Vec::new();
        for fact in facts {
            for node in depends_on(fact) {
                waits |= unsettled.contains(&node);
            }
            if let Fact::Sum(.., to, _)
            | Fact::Product(.., to)
            | Fact::Bits(.., to)
            | Fact::Or(.., to)
            | Fact::Scaled(.., to)
            | Fact::Same(_, to) = fact
            {
                worked_out.push(*to);
            }
            match fact {
                Fact::AtMost(_, n) => limit = limit.max(*n),
                Fact::Counter(_) => counts = true,
                Fact::Same(a, _) | Fact::Below(a, _) => {
                    if !own(a) {
                        limit = limit.max(size(*a));
                    }
                }
                Fact::Sum(a, b, to, id) => {
                    let step = match (own(a), own(b)) {
                        (true, true) => f64::INFINITY,
                        (true, false) => size(*b),
                        (false, true) => size(*a),
                        (false, false) => {
                            limit = limit.max(size(*a) + size(*b));
                            continue;
                        }
                    };
                    counts = true;
                    if step > LARGEST_STEP {
                        failed.push(*to);
                    } else if step > SMALL_STEP {
                        checked.push(*id);
                    }
                }
                Fact::Product(a, b, to) => match own(a) || own(b) {
                    true => failed.push(*to),
                    false => limit = limit.max(size(*a) * size(*b)),
                },
                Fact::Scaled(a, by, to) => match own(a) {
                    true => failed.push(*to),
                    false => limit = limit.max(size(*a) * by.exp2()),
                },
                Fact::Bits(a, b, _) | Fact::Or(a, b, _) => {
                    rounds = true;
                    if matches!(fact, Fact::Bits(..)) {
                        spare = 0.0;
                    }
                    for node in [a, b] {
                        if !own(node) {
                            limit = limit.max(size(*node));
                        }
                    }
                }
            }
        }
        if waits {
            unsettled.extend(&group);
            continue;
        }
        if rounds && limit.is_finite() {
            // These set bits up to the highest one that either has. Below 0, `&` and `^` can get to
            // one more than that: -3 & -2 is -4.
            limit = (limit + 1.0).log2().ceil().exp2() - spare;
        }
        if counts {
            limit = limit.max(COUNTED);
        }
        if limit > EXACT || limit.is_nan() {
            failed.extend(worked_out);
        }
        if failed.is_empty() {
            judged.checked.extend(checked);
            judged.most.extend(group.iter().map(|node| (*node, limit)));
        } else {
            unsettled.extend(&group);
            judged.too_big.extend(failed);
        }
    }
    debug_assert!(judged.too_big.iter().all(|n| types.bits(*n) & NUM == 0));
    judged
}

fn depends_on(fact: &Fact) -> impl Iterator<Item = NodeId> {
    let (a, b) = match fact {
        Fact::AtMost(..) | Fact::Counter(_) => (None, None),
        Fact::Same(a, _) | Fact::Below(a, _) | Fact::Scaled(a, ..) => (Some(*a), None),
        Fact::Sum(a, b, ..) | Fact::Product(a, b, _) | Fact::Bits(a, b, _) | Fact::Or(a, b, _) => {
            (Some(*a), Some(*b))
        }
    };
    a.into_iter().chain(b)
}

/// The nodes that depend on each other in circles, each group after the ones that it depends on.
/// This is Tarjan's algorithm, with a stack of its own.
fn groups(about: &HashMap<NodeId, Vec<Fact>>) -> Vec<Vec<NodeId>> {
    let mut names: Vec<NodeId> = about.keys().copied().collect();
    names.sort_unstable();
    let edges: HashMap<NodeId, Vec<NodeId>> = names
        .iter()
        .map(|node| (*node, about[node].iter().flat_map(depends_on).collect()))
        .collect();
    crate::groups(&names, |node| {
        edges.get(&node).map_or(&[], |e| e.as_slice())
    })
}
