import {expect, test} from 'bun:test';
import {ImageRequestCache} from '../src/ImageRequestCache';

const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('simultaneous and subsequent requests share one read', async () => {
    let reads = 0;
    const cache = new ImageRequestCache(1024, 2);
    const read = async () => { reads++; await tick(); return 'data:image'; };
    expect(await Promise.all(Array.from({length: 100}, () => cache.get('same', read))))
        .toEqual(Array(100).fill('data:image'));
    expect(await cache.get('same', read)).toBe('data:image');
    expect(reads).toBe(1);
});

test('byte budget evicts the least recently used image and never retains oversized data', async () => {
    const cache = new ImageRequestCache(16, 2); // Two one-character keys and three-character values.
    const reads: string[] = [];
    const get = (key: string, value = '123') => cache.get(key, async () => { reads.push(key); return value; });
    await get('a'); await get('b'); await get('a'); await get('c'); await get('a');
    expect(reads).toEqual(['a', 'b', 'c']);
    await get('b');
    expect(reads).toEqual(['a', 'b', 'c', 'b']);
    await get('z', 'x'.repeat(100)); await get('z', 'x'.repeat(100));
    expect(reads.filter(key => key === 'z')).toHaveLength(2);
});

test('distinct reads have a fixed concurrency bound', async () => {
    const cache = new ImageRequestCache(0, 2);
    let active = 0, peak = 0;
    await Promise.all(Array.from({length: 30}, (_, index) => cache.get(String(index), async () => {
        peak = Math.max(peak, ++active);
        await tick();
        active--;
        return 'data:image';
    })));
    expect(peak).toBe(2);
    expect(active).toBe(0);
});

test('missing results and transient failures are retryable', async () => {
    const cache = new ImageRequestCache(1024, 2);
    await expect(cache.get('x', async () => { throw new Error('temporary'); })).rejects.toThrow('temporary');
    expect(await cache.get('x', async () => undefined)).toBeUndefined();
    expect(await cache.get('x', async () => 'recovered')).toBe('recovered');
});

test('invalidation prevents an older in-flight result from repopulating the cache', async () => {
    const cache = new ImageRequestCache(1024, 2);
    let resolve!: (value: string) => void;
    const old = cache.get('x', () => new Promise<string>(r => { resolve = r; }));
    cache.clear();
    expect(await cache.get('x', async () => 'new')).toBe('new');
    resolve('old');
    expect(await old).toBe('old');
    expect(await cache.get('x', async () => 'unexpected read')).toBe('new');
});
