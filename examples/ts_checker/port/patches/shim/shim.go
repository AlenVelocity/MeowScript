// Package shim has the parts of Go's library that the checker needs, in Go that the translator can
// write in MeowScript.
package shim

import "iter"

// Same is whether two are one and the same slice.
func Same[S ~[]E, E any](a, b S) bool { return false }

func Slices_Contains[S ~[]E, E comparable](s S, v E) bool {
	return Slices_Index(s, v) >= 0
}

func Slices_Index[S ~[]E, E comparable](s S, v E) int {
	for i, x := range s {
		if x == v {
			return i
		}
	}
	return -1
}

func Slices_ContainsFunc[S ~[]E, E any](s S, f func(E) bool) bool {
	return Slices_IndexFunc(s, f) >= 0
}

func Slices_IndexFunc[S ~[]E, E any](s S, f func(E) bool) int {
	for i, x := range s {
		if f(x) {
			return i
		}
	}
	return -1
}

func Slices_Clone[S ~[]E, E any](s S) S {
	return append(S(nil), s...)
}

func Slices_Compact[S ~[]E, E comparable](s S) S {
	var out S
	for i, x := range s {
		if i == 0 || x != s[i-1] {
			out = append(out, x)
		}
	}
	return out
}

func Slices_Delete[S ~[]E, E any](s S, from, to int) S {
	n := len(s) - (to - from)
	for i := from; i < n; i++ {
		s[i] = s[i+to-from]
	}
	s = s[:n]
	return s
}

func Slices_Insert[S ~[]E, E any](s S, at int, v ...E) S {
	n := len(v)
	s = append(s, v...)
	for i := len(s) - 1; i >= at+n; i-- {
		s[i] = s[i-n]
	}
	for i := range n {
		s[at+i] = v[i]
	}
	return s
}

func Slices_Concat[S ~[]E, E any](parts ...S) S {
	var out S
	for _, p := range parts {
		out = append(out, p...)
	}
	return out
}

func Slices_Repeat[S ~[]E, E any](s S, count int) S {
	var out S
	for range count {
		out = append(out, s...)
	}
	return out
}

func Slices_Equal[S ~[]E, E comparable](a, b S) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func Slices_EqualFunc[S1 ~[]E1, S2 ~[]E2, E1, E2 any](a S1, b S2, same func(E1, E2) bool) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !same(a[i], b[i]) {
			return false
		}
	}
	return true
}

func Slices_Compare[S ~[]E, E ~string | ~int | ~int32](a, b S) int {
	for i := range a {
		if i >= len(b) {
			return 1
		}
		if a[i] < b[i] {
			return -1
		}
		if a[i] > b[i] {
			return 1
		}
	}
	if len(a) < len(b) {
		return -1
	}
	return 0
}

func Slices_BinarySearchFunc[S ~[]E, E, T any](s S, target T, compare func(E, T) int) (int, bool) {
	low, high := 0, len(s)
	for low < high {
		middle := (low + high) >> 1
		if compare(s[middle], target) < 0 {
			low = middle + 1
		} else {
			high = middle
		}
	}
	return low, low < len(s) && compare(s[low], target) == 0
}

func Slices_SortFunc[S ~[]E, E any](s S, compare func(a, b E) int) {
	Slices_SortStableFunc(s, compare)
}

func Slices_SortStableFunc[S ~[]E, E any](s S, compare func(a, b E) int) {
	n := len(s)
	for i := 1; i < n && i < 12; i++ {
		x := s[i]
		j := i - 1
		for j >= 0 && compare(s[j], x) > 0 {
			s[j+1] = s[j]
			j--
		}
		s[j+1] = x
	}
	if n <= 12 {
		return
	}
	from := Slices_Clone(s)
	to := Slices_Clone(s)
	for width := 1; width < n; width *= 2 {
		for start := 0; start < n; start += 2 * width {
			middle := min(start+width, n)
			end := min(start+2*width, n)
			a, b := start, middle
			for i := start; i < end; i++ {
				if a < middle && (b >= end || compare(from[a], from[b]) <= 0) {
					to[i] = from[a]
					a++
				} else {
					to[i] = from[b]
					b++
				}
			}
		}
		other := from
		from = to
		to = other
	}
	for i := range n {
		s[i] = from[i]
	}
}

func Slices_Sorted[E ~string | ~int](seq iter.Seq[E]) []E {
	s := Slices_Collect(seq)
	Slices_SortStableFunc(s, func(a, b E) int {
		if a < b {
			return -1
		}
		if a > b {
			return 1
		}
		return 0
	})
	return s
}

func Slices_Collect[E any](seq iter.Seq[E]) []E {
	var out []E
	seq(func(x E) bool {
		out = append(out, x)
		return true
	})
	return out
}

func Slices_AppendSeq[S ~[]E, E any](s S, seq iter.Seq[E]) S {
	seq(func(x E) bool {
		s = append(s, x)
		return true
	})
	return s
}

func Slices_Values[S ~[]E, E any](s S) iter.Seq[E] {
	return func(yield func(E) bool) {
		for _, x := range s {
			if !yield(x) {
				return
			}
		}
	}
}

func Slices_Backward[S ~[]E, E any](s S) iter.Seq2[int, E] {
	return func(yield func(int, E) bool) {
		for i := len(s) - 1; i >= 0; i-- {
			if !yield(i, s[i]) {
				return
			}
		}
	}
}

func Maps_Keys[M ~map[K]V, K comparable, V any](m M) iter.Seq[K] {
	return func(yield func(K) bool) {
		for k := range m {
			if !yield(k) {
				return
			}
		}
	}
}

func Maps_Copy[M1 ~map[K]V, M2 ~map[K]V, K comparable, V any](to M1, from M2) {
	for k, v := range from {
		to[k] = v
	}
}

func Maps_Clone[M ~map[K]V, K comparable, V any](m M) M {
	if m == nil {
		return nil
	}
	out := make(M)
	for k, v := range m {
		out[k] = v
	}
	return out
}

func Sync_OnceValue[T any](f func() T) func() T {
	done := false
	var value T
	return func() T {
		if !done {
			done = true
			value = f()
		}
		return value
	}
}

func Cmp_Compare[T ~string | ~int | ~int32 | ~uint32 | ~uint64 | ~uint8 | ~float64](a, b T) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

func Strings_Compare(a, b string) int {
	if a < b {
		return -1
	}
	if a > b {
		return 1
	}
	return 0
}

func Strings_CutPrefix(s, prefix string) (string, bool) {
	if len(s) >= len(prefix) && s[:len(prefix)] == prefix {
		return s[len(prefix):], true
	}
	return s, false
}

func Strings_Cut(s, sep string) (string, string, bool) {
	at := Strings_Index(s, sep)
	if at < 0 {
		return s, "", false
	}
	return s[:at], s[at+len(sep):], true
}

func Strings_Index(s, sub string) int { return 0 }

func Strings_IndexByte(s string, c byte) int {
	for i := range len(s) {
		if s[i] == c {
			return i
		}
	}
	return -1
}

func Strings_LastIndexByte(s string, c byte) int {
	for i := len(s) - 1; i >= 0; i-- {
		if s[i] == c {
			return i
		}
	}
	return -1
}

func Strings_LastIndex(s, sub string) int {
	for i := len(s) - len(sub); i >= 0; i-- {
		if s[i:i+len(sub)] == sub {
			return i
		}
	}
	return -1
}

func Strings_IndexAny(s, any string) int {
	for i := range len(s) {
		if Strings_IndexByte(any, s[i]) >= 0 {
			return i
		}
	}
	return -1
}

func Strings_ContainsAny(s, any string) bool { return Strings_IndexAny(s, any) >= 0 }

func Strings_ContainsRune(s string, c rune) bool {
	for i := range len(s) {
		if rune(s[i]) == c {
			return true
		}
	}
	return false
}

func Strings_ContainsFunc(s string, f func(rune) bool) bool {
	for i := range len(s) {
		if f(rune(s[i])) {
			return true
		}
	}
	return false
}

func Strings_TrimLeft(s, any string) string {
	from := 0
	for from < len(s) && Strings_IndexByte(any, s[from]) >= 0 {
		from++
	}
	return s[from:]
}

func Strings_TrimRight(s, any string) string {
	end := len(s)
	for end > 0 && Strings_IndexByte(any, s[end-1]) >= 0 {
		end--
	}
	return s[:end]
}

func Strings_TrimSuffix(s, suffix string) string {
	if len(s) >= len(suffix) && s[len(s)-len(suffix):] == suffix {
		return s[:len(s)-len(suffix)]
	}
	return s
}

func Strings_TrimPrefix(s, prefix string) string {
	if len(s) >= len(prefix) && s[:len(prefix)] == prefix {
		return s[len(prefix):]
	}
	return s
}

func Strings_TrimFunc(s string, f func(rune) bool) string {
	from, end := 0, len(s)
	for from < end && f(rune(s[from])) {
		from++
	}
	for end > from && f(rune(s[end-1])) {
		end--
	}
	return s[from:end]
}

func Strings_EqualFold(a, b string) bool { return Strings_ToLower(a) == Strings_ToLower(b) }

func Strings_ToLower(s string) string { return s }

// Intern gives the number of a list, which is the same for every list with the same items.
func Intern(parts []int) int { return 0 }

// WithPart adds to the parts of a key, in a list that a key before it was made in if there's one.
// InternAndKeep keeps the list for the next key.
func WithPart(parts []int, part int) []int { return nil }

func InternAndKeep(parts []int) int { return 0 }

func InternName(s string) int { return 0 }

func Number(n int) string                { return "" }
func Exists(path string) bool            { return false }
func ReadFile(path string) string        { return "" }
func ReadDirectory(path string) []string { return nil }

// FullPath gives where a file really is.
func FullPath(path string) string { return "" }

// Hex4 writes a number with four hexadecimal digits.
func Hex4(n int) string {
	out := ""
	for i := 12; i >= 0; i -= 4 {
		d := n >> i & 15
		out += "0123456789ABCDEF"[d : d+1]
	}
	return out
}

func WithoutExtension(path string) string {
	for _, e := range []string{".d.ts", ".d.mts", ".d.cts", ".tsx", ".ts", ".mts", ".cts"} {
		if short := Strings_TrimSuffix(path, e); short != path {
			return short
		}
	}
	return path
}

func Unquoted(s string) string {
	if len(s) > 1 && s[0] == '"' {
		return s[1 : len(s)-1]
	}
	return s
}

// PathBetween is what a file writes to import another.
func PathBetween(from, to string) string {
	to = WithoutExtension(to)
	if at := Strings_LastIndex(to, "/node_modules/"); at >= 0 {
		return Strings_TrimPrefix(Strings_TrimSuffix(to[at+14:], "/index"), "@types/")
	}
	same := 0
	for i := 0; i < len(from) && i < len(to) && from[i] == to[i]; i++ {
		if from[i] == '/' {
			same = i + 1
		}
	}
	up := ""
	for i := same; i < len(from); i++ {
		if from[i] == '/' {
			up += "../"
		}
	}
	if up == "" {
		up = "./"
	}
	return up + to[same:]
}

func Maps_Values[M ~map[K]V, K comparable, V any](m M) iter.Seq[V] {
	return func(yield func(V) bool) {
		for _, v := range m {
			if !yield(v) {
				return
			}
		}
	}
}

// FileNumber is the number of the file that a node is in.
func FileNumber[N any](node N) int { return 0 }

// How many nodes a file has.
func NodeCount(fileNumber int) int { return 0 }

// Square roots are written by hand.
func LoadPenalty(edges int, count int, total int) float64                             { return 0 }
func BestShare(loads []int, neighbors []int, weight int, most int, alpha float64) int { return 0 }
