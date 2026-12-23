package core

import "github.com/microsoft/TypeScript/tsc/internal/shim"

func Same[T any](s1 []T, s2 []T) bool {
	return len(s1) == len(s2) && (len(s1) == 0 || shim.Same(s1, s2))
}

type PagedLinkStore[V any] struct {
	pages [][]*V
}

func (s *PagedLinkStore[V]) Get(key uint64) *V {
	at := int(key >> LinkPageShift)
	for len(s.pages) <= at {
		s.pages = append(s.pages, nil)
	}
	if s.pages[at] == nil {
		s.pages[at] = make([]*V, LinkPageSize)
	}
	page := s.pages[at]
	link := page[key&LinkPageMask]
	if link == nil {
		link = new(V)
		page[key&LinkPageMask] = link
	}
	return link
}

func (s *PagedLinkStore[V]) TryGet(key uint64) *V {
	at := int(key >> LinkPageShift)
	if at >= len(s.pages) || s.pages[at] == nil {
		return nil
	}
	return s.pages[at][key&LinkPageMask]
}
