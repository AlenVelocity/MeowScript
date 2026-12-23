package binder

func getBinder() *Binder {
	b := &Binder{}
	b.bindFunc = b.bind
	return b
}

func putBinder(b *Binder) {}
