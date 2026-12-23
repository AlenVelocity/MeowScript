interface Array<T> {
    length: number;
    [n: number]: T;
    push(...items: T[]): number;
    map<U>(change: (item: T, index: number) => U): U[];
    filter<S extends T>(keep: (item: T) => item is S): S[];
}
interface Boolean {}
interface CallableFunction {}
interface Function {}
interface IArguments {}
interface NewableFunction {}
interface Number { toFixed(digits?: number): string }
interface Object {}
interface RegExp {}
interface String { toUpperCase(): string; length: number }
type Partial<T> = { [K in keyof T]?: T[K] };
