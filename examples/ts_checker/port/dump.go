package main

import (
	"fmt"
	"os"
	"sort"
	"strings"
)

func (g *gen) dumpChildren() {
	f, _ := os.Create(os.Getenv("CHILDREN"))
	defer f.Close()
	for _, s := range sortedKeys(g.childAt) {
		at := g.childAt[s]
		names := sortedKeys(at)
		sort.Slice(names, func(i, j int) bool { return at[names[i]] < at[names[j]] })
		fmt.Fprintln(f, s, "["+strings.Join(g.structKinds[s], " ")+"]", strings.Join(names, " "))
	}
}
