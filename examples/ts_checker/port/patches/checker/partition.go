package checker

import (
	"slices"

	"github.com/microsoft/TypeScript/tsc/internal/ast"
	"github.com/microsoft/TypeScript/tsc/internal/shim"
)

// Which checker gets which file: compiler/checkerpool.go, for the files that are checked at all.

// Shares splits files among checkers. Files that import each other go together if that keeps the
// shares about the same, for each checker works out the types that it needs for itself.
func (p *Project) Shares(count int) [][]*ast.SourceFile {
	var files []*ast.SourceFile
	places := make(map[string]int)
	for _, file := range p.files {
		if !p.SkipsChecking(file) {
			places[string(file.FileName())] = len(files) + 1
			files = append(files, file)
		}
	}
	shares := make([][]*ast.SourceFile, max(1, min(count, len(files))))
	if len(shares) == 1 {
		shares[0] = files
		return shares
	}

	total, declarations, imports := 0, 0, 0
	var weights []int
	for _, file := range files {
		weight := max(shim.NodeCount(shim.FileNumber(file))+len(file.Text())/100, 1)
		weights = append(weights, weight)
		total += weight
		imports += len(file.Imports())
		if file.IsDeclarationFile {
			declarations += weight
		}
	}
	sourceFirst := declarations*len(shares)*2 <= total
	sourceWeight, penaltyMultiplier := 1, 1
	if sourceFirst {
		penaltyMultiplier = 12
	} else if len(shares) >= 4 {
		sourceWeight, penaltyMultiplier = 4, 16
	}
	importWeight := 0
	if imports > 0 {
		importWeight = max(((total-declarations)*sourceWeight+declarations)/imports, 1)
	}
	total = 0
	maxWeight := 0
	for i, file := range files {
		if !file.IsDeclarationFile {
			weights[i] *= sourceWeight
		}
		weights[i] += len(file.Imports()) * importWeight
		total += weights[i]
		maxWeight = max(maxWeight, weights[i])
	}

	near := make([][]int, len(files))
	edges := 0
	for i, file := range files {
		for _, path := range p.needs[string(file.FileName())] {
			if other := places[path] - 1; other >= 0 && other != i {
				near[i] = append(near[i], other)
				near[other] = append(near[other], i)
				edges++
			}
		}
	}

	var order []int
	for i := range files {
		order = append(order, i)
	}
	if sourceFirst {
		slices.SortStableFunc(order, func(a int, b int) int {
			if files[a].IsDeclarationFile != files[b].IsDeclarationFile {
				if files[a].IsDeclarationFile {
					return 1
				}
				return -1
			}
			return weights[b] - weights[a]
		})
	}

	average := (total + len(shares) - 1) / len(shares)
	most := max(maxWeight, average+average/100)
	alpha := shim.LoadPenalty(penaltyMultiplier*edges, len(shares), total)
	loads := make([]int, len(shares))
	neighbors := make([]int, len(shares))
	owner := make([]int, len(files))
	for _, i := range order {
		for k := range neighbors {
			neighbors[k] = 0
		}
		for _, other := range near[i] {
			if owner[other] > 0 {
				neighbors[owner[other]-1]++
			}
		}
		k := shim.BestShare(loads, neighbors, weights[i], most, alpha)
		owner[i] = k + 1
		loads[k] += weights[i]
	}
	for i, file := range files {
		shares[owner[i]-1] = append(shares[owner[i]-1], file)
	}
	return shares
}
