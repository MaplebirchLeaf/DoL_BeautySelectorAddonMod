// Run with: bun test/benchmark-image-store.ts [baseline git revision]
import 'fake-indexeddb/auto';
import {IDBFactory, IDBObjectStore, IDBIndex} from 'fake-indexeddb';
import {unlink} from 'node:fs/promises';
import {ModImageStore} from '../src/ModImageStore';

const revision = process.argv[2] ?? 'd1fb748';
const original = Bun.spawnSync(['git', 'show', `${revision}:src/ModImageStore.ts`], {cwd: import.meta.dir});
if (original.exitCode) throw new Error(original.stderr.toString());
const baselinePath = `${import.meta.dir}/.baseline-${process.pid}.ts`;
await Bun.write(baselinePath, original.stdout.toString().replace('"./utils/traverseZipFolder"', '"../src/utils/traverseZipFolder"'));
let reads = 0, conversions = 0, imageValueCursorResults = 0;
const get = IDBObjectStore.prototype.get;
IDBObjectStore.prototype.get = function(...args) {
    if (this.name === 'imageStore') reads++;
    return get.apply(this, args);
};
for (const prototype of [IDBObjectStore.prototype, IDBIndex.prototype]) {
    const open = prototype.openCursor;
    prototype.openCursor = function(...args) {
        const request = open.apply(this, args);
        if (this.name === 'imageStore' || ('objectStore' in this && this.objectStore.name === 'imageStore')) {
            request.addEventListener('success', () => { if (request.result) imageValueCursorResults++; });
        }
        return request;
    };
}
Object.assign(globalThis, {
    window: {navigator: {deviceMemory: 4, hardwareConcurrency: 4}},
    FileReader: class {
        result?: string;
        onload?: () => void;
        readAsDataURL(blob: Blob) {
            conversions++;
            void blob.arrayBuffer().then(bytes => {
                this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
                this.onload?.();
            });
        }
    },
});
const utils = {getModLoader: () => ({getLoaderKeyConfig: () => ({getLoaderKey: (key: string) => key})})};
const print = console.log;
console.log = () => {};
try {
    const {ModImageStore: Baseline} = await import(baselinePath);
    for (const [version, Store] of [[revision, Baseline], ['current', ModImageStore]] as const) {
        Object.assign(globalThis, {indexedDB: new IDBFactory()});
        const store = new Store(utils as never, {log() {}, error() {}} as never);
        for (const name of ['pack', 'another']) {
            const stream = await store.initStreamingStorage(name, 'current', 'skin');
            for (let index = 0; index < 100; index++) {
                await stream.storeImage(`${index}.png`, `${index}.png`, new Blob(['image'], {type: 'image/png'}));
            }
            await stream.finalize();
        }
        reads = 0; conversions = 0; imageValueCursorResults = 0;
        await Promise.all(Array.from({length: 100}, () => store.getImage('pack', 'current', 'skin', '0.png')));
        await store.removeChangedModImages('pack', 'current');
        await store.removeNotExistModImages(new Set(['pack', 'another']));
        print(JSON.stringify({version, sameImageRequests: 100, reads, conversions, cachedImages: 200, imageValueCursorResults}));
        store.close();
    }
} finally {
    console.log = print;
    await unlink(baselinePath);
}
