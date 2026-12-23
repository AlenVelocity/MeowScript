export interface Cat { name: string; lives: number; toys?: string[] }
export type Mood = { kind: "asleep"; since: number } | { kind: "hungry"; wants: string };
export function describe(mood: Mood): string {
    switch (mood.kind) {
        case "asleep": return mood.since.toFixed();
        case "hungry": return mood.wants.toUpperCase();
    }
}
export const isCat = (it: unknown): it is Cat => true;
export function update<T>(old: T, change: Partial<T>): T { return old; }
export function wake(mood: Mood): number { return mood.since; }
