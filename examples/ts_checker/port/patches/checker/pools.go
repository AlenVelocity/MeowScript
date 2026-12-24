package checker

// What's used again is emptied in place, so that its lists don't have to grow again.

func (c *Checker) putRelater(r *Relater) {
	r.maybeKeysSet.Clear()
	r.relation = nil
	r.errorNode = nil
	r.errorChain = nil
	r.relatedInfo = nil
	r.maybeKeys = r.maybeKeys[:0]
	r.sourceStack = r.sourceStack[:0]
	r.targetStack = r.targetStack[:0]
	r.maybeCount = 0
	r.sourceDepth = 0
	r.targetDepth = 0
	r.expandingFlags = 0
	r.overflow = false
	r.relationCount = 0
	r.next = c.freeRelater
	c.freeRelater = r
}

func (c *Checker) putFlowState(f *FlowState) {
	f.reference = nil
	f.declaredType = nil
	f.initialType = nil
	f.flowContainer = nil
	f.refKey = 0
	f.depth = 0
	f.sharedFlowStart = 0
	f.reduceLabels = f.reduceLabels[:0]
	f.next = c.freeFlowState
	c.freeFlowState = f
}

func (c *Checker) putInferenceState(n *InferenceState) {
	n.visited.clear()
	n.inferences = nil // these are the caller's
	n.originalSource = nil
	n.originalTarget = nil
	n.priority = 0
	n.inferencePriority = 0
	n.contravariant = false
	n.bivariant = false
	n.expandingFlags = 0
	n.propagationType = nil
	n.sourceStack = n.sourceStack[:0]
	n.targetStack = n.targetStack[:0]
	n.next = c.freeinferenceState
	c.freeinferenceState = n
}

func (c *Checker) getTemporaryTypeSet() *temporaryTypeSet {
	set := c.freeTypeSets
	if set == nil {
		set = &temporaryTypeSet{}
		set.values = []*Type{}
		return set
	}
	c.freeTypeSets = set.next
	set.next = nil
	return set
}

func (c *Checker) releaseTemporaryTypeSet(set *temporaryTypeSet) {
	if len(set.values) > 4096 {
		set.values = []*Type{}
		set.valuesByKey = nil
	} else {
		set.values = set.values[:0]
		clear(set.valuesByKey)
	}
	set.next = c.freeTypeSets
	c.freeTypeSets = set
}

// partOfSignatures gives the list itself if that's all of it. Nobody changes these.
func partOfSignatures(list []*Signature, from int, to int) []*Signature {
	if from == to {
		return nil
	}
	if from == 0 && to == len(list) {
		return list
	}
	return list[from:to]
}
