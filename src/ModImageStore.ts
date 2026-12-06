import type {LogWrapper} from "../../../dist-BeforeSC2/ModLoadController";
import type {ModUtils} from "../../../dist-BeforeSC2/Utils";
import every from 'lodash/every';
import isArray from 'lodash/isArray';
import {ImageRequestCache} from './ImageRequestCache';
import {isZipFileObj, ZipFile} from "./utils/traverseZipFolder";
import {openDB as idb_openDB, IDBPDatabase, IDBPTransaction, StoreNames, DBSchema} from 'idb';

export interface CachedFileListDbSchema extends DBSchema {
    cachedFileList: {
        value: {
            modName: string,
            modHashString: string,
            type: string,
            fileList: ZipFile[],
            hashKey: string, // `${modName}_${modHashString}_${type}`
        },
        key: string,
        indexes: {
            'by-hashKey': string,
            'by-modName': string,
            'by-modHashString': string,
            'by-type': string,
            'by-imagePath': string,
            'by-modName-modHashString': [string, string],
            'by-modName-type': [string, string],
            'by-modName-modHashString-type': [string, string, string],
        },
    },
}

export interface ModImageStoreDbSchema extends DBSchema {
    imageStore: {
        value: {
            modName: string,
            modHashString: string,
            type: string,
            imagePath: string,
            realPath: string,
            imageData: Blob,
            imageKey: string, // `${modName}_${modHashString}_${type}_${imagePath}`
        },
        key: string,
        indexes: {
            'by-modName': string,
            'by-modHashString': string,
            'by-type': string,
            'by-imagePath': string,
            'by-modName-modHashString': [string, string],
            'by-modName-type': [string, string],
            'by-modName-modHashString-type': [string, string, string],
        },
    },
    imageMetadata: {
        value: {
            modName: string,
            modHashString: string,
            type: string,
            imagePaths: string[],
            metaKey: string, // `${modName}_${modHashString}_${type}`
        },
        key: string,
        indexes: {
            'by-modName': string,
            'by-modHashString': string,
            'by-type': string,
            'by-modName-modHashString': [string, string],
            'by-modName-type': [string, string],
            'by-modName-modHashString-type': [string, string, string],
        },
    },
}

type ImageStoreRecord = ModImageStoreDbSchema['imageStore']['value'];

export interface ImageSource {
    realPath: string;
    read: () => Promise<Blob | undefined>;
}

interface RuntimeDeviceProfile {
    deviceMemory: number;
    hardwareConcurrency: number;
    isMobile: boolean;
}

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as string);
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

export class CachedFileList {

    constructor(
        public gModUtils: ModUtils,
        public logger: LogWrapper,
    ) {
    }

    protected dbRef?: IDBPDatabase<CachedFileListDbSchema>;

    protected isInit = false;
    protected isClose = false;

    protected async iniCacheCustomStore() {
        if (this.isClose) {
            console.error('[BeautySelectorAddon] iniCacheCustomStore: already close');
            throw new Error('[BeautySelectorAddon] iniCacheCustomStore: already close');
        }
        if (!this.isInit) {
            const loaderKeyConfig = this.gModUtils.getModLoader().getLoaderKeyConfig();
            this.BeautySelectorAddon_dbNameCacheFileList = loaderKeyConfig.getLoaderKey(this.BeautySelectorAddon_dbNameCacheFileList, this.BeautySelectorAddon_dbNameCacheFileList);

            this.dbRef = await idb_openDB<CachedFileListDbSchema>(
                this.BeautySelectorAddon_dbNameCacheFileList,
                1,
                {
                    upgrade: (database: IDBPDatabase<CachedFileListDbSchema>) => {
                        const cachedFileListStorage = database.createObjectStore('cachedFileList', {
                            keyPath: 'hashKey',
                        });
                        cachedFileListStorage.createIndex('by-modName', 'modName');
                        cachedFileListStorage.createIndex('by-modHashString', 'modHashString');
                        cachedFileListStorage.createIndex('by-type', 'type');
                        cachedFileListStorage.createIndex('by-modName-modHashString', ['modName', 'modHashString']);
                        cachedFileListStorage.createIndex('by-modName-type', ['modName', 'type']);
                        cachedFileListStorage.createIndex('by-modName-modHashString-type', ['modName', 'modHashString', 'type']);
                    },
                },
            );
        }
        this.isInit = true;
    }

    BeautySelectorAddon_dbNameCacheFileList: string = 'BeautySelectorAddon_dbNameCacheFileList';

    async getCachedFileList(modName: string, modHashString: string, type: string): Promise<ZipFile[] | undefined> {
        try {
            await this.iniCacheCustomStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] getCachedFileList error', [e]);
            throw e;
        }
        // const store = this.dbRef!.transaction('cachedFileList').objectStore('cachedFileList');
        // await store.index('by-modName-modHashString-type').get([modName, modHashString, type]);
        const r = await this.dbRef!.getFromIndex('cachedFileList', 'by-modName-modHashString-type', [modName, modHashString, type]);

        if (!r) {
            return undefined;
        }

        try {
            const fileList = r.fileList;
            if (isArray(fileList) && every(fileList, isZipFileObj)) {
                return fileList;
            }
            // invalid , remove it
            await this.dbRef!.delete('cachedFileList', r.hashKey);
            return undefined;
        } catch (e) {
            // if error , remove it
            await this.dbRef!.delete('cachedFileList', r.hashKey);
            console.error('[BeautySelectorAddon] getCachedFileList error', [r.fileList, e]);
            return undefined;
        }
    }

    async writeCachedFileList(modName: string, modHashString: string, type: string, fileList: ZipFile[]) {
        try {
            await this.iniCacheCustomStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] writeCachedFileList error', [e]);
            throw e;
        }
        const hashKey = `${modName}_${modHashString}_${type}`;

        const tans = this.dbRef!.transaction('cachedFileList', 'readwrite');
        try {
            const os = tans.objectStore('cachedFileList');

            // check exist
            const cc = await os.get(hashKey);
            if (cc) {
                await tans.done;
                return false;
            }

            const value = {
                modName: modName,
                modHashString: modHashString,
                type: type,
                fileList: fileList,
                hashKey: hashKey,
            } satisfies CachedFileListDbSchema['cachedFileList']['value'];

            await os.put(value);
            console.log('[BeautySelectorAddon] writeCachedFileList ok', [value]);
            this.logger.log(`[BeautySelectorAddon] writeCachedFileList ok for mod [${modName}], type [${type}], files count [${fileList.length}]`);
        } finally {
            await tans.done;
        }
        return true;

    }

    async removeChangedModFileByHash(modName: string, modHashString: string) {
        try {
            await this.iniCacheCustomStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] removeChangedModFileByHash error', [e]);
            throw e;
        }
        // remove the item that same mod name but different hash
        const tans = this.dbRef!.transaction('cachedFileList', 'readwrite');
        try {
            const os = tans.objectStore('cachedFileList');
            for await (const cursor of os.index('by-modName').iterate(modName)) {
                const c = cursor.value;
                if (c.modHashString !== modHashString) {
                    console.log('[BeautySelectorAddon] removeChangedModFileByHash', [c]);
                    await cursor.delete();
                }
            }
        } finally {
            await tans.done;
        }
    }

    async removeNotExistMod(modNameSet: Set<string>) {
        try {
            await this.iniCacheCustomStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] removeNotExistMod error', [e]);
            throw e;
        }
        const tans = this.dbRef!.transaction('cachedFileList', 'readwrite');
        try {
            for await (const cursor of tans.store) {
                const m = cursor.value;
                if (!modNameSet.has(m.modName)) {
                    console.log('[BeautySelectorAddon] removeNotExistMod', [m]);
                    await cursor.delete();
                }
            }
        } finally {
            await tans.done;
        }
    }

    close() {
        this.dbRef?.close();
        this.isInit = false;
        this.isClose = true;
        this.dbRef = undefined;
    }

}

export class ModImageStore {

    constructor(
        public gModUtils: ModUtils,
        public logger: LogWrapper,
    ) {
        const {deviceMemory, hardwareConcurrency} = this.runtimeDeviceProfile();
        this.imageCache = new ImageRequestCache(
            (deviceMemory <= 4 ? 8 : 32) * 1024 * 1024,
            deviceMemory <= 4 || hardwareConcurrency <= 4 ? 2 : 6,
        );
    }

    private readonly imageCache: ImageRequestCache;
    private cacheGeneration = 0;
    private warnedAboutStorage = false;
    private initPromise?: Promise<void>;
    protected dbRef?: IDBPDatabase<ModImageStoreDbSchema>;
    protected isInit = false;
    protected isClose = false;

    protected async iniImageStore() {
        if (this.isClose) {
            console.error('[BeautySelectorAddon] iniImageStore: already close');
            throw new Error('[BeautySelectorAddon] iniImageStore: already close');
        }
        if (this.isInit) return;
        if (this.initPromise) return this.initPromise;
        {
            const loaderKeyConfig = this.gModUtils.getModLoader().getLoaderKeyConfig();
            this.BeautySelectorAddon_dbNameImageStore = loaderKeyConfig.getLoaderKey(this.BeautySelectorAddon_dbNameImageStore, this.BeautySelectorAddon_dbNameImageStore);

            this.initPromise = idb_openDB<ModImageStoreDbSchema>(
                this.BeautySelectorAddon_dbNameImageStore,
                1,
                {
                    upgrade: (database: IDBPDatabase<ModImageStoreDbSchema>, oldVersion: number, _newVersion: number | null, transaction: IDBPTransaction<ModImageStoreDbSchema, StoreNames<ModImageStoreDbSchema>[], "versionchange">) => {
                        if (!database.objectStoreNames.contains('imageStore')) {
                            const imageStorage = database.createObjectStore('imageStore', {
                                keyPath: 'imageKey',
                            });
                            imageStorage.createIndex('by-modName', 'modName');
                            imageStorage.createIndex('by-modHashString', 'modHashString');
                            imageStorage.createIndex('by-type', 'type');
                            imageStorage.createIndex('by-imagePath', 'imagePath');
                            imageStorage.createIndex('by-modName-modHashString', ['modName', 'modHashString']);
                            imageStorage.createIndex('by-modName-type', ['modName', 'type']);
                            imageStorage.createIndex('by-modName-modHashString-type', ['modName', 'modHashString', 'type']);
                        }

                        if (!database.objectStoreNames.contains('imageMetadata')) {
                            const metadataStorage = database.createObjectStore('imageMetadata', {
                                keyPath: 'metaKey',
                            });
                            metadataStorage.createIndex('by-modName', 'modName');
                            metadataStorage.createIndex('by-modHashString', 'modHashString');
                            metadataStorage.createIndex('by-type', 'type');
                            metadataStorage.createIndex('by-modName-modHashString', ['modName', 'modHashString']);
                            metadataStorage.createIndex('by-modName-type', ['modName', 'type']);
                            metadataStorage.createIndex('by-modName-modHashString-type', ['modName', 'modHashString', 'type']);
                        }

                        if (oldVersion > 0 && oldVersion < 2) {
                            transaction.objectStore('imageStore').clear();
                            transaction.objectStore('imageMetadata').clear();
                        }
                    },
                },
            ).then(database => {
                this.dbRef = database;
                this.isInit = true;
            }).catch(error => {
                this.initPromise = undefined;
                throw error;
            });
        }
        await this.initPromise;
    }

    BeautySelectorAddon_dbNameImageStore: string = 'BeautySelectorAddon_dbNameImageStore';

    protected runtimeDeviceProfile(): RuntimeDeviceProfile {
        const navigatorInfo = globalThis.navigator as (Navigator & { deviceMemory?: number }) | undefined;
        const deviceMemory = navigatorInfo?.deviceMemory || 4;
        const hardwareConcurrency = navigatorInfo?.hardwareConcurrency || 4;
        const userAgent = navigatorInfo?.userAgent || '';
        return {
            deviceMemory,
            hardwareConcurrency,
            isMobile: /Android|iPhone|iPad|iPod|Mobile/i.test(userAgent),
        };
    }

    protected ImageStoreBatchSize() {
        const {deviceMemory, hardwareConcurrency, isMobile} = this.runtimeDeviceProfile();
        if (deviceMemory <= 2 || hardwareConcurrency <= 2) return 1;
        if (deviceMemory <= 4 || hardwareConcurrency <= 4) return isMobile ? 2 : 4;
        if (deviceMemory >= 8 && hardwareConcurrency >= 8) return isMobile ? 8 : 24;
        return isMobile ? 4 : 12;
    }

    /**
     * Check if images for a mod are already stored
     */
    async hasStoredImages(modName: string, modHashString: string, type: string): Promise<boolean> {
        try {
            await this.iniImageStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] hasStoredImages error', [e]);
            throw e;
        }
        const metaKey = `${modName}_${modHashString}_${type}`;
        const metadata = await this.dbRef!.get('imageMetadata', metaKey);
        return !!metadata;
    }

    /**
     * Initialize streaming storage for a mod type
     */
    async initStreamingStorage(modName: string, modHashString: string, type: string): Promise<{
        imagePaths: string[];
        storeImage: (imagePath: string, realPath: string, imageData: Blob) => Promise<void>;
        finalize: () => Promise<void>;
    }> {
        try {
            await this.iniImageStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] initStreamingStorage error', [e]);
            throw e;
        }

        const metaKey = `${modName}_${modHashString}_${type}`;

        this.imageCache.clear();
        // Check if already exists
        const existingMeta = await this.dbRef!.get('imageMetadata', metaKey);
        if (existingMeta) {
            throw new Error(`Images already stored for ${modName} ${type}`);
        }

        const imagePaths: string[] = [];
        const pendingRecords: ImageStoreRecord[] = [];
        const batchSize = this.ImageStoreBatchSize();

        const flush = async () => {
            if (pendingRecords.length === 0) return;
            const records = pendingRecords.splice(0, pendingRecords.length);
            const transaction = this.dbRef!.transaction('imageStore', 'readwrite');
            try {
                const store = transaction.objectStore('imageStore');
                await Promise.all(records.map(imageRecord => store.put(imageRecord)));
            } finally {
                await transaction.done;
            }
            imagePaths.push(...records.map(T => T.imagePath));
        };

        const storeImage = async (imagePath: string, realPath: string, imageData: Blob) => {
            const imageKey = `${modName}_${modHashString}_${type}_${imagePath}`;
            const imageRecord: ImageStoreRecord = {
                modName,
                modHashString,
                type,
                imagePath,
                realPath,
                imageData,
                imageKey,
            };

            pendingRecords.push(imageRecord);
            if (pendingRecords.length >= batchSize) await flush();
        };

        const finalize = async () => {
            await flush();
            const metadataRecord = {
                modName,
                modHashString,
                type,
                imagePaths,
                metaKey,
            };
            await this.dbRef!.put('imageMetadata', metadataRecord);
            this.imageCache.clear();
            console.log('[BeautySelectorAddon] Streamed images for mod', [modName, type, imagePaths.length]);
            this.logger.log(`[BeautySelectorAddon] Streamed images for mod [${modName}], type [${type}], count [${imagePaths.length}]`);
        };

        return {imagePaths, storeImage, finalize};
    }

    /**
     * Get image data by path
     */
    async getImage(modName: string, modHashString: string, type: string, imagePath: string, source?: ImageSource): Promise<string | undefined> {
        const imageKey = `${modName}_${modHashString}_${type}_${imagePath}`;
        return this.imageCache.get(imageKey, async () => {
            const generation = this.cacheGeneration;
            let db: IDBPDatabase<ModImageStoreDbSchema> | undefined;
            try {
                await this.iniImageStore();
                db = this.dbRef;
                const record = await db?.get('imageStore', imageKey);
                if (record?.imageData) return blobToDataUrl(record.imageData);
            } catch (error) {
                if (!source) throw error;
                this.warnAboutStorage(error);
            }

            const blob = await source?.read();
            if (!blob || !source) return undefined;
            if (db && generation === this.cacheGeneration) {
                void db.put('imageStore', {
                    modName, modHashString, type, imagePath, imageKey, realPath: source.realPath, imageData: blob,
                }).catch(error => this.warnAboutStorage(error));
            }
            return blobToDataUrl(blob);
        });
    }

    private warnAboutStorage(error: unknown) {
        if (this.warnedAboutStorage) return;
        this.warnedAboutStorage = true;
        this.logger.warn(`[BeautySelectorAddon] Image storage unavailable: ${String(error)}`);
    }

    /**
     * Get image paths for a mod type
     */
    async getImagePaths(modName: string, modHashString: string, type: string): Promise<string[] | undefined> {
        try {
            await this.iniImageStore();
        } catch (e) {
            console.error('[BeautySelectorAddon] getImagePaths error', [e]);
            throw e;
        }

        const metaKey = `${modName}_${modHashString}_${type}`;
        const metadata = await this.dbRef!.get('imageMetadata', metaKey);
        return metadata?.imagePaths;
    }

    /**
     * Remove all images for a specific mod hash (when mod changes)
     */
    async removeChangedModImages(modName: string, modHashString: string): Promise<void> {
        await this.pruneImageGroups(
            (_name, hash) => hash !== modHashString,
            IDBKeyRange.bound([modName], [modName, []]),
        ).catch(error => this.warnAboutStorage(error));
    }

    async removeNotExistModImages(modNameSet: Set<string>): Promise<void> {
        await this.pruneImageGroups(name => !modNameSet.has(name)).catch(error => this.warnAboutStorage(error));
    }

    private async pruneImageGroups(remove: (modName: string, hash: string) => boolean, range?: IDBKeyRange) {
        await this.iniImageStore();
        this.cacheGeneration++;
        this.imageCache.clear();
        const transaction = this.dbRef!.transaction(['imageStore', 'imageMetadata'], 'readwrite');
        try {
            const imageStore = transaction.objectStore('imageStore');
            const groups = imageStore.index('by-modName-modHashString-type');
            // A key-only cursor visits each group once, including interrupted imports without metadata.
            for (let group = await groups.openKeyCursor(range, 'nextunique'); group; group = await group.continue()) {
                const [modName, hash] = group.key;
                if (!remove(modName, hash)) continue;
                for (let image = await groups.openKeyCursor(IDBKeyRange.only(group.key)); image; image = await image.continue()) {
                    await imageStore.delete(image.primaryKey);
                }
            }
            const metadata = transaction.objectStore('imageMetadata');
            const index = metadata.index('by-modName-modHashString-type');
            for (let item = await index.openKeyCursor(range); item; item = await item.continue()) {
                const [modName, hash] = item.key;
                if (remove(modName, hash)) await metadata.delete(item.primaryKey);
            }
        } finally {
            await transaction.done;
            this.cacheGeneration++;
            this.imageCache.clear();
        }
    }

    close() {
        this.cacheGeneration++;
        this.imageCache.clear();
        this.dbRef?.close();
        this.dbRef = undefined;
        this.isInit = false;
        this.isClose = true;
    }
}
