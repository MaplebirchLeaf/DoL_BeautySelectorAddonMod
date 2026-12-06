import type {JSZipObjectLikeReadOnlyInterface} from '../../../dist-BeforeSC2/JSZipLikeReadOnlyInterface';
import wasmUrl from './ImageInflate.wasm';

const ROW_FIELDS = 6;
const TABLE_BYTES = ROW_FIELDS * Uint32Array.BYTES_PER_ELEMENT;
const SMALL_IMAGE_BYTES = 256 * 1024;

interface InflateModule {
    memory: WebAssembly.Memory;
    reserve(size: number): number;
    inflate_batch(rows: number, count: number, input: number, inputLength: number, output: number, outputLength: number): void;
}

interface DeflateEntry {
    compression: {magic: string};
    compressedContent: Uint8Array;
    uncompressedSize: number;
    crc32: number;
}

class InflateWorkspace {
    private readonly table: Uint32Array;
    private readonly input: Uint8Array;
    private readonly output: Uint8Array;

    constructor(private readonly wasm: InflateModule) {
        const base = wasm.reserve(TABLE_BYTES + 2 * SMALL_IMAGE_BYTES);
        this.table = new Uint32Array(wasm.memory.buffer, base, ROW_FIELDS);
        this.input = new Uint8Array(wasm.memory.buffer, base + TABLE_BYTES, SMALL_IMAGE_BYTES);
        this.output = new Uint8Array(wasm.memory.buffer, base + TABLE_BYTES + SMALL_IMAGE_BYTES, SMALL_IMAGE_BYTES);
    }

    decode(entry: DeflateEntry, mime: string): Blob | undefined {
        const {compressedContent, uncompressedSize, crc32} = entry;
        this.input.set(compressedContent);
        this.table.set([0, compressedContent.length, 0, uncompressedSize, crc32, 0]);
        this.wasm.inflate_batch(this.table.byteOffset, 1, this.input.byteOffset, compressedContent.length, this.output.byteOffset, uncompressedSize);
        if (this.table[5] === 1) {
            // A Blob owns its bytes when the same workspace is reused by the next request.
            return new Blob([this.output.subarray(0, uncompressedSize)], {type: mime});
        }
    }
}

export class ImageInflater {
    private workspace?: Promise<InflateWorkspace>;

    async decode(file: JSZipObjectLikeReadOnlyInterface, mime: string): Promise<Blob | undefined> {
        // JSZip exposes raw DEFLATE bytes here. Other formats use the archive's reader.
        const entry = (file as JSZipObjectLikeReadOnlyInterface & {_data?: DeflateEntry})._data;
        if (entry?.compression?.magic !== '\x08\x00' || !(entry.compressedContent instanceof Uint8Array)) return undefined;
        if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize <= 0 || entry.uncompressedSize > SMALL_IMAGE_BYTES
            || entry.compressedContent.length > SMALL_IMAGE_BYTES || !Number.isInteger(entry.crc32)) return undefined;

        try {
            const workspace = await (this.workspace ??= this.load());
            return workspace.decode(entry, mime);
        } catch {
            // The archive still works in WebViews that restrict WASM.
            return undefined;
        }
    }

    private async load(): Promise<InflateWorkspace> {
        const encoded = wasmUrl.slice(wasmUrl.indexOf(',') + 1);
        const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
        const {instance} = await WebAssembly.instantiate(bytes);
        return new InflateWorkspace(instance.exports as unknown as InflateModule);
    }
}
