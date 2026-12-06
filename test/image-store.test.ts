import * as fakeIndexedDB from 'fake-indexeddb';
import {afterEach, beforeEach, expect, spyOn, test} from 'bun:test';
import {IDBFactory, IDBIndex, IDBKeyRange, IDBObjectStore} from 'fake-indexeddb';
import {ModImageStore} from '../src/ModImageStore';

class StoreFixture extends ModImageStore {
    protected ImageStoreBatchSize() { return 2; }
    async database() { await this.iniImageStore(); return this.dbRef!; }
}
const spies: Array<{mockRestore(): void}> = [];
const stores: StoreFixture[] = [];
let conversions = 0;
beforeEach(() => {
    Object.assign(globalThis, fakeIndexedDB, {indexedDB: new IDBFactory(), IDBKeyRange});
    conversions = 0;
    Object.assign(globalThis, {FileReader: class {
        result?: string;
        onload?: () => void;
        readAsDataURL(blob: Blob) {
            conversions++;
            void blob.arrayBuffer().then(bytes => {
                this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
                this.onload?.();
            });
        }
    }});
});
afterEach(() => { for (const spy of spies.splice(0)) spy.mockRestore(); for (const store of stores.splice(0)) store.close(); });
function createStore() {
    const store = new StoreFixture({getModLoader: () => ({getLoaderKeyConfig: () => ({getLoaderKey: (key: string) => key})})} as never,
        {log() {}, error() {}, warn() {}} as never);
    stores.push(store);
    return store;
}
async function seed(store: StoreFixture, name: string, hash: string, count: number, complete = true) {
    const stream = await store.initStreamingStorage(name, hash, 'skin');
    for (let index = 0; index < count; index++) await stream.storeImage(`${index}.png`, `${index}.png`, new Blob([hash], {type: 'image/png'}));
    if (complete) await stream.finalize();
}

test('100 concurrent image requests perform one IndexedDB read and one conversion', async () => {
    const store = createStore();
    await seed(store, 'pack', 'current', 2);
    const get = spyOn(IDBObjectStore.prototype, 'get'); spies.push(get);
    const result = await Promise.all(Array.from({length: 100}, () => store.getImage('pack', 'current', 'skin', '0.png')));
    expect(result.every(value => value?.startsWith('data:image/png;base64,'))).toBe(true);
    expect(get.mock.calls).toHaveLength(1);
    expect(conversions).toBe(1);
    await store.getImage('pack', 'current', 'skin', '0.png');
    expect(get.mock.calls).toHaveLength(1);
});

test('an archive image is decoded once on demand and reused after reopening', async () => {
    const store = createStore();
    let reads = 0;
    const source = {
        realPath: 'pack/img/coat.png',
        async read() {
            reads++;
            return new Blob(['coat'], {type: 'image/png'});
        },
    };
    const values = await Promise.all(Array.from({length: 30}, () =>
        store.getImage('pack', 'current', 'skin', 'img/coat.png', source)));
    expect(reads).toBe(1);
    expect(conversions).toBe(1);
    expect(values.every(value => value === 'data:image/png;base64,Y29hdA==')).toBe(true);
    const record = await (await store.database()).get('imageStore', 'pack_current_skin_img/coat.png');
    expect(record?.realPath).toBe(source.realPath);
    expect(await createStore().getImage('pack', 'current', 'skin', 'img/coat.png', source)).toBe(values[0]);
    expect(reads).toBe(1);
});

test('an unavailable image database still permits an offline archive read', async () => {
    const store = createStore();
    const open = spyOn(indexedDB, 'open').mockImplementation(() => {
        throw new DOMException('Storage is disabled', 'SecurityError');
    });
    spies.push(open);
    expect(await store.getImage('pack', 'current', 'skin', 'coat.png', {
        realPath: 'coat.png',
        async read() { return new Blob(['coat'], {type: 'image/png'}); },
    })).toBe('data:image/png;base64,Y29hdA==');
});

test('unchanged warm cleanup does not open a Blob value cursor', async () => {
    const store = createStore();
    await seed(store, 'pack', 'current', 100);
    await seed(store, 'another', 'current', 100);
    const objectCursor = spyOn(IDBObjectStore.prototype, 'openCursor'); spies.push(objectCursor);
    const indexCursor = spyOn(IDBIndex.prototype, 'openCursor'); spies.push(indexCursor);
    await store.removeChangedModImages('pack', 'current');
    await store.removeNotExistModImages(new Set(['pack', 'another']));
    expect(objectCursor.mock.calls).toHaveLength(0);
    expect(indexCursor.mock.calls).toHaveLength(0);
    expect(await (await store.database()).count('imageStore')).toBe(200);
});

test('upgrade and uninstall delete stale groups, including interrupted imports', async () => {
    const store = createStore();
    await seed(store, 'pack', 'old', 2);
    await seed(store, 'pack', 'current', 2);
    await seed(store, 'pack', 'interrupted-old', 2, false);
    await seed(store, 'removed', 'orphan', 2, false);
    expect(await store.getImage('pack', 'old', 'skin', '0.png')).toBeDefined();
    await store.removeChangedModImages('pack', 'current');
    await store.removeNotExistModImages(new Set(['pack']));
    const db = await store.database();
    expect(await db.count('imageStore')).toBe(2);
    expect(await db.count('imageMetadata')).toBe(1);
    expect(await store.getImage('pack', 'old', 'skin', '0.png')).toBeUndefined();
    expect(await store.getImage('pack', 'current', 'skin', '0.png')).toBeDefined();
});

test('an interrupted import can be retried and then published atomically through metadata', async () => {
    const store = createStore();
    await seed(store, 'pack', 'current', 2, false);
    expect(await store.hasStoredImages('pack', 'current', 'skin')).toBe(false);
    await seed(store, 'pack', 'current', 4);
    expect(await store.getImagePaths('pack', 'current', 'skin')).toEqual(['0.png', '1.png', '2.png', '3.png']);
    expect(await (await store.database()).count('imageStore')).toBe(4);
});
