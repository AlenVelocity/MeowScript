// What every compiled program starts with: memory, whiskers, furrballs, objects, errors and the
// built-in pawctions. The compiler writes the program itself after this.
#include <dirent.h>
#include <fcntl.h>
#include <math.h>
#include <poll.h>
#include <pthread.h>
#include <setjmp.h>
#include <signal.h>
#include <stdarg.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <time.h>
#include <unistd.h>
#include <errno.h>
#ifdef __ARM_NEON
#include <arm_neon.h>
#endif

#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)
#define COLD __attribute__((cold, noinline))
#define DEAD __attribute__((cold, noinline, noreturn))
#define INLINE static inline __attribute__((always_inline))
#define MAYBE_UNUSED __attribute__((unused))

// ---- Values ----------------------------------------------------------------------------------
//
// A variable is stored as whatever the compiler found that it holds. Each of these has one value
// to spare, which stands for mew:
//
//     boolean        Bool     2
//     whole number   int64_t  INT_MEW
//     number         double   one particular NaN
//     one letter     Letter   LETTER_MEW, and "" is LETTER_NONE
//     whiskers       Str *    NULL
//     furrball       Arr *    NULL
//     object         a struct of its own, or Dict *, NULL
//     pawction       Fn       no `info`
//     anything       V        T_MEW
//
// Inside furrballs and objects, whole numbers that are sure to fit take 4 or 2 bytes.
//
// A Bool isn't a `char`, since C lets those alias everything.
typedef int16_t Bool;
typedef int32_t Letter;

#define BOOL_MEW 2
#define INT_MEW INT64_MIN
#define LETTER_NONE (-1)
#define LETTER_MEW (-2)
#define NUM_MEW_BITS 0x7ff8000000006d65ull

// Text with room behind it, which only the thread that made it may use.
typedef struct Buf {
    uint32_t cap, used, owner;
    uint8_t data[];
} Buf;

// `MORE` is for a LongStr.
enum { ASCII = 1, CONSTANT = 2, MORE = 4 };

// `p` may point into the text of other whiskers. `chars` is the length in characters.
typedef struct Str {
    const uint8_t *p;
    uint32_t len, chars;
    uint32_t hash, flags;
} Str;

// `more` is the Buf that the text ends in, or 1 more than what `mw_make_letters` made.
typedef struct LongStr {
    Str str;
    uintptr_t more;
} LongStr;

typedef struct Arr {
    void *data;
    uint32_t len, cap;
} Arr;

// Finds a key by its hash. A slot has the hash in its high half and the place of the key plus one in
// the low one, or it is 0.
typedef struct Index {
    uint64_t mask;
    uint64_t slots[];
} Index;

// Keys and values are in the order they were added in, and share their memory. One with more than a
// few keys has an index, and `letters` with the places of its keys of one ASCII letter if there are
// any.
typedef struct Dict {
    Str **keys;
    void *vals;
    Index *index;
    uint32_t *letters;
    uint32_t len, cap;
    // A bit for each ASCII letter that has been a key. Most lookups of a letter need no more.
    uint64_t seen[2];
} Dict;

typedef enum { T_MEW, T_BOOL, T_NUM, T_STR, T_ARR, T_OBJ, T_FUN } Tag;

typedef struct V {
    int64_t tag;
    union {
        double n;
        int64_t b;
        void *p;
    };
} V;

// How a pawction is called through a value that can be anything. `at` is where the call is.
typedef V (*DynCode)(void *env, int argc, uint32_t at, V self, const V *argv);

typedef struct FnInfo {
    void *code;
    const char *name;
} FnInfo;

typedef struct Fn {
    const FnInfo *info;
    void *env;
} Fn;

// What a stored value is, for the operations that go over whole furrballs and objects.
typedef enum { R_BOOL, R_INT, R_I32, R_I16, R_NUM, R_LETTER, R_STR, R_ARR, R_REC, R_DICT, R_FN, R_ANY } Rep;

struct Ty;
typedef struct Field {
    const char *name;
    uint32_t offset;
    const struct Ty *ty;
} Field;

typedef struct Shape {
    const Field *fields;
    uint32_t count;
} Shape;

// An object of its own starts with the number of its shape, a uint16_t, if there are several.
typedef struct Ty {
    Rep rep;
    uint32_t size;
    const struct Ty *item;
    const Shape *shapes;
    bool several;
} Ty;

typedef struct Place {
    uint32_t file, line, column, width;
} Place;

extern const Place mw_places[];
extern const char *const mw_files[];
static void mw_program(void);

static const Ty mw_bool_ty = {R_BOOL, sizeof(Bool), 0, 0, 0};
static const Ty mw_int_ty = {R_INT, sizeof(int64_t), 0, 0, 0};
static const Ty mw_i32_ty = {R_I32, sizeof(int32_t), 0, 0, 0};
static const Ty mw_i16_ty = {R_I16, sizeof(int16_t), 0, 0, 0};
static const Ty mw_num_ty = {R_NUM, sizeof(double), 0, 0, 0};
static const Ty mw_letter_ty = {R_LETTER, sizeof(Letter), 0, 0, 0};
static const Ty mw_str_ty = {R_STR, sizeof(Str *), 0, 0, 0};
static const Ty mw_fn_ty = {R_FN, sizeof(Fn), 0, 0, 0};
static const Ty mw_any_ty = {R_ANY, sizeof(V), 0, 0, 0};

INLINE double mw_from_bits(uint64_t bits) { double d; memcpy(&d, &bits, 8); return d; }
INLINE uint64_t mw_to_bits(double d) { uint64_t bits; memcpy(&bits, &d, 8); return bits; }
#define NUM_MEW mw_from_bits(NUM_MEW_BITS)
INLINE bool mw_num_is_mew(double d) { return UNLIKELY(d != d) && mw_to_bits(d) == NUM_MEW_BITS; }

// Whole numbers on their way in and out of fewer bytes, when they can be mew.
INLINE int32_t mw_to_i32(int64_t n) { return n == INT_MEW ? INT32_MIN : (int32_t)n; }
INLINE int16_t mw_to_i16(int64_t n) { return n == INT_MEW ? INT16_MIN : (int16_t)n; }
INLINE int64_t mw_from_i32(int32_t n) { return n == INT32_MIN ? INT_MEW : n; }
INLINE int64_t mw_from_i16(int16_t n) { return n == INT16_MIN ? INT_MEW : n; }

static const V MEW = {T_MEW, {0}};
static const Fn FN_MEW = {0, 0};
INLINE V V_num(double n) { V v; v.tag = T_NUM; v.n = n; return v; }
INLINE V V_bool(Bool b) { V v; v.tag = b == BOOL_MEW ? T_MEW : T_BOOL; v.b = b == 1; return v; }
INLINE V V_ptr(Tag tag, void *p) { V v; v.tag = p ? tag : T_MEW; v.p = p; return v; }

// ---- Memory ----------------------------------------------------------------------------------
//
// Things of one size share a block of 32 KB and are handed out in order, unless they are too large
// for two to fit in one. When enough has been
// asked for since the last time, everything that can't be reached any more is freed: a word on a
// stack, among the globals or in something reachable counts as a pointer if it could be one, so
// nothing ever moves. Programs that end before then never pay for it.
//
// Each thread fills blocks of its own, so it only needs the lock to get another one.

#define BLOCK_SHIFT 15
#define BLOCK_SIZE (1u << BLOCK_SHIFT)
#ifndef HEAP_SIZE
#define HEAP_SIZE (1ull << 38)
#endif
// Up to the first there's a size for every 8 bytes, and up to the second as many as go into a block
// evenly.
#define SMALL_LIMIT 1024
#define SHARED_LIMIT (BLOCK_SIZE / 2)
#define SIZES (SMALL_LIMIT / 8 + BLOCK_SIZE / SMALL_LIMIT)
#define STACK_SIZE (512ull << 20)
// What is left of it when a program is told that it has run out. Not every pawction looks, and
// neither does the C library.
#define STACK_SPARE (32ull << 20)
#define MAX_THREADS 64
#define RUN_LISTS 32
// The most threads that mark.
#define MARKERS 8
#ifndef CORES
#define CORES sysconf(_SC_NPROCESSORS_ONLN)
#endif

typedef struct Block {
    // Of each thing in it. 0 for a block that is free, 1 for one that continues a large thing.
    uint32_t size;
    // How many blocks a large thing has, or how far back it starts. Free bytes in one of small things.
    uint32_t blocks;
    bool plain, large_mark;
    uint64_t *marks;
} Block;

// Where the next thing of a size goes.
typedef struct Pool {
    char *at, *end;
    // The block being filled, if it still had things in it at the last collection.
    uint32_t block;
} Pool;

// Free blocks in a row.
typedef struct Run {
    uint32_t first, count;
} Run;

typedef struct RunList {
    Run *items;
    uint32_t len, cap;
} RunList;

typedef struct List {
    uint32_t *items;
    uint32_t len, cap;
} List;

// Memory that a collection has yet to look for pointers in.
typedef struct MarkStack {
    struct Range { char *from; size_t size; } *items;
    size_t len, cap;
} MarkStack;

typedef enum { E_NAME, E_TYPE, E_ARITY, E_IO, E_RUNTIME, E_YOWL } Kind;

typedef struct Handler {
    jmp_buf back;
    struct Handler *outer;
    volatile V caught;
    // One around a pawction on another thread takes errors as they are, to raise them again later.
    bool as_is;
    volatile Kind kind;
    volatile uint32_t at;
} Handler;

// What each thread has for itself. It is at the low end of the thread's stack, which starts at a
// multiple of its size.
typedef struct Me {
    Pool pools[2][SIZES];
    // Empty blocks that only this thread takes, and whether there has been something in them.
    uint32_t spare, spares;
    bool spares_used;
    uint32_t id;
    // Whether it is running a pawction of `map_together`.
    bool shares;
    Handler *handler;
    char *stack_top, *stack_limit;
    // While it waits: how far down its stack is in use, or 0 if nothing on it matters.
    char *rests_at;
    jmp_buf registers;
    MarkStack marks;
} Me;

static char *mw_heap;
static Block *mw_blocks;
static uint32_t mw_block_count;
// List `i` is for runs of 2^i blocks and more, but fewer than twice that.
static RunList mw_free[RUN_LISTS];
static List mw_partial[2][SIZES];
static uint64_t mw_since, mw_first, mw_limit;
static void *mw_roots;
static size_t mw_roots_size;

static pthread_mutex_t mw_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t mw_news = PTHREAD_COND_INITIALIZER;
static Me *mw_threads[MAX_THREADS];
static uint32_t mw_thread_count, mw_running = 1, mw_cores;
static bool mw_stopping;

#if defined(__aarch64__)
#define READ_STACK_POINTER "mov %0, sp"
#elif defined(__x86_64__)
#define READ_STACK_POINTER "movq %%rsp, %0"
#else
#error "compiled programs run on arm64 and x86-64"
#endif

// It is the same all through a thread, so the C compiler may work it out once.
INLINE Me *mw_me(void) {
    uintptr_t sp;
    __asm__(READ_STACK_POINTER : "=r"(sp));
    return (Me *)(sp & ~(uintptr_t)(STACK_SIZE - 1));
}

// Notes everything that this thread can reach. What it has in registers now is kept with it.
#define NOTE_STACK(me)                                               \
    do {                                                             \
        _setjmp((me)->registers);                                    \
        __asm__ volatile(READ_STACK_POINTER : "=r"((me)->rests_at)); \
    } while (0)

DEAD static void mw_no_memory(void) {
    fputs("Hiss! runtime error: there's no memory left\n", stderr);
    _exit(1);
}

static void *mw_map(size_t size) {
    void *p = mmap(0, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON | MAP_NORESERVE, -1, 0);
    if (p == MAP_FAILED) mw_no_memory();
    return p;
}

static void mw_list_add(List *list, uint32_t item) {
    if (list->len == list->cap) {
        list->cap = list->cap ? list->cap * 2 : 64;
        list->items = realloc(list->items, list->cap * sizeof(uint32_t));
        if (!list->items) mw_no_memory();
    }
    list->items[list->len++] = item;
}

static void mw_free_run(uint32_t first, uint32_t count) {
    RunList *list = &mw_free[31 - __builtin_clz(count)];
    if (list->len == list->cap) {
        list->cap = list->cap ? list->cap * 2 : 64;
        list->items = realloc(list->items, list->cap * sizeof(Run));
        if (!list->items) mw_no_memory();
    }
    list->items[list->len++] = (Run){first, count};
}

// Gives `*count` blocks in a row, or fewer that are free if there are some and `fewer` will do.
static uint32_t mw_take_blocks(uint32_t *count, bool fewer) {
    int least = *count == 1 || fewer ? 0 : 32 - __builtin_clz(*count - 1);
    // Runs in the list before that may be long enough too.
    RunList *list = &mw_free[least ? least - 1 : 0];
    if (!list->len || (!fewer && list->items[list->len - 1].count < *count)) {
        int i = least;
        while (i < RUN_LISTS && !mw_free[i].len) i++;
        list = i < RUN_LISTS ? &mw_free[i] : 0;
    }
    if (list) {
        Run run = list->items[--list->len];
        if (run.count < *count) *count = run.count;
        if (run.count > *count) mw_free_run(run.first + *count, run.count - *count);
        return run.first;
    }
    uint32_t first = mw_block_count;
    if (((uint64_t)first + *count) << BLOCK_SHIFT > HEAP_SIZE) mw_no_memory();
    mw_block_count += *count;
    return first;
}

// Sets the pool to the next run of free places in the block that it is filling.
static bool mw_next_gap(Pool *pool, uint32_t size) {
    if (!pool->block) return false;
    Block *block = &mw_blocks[pool->block];
    char *base = mw_heap + ((size_t)pool->block << BLOCK_SHIFT);
    uint32_t count = BLOCK_SIZE / size, i = (uint32_t)((pool->end - base) / size);
    while (i < count && block->marks[i >> 6] >> (i & 63) & 1) i++;
    if (i == count) {
        *pool = (Pool){0};
        return false;
    }
    uint32_t from = i;
    while (i < count && !(block->marks[i >> 6] >> (i & 63) & 1)) i++;
    pool->at = base + (size_t)from * size;
    pool->end = base + (size_t)i * size;
    memset(pool->at, 0, pool->end - pool->at);
    return true;
}

// How much something really takes.
INLINE size_t mw_room_for(size_t size) {
    if (size <= SMALL_LIMIT) return (size + 7) & ~(size_t)7;
    if (size > SHARED_LIMIT) return (size + BLOCK_SIZE - 1) & ~(size_t)(BLOCK_SIZE - 1);
    return BLOCK_SIZE / (BLOCK_SIZE / ((size + 7) & ~(size_t)7)) & ~(size_t)7;
}

// The place of such a size among those that share blocks.
INLINE uint32_t mw_size_kind(size_t size) {
    return (uint32_t)(size <= SMALL_LIMIT ? size / 8 : SMALL_LIMIT / 8 - 1 + BLOCK_SIZE / size);
}

static void mw_collect_or_wait(void);

static void mw_lock_heap(void) {
    pthread_mutex_lock(&mw_lock);
    if (UNLIKELY(mw_since > mw_limit || mw_stopping)) mw_collect_or_wait();
}

// Memory of whole blocks, which may have anything in it unless `clean`.
COLD static void *mw_alloc_large(size_t size, bool plain, bool clean) {
    uint64_t blocks = (size + BLOCK_SIZE - 1) >> BLOCK_SHIFT;
    if (blocks << BLOCK_SHIFT > HEAP_SIZE) mw_no_memory();
    mw_lock_heap();
    uint32_t before = mw_block_count, count = (uint32_t)blocks;
    uint32_t first = mw_take_blocks(&count, false);
    mw_since += blocks << BLOCK_SHIFT;
    pthread_mutex_unlock(&mw_lock);
    mw_blocks[first] = (Block){.size = UINT32_MAX, .blocks = (uint32_t)blocks, .plain = plain};
    for (uint32_t i = 1; i < blocks; i++) {
        mw_blocks[first + i] = (Block){.size = 1, .blocks = i};
    }
    char *p = mw_heap + ((size_t)first << BLOCK_SHIFT);
    if (clean && first < before) memset(p, 0, size);
    return p;
}

COLD static void *mw_alloc_slow(size_t size, bool plain) {
    if (size > SHARED_LIMIT) return mw_alloc_large(size, plain, true);
    Me *me = mw_me();
    size = mw_room_for(size);
    uint32_t kind = mw_size_kind(size);
    Pool *pool = &me->pools[plain][kind];
    if ((size_t)(pool->end - pool->at) >= size) {
        void *p = pool->at;
        pool->at += size;
        return p;
    }
    while (!mw_next_gap(pool, (uint32_t)size)) {
        if (!me->spares) {
            mw_lock_heap();
            List *partial = &mw_partial[plain][kind];
            if (partial->len) {
                pool->block = partial->items[--partial->len];
                pool->end = mw_heap + ((size_t)pool->block << BLOCK_SHIFT);
                mw_since += mw_blocks[pool->block].blocks;
                pthread_mutex_unlock(&mw_lock);
                continue;
            }
            // Threads that all want blocks take several at a time.
            uint32_t before = mw_block_count, count = mw_running > 1 ? 16 : 1;
            me->spare = mw_take_blocks(&count, true);
            me->spares = count;
            me->spares_used = me->spare < before;
            mw_since += (uint64_t)count << BLOCK_SHIFT;
            pthread_mutex_unlock(&mw_lock);
        }
        uint32_t b = me->spare++;
        me->spares--;
        mw_blocks[b] = (Block){.size = (uint32_t)size, .plain = plain};
        pool->at = mw_heap + ((size_t)b << BLOCK_SHIFT);
        pool->end = pool->at + BLOCK_SIZE / size * size;
        pool->block = 0;
        if (me->spares_used) memset(pool->at, 0, BLOCK_SIZE);
        break;
    }
    void *p = pool->at;
    pool->at += size;
    return p;
}

// Memory full of zeros. `plain` memory has no pointers in it.
INLINE void *mw_alloc(size_t size, bool plain) {
    size = (size + 7) & ~(size_t)7;
    if (LIKELY(size <= SMALL_LIMIT)) {
        Pool *pool = &mw_me()->pools[plain][size / 8];
        char *p = pool->at;
        if (LIKELY((size_t)(pool->end - p) >= size)) {
            pool->at = p + size;
            return p;
        }
    }
    return mw_alloc_slow(size, plain);
}

#define NEW(type) ((type *)mw_alloc(sizeof(type), false))

// What threads that mark together do have in common: how many they are, and how many of them have
// run out of work.
static struct {
    MarkStack spare;
    uint32_t markers, hungry;
    bool open;
} mw_marking;

static void mw_mark_later(MarkStack *stack, char *from, size_t size) {
    if (UNLIKELY(stack->len == stack->cap)) {
        stack->cap = stack->cap ? stack->cap * 2 : 4096;
        stack->items = realloc(stack->items, stack->cap * sizeof *stack->items);
        if (!stack->items) mw_no_memory();
    }
    stack->items[stack->len++] = (struct Range){from, size};
}

INLINE void mw_mark_word(MarkStack *stack, uintptr_t word) {
    uintptr_t offset = word - (uintptr_t)mw_heap;
    if (offset >= (uintptr_t)mw_block_count << BLOCK_SHIFT) return;
    uint32_t b = (uint32_t)(offset >> BLOCK_SHIFT);
    Block *block = &mw_blocks[b];
    char *from;
    size_t size;
    if (block->size > SHARED_LIMIT || block->size == 1) {
        if (block->size == 1) {
            b -= block->blocks;
            block = &mw_blocks[b];
        }
        if (block->large_mark || __atomic_exchange_n(&block->large_mark, true, __ATOMIC_RELAXED)) return;
        from = mw_heap + ((size_t)b << BLOCK_SHIFT);
        size = (size_t)block->blocks << BLOCK_SHIFT;
    } else {
        if (block->size == 0) return;
        uint32_t i = (uint32_t)(offset & (BLOCK_SIZE - 1)) / block->size;
        if (i >= BLOCK_SIZE / block->size) return;
        uint64_t bit = 1ull << (i & 63);
        uint64_t *marks = &block->marks[i >> 6];
        if (__atomic_load_n(marks, __ATOMIC_RELAXED) & bit) return;
        if (__atomic_fetch_or(marks, bit, __ATOMIC_RELAXED) & bit) return;
        from = mw_heap + ((size_t)b << BLOCK_SHIFT) + (size_t)i * block->size;
        size = block->size;
    }
    if (!block->plain) mw_mark_later(stack, from, size);
}

INLINE void mw_mark_range(MarkStack *stack, const char *from, const char *to) {
    from = (const char *)(((uintptr_t)from + 7) & ~(uintptr_t)7);
    for (; from + 8 <= to; from += 8) mw_mark_word(stack, *(const uintptr_t *)from);
}

// Leaves some of what is on a stack for the others. What was put there first leads to the most.
static void mw_share_marks(MarkStack *stack) {
    pthread_mutex_lock(&mw_lock);
    size_t count = stack->len / 2 < 512 ? stack->len / 2 : 512;
    for (size_t i = 0; i < count; i++) {
        mw_mark_later(&mw_marking.spare, stack->items[i].from, stack->items[i].size);
        stack->items[i] = stack->items[--stack->len];
    }
    pthread_cond_broadcast(&mw_news);
    pthread_mutex_unlock(&mw_lock);
}

// Whether there's more to do. If not, everything is marked.
static bool mw_more_marks(MarkStack *stack) {
    pthread_mutex_lock(&mw_lock);
    MarkStack *spare = &mw_marking.spare;
    __atomic_add_fetch(&mw_marking.hungry, 1, __ATOMIC_RELAXED);
    while (mw_marking.open && !spare->len) {
        if (mw_marking.hungry == mw_marking.markers) {
            mw_marking.open = false;
            pthread_cond_broadcast(&mw_news);
        } else {
            pthread_cond_wait(&mw_news, &mw_lock);
        }
    }
    size_t count = (spare->len + mw_marking.hungry - 1) / mw_marking.hungry;
    for (size_t i = 0; i < count; i++) {
        struct Range range = spare->items[--spare->len];
        mw_mark_later(stack, range.from, range.size);
    }
    __atomic_sub_fetch(&mw_marking.hungry, 1, __ATOMIC_RELAXED);
    pthread_mutex_unlock(&mw_lock);
    return count > 0;
}

// Marks everything that what is on the stack leads to. What comes next is asked for a few steps
// ahead, as most of it isn't in the cache.
#define AHEAD 8
#define MOST_AT_ONCE 32768

static void mw_mark(MarkStack *stack) {
    struct Range ahead[AHEAD] = {{0}};
    uint32_t at = 0, waiting = 0;
    do {
        while (stack->len || waiting) {
            struct Range now = ahead[at], next = {0};
            if (stack->len) {
                next = stack->items[--stack->len];
                __builtin_prefetch(next.from);
                waiting++;
            }
            ahead[at] = next;
            at = (at + 1) % AHEAD;
            if (!now.from) continue;
            waiting--;
            if (now.size > MOST_AT_ONCE) {
                mw_mark_later(stack, now.from + MOST_AT_ONCE, now.size - MOST_AT_ONCE);
                now.size = MOST_AT_ONCE;
            }
            mw_mark_range(stack, now.from, now.from + now.size);
            if (stack->len > 16 && __atomic_load_n(&mw_marking.hungry, __ATOMIC_RELAXED)) mw_share_marks(stack);
        }
    } while (mw_more_marks(stack));
}

// Waits for news, or helps to mark if that is going on. The lock is held.
static void mw_wait(void) {
    if (!mw_marking.open) {
        pthread_cond_wait(&mw_news, &mw_lock);
        return;
    }
    mw_marking.markers++;
    pthread_mutex_unlock(&mw_lock);
    mw_mark(&mw_me()->marks);
    pthread_mutex_lock(&mw_lock);
    mw_marking.markers--;
    pthread_cond_broadcast(&mw_news);
}

static void mw_start_helpers(uint32_t count);

// Frees what can't be reached. Every thread waits, and says in `rests_at` where. The lock is held.
static void mw_collect(void) {
    MarkStack *stack = &mw_me()->marks;
    for (uint32_t b = 0; b < mw_block_count; b++) {
        Block *block = &mw_blocks[b];
        block->large_mark = false;
        if (block->size > 1 && block->size <= SHARED_LIMIT) {
            size_t words = (BLOCK_SIZE / block->size + 63) / 64;
            if (block->marks) memset(block->marks, 0, words * 8);
            else block->marks = calloc(words, 8);
            if (!block->marks) mw_no_memory();
        }
    }
    for (uint32_t i = 0; i < mw_thread_count; i++) {
        Me *me = mw_threads[i];
        memset(me->pools, 0, sizeof me->pools);
        me->spares = 0;
        if (!me->rests_at) continue;
        mw_mark_range(stack, (char *)&me->registers, (char *)(&me->registers + 1));
        mw_mark_range(stack, me->rests_at, me->stack_top);
    }
    mw_mark_range(stack, mw_roots, (char *)mw_roots + mw_roots_size);
    mw_start_helpers(MARKERS);
    mw_marking.open = true;
    mw_marking.markers = 1;
    pthread_cond_broadcast(&mw_news);
    pthread_mutex_unlock(&mw_lock);
    mw_mark(stack);
    pthread_mutex_lock(&mw_lock);
    while (mw_marking.markers > 1) pthread_cond_wait(&mw_news, &mw_lock);
    for (int plain = 0; plain < 2; plain++) {
        for (int i = 0; i < SIZES; i++) mw_partial[plain][i].len = 0;
    }
    for (int i = 0; i < RUN_LISTS; i++) mw_free[i].len = 0;
    uint64_t live = 0;
    Run run = {0};
    // Block 0 is never handed out.
    for (uint32_t b = mw_block_count; b-- > 1;) {
        Block *block = &mw_blocks[b];
        bool used;
        if (block->size == 0) used = false;
        else if (block->size == 1) used = mw_blocks[b - block->blocks].large_mark;
        else if (block->size > SHARED_LIMIT) used = block->large_mark;
        else {
            uint32_t count = BLOCK_SIZE / block->size, held = 0;
            for (uint32_t w = 0; w < (count + 63) / 64; w++) {
                held += (uint32_t)__builtin_popcountll(block->marks[w]);
            }
            used = held > 0;
            live += (uint64_t)held * block->size;
            if (used && held < count) {
                block->blocks = (count - held) * block->size;
                mw_list_add(&mw_partial[block->plain][mw_size_kind(block->size)], b);
            }
        }
        if (used) {
            if (block->size == 1 || block->size > SHARED_LIMIT) live += BLOCK_SIZE;
            continue;
        }
        if (run.count && run.first != b + 1) {
            mw_free_run(run.first, run.count);
            run.count = 0;
        }
        run = (Run){b, run.count + 1};
    }
    if (run.count) mw_free_run(run.first, run.count);
    // A large thing's first block tells the others whether it is still there, so they are only
    // let go of now.
    for (int i = 0; i < RUN_LISTS; i++) {
        for (uint32_t k = 0; k < mw_free[i].len; k++) {
            Run free_run = mw_free[i].items[k];
            for (uint32_t b = free_run.first; b < free_run.first + free_run.count; b++) {
                free(mw_blocks[b].marks);
                mw_blocks[b] = (Block){0};
            }
        }
    }
    mw_since = 0;
    mw_limit = live > mw_first ? live : mw_first;
}

// Lets others collect while this thread waits for `*others` of them to be done. The lock is held.
__attribute__((noinline)) static void mw_rest(const uint32_t *others) {
    Me *me = mw_me();
    NOTE_STACK(me);
    mw_running--;
    pthread_cond_broadcast(&mw_news);
    while (mw_stopping || *others) mw_wait();
    mw_running++;
    me->rests_at = 0;
}

COLD static void mw_collect_or_wait(void) {
    static const uint32_t nobody = 0;
    if (mw_stopping) {
        mw_rest(&nobody);
        return;
    }
    Me *me = mw_me();
    __atomic_store_n(&mw_stopping, true, __ATOMIC_RELAXED);
    while (mw_running > 1) pthread_cond_wait(&mw_news, &mw_lock);
    NOTE_STACK(me);
    mw_collect();
    me->rests_at = 0;
    __atomic_store_n(&mw_stopping, false, __ATOMIC_RELAXED);
    pthread_cond_broadcast(&mw_news);
}

// ---- Errors ----------------------------------------------------------------------------------

static const char *const mw_kind_words[] = {"name", "type", "arity", "io", "runtime", "yowl"};
static const char *const mw_kind_labels[] = {"name error",    "type error",    "arity error",
                                             "io error",      "runtime error", "uncaught yowl"};
static const char *const mw_exclamations[] = {"Meow-sterious!", "Furbidden!", "Paws off!",
                                              "Scratched!",     "Hiss!",      "Yowl!"};

static Str *mw_text(const char *bytes, size_t len);
static Str *mw_shown(const Ty *ty, const void *slot, uint32_t at);
static Dict *mw_dict_new(uint32_t cap, uint32_t size);
static void *mw_dict_put(Dict *d, Str *key, uint32_t size);
static void *mw_dict_find(const Dict *d, const Str *key, uint32_t size);
static void mw_flush(void);

static void mw_dict_set_c(Dict *d, const char *key, V value) {
    *(V *)mw_dict_put(d, mw_text(key, strlen(key)), sizeof(V)) = value;
}

static size_t mw_utf8_count(const uint8_t *p, size_t len) {
    size_t count = 0;
    for (size_t i = 0; i < len; i++) count += (p[i] & 0xC0) != 0x80;
    return count;
}

// Shows the line that an error happened on, if the program's source is still where it was.
static const char *mw_next_char(const char *p) {
    do p++;
    while ((*p & 0xC0) == 0x80);
    return p;
}

static void mw_show_place(uint32_t at) {
    Place place = mw_places[at];
    const char *name = mw_files[place.file];
    int pad = snprintf(0, 0, "%u", place.line);
    fprintf(stderr, " %*s--> %s:%u:%u\n", pad, "", name, place.line, place.column);
    FILE *file = fopen(name, "r");
    if (!file) return;
    char *line = 0;
    size_t cap = 0;
    ssize_t len = -1;
    for (uint32_t i = 0; i < place.line; i++) {
        if ((len = getline(&line, &cap, file)) < 0) break;
    }
    fclose(file);
    if (len < 0) return;
    while (len > 0 && (line[len - 1] == '\n' || line[len - 1] == '\r')) len--;
    // A very long line is cut down to what is around the place.
    enum { LONGEST = 160, BEFORE = 60 };
    size_t count = mw_utf8_count((uint8_t *)line, len), before = place.column - 1, start = 0;
    if (before <= count) {
        const char *from = line, *end = line + len;
        if (count > LONGEST) {
            start = before > BEFORE ? before - BEFORE : 0;
            if (start > count - LONGEST) start = count - LONGEST;
        }
        size_t shown = count - start < LONGEST ? count - start : LONGEST;
        for (size_t i = 0; i < start; i++) from = mw_next_char(from);
        const char *to = from;
        for (size_t i = 0; i < shown; i++) to = mw_next_char(to);
        before = before - start + (start > 0);
        fprintf(stderr, " %*s |\n %u | %s%.*s%s\n %*s | %*s", pad, "", place.line, start ? "…" : "",
                (int)(to - from), from, to < end ? "…" : "", pad, "", (int)before, "");
        size_t left = shown + (start > 0) + (to < end) - before;
        size_t width = place.width < left ? place.width : left;
        for (size_t i = 0; i < (width ? width : 1); i++) fputc('^', stderr);
        fputc('\n', stderr);
    }
    free(line);
}

DEAD static void mw_raise(V value, Kind kind, uint32_t at) {
    Handler *handler = mw_me()->handler;
    handler->caught = value;
    handler->kind = kind;
    handler->at = at;
    _longjmp(handler->back, 1);
}

DEAD static void mw_die(Kind kind, uint32_t at, const uint8_t *message, size_t len) {
    mw_flush();
    fprintf(stderr, "%s %s: %.*s\n", mw_exclamations[kind], mw_kind_labels[kind], (int)len,
            (const char *)message);
    if (at) mw_show_place(at);
    exit(1);
}

DEAD static void mw_fail_text(Kind kind, uint32_t at, Str *message) {
    Handler *handler = mw_me()->handler;
    if (!handler) mw_die(kind, at, message->p, message->len);
    if (handler->as_is) mw_raise(V_ptr(T_STR, message), kind, at);
    Dict *d = mw_dict_new(4, sizeof(V));
    const char *word = mw_kind_words[kind], *file = mw_files[mw_places[at].file];
    mw_dict_set_c(d, "kind", V_ptr(T_STR, mw_text(word, strlen(word))));
    mw_dict_set_c(d, "message", V_ptr(T_STR, message));
    mw_dict_set_c(d, "line", at ? V_num(mw_places[at].line) : MEW);
    mw_dict_set_c(d, "file", at ? V_ptr(T_STR, mw_text(file, strlen(file))) : MEW);
    mw_raise(V_ptr(T_OBJ, d), kind, at);
}

__attribute__((format(printf, 3, 4))) DEAD static void mw_fail(Kind kind, uint32_t at,
                                                               const char *format, ...) {
    char message[1024];
    va_list args;
    va_start(args, format);
    int len = vsnprintf(message, sizeof message, format, args);
    va_end(args);
    if (len >= (int)sizeof message) len = sizeof message - 1;
    mw_fail_text(kind, at, mw_text(message, len));
}

// The text for an error that was caught and then `yowl`ed as it was.
static Str *mw_yowled_again(V value) {
    if (value.tag != T_OBJ) return 0;
    Dict *d = value.p;
    static const char *const names[] = {"kind", "message", "line", "file"};
    if (d->len != 4) return 0;
    for (int i = 0; i < 4; i++) {
        if (d->keys[i]->len != strlen(names[i]) || memcmp(d->keys[i]->p, names[i], d->keys[i]->len)) {
            return 0;
        }
    }
    V *parts = d->vals;
    if (parts[0].tag != T_STR || parts[1].tag != T_STR) return 0;
    Str *kind = parts[0].p, *message = parts[1].p;
    bool known = false;
    for (int i = 0; i < E_YOWL; i++) {
        known |= kind->len == strlen(mw_kind_words[i]) && !memcmp(kind->p, mw_kind_words[i], kind->len);
    }
    if (!known) return 0;
    char place[512] = "";
    if (parts[2].tag == T_NUM && parts[3].tag == T_STR) {
        Str *file = parts[3].p;
        snprintf(place, sizeof place, " at %.*s:%.0f", (int)file->len, (char *)file->p, parts[2].n);
    } else if (parts[2].tag == T_NUM && parts[3].tag == T_MEW) {
        snprintf(place, sizeof place, " on line %.0f", parts[2].n);
    } else if (parts[2].tag != T_MEW || parts[3].tag != T_MEW) {
        return 0;
    }
    size_t size = message->len + kind->len + strlen(place) + 16;
    char *whole = mw_alloc(size, true);
    int len = snprintf(whole, size, "%.*s (%.*s error%s)", (int)message->len, (char *)message->p,
                       (int)kind->len, (char *)kind->p, place);
    return mw_text(whole, len);
}

DEAD static void mw_yowl(V value, uint32_t at) {
    if (mw_me()->handler) mw_raise(value, E_YOWL, at);
    Str *text = mw_yowled_again(value);
    if (!text) text = mw_shown(&mw_any_ty, &value, at);
    mw_die(E_YOWL, at, text->p, text->len);
}

DEAD static void mw_too_deep(uint32_t at) {
    // Whatever handles this needs some stack of its own.
    Me *me = mw_me();
    char *limit = me->stack_limit;
    me->stack_limit = limit - (256 << 10);
    V message = V_ptr(T_STR, mw_text("this needs more stack than there is; is there a recursion with "
                                     "no way out?", 74));
    me->stack_limit = limit;
    mw_fail_text(E_RUNTIME, at, message.p);
}

INLINE void mw_check_stack_at(const char *here, uint32_t at) {
    if (UNLIKELY(here < mw_me()->stack_limit)) mw_too_deep(at);
}

// The address of something in the frame leaves it here, so the C compiler can't turn a pawction
// that calls itself into a loop. One that never stops has to run out of stack, not go on forever.
#define CHECK_STACK(at)                    \
    char here_;                            \
    __asm__ volatile("" : : "r"(&here_)); \
    mw_check_stack_at(&here_, at)

#define MAX_BYTES (1u << 28)
#define MAX_ITEMS (1u << 26)
#define MAX_NEW 10000000u

static int mw_num_text(double n, char *out);

static void mw_check_bytes(double bytes, uint32_t at) {
    if (LIKELY(bytes <= MAX_BYTES)) return;
    char text[400];
    text[mw_num_text(bytes, text)] = 0;
    mw_fail(E_RUNTIME, at,
            "that would make whiskers %s bytes long, which is more than I'm willing to hold", text);
}

static void mw_check_items(double count, uint32_t at) {
    if (LIKELY(count <= MAX_ITEMS)) return;
    mw_fail(E_RUNTIME, at,
            "that would make a furrball of %.0f items, which is more than I'm willing to hold", count);
}

static void mw_check_pieces(uint64_t count, uint32_t at) {
    if (LIKELY(count <= MAX_NEW)) return;
    mw_fail(E_RUNTIME, at,
            "that would make more than %u pieces, which is more than I'm willing to hold", MAX_NEW);
}

static const char *mw_type_name(V v) {
    static const char *const names[] = {"mew",      "boolean", "number",  "whiskers",
                                        "furrball", "object",  "pawction"};
    return names[v.tag];
}

static const char *mw_article(V v) {
    static const char *const names[] = {"mew",        "a boolean", "a number",  "whiskers",
                                        "a furrball", "an object", "a pawction"};
    return names[v.tag];
}

// `what` is the start of the error, up to what it should have been.
MAYBE_UNUSED DEAD static void mw_wrong_value(uint32_t at, const char *what, const char *wanted,
                                             V got, bool wants_whole) {
    char text[400];
    if (wants_whole && got.tag == T_NUM) text[mw_num_text(got.n, text)] = 0;
    else snprintf(text, sizeof text, "%s", mw_type_name(got));
    mw_fail(E_TYPE, at, "%s %s, but got %s", what, wanted, text);
}

DEAD static void mw_wrong_type(uint32_t at, const char *name, int i, const char *wanted, V got) {
    mw_fail(E_TYPE, at, "`%s` wants %s as argument %d, but got %s", name, wanted, i + 1,
            mw_type_name(got));
}

DEAD static void mw_not_callable(uint32_t at, V got) {
    mw_fail(E_TYPE, at, "only pawctions can be called, and this is a %s", mw_type_name(got));
}

DEAD static void mw_bad_op(uint32_t at, const char *op, V a, V b) {
    mw_fail(E_TYPE, at, "`%s` doesn't work between %s and %s", op, mw_article(a), mw_article(b));
}

// ---- Numbers ---------------------------------------------------------------------------------

static int mw_int_text(int64_t n, char *out) {
    char digits[24];
    int len = 0, at = 0;
    uint64_t rest = n < 0 ? 0 - (uint64_t)n : (uint64_t)n;
    do digits[len++] = (char)('0' + rest % 10);
    while (rest /= 10);
    if (n < 0) out[at++] = '-';
    while (len) out[at++] = digits[--len];
    return at;
}

// The shortest digits that read back as the same number, never with an exponent. `out` has room
// for 400 characters.
static int mw_num_text(double n, char *out) {
    if (n != n) return memcpy(out, "NaN", 3), 3;
    if (isinf(n)) {
        const char *text = n > 0 ? "Infinity" : "-Infinity";
        size_t len = strlen(text);
        memcpy(out, text, len);
        return (int)len;
    }
    if (n == 0) return out[0] = '0', 1;
    if (fabs(n) < 9007199254740992.0 && n == (double)(int64_t)n) return mw_int_text((int64_t)n, out);
    char text[40];
    for (int digits = 1; digits <= 17; digits++) {
        snprintf(text, sizeof text, "%.*e", digits - 1, n);
        if (strtod(text, 0) == n) break;
    }
    char digits[20];
    int count = 0, at = 0;
    const char *p = text;
    if (*p == '-') out[at++] = *p++;
    for (; *p != 'e'; p++) {
        if (*p != '.') digits[count++] = *p;
    }
    int point = atoi(p + 1) + 1;
    while (count > 1 && digits[count - 1] == '0') count--;
    if (point <= 0) {
        out[at++] = '0';
        out[at++] = '.';
        for (int i = point; i < 0; i++) out[at++] = '0';
        for (int i = 0; i < count; i++) out[at++] = digits[i];
        return at;
    }
    for (int i = 0; i < count || i < point; i++) {
        if (i == point) out[at++] = '.';
        out[at++] = i < count ? digits[i] : '0';
    }
    return at;
}

// A number for a message, where three hundred digits don't help anybody.
static const char *mw_short(double n, char *out) {
    if (isfinite(n) && fabs(n) >= 1e21) {
        int digits = 1;
        for (; digits <= 17; digits++) {
            snprintf(out, 400, "%.*e", digits - 1, n);
            if (strtod(out, 0) == n) break;
        }
        // 1e+21 is written 1e21.
        char *sign = strchr(out, '+');
        if (sign) memmove(sign, sign + 1, strlen(sign));
        return out;
    }
    out[mw_num_text(n, out)] = 0;
    return out;
}

DEAD static void mw_too_big(uint32_t at) {
    mw_fail(E_RUNTIME, at, "this whole number got too big to keep counting exactly");
}

DEAD static void mw_too_many_bits(double n, uint32_t at) {
    char text[400];
    mw_fail(E_RUNTIME, at, "bitwise operators need numbers that fit in 64 bits, not %s",
            mw_short(n, text));
}

INLINE int64_t mw_bits(double n, uint32_t at) {
    if (UNLIKELY(!(n >= -9223372036854775808.0 && n < 9223372036854775808.0))) mw_too_many_bits(n, at);
    return (int64_t)n;
}

DEAD static void mw_bad_shift(const char *op, double by, uint32_t at) {
    char text[400];
    mw_fail(E_RUNTIME, at, "`%s` can shift by 0 to 63 bits, not %s", op, mw_short(by, text));
}

INLINE int64_t mw_shr(int64_t a, int64_t by, uint32_t at) {
    if (UNLIKELY((uint64_t)by > 63)) mw_bad_shift(">>", (double)by, at);
    return a >> by;
}

INLINE int64_t mw_shl(int64_t a, int64_t by, uint32_t at) {
    if (UNLIKELY((uint64_t)by > 63)) mw_bad_shift("<<", (double)by, at);
    int64_t shifted = (int64_t)((uint64_t)a << by);
    if (UNLIKELY(shifted >> by != a)) mw_too_many_bits(ldexp((double)a, (int)by), at);
    return shifted;
}

INLINE double mw_div(double a, double b, uint32_t at) {
    if (UNLIKELY(b == 0)) mw_fail(E_RUNTIME, at, "can't divide by zero");
    return a / b;
}

INLINE double mw_rem(double a, double b, uint32_t at) {
    if (UNLIKELY(b == 0)) mw_fail(E_RUNTIME, at, "can't take the remainder of dividing by zero");
    return fmod(a, b);
}

INLINE int64_t mw_rem_int(int64_t a, int64_t b, uint32_t at) {
    if (UNLIKELY(b == 0)) mw_fail(E_RUNTIME, at, "can't take the remainder of dividing by zero");
    return a % b;
}

static double mw_modulo(double a, double b, uint32_t at) {
    if (b == 0) mw_fail(E_RUNTIME, at, "can't take `modulo` by zero");
    double r = fmod(a, b);
    return r < 0 ? r + fabs(b) : r;
}

static int64_t mw_modulo_int(int64_t a, int64_t b, uint32_t at) {
    if (b == 0) mw_fail(E_RUNTIME, at, "can't take `modulo` by zero");
    int64_t r = a % b;
    return r < 0 ? r + (b < 0 ? -b : b) : r;
}

// Neither NaN nor an infinity is.
INLINE bool mw_is_whole(double n) { return n - trunc(n) == 0; }

INLINE int64_t mw_div_trunc(int64_t a, int64_t b, uint32_t at) {
    if (UNLIKELY(b == 0)) mw_fail(E_RUNTIME, at, "can't divide by zero");
    return a / b;
}
INLINE int64_t mw_div_floor(int64_t a, int64_t b, uint32_t at) {
    int64_t q = mw_div_trunc(a, b, at);
    return q - (a % b != 0 && (a < 0) != (b < 0));
}
INLINE int64_t mw_div_ceil(int64_t a, int64_t b, uint32_t at) {
    int64_t q = mw_div_trunc(a, b, at);
    return q + (a % b != 0 && (a < 0) == (b < 0));
}
INLINE int64_t mw_div_round(int64_t a, int64_t b, uint32_t at) {
    return (int64_t)round(mw_div((double)a, (double)b, at));
}

INLINE int64_t mw_checked(int64_t n, uint32_t at) {
    if (UNLIKELY(n > (1ll << 53) || n < -(1ll << 53))) mw_too_big(at);
    return n;
}

static double mw_clamp(double x, double lo, double hi, uint32_t at) {
    if (lo != lo || hi != hi || lo > hi) {
        char a[400], b[400];
        a[mw_num_text(lo, a)] = 0;
        b[mw_num_text(hi, b)] = 0;
        mw_fail(E_RUNTIME, at, "`clamp` needs `low` to be at most `high`, but got %s and %s", a, b);
    }
    return x < lo ? lo : x > hi ? hi : x;
}

static int64_t mw_whole(double n, const char *name, int i, uint32_t at) {
    if (UNLIKELY(!mw_is_whole(n))) {
        char text[400];
        text[mw_num_text(n, text)] = 0;
        mw_fail(E_TYPE, at, "`%s` wants a whole number as argument %d, but got %s", name, i + 1, text);
    }
    if (n >= 9223372036854775808.0) return INT64_MAX;
    if (n < -9223372036854775808.0) return INT64_MIN;
    return (int64_t)n;
}

// ---- Whiskers --------------------------------------------------------------------------------

static Str mw_letters[128];
static uint8_t mw_letter_bytes[128];
static Str mw_empty = {(const uint8_t *)"", 0, 0, 1, ASCII | CONSTANT};

// The compiler works out the same hash for the texts in a program.
static uint32_t mw_hash_bytes(const uint8_t *p, size_t len) {
    const uint64_t K = 0x9E3779B97F4A7C15ull;
    uint64_t h = len, word;
    while (len >= 8) {
        memcpy(&word, p, 8);
        h = ((h << 23 | h >> 41) ^ word) * K;
        p += 8;
        len -= 8;
    }
    if (len) {
        word = 0;
        if (len >= 4) {
            uint32_t low, high;
            memcpy(&low, p, 4);
            memcpy(&high, p + len - 4, 4);
            word = low | (uint64_t)high << (len - 4) * 8;
        } else {
            word = p[0] | (uint64_t)p[len / 2] << (len / 2) * 8 | (uint64_t)p[len - 1] << (len - 1) * 8;
        }
        h = ((h << 23 | h >> 41) ^ word) * K;
    }
    uint32_t mixed = (uint32_t)(h ^ h >> 32);
    return mixed ? mixed : 1;
}

INLINE uint32_t mw_hash(const Str *s) {
    uint32_t hash = __atomic_load_n(&s->hash, __ATOMIC_RELAXED);
    if (LIKELY(hash)) return hash;
    hash = mw_hash_bytes(s->p, s->len);
    __atomic_store_n(&((Str *)s)->hash, hash, __ATOMIC_RELAXED);
    return hash;
}

static bool mw_is_ascii(const uint8_t *p, size_t len) {
    uint64_t high = 0, word;
    size_t i = 0;
    for (; i + 8 <= len; i += 8) {
        memcpy(&word, p + i, 8);
        high |= word;
    }
    for (; i < len; i++) high |= p[i];
    return !(high & 0x8080808080808080ull);
}

INLINE Str *mw_str(const uint8_t *p, size_t len, size_t chars, bool ascii) {
    Str *s = ascii ? NEW(Str) : &NEW(LongStr)->str;
    s->p = p;
    s->len = (uint32_t)len;
    s->chars = (uint32_t)chars;
    s->flags = ascii ? ASCII : MORE;
    return s;
}

// Whiskers with a copy of these bytes.
static Str *mw_text(const char *bytes, size_t len) {
    if (!len) return &mw_empty;
    uint8_t *p = mw_alloc(len, true);
    memcpy(p, bytes, len);
    bool ascii = mw_is_ascii(p, len);
    return mw_str(p, len, ascii ? len : mw_utf8_count(p, len), ascii);
}

INLINE int mw_encode(Letter c, uint8_t *out) {
    if (c < 0) return 0;
    if (c < 0x80) return out[0] = (uint8_t)c, 1;
    if (c < 0x800) return out[0] = 0xC0 | c >> 6, out[1] = 0x80 | (c & 63), 2;
    if (c < 0x10000) {
        out[0] = 0xE0 | c >> 12, out[1] = 0x80 | (c >> 6 & 63), out[2] = 0x80 | (c & 63);
        return 3;
    }
    out[0] = 0xF0 | c >> 18, out[1] = 0x80 | (c >> 12 & 63);
    out[2] = 0x80 | (c >> 6 & 63), out[3] = 0x80 | (c & 63);
    return 4;
}

// Text is always valid UTF-8: it is checked where it comes in.
INLINE Letter mw_decode(const uint8_t *p, int *len) {
    uint8_t a = p[0];
    if (a < 0x80) return *len = 1, a;
    if (a < 0xE0) return *len = 2, (a & 31) << 6 | (p[1] & 63);
    if (a < 0xF0) return *len = 3, (a & 15) << 12 | (p[1] & 63) << 6 | (p[2] & 63);
    return *len = 4, (a & 7) << 18 | (p[1] & 63) << 12 | (p[2] & 63) << 6 | (p[3] & 63);
}

COLD static Str *mw_wide_letter(Letter c) {
    uint8_t bytes[4];
    int len = mw_encode(c, bytes);
    uint8_t *p = mw_alloc(4, true);
    memcpy(p, bytes, 4);
    return mw_str(p, len, 1, false);
}

INLINE Str *mw_letter_str(Letter c) {
    if (LIKELY((uint32_t)c < 128)) return &mw_letters[c];
    if (c == LETTER_NONE) return &mw_empty;
    if (c == LETTER_MEW) return 0;
    return mw_wide_letter(c);
}

// Texts that aren't all ASCII have a byte for each character, which is `NOT_ASCII` or the character,
// and after those the places where every 32nd character starts. `PLAIN` is added to such a place if
// the character there and the 31 after it take a byte each.
#define PLAIN (1u << 31)
#define NOT_ASCII 0xFF

INLINE uint32_t *mw_marks_after(const Str *s, uint8_t *letters) {
    return (uint32_t *)(letters + ((size_t)s->chars + 3) / 4 * 4);
}

COLD static uint8_t *mw_make_letters(Str *s) {
    // Collections don't look into the texts that are part of the program.
    size_t size = ((size_t)s->chars + 3) / 4 * 4 + (s->chars / 32 + 1) * sizeof(uint32_t);
    uint8_t *letters = s->flags & CONSTANT ? malloc(size) : mw_alloc(size, true);
    if (!letters) mw_no_memory();
    uint32_t *marks = mw_marks_after(s, letters);
    uint32_t at = 0, count = 0;
    while (at < s->len) {
        if (at + 32 <= s->len && mw_is_ascii(s->p + at, 32)) {
            memcpy(letters + count, s->p + at, 32);
            uint32_t next = (count + 31) / 32;
            marks[next] = at + next * 32 - count;
            at += 32, count += 32;
            continue;
        }
        for (uint32_t end = s->len - at > 32 ? at + 32 : s->len; at < end; at++) {
            uint8_t byte = s->p[at];
            if ((byte & 0xC0) == 0x80) continue;
            if (count % 32 == 0) marks[count / 32] = at;
            letters[count++] = byte < 0x80 ? byte : NOT_ASCII;
        }
    }
    for (uint32_t i = 0; i < s->chars / 32; i++) {
        if (mw_is_ascii(letters + i * 32, 32)) marks[i] |= PLAIN;
    }
    __atomic_store_n(&((LongStr *)s)->more, (uintptr_t)letters | 1, __ATOMIC_RELEASE);
    return letters;
}

INLINE uint8_t *mw_letters_of(Str *s) {
    uintptr_t more = __atomic_load_n(&((LongStr *)s)->more, __ATOMIC_ACQUIRE);
    return LIKELY(more & 1) ? (uint8_t *)(more - 1) : mw_make_letters(s);
}

static uint32_t mw_byte_far(const Str *s, uint32_t byte, uint32_t chars) {
    while (chars--) {
        do byte++;
        while ((s->p[byte] & 0xC0) == 0x80);
    }
    return byte;
}

INLINE uint32_t mw_byte_of(Str *s, uint32_t at) {
    if (LIKELY(s->flags & ASCII)) return at < s->len ? at : s->len;
    if (UNLIKELY(at >= s->chars)) return s->len;
    uint32_t mark = mw_marks_after(s, mw_letters_of(s))[at / 32];
    if (LIKELY(mark & PLAIN)) return (mark & ~PLAIN) + at % 32;
    return mw_byte_far(s, mark, at % 32);
}

static int64_t mw_char_of(Str *s, uint32_t byte) {
    if (s->flags & ASCII) return byte;
    uint32_t *marks = mw_marks_after(s, mw_letters_of(s)), lo = 0, hi = (s->chars + 31) / 32;
    while (hi - lo > 1) {
        uint32_t mid = (lo + hi) / 2;
        if ((marks[mid] & ~PLAIN) <= byte) lo = mid;
        else hi = mid;
    }
    uint32_t start = marks[lo] & ~PLAIN;
    return lo * 32 + mw_utf8_count(s->p + start, byte - start);
}

COLD static Letter mw_far_letter(Str *s, uint32_t at) {
    int len;
    return mw_decode(s->p + mw_byte_of(s, at), &len);
}

INLINE Letter mw_letter_at(Str *s, uint32_t at) {
    uint8_t c = (LIKELY(s->flags & ASCII) ? s->p : mw_letters_of(s))[at];
    return LIKELY(c != NOT_ASCII) ? c : mw_far_letter(s, at);
}

__attribute__((noinline)) static int64_t mw_code_from_end(Str *s, int64_t i) {
    if (i < 0) i += s->chars;
    return (uint64_t)i < s->chars ? mw_letter_at(s, (uint32_t)i) : INT_MEW;
}

// The number of a character, or mew if it isn't there.
INLINE int64_t mw_code_at(Str *s, int64_t i) {
    return LIKELY((uint64_t)i < s->chars) ? mw_letter_at(s, (uint32_t)i) : mw_code_from_end(s, i);
}

INLINE uint32_t mw_bound(int64_t i, uint32_t len) {
    if (i < 0) i += len;
    return i < 0 ? 0 : i > len ? len : (uint32_t)i;
}

// The ASCII letters that `skip_to` and `skip_past` look for: bit `c / 16` of `low[c % 16]`. `wide` is
// for one that has others too.
typedef struct Set {
    uint8_t low[16];
    bool wide;
} Set;

static Set mw_letter_set(const Str *letters) {
    Set set = {.wide = !(letters->flags & ASCII)};
    for (uint32_t i = 0; i < letters->len; i++) {
        uint8_t c = letters->p[i];
        if (c < 0x80) set.low[c & 15] |= 1 << (c >> 4);
    }
    return set;
}

#ifdef __ARM_NEON
// Looks at 16 letters, and gives 4 bits for each where `mw_skip` may have to stop.
INLINE uint64_t mw_stops(const uint8_t *p, const Set *set, bool past) {
    static const uint8_t bits[16] = {1, 2, 4, 8, 16, 32, 64, 128};
    uint8x16_t letters = vld1q_u8(p);
    uint8x16_t low = vqtbl1q_u8(vld1q_u8(set->low), vandq_u8(letters, vdupq_n_u8(15)));
    uint8x16_t stops = vtstq_u8(low, vqtbl1q_u8(vld1q_u8(bits), vshrq_n_u8(letters, 4)));
    if (past) stops = vmvnq_u8(stops);
    else if (set->wide) stops = vorrq_u8(stops, vceqq_u8(letters, vdupq_n_u8(NOT_ASCII)));
    return vget_lane_u64(vreinterpret_u64_u8(vshrn_n_u16(vreinterpretq_u16_u8(stops), 4)), 0);
}
#endif

static int64_t mw_skip_far(Str *s, const Str *letters, const Set *set, uint32_t at, bool past) {
    const uint8_t *p = s->flags & ASCII ? s->p : mw_letters_of(s);
    for (; at < s->chars; at++) {
#ifdef __ARM_NEON
        while (s->chars - at >= 16) {
            uint64_t stops = mw_stops(p + at, set, past);
            at += stops ? __builtin_ctzll(stops) / 4 : 16;
            if (stops) break;
        }
        if (at == s->chars) break;
#endif
        uint8_t c = p[at];
        bool is_letter = c < 0x80 && set->low[c & 15] >> (c >> 4) & 1;
        if (UNLIKELY(c == NOT_ASCII && set->wide)) {
            uint8_t bytes[4];
            is_letter = memmem(letters->p, letters->len, bytes, mw_encode(mw_far_letter(s, at), bytes));
        }
        if (is_letter != past) break;
    }
    return at;
}

// Where the first character from `from` on is that is one of the letters, or isn't if `past`.
INLINE int64_t mw_skip(Str *s, const Str *letters, const Set *set, int64_t from, bool past) {
    uint32_t at = mw_bound(from, s->chars);
#ifdef __ARM_NEON
    if (LIKELY(s->chars - at >= 16 && !set->wide)) {
        const uint8_t *p = LIKELY(s->flags & ASCII) ? s->p : mw_letters_of(s);
        uint64_t stops = mw_stops(p + at, set, past);
        if (LIKELY(stops)) return at + __builtin_ctzll(stops) / 4;
        at += 16;
    }
#endif
    return mw_skip_far(s, letters, set, at, past);
}

INLINE Letter mw_from_code(int64_t code) {
    bool is_letter = (uint64_t)code < 0xD800 || (code >= 0xE000 && code < 0x110000);
    return is_letter ? (Letter)code : LETTER_MEW;
}

INLINE int64_t mw_to_int(double n) {
    if (n != n) return 0;
    if (n >= 9e18) return INT64_MAX;
    if (n <= -9e18) return INT64_MIN + 1;
    return (int64_t)n;
}

// Shares the text with `s`.
INLINE Str *mw_slice(Str *s, int64_t from, int64_t to) {
    uint32_t lo = mw_bound(from, s->chars), hi = mw_bound(to, s->chars);
    if (lo >= hi) return &mw_empty;
    if (hi - lo == 1) return mw_letter_str(mw_letter_at(s, lo));
    if (LIKELY(s->flags & ASCII)) return mw_str(s->p + lo, hi - lo, hi - lo, true);
    uint32_t a = mw_byte_of(s, lo), b = mw_byte_of(s, hi);
    return mw_str(s->p + a, b - a, hi - lo, b - a == hi - lo);
}

// The same in `part`, for whiskers that nothing keeps.
INLINE Str *mw_part(Str *part, Str *s, int64_t from, int64_t to) {
    uint32_t lo = mw_bound(from, s->chars), hi = mw_bound(to, s->chars);
    if (lo > hi) lo = hi;
    uint32_t a = mw_byte_of(s, lo), b = mw_byte_of(s, hi);
    *part = (Str){.p = s->p + a, .len = b - a, .chars = hi - lo};
    return part;
}

// Reading a little more than there is saves time. It is safe, but a sanitizer would object.
#if defined(__SANITIZE_ADDRESS__) || defined(__SANITIZE_THREAD__)
#define EXACT_READS
#elif defined(__has_feature)
#if __has_feature(address_sanitizer) || __has_feature(memory_sanitizer) || __has_feature(thread_sanitizer)
#define EXACT_READS
#endif
#endif

#if defined(__ARM_NEON) && !defined(EXACT_READS)
// What comes after a text can be read, unless that's on another page.
#define CAN_READ_16(p) (((uintptr_t)(p) & 4095) <= 4080)

// 4 bits for each of 16 bytes, which are set where they are equal.
INLINE uint64_t mw_same_16(const uint8_t *a, const uint8_t *b) {
    uint8x16_t same = vceqq_u8(vld1q_u8(a), vld1q_u8(b));
    return vget_lane_u64(vreinterpret_u64_u8(vshrn_n_u16(vreinterpretq_u16_u8(same), 4)), 0);
}
#endif

// Most texts that are compared are short, and a call for each would take longer than comparing them.
INLINE bool mw_same_bytes(const uint8_t *a, const uint8_t *b, uint32_t len) {
    if (__builtin_constant_p(len) || UNLIKELY(len > 16)) return !memcmp(a, b, len);
#if defined(__ARM_NEON) && !defined(EXACT_READS)
    // Takes the same steps for all of these lengths.
    if (LIKELY(len && CAN_READ_16(a) && CAN_READ_16(b))) return !(~mw_same_16(a, b) << (64 - 4 * len));
#endif
    uint64_t x, y, v, w;
    if (len >= 8) {
        memcpy(&x, a, 8), memcpy(&y, b, 8);
        memcpy(&v, a + len - 8, 8), memcpy(&w, b + len - 8, 8);
        return !((x ^ y) | (v ^ w));
    }
    if (len >= 4) {
        uint32_t p, q, r, s;
        memcpy(&p, a, 4), memcpy(&q, b, 4);
        memcpy(&r, a + len - 4, 4), memcpy(&s, b + len - 4, 4);
        return !((p ^ q) | (r ^ s));
    }
    return !len || (a[0] == b[0] && a[len / 2] == b[len / 2] && a[len - 1] == b[len - 1]);
}

INLINE bool mw_str_eq(const Str *a, const Str *b) {
    if (a == b) return true;
    if (!a || !b) return false;
    // Equal texts in the program are one and the same.
    if (a->flags & b->flags & CONSTANT) return false;
    // The second one is more often part of the program, and then its length is known.
    return a->len == b->len && mw_same_bytes(a->p, b->p, b->len);
}

INLINE bool mw_letter_eq_str(Letter c, const Str *s) {
    if (!s) return c == LETTER_MEW;
    if (c == LETTER_MEW) return false;
    uint8_t bytes[4];
    uint32_t len = mw_encode(c, bytes);
    return len == s->len && !memcmp(bytes, s->p, len);
}

static int mw_str_cmp(const Str *a, const Str *b) {
    int order = memcmp(a->p, b->p, a->len < b->len ? a->len : b->len);
    return order ? order : (a->len > b->len) - (a->len < b->len);
}

static int64_t mw_find_bytes(const Str *s, const Str *needle, uint32_t from) {
    if (needle->len == 0) return from;
    if (needle->len > s->len - from) return -1;
    const uint8_t *found = memmem(s->p + from, s->len - from, needle->p, needle->len);
    return found ? found - s->p : -1;
}

INLINE bool mw_starts_with(const Str *s, const Str *prefix) {
    return s->len >= prefix->len && !memcmp(s->p, prefix->p, prefix->len);
}

INLINE bool mw_ends_with(const Str *s, const Str *suffix) {
    return s->len >= suffix->len && !memcmp(s->p + s->len - suffix->len, suffix->p, suffix->len);
}

// One of the things that are joined into whiskers.
typedef struct Piece {
    const uint8_t *p;
    uint32_t len, chars;
    Str *str;
    uint8_t own[24];
} Piece;

INLINE void mw_piece_str(Piece *piece, Str *s) {
    piece->p = s->p;
    piece->len = s->len;
    piece->chars = s->chars;
    piece->str = s;
}

INLINE void mw_piece_letter(Piece *piece, Letter c) {
    piece->p = piece->own;
    piece->len = mw_encode(c, piece->own);
    piece->chars = c >= 0;
    piece->str = 0;
}

static void mw_piece_int(Piece *piece, int64_t n) {
    piece->p = piece->own;
    piece->len = piece->chars = mw_int_text(n, (char *)piece->own);
    piece->str = 0;
}

static Str *mw_num_str(double n) {
    char text[400];
    return mw_text(text, mw_num_text(n, text));
}

// Text that is added to again and again grows in place: what is after its end belongs to nobody.
INLINE Str *mw_join(Piece *pieces, int count, uint32_t at) {
    uint64_t len = 0, chars = 0;
    for (int i = 0; i < count; i++) {
        len += pieces[i].len;
        chars += pieces[i].chars;
    }
    if (UNLIKELY(len > MAX_BYTES)) mw_check_bytes((double)len, at);
    if (len == 0) return &mw_empty;
    if (len == 1) {
        while (!pieces->len) pieces++;
        return &mw_letters[pieces->p[0]];
    }
    Str *first = pieces[0].str;
    uint8_t *to;
    const uint8_t *start;
    Str *made;
    int from = 0;
    if (pieces[0].len >= 32) {
        uintptr_t more = first && first->flags & MORE ? ((LongStr *)first)->more : 0;
        Buf *buf = more & 1 ? 0 : (Buf *)more;
        uint32_t added = (uint32_t)len - pieces[0].len, me = mw_me()->id;
        if (buf && buf->owner == me && first->p + first->len == buf->data + buf->used
            && buf->cap - buf->used >= added) {
            start = first->p;
            to = buf->data + buf->used;
            buf->used += added;
            from = 1;
        } else {
            uint32_t cap = (uint32_t)len * 2;
            buf = mw_alloc(sizeof(Buf) + cap, true);
            buf->cap = cap;
            buf->used = (uint32_t)len;
            buf->owner = me;
            start = to = buf->data;
        }
        LongStr *whole = NEW(LongStr);
        whole->str = (Str){start, (uint32_t)len, (uint32_t)chars, 0, MORE | (len == chars ? ASCII : 0)};
        whole->more = (uintptr_t)buf;
        made = &whole->str;
    } else {
        start = to = mw_alloc(len, true);
        made = mw_str(start, len, chars, len == chars);
    }
    for (int i = from; i < count; i++) {
        memcpy(to, pieces[i].p, pieces[i].len);
        to += pieces[i].len;
    }
    return made;
}

static Str *mw_repeat(Str *s, double times, uint32_t at) {
    mw_check_bytes(s->len * times, at);
    uint32_t count = (uint32_t)times, len = s->len * count;
    if (len == 0) return &mw_empty;
    if (count == 1) return s;
    uint8_t *p = mw_alloc(len, true);
    for (uint32_t i = 0; i < count; i++) memcpy(p + i * s->len, s->p, s->len);
    return mw_str(p, len, s->chars * count, s->flags & ASCII);
}

DEAD static void mw_bad_repeat(uint32_t at) {
    mw_fail(E_TYPE, at, "`repeat` can't repeat something a negative number of times");
}

DEAD static void mw_assert_failed(Str *message, uint32_t at) {
    if (!message) mw_fail(E_RUNTIME, at, "assertion failed");
    Piece pieces[2];
    mw_piece_str(&pieces[0], mw_text("assertion failed: ", 18));
    mw_piece_str(&pieces[1], message);
    mw_fail_text(E_RUNTIME, at, mw_join(pieces, 2, at));
}

DEAD static void mw_nothing_to_reduce(uint32_t at) {
    mw_fail(E_RUNTIME, at, "`reduce` of an empty furrball needs an initial value");
}

static Str *mw_times(Str *s, double times, uint32_t at) {
    if (times < 0 || !mw_is_whole(times)) {
        char text[400];
        text[mw_num_text(times, text)] = 0;
        mw_fail(E_TYPE, at, "whiskers can be repeated a whole number of times, not %s", text);
    }
    return mw_repeat(s, times, at);
}

static bool mw_is_space(Letter c) {
    return c == ' ' || (c >= 9 && c <= 13) || c == 0x85 || c == 0xA0 || c == 0x1680
        || (c >= 0x2000 && c <= 0x200A) || c == 0x2028 || c == 0x2029 || c == 0x202F || c == 0x205F
        || c == 0x3000;
}

static Str *mw_bytes_of(Str *s, uint32_t from, uint32_t to) {
    if (from >= to) return &mw_empty;
    if (from == 0 && to == s->len) return s;
    uint32_t chars = s->flags & ASCII ? to - from : (uint32_t)mw_utf8_count(s->p + from, to - from);
    if (to - from == 1) return &mw_letters[s->p[from]];
    return mw_str(s->p + from, to - from, chars, chars == to - from);
}

static Str *mw_trim(Str *s) {
    uint32_t from = 0, to = s->len;
    int len;
    while (from < to && mw_is_space(mw_decode(s->p + from, &len))) from += len;
    while (to > from) {
        uint32_t last = to - 1;
        while ((s->p[last] & 0xC0) == 0x80) last--;
        if (!mw_is_space(mw_decode(s->p + last, &len))) break;
        to = last;
    }
    return mw_bytes_of(s, from, to);
}

// What `parse::<f64>` in Rust accepts.
static double mw_pawrse(Str *s) {
    s = mw_trim(s);
    const char *p = (const char *)s->p;
    size_t len = s->len, i = 0;
    if (!len || len > 4096) return NUM_MEW;
    if (p[i] == '+' || p[i] == '-') i++;
    size_t rest = len - i;
    double sign = p[0] == '-' ? -1 : 1;
    if ((rest == 3 && !strncasecmp(p + i, "inf", 3)) || (rest == 8 && !strncasecmp(p + i, "infinity", 8))) {
        return sign * INFINITY;
    }
    if (rest == 3 && !strncasecmp(p + i, "nan", 3)) return NAN;
    size_t digits = 0;
    while (i < len && p[i] >= '0' && p[i] <= '9') i++, digits++;
    if (i == len && digits && digits < 16) {
        int64_t n = 0;
        for (size_t k = len - digits; k < len; k++) n = n * 10 + (p[k] - '0');
        return sign * (double)n;
    }
    if (i < len && p[i] == '.') {
        i++;
        while (i < len && p[i] >= '0' && p[i] <= '9') i++, digits++;
    }
    if (!digits) return NUM_MEW;
    if (i < len && (p[i] == 'e' || p[i] == 'E')) {
        i++;
        if (i < len && (p[i] == '+' || p[i] == '-')) i++;
        size_t before = i;
        while (i < len && p[i] >= '0' && p[i] <= '9') i++;
        if (i == before) return NUM_MEW;
    }
    if (i != len) return NUM_MEW;
    char *copy = mw_alloc(len + 1, true);
    memcpy(copy, p, len);
    return strtod(copy, 0);
}

static Str *mw_replace(Str *s, Str *from, Str *to, uint32_t at) {
    if (from->len == 0) {
        mw_fail(E_RUNTIME, at, "`replace` can't replace an empty string; there's nothing to find");
    }
    uint64_t count = 0;
    for (int64_t i = 0; (i = mw_find_bytes(s, from, (uint32_t)i)) >= 0; i += from->len) count++;
    if (!count) return s;
    uint64_t len = s->len + count * to->len - count * from->len;
    mw_check_bytes((double)len, at);
    if (!len) return &mw_empty;
    uint8_t *p = mw_alloc(len, true), *out = p;
    uint32_t done = 0;
    for (int64_t i = 0; (i = mw_find_bytes(s, from, done)) >= 0; done = (uint32_t)i + from->len) {
        memcpy(out, s->p + done, i - done);
        out += i - done;
        memcpy(out, to->p, to->len);
        out += to->len;
    }
    memcpy(out, s->p + done, s->len - done);
    if (len == 1) return &mw_letters[p[0]];
    uint64_t chars = s->chars + count * to->chars - count * from->chars;
    return mw_str(p, len, chars, len == chars);
}

static Str *mw_reverse_str(Str *s) {
    if (s->len < 2) return s;
    uint8_t *p = mw_alloc(s->len, true);
    for (uint32_t i = 0; i < s->len;) {
        int len;
        mw_decode(s->p + i, &len);
        memcpy(p + s->len - i - len, s->p + i, len);
        i += len;
    }
    return mw_str(p, s->len, s->chars, s->flags & ASCII);
}

static Str *mw_pad(Str *s, int64_t width, Str *fill, bool at_start, uint32_t at) {
    if (fill->chars == 0 || s->chars >= width) return s;
    uint64_t missing = (uint64_t)width - s->chars;
    Str *rest = mw_slice(fill, 0, (int64_t)(missing % fill->chars));
    mw_check_bytes((double)(missing / fill->chars) * fill->len + s->len + rest->len, at);
    Str *full = mw_repeat(fill, (double)(missing / fill->chars), at);
    Piece pieces[3];
    mw_piece_str(&pieces[at_start ? 0 : 1], full);
    mw_piece_str(&pieces[at_start ? 1 : 2], rest);
    mw_piece_str(&pieces[at_start ? 2 : 0], s);
    return mw_join(pieces, 3, at);
}

static bool mw_in_ranges(const Letter (*ranges)[2], uint32_t count, Letter c) {
    uint32_t lo = 0, hi = count;
    while (lo < hi) {
        uint32_t mid = (lo + hi) / 2;
        if (c < ranges[mid][0]) hi = mid;
        else if (c > ranges[mid][1]) lo = mid + 1;
        else return true;
    }
    return false;
}

// Letters whose other case isn't in ASCII. The compiler writes the table if a program needs it.
typedef struct Case {
    Letter from, to[3];
} Case;
extern const Case mw_upper_cases[], mw_lower_cases[];
extern const uint32_t mw_upper_count, mw_lower_count;

// Letters that have a case, and marks like an apostrophe that a word goes on past.
extern const Letter mw_cased[][2], mw_ignorable[][2];
extern const uint32_t mw_cased_count, mw_ignorable_count;

enum { SIGMA = 0x3A3, FINAL_SIGMA = 0x3C2 };

// Whether the sigma between `from` and `to` is the last letter of a longer word.
static bool mw_ends_a_word(Str *s, uint32_t from, uint32_t to) {
    int step;
    bool before = false;
    while (from > 0) {
        do from--;
        while ((s->p[from] & 0xC0) == 0x80);
        Letter c = mw_decode(s->p + from, &step);
        if (mw_in_ranges(mw_ignorable, mw_ignorable_count, c)) continue;
        before = mw_in_ranges(mw_cased, mw_cased_count, c);
        break;
    }
    if (!before) return false;
    for (; to < s->len; to += step) {
        Letter c = mw_decode(s->p + to, &step);
        if (mw_in_ranges(mw_ignorable, mw_ignorable_count, c)) continue;
        return !mw_in_ranges(mw_cased, mw_cased_count, c);
    }
    return true;
}

static Str *mw_recase(Str *s, bool upper, uint32_t at) {
    const Case *cases = upper ? mw_upper_cases : mw_lower_cases;
    uint32_t count = upper ? mw_upper_count : mw_lower_count;
    uint8_t *p = mw_alloc((size_t)s->len * 3 + 4, true);
    size_t len = 0;
    char first = upper ? 'a' : 'A';
    if (s->flags & ASCII) {
        for (; len < s->len; len++) p[len] = s->p[len] ^ ((uint8_t)(s->p[len] - first) < 26 ? 32 : 0);
    } else {
        for (uint32_t i = 0; i < s->len;) {
            int step;
            Letter c = mw_decode(s->p + i, &step);
            i += step;
            uint32_t lo = 0, hi = count;
            while (lo < hi) {
                uint32_t mid = (lo + hi) / 2;
                if (cases[mid].from < c) lo = mid + 1;
                else hi = mid;
            }
            if (c < 0x80) {
                p[len++] = (uint8_t)(c ^ ((uint8_t)(c - first) < 26 ? 32 : 0));
            } else if (c == SIGMA && !upper && mw_ends_a_word(s, i - step, i)) {
                len += mw_encode(FINAL_SIGMA, p + len);
            } else if (lo < count && cases[lo].from == c) {
                for (int k = 0; k < 3 && cases[lo].to[k]; k++) len += mw_encode(cases[lo].to[k], p + len);
            } else {
                len += mw_encode(c, p + len);
            }
        }
    }
    mw_check_bytes((double)len, at);
    if (len == 0) return &mw_empty;
    if (len == 1) return &mw_letters[p[0]];
    bool ascii = s->flags & ASCII || mw_is_ascii(p, len);
    return mw_str(p, len, ascii ? len : mw_utf8_count(p, len), ascii);
}

// ---- Furrballs -------------------------------------------------------------------------------

INLINE bool mw_plain_rep(Rep rep) { return rep <= R_LETTER; }

#define SHORT 256

static Arr *mw_arr_new(uint64_t cap, uint32_t size, bool plain) {
    // The items of a short one come right after it.
    if (cap <= SHORT / size) {
        Arr *a = mw_alloc(sizeof(Arr) + cap * size, false);
        if (cap) a->data = a + 1;
        a->cap = (uint32_t)cap;
        return a;
    }
    if (cap > INT32_MAX) mw_no_memory();
    Arr *a = NEW(Arr);
    a->data = mw_alloc(cap * size, plain);
    a->cap = (uint32_t)cap;
    return a;
}

// The same without being repeated wherever they are called.
__attribute__((noinline)) MAYBE_UNUSED static void *mw_alloc_far(size_t size, bool plain) {
    return mw_alloc(size, plain);
}

__attribute__((noinline)) MAYBE_UNUSED static Arr *mw_arr_new_far(uint64_t cap, uint32_t size, bool plain) {
    return mw_arr_new(cap, size, plain);
}

#define MOST_ROOM (1 << 26)

COLD static void mw_arr_grow(Arr *a, uint64_t needed, uint32_t size, bool plain) {
    uint64_t cap = a->cap < 4 ? 4 : (uint64_t)a->cap * 2;
    if (cap < needed) cap = needed;
    cap = mw_room_for(cap * size) / size;
    if (cap > INT32_MAX) cap = INT32_MAX;
    if (cap < needed) mw_no_memory();
    // Nothing looks behind the last item, except that a collection takes it for pointers.
    void *data = plain && cap * size > SHARED_LIMIT ? mw_alloc_large(cap * size, true, false)
                                                   : mw_alloc(cap * size, plain);
    if (a->len) memcpy(data, a->data, (size_t)a->len * size);
    a->data = data;
    a->cap = (uint32_t)cap;
}

INLINE MAYBE_UNUSED void mw_arr_room(Arr *a, uint32_t count, uint32_t size, bool plain) {
    if (UNLIKELY(a->cap - a->len < count)) mw_arr_grow(a, (uint64_t)a->len + count, size, plain);
}

// It is only a hint, so asking for far too much does nothing.
MAYBE_UNUSED static void mw_make_room(Arr *a, int64_t count, uint32_t size, bool plain) {
    if (count > a->cap && count <= MOST_ROOM) mw_arr_grow(a, (uint64_t)count, size, plain);
}

INLINE int64_t mw_num_int(double n) { return mw_num_is_mew(n) ? INT_MEW : (int64_t)n; }
INLINE double mw_int_num(int64_t n) { return n == INT_MEW ? NUM_MEW : (double)n; }

#define PUSH(a, type, plain, value)                                               \
    do {                                                                          \
        Arr *to_ = (a);                                                           \
        if (UNLIKELY(to_->len == to_->cap)) mw_arr_grow(to_, to_->len + 1ull, sizeof(type), plain); \
        ((type *)to_->data)[to_->len++] = (value);                                \
    } while (0)

COLD static uint32_t mw_index_slow(int64_t i, uint32_t len, uint32_t at) {
    int64_t from_end = i + len;
    if (i < 0 && from_end >= 0) return (uint32_t)from_end;
    if (len == 0) mw_fail(E_RUNTIME, at, "index %lld is out of bounds; this one is empty", (long long)i);
    mw_fail(E_RUNTIME, at,
            "index %lld is out of bounds; valid indexes are 0 to %u (or -1 to -%u from the end)",
            (long long)i, len - 1, len);
}

INLINE uint32_t mw_index(int64_t i, uint32_t len, uint32_t at) {
    return LIKELY((uint64_t)i < len) ? (uint32_t)i : mw_index_slow(i, len, at);
}

COLD static uint32_t mw_index_num_slow(double n, uint32_t len, uint32_t at) {
    char text[400];
    mw_short(n, text);
    if (!mw_is_whole(n)) mw_fail(E_TYPE, at, "indexes are whole numbers, not %s", text);
    if (fabs(n) < 9e15) return mw_index_slow((int64_t)n, len, at);
    if (len == 0) mw_fail(E_RUNTIME, at, "index %s is out of bounds; this one is empty", text);
    mw_fail(E_RUNTIME, at,
            "index %s is out of bounds; valid indexes are 0 to %u (or -1 to -%u from the end)", text,
            len - 1, len);
}

INLINE uint32_t mw_index_num(double n, uint32_t len, uint32_t at) {
    if (LIKELY(n >= 0 && n < len)) {
        uint32_t i = (uint32_t)n;
        if (LIKELY(i == n)) return i;
    }
    return mw_index_num_slow(n, len, at);
}

DEAD static void mw_bad_index(uint32_t at, V object, V index) {
    if (object.tag == T_ARR || object.tag == T_STR) {
        mw_fail(E_TYPE, at, "%s indexes are numbers, not %s", mw_type_name(object), mw_article(index));
    }
    if (object.tag == T_OBJ) mw_fail(E_TYPE, at, "object keys are whiskers, not %s", mw_article(index));
    mw_fail(E_TYPE, at, "can't index into %s", mw_article(object));
}

DEAD static void mw_bad_assign(uint32_t at, V object, V index) {
    if (object.tag == T_ARR) {
        mw_fail(E_TYPE, at, "furrball indexes are numbers, not %s", mw_type_name(index));
    }
    if (object.tag == T_OBJ) mw_fail(E_TYPE, at, "object keys are whiskers, not %s", mw_article(index));
    if (object.tag == T_STR) {
        mw_fail(E_TYPE, at, "whiskers can't be changed in place; build a new string with `+` or "
                            "`replace` instead");
    }
    mw_fail(E_TYPE, at, "can't assign into a %s", mw_type_name(object));
}

static Arr *mw_arr_slice(Arr *a, int64_t from, int64_t to, uint32_t size, bool plain) {
    uint32_t lo = mw_bound(from, a->len), hi = mw_bound(to, a->len);
    if (hi < lo) hi = lo;
    Arr *out = mw_arr_new(hi - lo, size, plain);
    out->len = hi - lo;
    if (hi > lo) memcpy(out->data, (char *)a->data + (size_t)lo * size, (size_t)(hi - lo) * size);
    return out;
}

// Adds the items of `b` to `a`, which nobody else has seen yet.
static Arr *mw_extend(Arr *a, Arr *b, uint32_t size, bool plain, uint32_t at) {
    uint64_t len = (uint64_t)a->len + b->len;
    mw_check_items((double)len, at);
    if (len > a->cap) mw_arr_grow(a, len, size, plain);
    if (b->len) memcpy((char *)a->data + (size_t)a->len * size, b->data, (size_t)b->len * size);
    a->len = (uint32_t)len;
    return a;
}

static Arr *mw_arr_reverse(Arr *a, uint32_t size, bool plain) {
    Arr *out = mw_arr_new(a->len, size, plain);
    out->len = a->len;
    for (uint32_t i = 0; i < a->len; i++) {
        memcpy((char *)out->data + (size_t)i * size, (char *)a->data + (size_t)(a->len - 1 - i) * size, size);
    }
    return out;
}

static Arr *mw_chars(Str *s, uint32_t at) {
    mw_check_pieces(s->chars, at);
    // A few to spare, since the usual next step is to add some at the end.
    Arr *a = mw_arr_new((uint64_t)s->chars + 8, sizeof(Letter), true);
    a->len = s->chars;
    Letter *out = a->data;
    if (s->flags & ASCII) {
        const uint8_t *p = s->p;
        for (uint32_t i = 0, len = s->len; i < len; i++) out[i] = p[i];
        return a;
    }
    for (uint32_t i = 0; i < s->len;) {
        int len;
        *out++ = mw_decode(s->p + i, &len);
        i += len;
    }
    return a;
}

static Arr *mw_split(Str *s, Str *sep, uint32_t at) {
    Arr *a = mw_arr_new(0, sizeof(Str *), false);
    if (sep->len == 0) {
        mw_check_pieces(s->chars, at);
        for (uint32_t i = 0; i < s->len;) {
            int len;
            Letter c = mw_decode(s->p + i, &len);
            PUSH(a, Str *, false, mw_letter_str(c));
            i += len;
        }
        return a;
    }
    uint32_t done = 0;
    for (int64_t i; (i = mw_find_bytes(s, sep, done)) >= 0; done = (uint32_t)i + sep->len) {
        mw_check_pieces(a->len + 1ull, at);
        PUSH(a, Str *, false, mw_bytes_of(s, done, (uint32_t)i));
    }
    mw_check_pieces(a->len + 1ull, at);
    PUSH(a, Str *, false, mw_bytes_of(s, done, s->len));
    return a;
}

static Arr *mw_split_blanks(Str *s, uint32_t at) {
    Arr *a = mw_arr_new(0, sizeof(Str *), false);
    uint32_t start = 0;
    for (uint32_t i = 0; i < s->len;) {
        int len;
        if (mw_is_space(mw_decode(s->p + i, &len))) {
            if (i > start) PUSH(a, Str *, false, mw_bytes_of(s, start, i));
            start = i + len;
        }
        mw_check_pieces(a->len, at);
        i += len;
    }
    if (s->len > start) PUSH(a, Str *, false, mw_bytes_of(s, start, s->len));
    return a;
}

static uint64_t mw_range_count(double start, double end, double step, uint32_t at) {
    if (step == 0) mw_fail(E_RUNTIME, at, "`range` can't step by 0; it would never arrive");
    double count = ceil((end - start) / step);
    if (!(count > 0)) return 0;
    if (count > MAX_NEW) {
        char text[400];
        text[mw_num_text(count, text)] = 0;
        mw_fail(E_RUNTIME, at, "`range` would make %s numbers, which is more than I'm willing to hold",
                text);
    }
    return (uint64_t)count;
}

// ---- Objects ---------------------------------------------------------------------------------

#define FEW_KEYS 8

static void mw_dict_room(Dict *d, uint64_t cap, uint32_t size) {
    if (cap > UINT32_MAX / 2) mw_no_memory();
    Str **keys = mw_alloc(cap * (sizeof(Str *) + size), false);
    void *vals = keys + cap;
    if (d->len) {
        memcpy(keys, d->keys, d->len * sizeof(Str *));
        memcpy(vals, d->vals, (size_t)d->len * size);
    }
    d->keys = keys;
    d->vals = vals;
    d->cap = (uint32_t)cap;
}

static Dict *mw_dict_new(uint32_t cap, uint32_t size) {
    Dict *d = NEW(Dict);
    if (cap) mw_dict_room(d, cap, size);
    return d;
}

INLINE void mw_dict_note(Dict *d, Str *key, uint32_t place) {
    Index *index = d->index;
    uint32_t hash = mw_hash(key);
    uint64_t at = hash & index->mask;
    while (index->slots[at]) at = (at + 1) & index->mask;
    index->slots[at] = (uint64_t)hash << 32 | place;
    if (key->len == 1) {
        if (!d->letters) d->letters = mw_alloc(128 * sizeof(uint32_t), true);
        d->letters[key->p[0]] = place;
    }
}

COLD static void mw_dict_index(Dict *d, uint64_t slots) {
    d->index = mw_alloc(sizeof(Index) + slots * sizeof(uint64_t), true);
    d->index->mask = slots - 1;
    if (d->letters) memset(d->letters, 0, 128 * sizeof(uint32_t));
    for (uint32_t i = 0; i < d->len; i++) mw_dict_note(d, d->keys[i], i + 1);
}

INLINE uint32_t mw_dict_at_hash(const Dict *d, const uint8_t *p, uint32_t len, uint32_t hash) {
    const Index *index = d->index;
    uint64_t at = hash & index->mask, slot;
    while ((slot = index->slots[at])) {
        if (slot >> 32 == hash) {
            const Str *known = d->keys[(uint32_t)slot - 1];
            if (known->len == len && mw_same_bytes(known->p, p, len)) return (uint32_t)slot;
        }
        at = (at + 1) & index->mask;
    }
    return 0;
}

// The place of a key plus one, or 0.
static uint32_t mw_dict_at(const Dict *d, const Str *key) {
    if (d->index) return mw_dict_at_hash(d, key->p, key->len, mw_hash(key));
    for (uint32_t i = 0; i < d->len; i++) {
        if (mw_str_eq(d->keys[i], key)) return i + 1;
    }
    return 0;
}

INLINE uint32_t mw_dict_at_letter(const Dict *d, Letter c) {
    // Nearly no object has other keys of one letter.
    if (UNLIKELY((uint32_t)c >= 128)) return mw_dict_at(d, mw_letter_str(c));
    if (!(d->seen[c >> 6] >> (c & 63) & 1)) return 0;
    // The key may be gone again.
    if (d->index) return d->letters ? d->letters[c] : 0;
    for (uint32_t i = 0; i < d->len; i++) {
        if (d->keys[i]->len == 1 && d->keys[i]->p[0] == c) return i + 1;
    }
    return 0;
}

// The same for a whole number, whose digits are the key.
static uint32_t mw_dict_at_int(const Dict *d, int64_t n) {
    char text[24];
    uint32_t len = (uint32_t)mw_int_text(n, text);
    const uint8_t *p = (const uint8_t *)text;
    if (d->index) return mw_dict_at_hash(d, p, len, mw_hash_bytes(p, len));
    for (uint32_t i = 0; i < d->len; i++) {
        if (d->keys[i]->len == len && mw_same_bytes(d->keys[i]->p, p, len)) return i + 1;
    }
    return 0;
}

INLINE void *mw_dict_slot(const Dict *d, uint32_t at, uint32_t size) {
    return at ? (char *)d->vals + (size_t)(at - 1) * size : 0;
}

static void *mw_dict_find(const Dict *d, const Str *key, uint32_t size) {
    return mw_dict_slot(d, mw_dict_at(d, key), size);
}

static void *mw_dict_add(Dict *d, Str *key, uint32_t size) {
    if (d->len == d->cap) mw_dict_room(d, d->cap ? (uint64_t)d->cap * 2 : 4, size);
    d->keys[d->len++] = key;
    if (key->len == 1) d->seen[key->p[0] >> 6] |= 1ull << (key->p[0] & 63);
    if (d->len > FEW_KEYS) {
        if (!d->index) mw_dict_index(d, 32);
        else if ((uint64_t)d->len * 2 > d->index->mask) mw_dict_index(d, (d->index->mask + 1) * 2);
        else mw_dict_note(d, key, d->len);
    }
    return (char *)d->vals + (size_t)(d->len - 1) * size;
}

// Where the value of a key goes, whether or not the key was there.
static void *mw_dict_put(Dict *d, Str *key, uint32_t size) {
    uint32_t at = mw_dict_at(d, key);
    return at ? mw_dict_slot(d, at, size) : mw_dict_add(d, key, size);
}

static void *mw_dict_put_int(Dict *d, int64_t n, uint32_t size) {
    uint32_t at = mw_dict_at_int(d, n);
    if (at) return mw_dict_slot(d, at, size);
    char text[24];
    size_t len = (size_t)mw_int_text(n, text);
    return mw_dict_add(d, len == 1 ? &mw_letters[(uint8_t)text[0]] : mw_text(text, len), size);
}

// Takes a key out and moves the ones after it up. Its value is left in `out`.
static bool mw_dict_remove(Dict *d, Str *key, uint32_t size, void *out) {
    uint32_t at = mw_dict_at(d, key);
    if (!at) return false;
    char *slot = (char *)d->vals + (size_t)(at - 1) * size;
    memcpy(out, slot, size);
    memmove(slot, slot + size, (size_t)(d->len - at) * size);
    memmove(d->keys + at - 1, d->keys + at, (d->len - at) * sizeof(Str *));
    d->len--;
    if (d->index) mw_dict_index(d, d->index->mask + 1);
    return true;
}

static Arr *mw_keys(Dict *d) {
    Arr *a = mw_arr_new(d->len, sizeof(Str *), false);
    a->len = d->len;
    if (d->len) memcpy(a->data, d->keys, d->len * sizeof(Str *));
    return a;
}

static Arr *mw_values(Dict *d, uint32_t size, bool plain) {
    Arr *a = mw_arr_new(d->len, size, plain);
    a->len = d->len;
    if (d->len) memcpy(a->data, d->vals, (size_t)d->len * size);
    return a;
}

// ---- Values that can be anything -------------------------------------------------------------

// Reads a stored value. A furrball or object that isn't made of `V`s must only be looked at
// through its `Ty`, so the callers that can meet one use just the tag.
static V mw_load(const Ty *ty, const void *slot) {
    switch (ty->rep) {
        case R_BOOL: return V_bool(*(const Bool *)slot);
        case R_INT: {
            int64_t n = *(const int64_t *)slot;
            return n == INT_MEW ? MEW : V_num((double)n);
        }
        case R_I32: {
            int32_t n = *(const int32_t *)slot;
            return n == INT32_MIN ? MEW : V_num(n);
        }
        case R_I16: {
            int16_t n = *(const int16_t *)slot;
            return n == INT16_MIN ? MEW : V_num(n);
        }
        case R_NUM: {
            double n = *(const double *)slot;
            return mw_num_is_mew(n) ? MEW : V_num(n);
        }
        case R_LETTER: return V_ptr(T_STR, mw_letter_str(*(const Letter *)slot));
        case R_STR: return V_ptr(T_STR, *(Str *const *)slot);
        case R_ARR: return V_ptr(T_ARR, *(void *const *)slot);
        case R_REC:
        case R_DICT: return V_ptr(T_OBJ, *(void *const *)slot);
        case R_FN: {
            Fn f = *(const Fn *)slot;
            if (!f.info) return MEW;
            Fn *boxed = NEW(Fn);
            *boxed = f;
            return V_ptr(T_FUN, boxed);
        }
        case R_ANY: return *(const V *)slot;
    }
    __builtin_unreachable();
}

static V V_int(int64_t n) { return n == INT_MEW ? MEW : V_num((double)n); }
static V V_num_or_mew(double n) { return mw_num_is_mew(n) ? MEW : V_num(n); }
static V V_letter(Letter c) { return V_ptr(T_STR, mw_letter_str(c)); }
INLINE Letter mw_only_letter(V v) {
    if (v.tag == T_MEW) return LETTER_MEW;
    Str *s = v.p;
    return s->chars ? mw_letter_at(s, 0) : LETTER_NONE;
}
static V V_fn(Fn f) {
    if (!f.info) return MEW;
    Fn *boxed = NEW(Fn);
    *boxed = f;
    return V_ptr(T_FUN, boxed);
}

INLINE bool mw_truthy(V v) { return v.tag != T_MEW && !(v.tag == T_BOOL && !v.b); }

// Text that is being put together. On the screen, `line` is where the unfinished line starts.
typedef struct Out {
    char *data;
    size_t len, cap, line;
    bool to_screen;
} Out;

static Out mw_screen = {.to_screen = true};
static bool mw_by_line;
// Whether this is a copy of the program that `litter` made. What it prints is kept for the end.
static bool mw_is_kitten;

static void mw_write_all(int fd, const char *p, size_t len) {
    while (len) {
        ssize_t n = write(fd, p, len);
        if (n < 0 && errno == EINTR) continue;
        // Nobody is listening any more, as in `cats | head`.
        if (n <= 0) _exit(0);
        p += n;
        len -= n;
    }
}

// Writes the finished lines.
static void mw_flush(void) {
    if (mw_is_kitten) return;
    size_t rest = mw_screen.len - mw_screen.line;
    mw_write_all(1, mw_screen.data, mw_screen.line);
    if (rest) memmove(mw_screen.data, mw_screen.data + mw_screen.line, rest);
    mw_screen.len = rest;
    mw_screen.line = 0;
}

COLD static void mw_out_room(Out *out, size_t len) {
    if (out->to_screen && out->line && !mw_is_kitten) {
        mw_flush();
        if (len <= out->cap - out->len) return;
    }
    size_t cap = out->cap ? out->cap * 2 : out->to_screen ? 1 << 16 : 256;
    while (cap < out->len + len) cap *= 2;
    out->data = realloc(out->data, cap);
    if (!out->data) mw_no_memory();
    out->cap = cap;
}

static void mw_put(Out *out, const void *p, size_t len) {
    if (UNLIKELY(len > out->cap - out->len)) mw_out_room(out, len);
    memcpy(out->data + out->len, p, len);
    out->len += len;
}

static void mw_put_c(Out *out, const char *text) { mw_put(out, text, strlen(text)); }

static void mw_put_quoted(Out *out, const uint8_t *p, size_t len) {
    mw_put(out, "\"", 1);
    for (size_t i = 0; i < len; i++) {
        switch (p[i]) {
            case '"': mw_put(out, "\\\"", 2); break;
            case '\\': mw_put(out, "\\\\", 2); break;
            case '\n': mw_put(out, "\\n", 2); break;
            case '\t': mw_put(out, "\\t", 2); break;
            case '\r': mw_put(out, "\\r", 2); break;
            default: mw_put(out, p + i, 1);
        }
    }
    mw_put(out, "\"", 1);
}

// Pairs of the first and last letters of each stretch of the alphabets outside ASCII, with the
// numbers that may come later in a name after them. The compiler writes these.
extern const Letter mw_alphabetic[][2], mw_numeric[][2];
extern const uint32_t mw_alphabetic_count, mw_numeric_count;

static bool mw_is_plain_key(const uint8_t *p, size_t len) {
    if (!len) return false;
    for (size_t i = 0; i < len;) {
        int step;
        Letter c = mw_decode(p + i, &step);
        bool ok = c == '_' || (c | 32) - 'a' < 26u || (i && c - '0' < 10u) || (c >= 128 && mw_in_ranges(mw_alphabetic, mw_alphabetic_count, c))
            || (i && c >= 128 && mw_in_ranges(mw_numeric, mw_numeric_count, c));
        if (!ok) return false;
        i += step;
    }
    return true;
}

typedef struct Inside {
    const void *address;
    const struct Inside *outer;
    int depth;
} Inside;

static void mw_show_into(Out *out, const Ty *ty, const void *slot, bool quoted, const Inside *inside);

static const Shape *mw_shape(const Ty *ty, const void *object) {
    return ty->several ? &ty->shapes[*(const uint16_t *)object] : ty->shapes;
}

// The same furrball can be in many places, so the text can be exponentially longer than the data.
INLINE bool mw_is_too_long(const Out *out) { return UNLIKELY(out->len - out->line > MAX_BYTES); }

static void mw_show_key(Out *out, const uint8_t *p, size_t len) {
    if (mw_is_plain_key(p, len)) mw_put(out, p, len);
    else mw_put_quoted(out, p, len);
    mw_put(out, ": ", 2);
}

static void mw_show_into(Out *out, const Ty *ty, const void *slot, bool quoted, const Inside *inside) {
    V any;
    if (ty->rep == R_ANY) {
        any = *(const V *)slot;
    } else {
        any = mw_load(ty, slot);
    }
    switch ((Tag)any.tag) {
        case T_MEW: mw_put(out, "mew", 3); return;
        case T_BOOL: mw_put_c(out, any.b ? "purrfect" : "clawful"); return;
        case T_NUM: {
            char text[400];
            mw_put(out, text, mw_num_text(any.n, text));
            return;
        }
        case T_STR: {
            Str *s = any.p;
            if (quoted) mw_put_quoted(out, s->p, s->len);
            else mw_put(out, s->p, s->len);
            return;
        }
        case T_FUN: {
            const char *name = ((Fn *)any.p)->info->name;
            if (!name) mw_put_c(out, "<pawction>");
            else if (*name == '!') mw_put_c(out, "<built-in pawction "), mw_put_c(out, name + 1), mw_put(out, ">", 1);
            else mw_put_c(out, "<pawction "), mw_put_c(out, name), mw_put(out, ">", 1);
            return;
        }
        case T_ARR:
        case T_OBJ: break;
    }
    bool is_arr = any.tag == T_ARR;
    for (const Inside *i = inside; i; i = i->outer) {
        if (i->address == any.p) {
            mw_put_c(out, is_arr ? "[...]" : "{...}");
            return;
        }
    }
    Inside here = {any.p, inside, inside ? inside->depth + 1 : 1};
    if (here.depth > 25 || mw_is_too_long(out)) {
        mw_put(out, "...", 3);
        return;
    }
    if (is_arr) {
        const Arr *a = any.p;
        const Ty *item = ty->rep == R_ANY ? &mw_any_ty : ty->item;
        mw_put(out, "[", 1);
        for (uint32_t i = 0; i < a->len && !mw_is_too_long(out); i++) {
            if (i) mw_put(out, ", ", 2);
            mw_show_into(out, item, (char *)a->data + (size_t)i * item->size, true, &here);
        }
        mw_put(out, "]", 1);
        return;
    }
    mw_put(out, "{", 1);
    if (ty->rep == R_REC) {
        const Shape *shape = mw_shape(ty, any.p);
        for (uint32_t i = 0; i < shape->count && !mw_is_too_long(out); i++) {
            const Field *field = &shape->fields[i];
            if (i) mw_put(out, ", ", 2);
            mw_show_key(out, (const uint8_t *)field->name, strlen(field->name));
            mw_show_into(out, field->ty, (char *)any.p + field->offset, true, &here);
        }
    } else {
        const Dict *d = any.p;
        const Ty *item = ty->rep == R_ANY ? &mw_any_ty : ty->item;
        for (uint32_t i = 0; i < d->len && !mw_is_too_long(out); i++) {
            if (i) mw_put(out, ", ", 2);
            mw_show_key(out, d->keys[i]->p, d->keys[i]->len);
            mw_show_into(out, item, (char *)d->vals + (size_t)i * item->size, true, &here);
        }
    }
    mw_put(out, "}", 1);
}

// Stops the program if the text plus `more` bytes is longer than whiskers can be.
static void mw_check_out(Out *out, size_t more, uint32_t at) {
    size_t len = out->len - out->line + more;
    if (LIKELY(len <= MAX_BYTES)) return;
    if (out->to_screen) out->len = out->line;
    else free(out->data);
    mw_check_bytes((double)len, at);
}

static void mw_put_checked(Out *out, const Str *s, uint32_t at) {
    mw_check_out(out, s->len, at);
    mw_put(out, s->p, s->len);
}

static void mw_show(Out *out, const Ty *ty, const void *slot, uint32_t at) {
    if (ty->rep == R_ANY && ((const V *)slot)->tag == T_STR) {
        mw_put_checked(out, ((const V *)slot)->p, at);
        return;
    }
    mw_show_into(out, ty, slot, false, 0);
    mw_check_out(out, 0, at);
}

static Str *mw_shown(const Ty *ty, const void *slot, uint32_t at) {
    if (ty->rep == R_ANY && ((const V *)slot)->tag == T_STR) return ((const V *)slot)->p;
    Out out = {0};
    mw_show(&out, ty, slot, at);
    Str *s = mw_text(out.data, out.len);
    free(out.data);
    return s;
}

static void mw_print(const Ty *ty, const void *slot, uint32_t at) { mw_show(&mw_screen, ty, slot, at); }
static void mw_print_str(const Str *s, uint32_t at) { mw_put_checked(&mw_screen, s, at); }
static void mw_print_end(void) {
    mw_put(&mw_screen, "\n", 1);
    mw_screen.line = mw_screen.len;
    if (mw_by_line) mw_flush();
}

// Two containers that are being compared further out. One that turns up inside itself is equal
// unless something else differs.
typedef struct Pair {
    const void *a, *b;
    const struct Pair *outer;
    int depth;
} Pair;

static bool mw_is_same(V x, V y) {
    if (x.tag != y.tag) return false;
    switch ((Tag)x.tag) {
        case T_MEW: return true;
        case T_BOOL: return x.b == y.b;
        case T_NUM: return x.n == y.n;
        case T_STR: return mw_str_eq(x.p, y.p);
        case T_FUN: return ((Fn *)x.p)->info == ((Fn *)y.p)->info && ((Fn *)x.p)->env == ((Fn *)y.p)->env;
        case T_ARR:
        case T_OBJ: break;
    }
    return x.p == y.p;
}

static bool mw_equal(const Ty *ta, const void *a, const Ty *tb, const void *b, const Pair *outer) {
    V x = mw_load(ta, a), y = mw_load(tb, b);
    if (x.tag != y.tag) return false;
    switch ((Tag)x.tag) {
        case T_MEW: return true;
        case T_BOOL: return x.b == y.b;
        case T_NUM: return x.n == y.n;
        case T_STR: return mw_str_eq(x.p, y.p);
        case T_FUN: return ((Fn *)x.p)->info == ((Fn *)y.p)->info && ((Fn *)x.p)->env == ((Fn *)y.p)->env;
        case T_ARR:
        case T_OBJ: break;
    }
    if (x.p == y.p) return true;
    for (const Pair *p = outer; p; p = p->outer) {
        if (p->a == x.p && p->b == y.p) return true;
    }
    Pair here = {x.p, y.p, outer, outer ? outer->depth + 1 : 1};
    CHECK_STACK(0);
    if (x.tag == T_ARR) {
        const Arr *p = x.p, *q = y.p;
        const Ty *tp = ta->rep == R_ANY ? ta : ta->item, *tq = tb->rep == R_ANY ? tb : tb->item;
        if (p->len != q->len) return false;
        for (uint32_t i = 0; i < p->len; i++) {
            if (!mw_equal(tp, (char *)p->data + (size_t)i * tp->size, tq,
                          (char *)q->data + (size_t)i * tq->size, &here)) return false;
        }
        return true;
    }
    if (ta->rep == R_REC && tb->rep == R_REC) {
        const Shape *sa = mw_shape(ta, x.p), *sb = mw_shape(tb, y.p);
        if (sa->count != sb->count) return false;
        for (uint32_t i = 0; i < sa->count; i++) {
            const Field *f = &sa->fields[i], *g = i < sb->count && sb->fields[i].name == f->name ? &sb->fields[i] : 0;
            for (uint32_t k = 0; k < sb->count && !g; k++) {
                if (!strcmp(f->name, sb->fields[k].name)) g = &sb->fields[k];
            }
            if (!g || !mw_equal(f->ty, (char *)x.p + f->offset, g->ty, (char *)y.p + g->offset, &here)) return false;
        }
        return true;
    }
    if (ta->rep == R_REC || tb->rep == R_REC) {
        bool first = ta->rep == R_REC;
        const Ty *rec = first ? ta : tb, *other = first ? tb : ta;
        const char *r = first ? x.p : y.p;
        const Dict *d = first ? y.p : x.p;
        const Ty *item = other->rep == R_ANY ? other : other->item;
        const Shape *shape = mw_shape(rec, r);
        if (shape->count != d->len) return false;
        for (uint32_t i = 0; i < shape->count; i++) {
            const Field *f = &shape->fields[i];
            void *found = mw_dict_find(d, mw_text(f->name, strlen(f->name)), item->size);
            if (!found || !mw_equal(f->ty, r + f->offset, item, found, &here)) return false;
        }
        return true;
    }
    const Dict *p = x.p, *q = y.p;
    const Ty *tp = ta->rep == R_ANY ? ta : ta->item, *tq = tb->rep == R_ANY ? tb : tb->item;
    if (p->len != q->len) return false;
    for (uint32_t i = 0; i < p->len; i++) {
        void *found = mw_dict_find(q, p->keys[i], tq->size);
        if (!found || !mw_equal(tp, (char *)p->vals + (size_t)i * tp->size, tq, found, &here)) return false;
    }
    return true;
}

static Str *mw_key(V key, V object, uint32_t at) {
    if (key.tag == T_STR) return key.p;
    if (key.tag == T_NUM || key.tag == T_BOOL) return mw_shown(&mw_any_ty, &key, at);
    mw_bad_index(at, object, key);
}

static V mw_any_get(V object, V index, uint32_t at) {
    if (object.tag == T_ARR && index.tag == T_NUM) {
        Arr *a = object.p;
        return ((V *)a->data)[mw_index_num(index.n, a->len, at)];
    }
    if (object.tag == T_STR && index.tag == T_NUM) {
        Str *s = object.p;
        return V_letter(mw_letter_at(s, mw_index_num(index.n, s->chars, at)));
    }
    if (object.tag == T_OBJ) {
        V *found = mw_dict_find(object.p, mw_key(index, object, at), sizeof(V));
        return found ? *found : MEW;
    }
    mw_bad_index(at, object, index);
}

static void mw_any_set(V object, V index, V value, uint32_t at) {
    if (object.tag == T_ARR && index.tag == T_NUM) {
        Arr *a = object.p;
        ((V *)a->data)[mw_index_num(index.n, a->len, at)] = value;
    } else if (object.tag == T_OBJ) {
        *(V *)mw_dict_put(object.p, mw_key(index, object, at), sizeof(V)) = value;
    } else {
        mw_bad_assign(at, object, index);
    }
}

static bool mw_arr_has(const Arr *a, const Ty *item, const Ty *ty, const void *slot) {
    for (uint32_t i = 0; i < a->len; i++) {
        if (mw_equal(item, (char *)a->data + (size_t)i * item->size, ty, slot, 0)) return true;
    }
    return false;
}

static int64_t mw_arr_find(const Arr *a, const Ty *item, const Ty *ty, const void *slot) {
    for (uint32_t i = 0; i < a->len; i++) {
        if (mw_equal(item, (char *)a->data + (size_t)i * item->size, ty, slot, 0)) return i;
    }
    return -1;
}

static bool mw_any_in(V item, V holder, uint32_t at) {
    if (holder.tag == T_ARR) return mw_arr_has(holder.p, &mw_any_ty, &mw_any_ty, &item);
    if (holder.tag == T_OBJ) return mw_dict_at(holder.p, mw_key(item, holder, at)) != 0;
    if (holder.tag == T_STR && item.tag == T_STR) return mw_find_bytes(holder.p, item.p, 0) >= 0;
    mw_bad_op(at, "~", item, holder);
}

typedef enum { ADD, SUB, MUL, DIV, REM, LT, GT, LTEQ, GTEQ, BITAND, BITOR, BITXOR, SHL, SHR } Op;
static const char *const mw_ops[] = {"+", "-", "*", "/", "%", "<", ">", "<=", ">=", "&", "|", "^", "<<", ">>"};

static V mw_any_op(Op op, V a, V b, uint32_t at) {
    if (a.tag == T_NUM && b.tag == T_NUM) {
        double x = a.n, y = b.n;
        switch (op) {
            case ADD: return V_num(x + y);
            case SUB: return V_num(x - y);
            case MUL: return V_num(x * y);
            case DIV: return V_num(mw_div(x, y, at));
            case REM: return V_num(mw_rem(x, y, at));
            case LT: return V_bool(x < y);
            case GT: return V_bool(x > y);
            case LTEQ: return V_bool(x <= y);
            case GTEQ: return V_bool(x >= y);
            case BITAND: return V_num((double)(mw_bits(x, at) & mw_bits(y, at)));
            case BITOR: return V_num((double)(mw_bits(x, at) | mw_bits(y, at)));
            case BITXOR: return V_num((double)(mw_bits(x, at) ^ mw_bits(y, at)));
            case SHL: return V_num((double)mw_shl(mw_bits(x, at), mw_bits(y, at), at));
            case SHR: return V_num((double)mw_shr(mw_bits(x, at), mw_bits(y, at), at));
        }
    }
    if (op == ADD && (a.tag == T_STR || b.tag == T_STR)) {
        Piece pieces[2];
        mw_piece_str(&pieces[0], mw_shown(&mw_any_ty, &a, at));
        mw_piece_str(&pieces[1], mw_shown(&mw_any_ty, &b, at));
        return V_ptr(T_STR, mw_join(pieces, 2, at));
    }
    if (op == ADD && a.tag == T_ARR && b.tag == T_ARR) {
        Arr *whole = mw_arr_slice(a.p, 0, ((Arr *)a.p)->len, sizeof(V), false);
        return V_ptr(T_ARR, mw_extend(whole, b.p, sizeof(V), false, at));
    }
    if (op == MUL && a.tag == T_STR && b.tag == T_NUM) return V_ptr(T_STR, mw_times(a.p, b.n, at));
    if (op == MUL && a.tag == T_NUM && b.tag == T_STR) return V_ptr(T_STR, mw_times(b.p, a.n, at));
    if (a.tag == T_STR && b.tag == T_STR && op >= LT && op <= GTEQ) {
        int order = mw_str_cmp(a.p, b.p);
        return V_bool(op == LT ? order < 0 : op == GT ? order > 0 : op == LTEQ ? order <= 0 : order >= 0);
    }
    mw_bad_op(at, mw_ops[op], a, b);
}

static double mw_negate(V v, uint32_t at) {
    if (v.tag != T_NUM) mw_fail(E_TYPE, at, "`-` needs a number, not a %s", mw_type_name(v));
    return -v.n;
}

static double mw_any_num(V v, const char *name, int i, uint32_t at) {
    if (UNLIKELY(v.tag != T_NUM)) mw_wrong_type(at, name, i, "a number", v);
    return v.n;
}

static void *mw_any_ptr(V v, Tag tag, const char *wanted, const char *name, int i, uint32_t at) {
    if (UNLIKELY(v.tag != tag)) mw_wrong_type(at, name, i, wanted, v);
    return v.p;
}

static V mw_any_call(V f, int argc, V self, const V *argv, uint32_t at) {
    if (UNLIKELY(f.tag != T_FUN)) mw_not_callable(at, f);
    CHECK_STACK(at);
    Fn *fn = f.p;
    return ((DynCode)fn->info->code)(fn->env, argc, at, self.tag == T_OBJ ? self : MEW, argv);
}

DEAD static void mw_wrong_count(const char *name, int least, int most, int given, uint32_t at) {
    char who[256];
    if (name && *name == '!') {
        const char *plural = most == 1 ? "" : "s";
        if (least == most) mw_fail(E_ARITY, at, "`%s` takes exactly %d argument%s, but got %d", name + 1, most, plural, given);
        if (most == INT32_MAX) mw_fail(E_ARITY, at, "`%s` takes at least %d argument%s, but got %d", name + 1, least, least == 1 ? "" : "s", given);
        mw_fail(E_ARITY, at, "`%s` takes between %d and %d arguments, but got %d", name + 1, least, most, given);
    }
    if (name) snprintf(who, sizeof who, "`%s`", name);
    if (least == most) {
        mw_fail(E_ARITY, at, "%s takes %d argument%s, but got %d", name ? who : "this pawction", most,
                most == 1 ? "" : "s", given);
    }
    mw_fail(E_ARITY, at, "%s takes between %d and %d arguments, but got %d",
            name ? who : "this pawction", least, most, given);
}

static int64_t mw_any_length(V v, uint32_t at) {
    if (v.tag == T_STR) return ((Str *)v.p)->chars;
    if (v.tag == T_ARR) return ((Arr *)v.p)->len;
    if (v.tag == T_OBJ) return ((Dict *)v.p)->len;
    mw_wrong_type(at, "length", 0, "whiskers, a furrball, or an object", v);
}

static V mw_any_slice(V v, double from, double to, uint32_t at) {
    if (v.tag == T_STR) return V_ptr(T_STR, mw_slice(v.p, mw_to_int(from), mw_to_int(to)));
    if (v.tag == T_ARR) return V_ptr(T_ARR, mw_arr_slice(v.p, mw_to_int(from), mw_to_int(to), sizeof(V), false));
    mw_wrong_type(at, "slice", 0, "a furrball or whiskers", v);
}

static V mw_any_reverse(V v, uint32_t at) {
    if (v.tag == T_STR) return V_ptr(T_STR, mw_reverse_str(v.p));
    if (v.tag == T_ARR) return V_ptr(T_ARR, mw_arr_reverse(v.p, sizeof(V), false));
    mw_wrong_type(at, "reverse", 0, "a furrball or whiskers", v);
}

static bool mw_any_includes(V holder, V item, uint32_t at) {
    if (holder.tag == T_ARR) return mw_arr_has(holder.p, &mw_any_ty, &mw_any_ty, &item);
    if (holder.tag != T_STR) mw_wrong_type(at, "includes", 0, "a furrball or whiskers", holder);
    if (item.tag != T_STR) mw_wrong_type(at, "includes", 1, "whiskers", item);
    return mw_find_bytes(holder.p, item.p, 0) >= 0;
}

static int64_t mw_str_index_of(Str *s, Str *needle) {
    int64_t byte = mw_find_bytes(s, needle, 0);
    return byte < 0 ? -1 : mw_char_of(s, (uint32_t)byte);
}

static int64_t mw_any_index_of(V holder, V item, uint32_t at) {
    if (holder.tag == T_ARR) return mw_arr_find(holder.p, &mw_any_ty, &mw_any_ty, &item);
    if (holder.tag != T_STR) mw_wrong_type(at, "index_of", 0, "a furrball or whiskers", holder);
    if (item.tag != T_STR) mw_wrong_type(at, "index_of", 1, "whiskers", item);
    return mw_str_index_of(holder.p, item.p);
}

static double mw_any_pawrse(V v) {
    if (v.tag == T_NUM) return v.n;
    if (v.tag == T_STR) return mw_pawrse(v.p);
    return NUM_MEW;
}

// What is left of the anything that a `fur` goes over.
typedef struct Walk {
    V over;
    Arr *items;
    int64_t next, end;
} Walk;

static uint64_t mw_whole_count(double n, uint32_t at) {
    if (UNLIKELY(!(n >= 0 && mw_is_whole(n)))) {
        char text[400];
        text[mw_num_text(n, text)] = 0;
        mw_fail(E_TYPE, at, "`fur` over a number counts from 0 up to it, so it needs a whole number of "
                            "at least 0, not %s", text);
    }
    return n >= 9e18 ? INT64_MAX : (uint64_t)n;
}

DEAD static void mw_bad_walk(V v, uint32_t at) {
    mw_fail(E_TYPE, at, "`fur` can walk over a furrball, whiskers, object, or number, not a %s",
            mw_type_name(v));
}

static Walk mw_walk(V v, uint32_t at) {
    Walk w = {v, 0, 0, 0};
    if (v.tag == T_NUM) {
        w.end = (int64_t)mw_whole_count(v.n, at);
    } else if (v.tag == T_ARR) {
        w.items = mw_arr_slice(v.p, 0, ((Arr *)v.p)->len, sizeof(V), false);
        w.end = w.items->len;
    } else if (v.tag == T_STR) {
        w.end = ((Str *)v.p)->len;
    } else if (v.tag == T_OBJ) {
        w.items = mw_keys(v.p);
        w.end = w.items->len;
    } else {
        mw_bad_walk(v, at);
    }
    return w;
}

static bool mw_step(Walk *w, V *out) {
    if (w->next >= w->end) return false;
    if (w->over.tag == T_NUM) {
        *out = V_num((double)w->next++);
    } else if (w->over.tag == T_ARR) {
        *out = ((V *)w->items->data)[w->next++];
    } else if (w->over.tag == T_OBJ) {
        *out = V_ptr(T_STR, ((Str **)w->items->data)[w->next++]);
    } else {
        int len;
        *out = V_letter(mw_decode(((Str *)w->over.p)->p + w->next, &len));
        w->next += len;
    }
    return true;
}

// ---- Sorting ---------------------------------------------------------------------------------

// A sort in progress. Each step leaves two items to compare in `a` and `b` and wants to know
// whether the first belongs after the second. It's stable, and content with answers that contradict
// each other.
typedef struct Sorting {
    Arr *from, *to;
    char *out;
    const void *a, *b;
    uint64_t width, start, left, mid, right, end;
    uint32_t size;
    bool merging, after;
} Sorting;

static Sorting mw_sorting(Arr *a, uint32_t size, bool plain) {
    Sorting s = {0};
    s.from = mw_arr_slice(a, 0, INT64_MAX, size, plain);
    s.to = mw_arr_new(a->len, size, plain);
    s.to->len = a->len;
    s.out = s.to->data;
    s.width = 1;
    s.size = size;
    return s;
}

static bool mw_sort_step(Sorting *s) {
    uint64_t len = s->from->len, size = s->size;
    if (s->merging) {
        uint64_t *next = s->after ? &s->right : &s->left;
        memcpy(s->out, (char *)s->from->data + *next * size, size);
        s->out += size;
        ++*next;
    }
    for (;;) {
        char *in = s->from->data;
        if (s->merging) {
            if (s->left < s->mid && s->right < s->end) {
                s->a = in + s->left * size;
                s->b = in + s->right * size;
                return true;
            }
            memcpy(s->out, in + s->left * size, (s->mid - s->left) * size);
            s->out += (s->mid - s->left) * size;
            memcpy(s->out, in + s->right * size, (s->end - s->right) * size);
            s->out += (s->end - s->right) * size;
            s->start = s->end;
            s->merging = false;
            if (s->start == len) {
                Arr *swap = s->from;
                s->from = s->to;
                s->to = swap;
                s->out = s->to->data;
                s->width *= 2;
                s->start = 0;
            }
        } else {
            if (s->width >= len) return false;
            s->left = s->start;
            s->right = s->mid = s->start + s->width < len ? s->start + s->width : len;
            s->end = s->mid + s->width < len ? s->mid + s->width : len;
            s->merging = true;
        }
    }
}

DEAD static void mw_bad_order(V got, uint32_t at) {
    mw_fail(E_TYPE, at, "the `sort` pawction must return a number (negative, zero, or positive), not %s",
            mw_type_name(got));
}

static bool mw_after(const Ty *ty, const void *a, const void *b) {
    V x = mw_load(ty, a), y = mw_load(ty, b);
    if (x.tag == T_STR) return mw_str_cmp(x.p, y.p) > 0;
    if (x.n != x.n) return y.n == y.n;
    return x.n > y.n;
}

static Arr *mw_sort(Arr *a, const Ty *item, uint32_t at) {
    bool numbers = true, strings = true;
    for (uint32_t i = 0; i < a->len; i++) {
        V v = mw_load(item, (char *)a->data + (size_t)i * item->size);
        numbers &= v.tag == T_NUM;
        strings &= v.tag == T_STR;
    }
    if (!numbers && !strings) {
        mw_fail(E_TYPE, at, "`sort` can order a furrball of only numbers or only whiskers; for anything "
                            "else give it a pawction(a, b)");
    }
    Sorting s = mw_sorting(a, item->size, mw_plain_rep(item->rep));
    while (mw_sort_step(&s)) s.after = mw_after(item, s.a, s.b);
    return s.from;
}

static Str *mw_join_items(Arr *a, const Ty *item, Str *sep, uint32_t at) {
    Out out = {0};
    for (uint32_t i = 0; i < a->len; i++) {
        if (i) mw_put_checked(&out, sep, at);
        mw_show(&out, item, (char *)a->data + (size_t)i * item->size, at);
    }
    Str *s = mw_text(out.data ? out.data : "", out.len);
    if (s->len == 1) s = &mw_letters[s->p[0]];
    free(out.data);
    return s;
}

static double mw_most(Arr *a, const Ty *item, bool max, uint32_t at) {
    double best = NUM_MEW;
    for (uint32_t i = 0; i < a->len; i++) {
        V v = mw_load(item, (char *)a->data + (size_t)i * item->size);
        if (v.tag != T_NUM) {
            mw_fail(E_TYPE, at, "`%s` wants a furrball of numbers, but item %u is %s", max ? "max" : "min",
                    i, mw_type_name(v));
        }
        best = i == 0 ? v.n : max ? fmax(best, v.n) : fmin(best, v.n);
    }
    return best;
}

// ---- Chance ----------------------------------------------------------------------------------

static uint64_t mw_rng[4];

static void mw_seed(uint64_t x) {
    for (int i = 0; i < 4; i++) {
        x += 0x9E3779B97F4A7C15ull;
        uint64_t z = x;
        z = (z ^ z >> 30) * 0xBF58476D1CE4E5B9ull;
        z = (z ^ z >> 27) * 0x94D049BB133111EBull;
        mw_rng[i] = z ^ z >> 31;
    }
}

static uint64_t mw_random(void) {
    uint64_t *s = mw_rng, a = s[1] * 5, result = (a << 7 | a >> 57) * 9, t = s[1] << 17;
    s[2] ^= s[0];
    s[3] ^= s[1];
    s[1] ^= s[2];
    s[0] ^= s[3];
    s[2] ^= t;
    s[3] = s[3] << 45 | s[3] >> 19;
    return result;
}

static double mw_random_num(double lo, double hi) {
    if (!(lo <= hi)) {
        double swap = lo;
        lo = hi;
        hi = swap;
    }
    return lo + (hi - lo) * ((double)(mw_random() >> 11) * (1.0 / 9007199254740992.0));
}

static int64_t mw_randint(int64_t lo, int64_t hi) {
    if (lo > hi) {
        int64_t swap = lo;
        lo = hi;
        hi = swap;
    }
    uint64_t random = mw_random(), width = (uint64_t)hi - (uint64_t)lo + 1;
    return width ? (int64_t)((uint64_t)lo + random % width) : (int64_t)random;
}

static uint32_t mw_choice(Arr *a, uint32_t at) {
    if (!a->len) mw_fail(E_RUNTIME, at, "`choice` can't pick from an empty furrball");
    return (uint32_t)(mw_random() % a->len);
}

static Arr *mw_shuffle(Arr *a, uint32_t size) {
    char swap[sizeof(V)];
    for (uint32_t i = a->len; i-- > 1;) {
        char *x = (char *)a->data + (size_t)i * size;
        char *y = (char *)a->data + (size_t)(mw_random() % (i + 1ull)) * size;
        memcpy(swap, x, size);
        memcpy(x, y, size);
        memcpy(y, swap, size);
    }
    return a;
}

// ---- The outside world -----------------------------------------------------------------------

static bool mw_valid_utf8(const uint8_t *p, size_t len) {
    size_t i = 0;
    while (i < len) {
        uint64_t word;
        if (i + 8 <= len && (memcpy(&word, p + i, 8), !(word & 0x8080808080808080ull))) {
            i += 8;
            continue;
        }
        uint8_t a = p[i];
        if (a < 0x80) {
            i++;
            continue;
        }
        int more = a >= 0xC2 && a < 0xE0 ? 1 : (a & 0xF0) == 0xE0 ? 2 : a >= 0xF0 && a < 0xF5 ? 3 : 0;
        if (!more || i + more >= len) return false;
        for (int k = 1; k <= more; k++) {
            if ((p[i + k] & 0xC0) != 0x80) return false;
        }
        if (a == 0xE0 && p[i + 1] < 0xA0) return false;
        if (a == 0xED && p[i + 1] > 0x9F) return false;
        if (a == 0xF0 && p[i + 1] < 0x90) return false;
        if (a == 0xF4 && p[i + 1] > 0x8F) return false;
        i += more + 1;
    }
    return true;
}

static const char *mw_path(Str *s) {
    char *p = mw_alloc(s->len + 1ull, true);
    memcpy(p, s->p, s->len);
    return p;
}

static Str *mw_read_file(Str *path, uint32_t at) {
    const char *name = mw_path(path), *why = 0;
    int fd = open(name, O_RDONLY);
    struct stat about;
    if (fd < 0 || fstat(fd, &about) < 0) goto failed;
    size_t cap = about.st_size > 0 ? (size_t)about.st_size + 1 : 4096, len = 0;
    if (cap > MAX_BYTES + 1ull) cap = MAX_BYTES + 1ull;
    uint8_t *p = mw_alloc(cap, true);
    for (;;) {
        ssize_t n = read(fd, p + len, cap - len);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) goto failed;
        if (n == 0) break;
        len += n;
        if (len > MAX_BYTES) {
            why = "it is longer than whiskers can be, which is 256 MB";
            goto failed;
        }
        if (len == cap) {
            uint8_t *more = mw_alloc(cap * 2, true);
            memcpy(more, p, len);
            p = more;
            cap *= 2;
        }
    }
    close(fd);
    if (len == 0) return &mw_empty;
    if (len == 1 && p[0] < 128) return &mw_letters[p[0]];
    if (mw_is_ascii(p, len)) return mw_str(p, len, len, true);
    if (mw_valid_utf8(p, len)) return mw_str(p, len, mw_utf8_count(p, len), false);
    fd = -1;
    why = "it isn't UTF-8 text";
failed:;
    char reason[256];
    if (!why) {
        snprintf(reason, sizeof reason, "%s (os error %d)", strerror(errno), errno);
        why = reason;
    }
    if (fd >= 0) close(fd);
    mw_fail(E_IO, at, "could not read `%s`: %s", name, why);
}

static void mw_write_file(Str *path, Str *contents, bool append, uint32_t at) {
    const char *name = mw_path(path);
    int fd = open(name, O_WRONLY | O_CREAT | (append ? O_APPEND : O_TRUNC), 0666);
    if (fd < 0) mw_fail(E_IO, at, "could not open `%s`: %s (os error %d)", name, strerror(errno), errno);
    size_t done = 0;
    while (done < contents->len) {
        ssize_t n = write(fd, contents->p + done, contents->len - done);
        if (n < 0 && errno == EINTR) continue;
        if (n < 0) {
            int error = errno;
            close(fd);
            mw_fail(E_IO, at, "could not write `%s`: %s (os error %d)", name, strerror(error), error);
        }
        done += n;
    }
    close(fd);
}

static bool mw_exists(Str *path) {
    struct stat about;
    return stat(mw_path(path), &about) == 0;
}

// A name that the system gave, which is UTF-8.
static Str *mw_name(const char *name, size_t len, bool is_dir) {
    uint8_t *text = mw_alloc(len + 1, true);
    memcpy(text, name, len);
    if (is_dir) text[len++] = '/';
    if (len == 1 && text[0] < 128) return &mw_letters[text[0]];
    return mw_str(text, len, mw_utf8_count(text, len), mw_is_ascii(text, len));
}

static int mw_name_order(const void *a, const void *b) {
    Str *x = *(Str *const *)a, *y = *(Str *const *)b;
    int order = memcmp(x->p, y->p, x->len < y->len ? x->len : y->len);
    return order ? order : (x->len > y->len) - (x->len < y->len);
}

static Arr *mw_list_files(Str *path, uint32_t at) {
    const char *name = mw_path(path);
    DIR *dir = opendir(name);
    if (!dir) mw_fail(E_IO, at, "could not list `%s`: %s (os error %d)", name, strerror(errno), errno);
    Arr *names = mw_arr_new(0, sizeof(Str *), false);
    for (struct dirent *entry; (entry = readdir(dir));) {
        const char *each = entry->d_name;
        size_t len = strlen(each);
        // A name that isn't text can't be whiskers.
        if (!strcmp(each, ".") || !strcmp(each, "..") || !mw_valid_utf8((const uint8_t *)each, len)) continue;
        struct stat about;
        bool is_dir = entry->d_type == DT_DIR;
        if (entry->d_type == DT_LNK || entry->d_type == DT_UNKNOWN) {
            is_dir = fstatat(dirfd(dir), each, &about, 0) == 0 && S_ISDIR(about.st_mode);
        }
        PUSH(names, Str *, false, mw_name(each, len, is_dir));
    }
    closedir(dir);
    if (names->len) qsort(names->data, names->len, sizeof(Str *), mw_name_order);
    return names;
}

// Where a file really is, or mew if it isn't there.
static Str *mw_full_path(Str *path) {
    char *full = realpath(mw_path(path), 0);
    if (!full) return 0;
    size_t len = strlen(full);
    Str *text = mw_valid_utf8((const uint8_t *)full, len) ? mw_name(full, len, false) : 0;
    free(full);
    return text;
}

// When a file last changed, or mew if it isn't there.
static int64_t mw_changed_at(Str *path) {
    struct stat about;
    if (stat(mw_path(path), &about) < 0) return INT_MEW;
#ifdef __APPLE__
    struct timespec changed = about.st_mtimespec;
#else
    struct timespec changed = about.st_mtim;
#endif
    return (int64_t)changed.tv_sec * 1000 + changed.tv_nsec / 1000000;
}

static Str *mw_kibble(Str *prompt, uint32_t at) {
    if (mw_is_kitten) mw_fail(E_IO, at, "a kitten of `litter` can't use `kibble`");
    mw_put(&mw_screen, prompt->p, prompt->len);
    mw_screen.line = mw_screen.len;
    mw_flush();
    char *line = 0;
    size_t cap = 0;
    ssize_t len = getline(&line, &cap, stdin);
    if (len < 0) len = 0;
    while (len > 0 && (line[len - 1] == '\n' || line[len - 1] == '\r')) len--;
    if (!mw_valid_utf8((uint8_t *)line, len)) {
        mw_fail(E_IO, at, "could not read input: it isn't UTF-8 text");
    }
    Str *s = mw_text(line ? line : "", len);
    free(line);
    return s->len == 1 ? &mw_letters[s->p[0]] : s;
}

static void mw_nap(double ms, uint32_t at) {
    if (ms < 0) mw_fail(E_TYPE, at, "`nap` can't sleep for a negative amount of time");
    if (!(ms > 0)) return;
    mw_flush();
    if (ms > 1e15) ms = 1e15;
    struct timespec nap = {(time_t)(ms / 1000), (long)(fmod(ms, 1000) * 1e6)};
    while (nanosleep(&nap, &nap) < 0 && errno == EINTR) {}
}

static double mw_now(void) {
    struct timeval now;
    gettimeofday(&now, 0);
    return (double)now.tv_sec * 1000 + (double)now.tv_usec / 1000;
}

static int mw_argc;
static char **mw_argv;

static Arr *mw_args(void) {
    Arr *a = mw_arr_new(mw_argc, sizeof(Str *), false);
    for (int i = 1; i < mw_argc; i++) {
        Str *s = mw_text(mw_argv[i], strlen(mw_argv[i]));
        PUSH(a, Str *, false, s->len == 1 ? &mw_letters[s->p[0]] : s);
    }
    return a;
}

// ---- Threads ---------------------------------------------------------------------------------

// A pawction to run for each of `count` items. Threads take the items in order, so when one fails
// every item before it has been started.
typedef struct Job {
    void (*run)(struct Job *job, uint32_t i);
    uint32_t count, step, next;
    // The first item that failed, and with what.
    uint32_t failed, at;
    Kind kind;
    V error;
} Job;

// The job that has seats left for others, and how many have taken one.
static Job *mw_job;
static uint32_t mw_seats, mw_seated;

static void mw_failed(Job *job, uint32_t i, const Handler *handler) {
    pthread_mutex_lock(&mw_lock);
    if (i < job->failed) {
        __atomic_store_n(&job->failed, i, __ATOMIC_RELAXED);
        job->error = handler->caught;
        job->kind = handler->kind;
        job->at = handler->at;
    }
    pthread_mutex_unlock(&mw_lock);
}

__attribute__((noinline)) static void mw_work(Job *job) {
    Me *me = mw_me();
    Handler handler = {.as_is = true}, *outer = me->handler;
    volatile uint32_t at = 0;
    me->shares = true;
    if (_setjmp(handler.back)) {
        // Nothing after this one matters any more, and others have taken everything before it.
        mw_failed(job, at, &handler);
    } else {
        me->handler = &handler;
        for (;;) {
            uint32_t from = __atomic_fetch_add(&job->next, job->step, __ATOMIC_RELAXED);
            if (from >= job->count || from > __atomic_load_n(&job->failed, __ATOMIC_RELAXED)) break;
            uint32_t to = job->count - from < job->step ? job->count : from + job->step;
            for (uint32_t i = from; i < to; i++) {
                at = i;
                job->run(job, i);
            }
        }
    }
    me->shares = false;
    me->handler = outer;
}

static char *mw_new_stack(void) {
    char *map = mw_map(STACK_SIZE * 2);
    char *stack = (char *)(((uintptr_t)map + STACK_SIZE - 1) & ~(uintptr_t)(STACK_SIZE - 1));
    if (stack > map) munmap(map, stack - map);
    munmap(stack + STACK_SIZE, map + STACK_SIZE - stack);
    return stack;
}

// The lock is held.
static bool mw_start(void *(*run)(void *), pthread_t *thread) {
    char *stack = mw_new_stack();
    Me *me = (Me *)stack;
    me->id = mw_thread_count;
    me->stack_limit = stack + STACK_SPARE;
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstack(&attr, stack, STACK_SIZE);
    if (pthread_create(thread, &attr, run, me)) {
        munmap(stack, STACK_SIZE);
        return false;
    }
    mw_threads[mw_thread_count++] = me;
    return true;
}

static void *mw_help(void *arg) {
    Me *me = arg;
    me->stack_top = __builtin_frame_address(0);
    pthread_mutex_lock(&mw_lock);
    for (;;) {
        while (mw_stopping || !mw_seats) mw_wait();
        Job *job = mw_job;
        mw_seats--;
        mw_seated++;
        mw_running++;
        pthread_mutex_unlock(&mw_lock);
        mw_work(job);
        pthread_mutex_lock(&mw_lock);
        mw_seated--;
        mw_running--;
        pthread_cond_broadcast(&mw_news);
    }
    return 0;
}

// Makes sure that there are so many threads, or as many as there can be. The lock is held.
static void mw_start_helpers(uint32_t count) {
    if (count > mw_cores) count = mw_cores;
    pthread_t thread;
    while (mw_thread_count < count && mw_start(mw_help, &thread)) {}
}

MAYBE_UNUSED static void mw_run_all(Job *job) {
    // One inside another runs on the thread that it is on.
    if (job->count < 2 || mw_cores < 2 || mw_me()->shares) {
        for (uint32_t i = 0; i < job->count; i++) job->run(job, i);
        return;
    }
    uint32_t helpers = (job->count < mw_cores ? job->count : mw_cores) - 1;
    job->step = job->count / ((helpers + 1) * 16) + 1;
    job->failed = UINT32_MAX;
    pthread_mutex_lock(&mw_lock);
    mw_start_helpers(helpers + 1);
    mw_job = job;
    mw_seats = helpers;
    pthread_cond_broadcast(&mw_news);
    pthread_mutex_unlock(&mw_lock);
    mw_work(job);
    pthread_mutex_lock(&mw_lock);
    mw_seats = 0;
    mw_rest(&mw_seated);
    pthread_mutex_unlock(&mw_lock);
    if (job->failed == UINT32_MAX) return;
    if (job->kind == E_YOWL) mw_yowl(job->error, job->at);
    mw_fail_text(job->kind, job->at, job->error.p);
}

// ---- Copies of the program -------------------------------------------------------------------
//
// `litter` runs a pawction in several copies of the program at once. Each is a process of its own,
// which starts out with the memory as it is now. What the pawction gave comes back through a pipe:
// a value is written the way it is stored, but with what a pointer leads to in its place.

// What has been written or read already, so that one thing in two places comes back as one.
typedef struct Known {
    const void **items;
    uint32_t len, cap;
    // Places in `items` by address, only while writing.
    uint32_t *slots, mask;
} Known;

static uint32_t mw_known_slot(const Known *known, const void *p) {
    uint32_t at = (uint32_t)(((uintptr_t)p >> 3) * 0x9E3779B97F4A7C15ull >> 32) & known->mask;
    while (known->slots[at] && known->items[known->slots[at] - 1] != p) at = (at + 1) & known->mask;
    return at;
}

static void mw_know(Known *known, const void *p) {
    if (known->len == known->cap) {
        known->cap = known->cap ? known->cap * 2 : 256;
        known->items = realloc(known->items, known->cap * sizeof *known->items);
        if (!known->items) mw_no_memory();
    }
    known->items[known->len++] = p;
}

// Whether something is new. Its number is written if it isn't.
static bool mw_is_news(Out *out, Known *known, const void *p) {
    if (known->len * 2 >= known->mask) {
        uint32_t size = known->mask ? (known->mask + 1) * 2 : 512;
        free(known->slots);
        known->slots = calloc(size, sizeof(uint32_t));
        if (!known->slots) mw_no_memory();
        known->mask = size - 1;
        for (uint32_t i = 0; i < known->len; i++) known->slots[mw_known_slot(known, known->items[i])] = i + 1;
    }
    uint32_t slot = p ? mw_known_slot(known, p) : 0, number = p ? known->slots[slot] + 1 : 0;
    if (p && number == 1) {
        mw_know(known, p);
        known->slots[slot] = known->len;
    }
    // 0 is mew, 1 is something new, and the others have been there.
    mw_put(out, &number, sizeof number);
    return number == 1;
}

static void mw_pack(Out *out, Known *known, const Ty *ty, const void *slot, uint32_t at) {
    CHECK_STACK(at);
    switch (ty->rep) {
        case R_BOOL:
        case R_INT:
        case R_I32:
        case R_I16:
        case R_NUM:
        case R_LETTER: mw_put(out, slot, ty->size); return;
        case R_STR: {
            const Str *s = *(Str *const *)slot;
            if (!mw_is_news(out, known, s)) return;
            mw_put(out, &s->len, sizeof s->len);
            mw_put(out, s->p, s->len);
            return;
        }
        case R_ARR: {
            const Arr *a = *(Arr *const *)slot;
            if (!mw_is_news(out, known, a)) return;
            mw_put(out, &a->len, sizeof a->len);
            for (uint32_t i = 0; i < a->len; i++) {
                mw_pack(out, known, ty->item, (char *)a->data + (size_t)i * ty->item->size, at);
            }
            return;
        }
        case R_REC: {
            const char *object = *(char *const *)slot;
            if (!mw_is_news(out, known, object)) return;
            if (ty->several) mw_put(out, object, sizeof(uint16_t));
            const Shape *shape = mw_shape(ty, object);
            for (uint32_t i = 0; i < shape->count; i++) {
                mw_pack(out, known, shape->fields[i].ty, object + shape->fields[i].offset, at);
            }
            return;
        }
        case R_DICT: {
            const Dict *d = *(Dict *const *)slot;
            if (!mw_is_news(out, known, d)) return;
            mw_put(out, &d->len, sizeof d->len);
            for (uint32_t i = 0; i < d->len; i++) {
                mw_pack(out, known, &mw_str_ty, &d->keys[i], at);
                mw_pack(out, known, ty->item, (char *)d->vals + (size_t)i * ty->item->size, at);
            }
            return;
        }
        case R_FN:
            if (((const Fn *)slot)->info) {
                mw_fail(E_TYPE, at, "a kitten of `litter` can't bring back a pawction");
            }
            return;
        case R_ANY: {
            static const Ty arr = {R_ARR, sizeof(Arr *), &mw_any_ty, 0, 0};
            static const Ty dict = {R_DICT, sizeof(Dict *), &mw_any_ty, 0, 0};
            const V *v = slot;
            uint8_t tag = (uint8_t)v->tag;
            mw_put(out, &tag, 1);
            switch ((Tag)v->tag) {
                case T_MEW: return;
                case T_BOOL:
                case T_NUM: mw_put(out, &v->n, sizeof v->n); return;
                case T_STR: mw_pack(out, known, &mw_str_ty, &v->p, at); return;
                case T_ARR: mw_pack(out, known, &arr, &v->p, at); return;
                case T_OBJ: mw_pack(out, known, &dict, &v->p, at); return;
                case T_FUN: mw_fail(E_TYPE, at, "a kitten of `litter` can't bring back a pawction");
            }
        }
    }
}

typedef struct Parcel {
    const char *p;
    Known known;
} Parcel;

static void mw_take(Parcel *from, void *to, size_t size) {
    memcpy(to, from->p, size);
    from->p += size;
}

// What was already unpacked, mew, or nothing if it comes next.
static bool mw_unpack_known(Parcel *from, void *to) {
    uint32_t number;
    mw_take(from, &number, sizeof number);
    if (number == 1) return false;
    *(const void **)to = number ? from->known.items[number - 2] : 0;
    return true;
}

static void mw_unpack(Parcel *from, const Ty *ty, void *slot) {
    switch (ty->rep) {
        case R_BOOL:
        case R_INT:
        case R_I32:
        case R_I16:
        case R_NUM:
        case R_LETTER: mw_take(from, slot, ty->size); return;
        case R_STR: {
            if (mw_unpack_known(from, slot)) return;
            uint32_t len;
            mw_take(from, &len, sizeof len);
            Str *s = len == 1 ? &mw_letters[(uint8_t)*from->p] : mw_text(from->p, len);
            from->p += len;
            mw_know(&from->known, s);
            *(Str **)slot = s;
            return;
        }
        case R_ARR: {
            if (mw_unpack_known(from, slot)) return;
            uint32_t len, size = ty->item->size;
            mw_take(from, &len, sizeof len);
            Arr *a = mw_arr_new(len, size, ty->item->rep <= R_LETTER);
            a->len = len;
            mw_know(&from->known, a);
            *(Arr **)slot = a;
            for (uint32_t i = 0; i < len; i++) mw_unpack(from, ty->item, (char *)a->data + (size_t)i * size);
            return;
        }
        case R_REC: {
            if (mw_unpack_known(from, slot)) return;
            uint16_t number = 0;
            if (ty->several) mw_take(from, &number, sizeof number);
            const Shape *shape = &ty->shapes[number];
            size_t size = ty->several ? sizeof number : 1;
            for (uint32_t i = 0; i < shape->count; i++) {
                size_t end = shape->fields[i].offset + shape->fields[i].ty->size;
                if (end > size) size = end;
            }
            char *object = mw_alloc(size, false);
            if (ty->several) memcpy(object, &number, sizeof number);
            mw_know(&from->known, object);
            *(char **)slot = object;
            for (uint32_t i = 0; i < shape->count; i++) {
                mw_unpack(from, shape->fields[i].ty, object + shape->fields[i].offset);
            }
            return;
        }
        case R_DICT: {
            if (mw_unpack_known(from, slot)) return;
            uint32_t len, size = ty->item->size;
            mw_take(from, &len, sizeof len);
            Dict *d = mw_dict_new(len, size);
            mw_know(&from->known, d);
            *(Dict **)slot = d;
            for (uint32_t i = 0; i < len; i++) {
                Str *key;
                V value;
                mw_unpack(from, &mw_str_ty, &key);
                mw_unpack(from, ty->item, &value);
                memcpy(mw_dict_put(d, key, size), &value, size);
            }
            return;
        }
        case R_FN: *(Fn *)slot = FN_MEW; return;
        case R_ANY: {
            static const Ty arr = {R_ARR, sizeof(Arr *), &mw_any_ty, 0, 0};
            static const Ty dict = {R_DICT, sizeof(Dict *), &mw_any_ty, 0, 0};
            V *v = slot;
            uint8_t tag;
            mw_take(from, &tag, 1);
            *v = MEW;
            v->tag = tag;
            switch ((Tag)tag) {
                case T_BOOL:
                case T_NUM: mw_take(from, &v->n, sizeof v->n); return;
                case T_STR: mw_unpack(from, &mw_str_ty, &v->p); return;
                case T_ARR: mw_unpack(from, &arr, &v->p); return;
                case T_OBJ: mw_unpack(from, &dict, &v->p); return;
                default: return;
            }
        }
    }
}

// What comes before what a kitten printed and what it gave or failed with.
typedef struct Letterhead {
    uint64_t printed, packed;
    uint32_t failed, kind, at;
} Letterhead;

// The next number to call `dibs` on, which the copies share.
static uint32_t *mw_next_dibs;
#define DIBS_SIZE 4096

MAYBE_UNUSED static uint32_t mw_dibs(uint32_t at) {
    if (!mw_is_kitten) mw_fail(E_RUNTIME, at, "`dibs` is only for the kittens of a `litter`");
    return __atomic_fetch_add(mw_next_dibs, 1, __ATOMIC_RELAXED);
}

// In a practice run, what a kitten does counts too. It starts from nothing, as its parent has its own
// counts, and is done before the parent knows, who might be the last one to look at them.
#ifdef MW_PRACTICE
#ifdef __clang__
void __llvm_profile_reset_counters(void);
int __llvm_profile_write_file(void);
#define COUNT_FROM_HERE() __llvm_profile_reset_counters()
#define COUNTED() __llvm_profile_write_file()
#else
void __gcov_reset(void);
void __gcov_dump(void);
#define COUNT_FROM_HERE() __gcov_reset()
#define COUNTED() __gcov_dump()
#endif
#else
#define COUNT_FROM_HERE() ((void)0)
#define COUNTED() ((void)0)
#endif

DEAD static void mw_kitten(Job *job, uint32_t i, Arr *made, const Ty *ty, uint32_t together, int fd) {
    Me *me = mw_me();
    // Only the thread that made the copy is in it.
    mw_lock = (pthread_mutex_t)PTHREAD_MUTEX_INITIALIZER;
    mw_news = (pthread_cond_t)PTHREAD_COND_INITIALIZER;
    mw_threads[0] = me;
    mw_thread_count = 1;
    mw_running = 1;
    mw_marking.hungry = 0;
    mw_seats = mw_seated = 0;
    // A collection writes on what the copies still share, so there should be room to do without. All
    // of them together may take half of the memory first.
    mw_since = 0;
    if (mw_limit < mw_first * 16 / together) mw_limit = mw_first * 16 / together;
    mw_cores = mw_cores > together ? mw_cores / together : 1;
    mw_is_kitten = true;
    mw_screen.len = mw_screen.line = 0;

    volatile Letterhead head = {0};
    Out *volatile packed = calloc(1, sizeof(Out));
    if (!packed) mw_no_memory();
    Handler handler = {.as_is = true};
    if (!_setjmp(handler.back)) {
        me->handler = &handler;
        job->run(job, i);
        Known known = {0};
        mw_pack(packed, &known, ty, (char *)made->data + (size_t)i * ty->size, job->at);
    } else {
        head.failed = true;
        head.kind = handler.kind;
        head.at = handler.at;
        packed->len = 0;
        if (!_setjmp(handler.back)) {
            Known known = {0};
            V error = handler.caught;
            mw_pack(packed, &known, &mw_any_ty, &error, job->at);
        } else {
            head.kind = handler.kind;
            head.at = handler.at;
            packed->len = 0;
            Known known = {0};
            V error = handler.caught;
            mw_pack(packed, &known, &mw_any_ty, &error, job->at);
        }
    }
    head.printed = mw_screen.len;
    head.packed = packed->len;
    COUNTED();
    Letterhead sent = head;
    mw_write_all(fd, (const char *)&sent, sizeof sent);
    mw_write_all(fd, mw_screen.data, mw_screen.len);
    mw_write_all(fd, packed->data, packed->len);
    _exit(0);
}

typedef struct Kitten {
    pid_t pid;
    int fd;
    // What it has sent so far, and whether there's more to come.
    char *data;
    size_t len, cap;
    bool done;
} Kitten;

static bool mw_has_all(const Kitten *kitten) {
    Letterhead head;
    if (kitten->len < sizeof head) return false;
    memcpy(&head, kitten->data, sizeof head);
    return kitten->len == sizeof head + head.printed + head.packed;
}

// Reads some of what a kitten sends. It is done when it has sent it all, or is gone.
static void mw_hear_kitten(Kitten *kitten) {
    if (kitten->cap - kitten->len < 1 << 16) {
        kitten->cap = kitten->cap ? kitten->cap * 2 : 1 << 17;
        kitten->data = realloc(kitten->data, kitten->cap);
        if (!kitten->data) mw_no_memory();
    }
    ssize_t n = read(kitten->fd, kitten->data + kitten->len, kitten->cap - kitten->len);
    if (n < 0 && errno == EINTR) return;
    if (n > 0) kitten->len += (size_t)n;
    if (n > 0 && !mw_has_all(kitten)) return;
    kitten->done = true;
    close(kitten->fd);
}

// Lets go of all of them. It takes a while until the memory of a process is gone, and there is no
// need to wait for that.
static void mw_end_litter(Kitten *kittens, uint32_t started, uint32_t *outer_dibs) {
    for (uint32_t i = 0; i < started; i++) {
        if (!kittens[i].done) {
            kill(kittens[i].pid, SIGKILL);
            close(kittens[i].fd);
        }
        free(kittens[i].data);
    }
    free(kittens);
    munmap(mw_next_dibs, DIBS_SIZE);
    mw_next_dibs = outer_dibs;
}

// Runs a job with a copy of the program for each item, and as many of them at once as there are
// cores. `made` gets what they give.
MAYBE_UNUSED static void mw_litter(Job *job, Arr *made, const Ty *ty) {
    uint32_t count = job->count, together = count < mw_cores ? count : mw_cores;
    uint32_t started = 0, running = 0;
    Kitten *kittens = calloc(count ? count : 1, sizeof(Kitten));
    if (!kittens) mw_no_memory();
    struct pollfd *ears = calloc(together ? together : 1, sizeof(struct pollfd));
    uint32_t *whose = calloc(together ? together : 1, sizeof(uint32_t));
    if (!ears || !whose) mw_no_memory();
    mw_flush();
    signal(SIGCHLD, SIG_IGN);
    uint32_t *outer_dibs = mw_next_dibs;
    mw_next_dibs = mmap(0, DIBS_SIZE, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANON, -1, 0);
    if (mw_next_dibs == MAP_FAILED) mw_no_memory();
    for (uint32_t i = 0; i < count; i++) {
        while (!kittens[i].done) {
            int error = 0;
            while (started < count && running < together) {
                int ends[2];
                if (pipe(ends)) {
                    error = errno;
                    break;
                }
                // Nobody else may be halfway through something in the copy.
                pthread_mutex_lock(&mw_lock);
                pid_t pid = fork();
                if (!pid) {
                    COUNT_FROM_HERE();
                    for (uint32_t k = i; k < started; k++) {
                        if (!kittens[k].done) close(kittens[k].fd);
                    }
                    close(ends[0]);
                    mw_kitten(job, started, made, ty, together, ends[1]);
                }
                pthread_mutex_unlock(&mw_lock);
                close(ends[1]);
                if (pid < 0) {
                    error = errno;
                    close(ends[0]);
                    break;
                }
                kittens[started++] = (Kitten){.pid = pid, .fd = ends[0]};
                running++;
            }
            // It works with fewer at once too, but not with none.
            if (!running) {
                free(ears);
                free(whose);
                mw_end_litter(kittens, started, outer_dibs);
                mw_fail(E_RUNTIME, job->at, "`litter` could not start: %s (os error %d)", strerror(error), error);
            }
            uint32_t n = 0;
            for (uint32_t k = i; k < started; k++) {
                if (kittens[k].done) continue;
                ears[n] = (struct pollfd){.fd = kittens[k].fd, .events = POLLIN};
                whose[n++] = k;
            }
            if (poll(ears, n, -1) < 0) continue;
            for (uint32_t k = 0; k < n; k++) {
                if (!ears[k].revents) continue;
                mw_hear_kitten(&kittens[whose[k]]);
                running -= kittens[whose[k]].done;
            }
        }
        Letterhead head = {.failed = true};
        V error_value = MEW;
        bool arrived = mw_has_all(&kittens[i]);
        if (arrived) {
            memcpy(&head, kittens[i].data, sizeof head);
            const char *data = kittens[i].data + sizeof head;
            mw_put(&mw_screen, data, head.printed);
            for (size_t end = mw_screen.len; end > mw_screen.line; end--) {
                if (mw_screen.data[end - 1] == '\n') {
                    mw_screen.line = end;
                    break;
                }
            }
            if (mw_by_line) mw_flush();
            Parcel parcel = {.p = data + head.printed};
            void *slot = head.failed ? (void *)&error_value : (char *)made->data + (size_t)i * ty->size;
            mw_unpack(&parcel, head.failed ? &mw_any_ty : ty, slot);
            free(parcel.known.items);
            free(kittens[i].data);
            kittens[i].data = 0;
        }
        if (!head.failed) continue;
        free(ears);
        free(whose);
        mw_end_litter(kittens, started, outer_dibs);
        if (!arrived) mw_fail(E_RUNTIME, job->at, "a kitten of `litter` got lost, maybe for lack of memory");
        if (head.kind == E_YOWL) mw_yowl(error_value, head.at);
        mw_fail_text(head.kind, head.at, error_value.p);
    }
    free(ears);
    free(whose);
    mw_end_litter(kittens, started, outer_dibs);
}

MAYBE_UNUSED static uint32_t mw_kitten_count(double count, uint32_t at) {
    if (count >= 0 && count <= UINT32_MAX && count == (uint32_t)count) return (uint32_t)count;
    char text[32];
    mw_fail(E_TYPE, at, "`litter` needs a whole number of kittens, not %.*s", (int)mw_num_text(count, text), text);
}

static void *mw_run(void *me) {
    ((Me *)me)->stack_top = __builtin_frame_address(0);
    mw_program();
    mw_flush();
    return 0;
}

int main(int argc, char **argv) {
    mw_argc = argc;
    mw_argv = argv;
    mw_by_line = isatty(1);
    mw_heap = mw_map(HEAP_SIZE);
    mw_blocks = mw_map((HEAP_SIZE >> BLOCK_SHIFT) * sizeof(Block));
    mw_block_count = 1;
#ifdef FIRST_COLLECTION
    mw_first = FIRST_COLLECTION;
#else
    // A 32nd of the memory that there is, but no less than 64 MB and no more than 1 GB.
    uint64_t memory = (uint64_t)sysconf(_SC_PHYS_PAGES) * (uint64_t)sysconf(_SC_PAGESIZE) / 32;
    mw_first = memory < 64ull << 20 ? 64ull << 20 : memory > 1ull << 30 ? 1ull << 30 : memory;
#endif
    mw_limit = mw_first;
    long cores = CORES;
    mw_cores = cores < 1 ? 1 : cores > MAX_THREADS ? MAX_THREADS : (uint32_t)cores;
    for (int i = 0; i < 128; i++) {
        mw_letter_bytes[i] = (uint8_t)i;
        mw_letters[i] = (Str){mw_letter_bytes + i, 1, 1, 0, ASCII | CONSTANT};
        mw_hash(&mw_letters[i]);
    }
    struct timespec now;
    clock_gettime(CLOCK_REALTIME, &now);
    mw_seed((uint64_t)now.tv_nsec * 1000003 ^ (uint64_t)now.tv_sec ^ (uint64_t)getpid() << 40);
    // Recursion gets more room than the first thread has.
    pthread_t thread;
    pthread_mutex_lock(&mw_lock);
    if (!mw_start(mw_run, &thread)) mw_no_memory();
    pthread_mutex_unlock(&mw_lock);
    pthread_join(thread, 0);
    return 0;
}

// ---- The program -----------------------------------------------------------------------------

