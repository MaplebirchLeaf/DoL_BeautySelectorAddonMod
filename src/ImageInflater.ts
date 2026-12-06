import type {JSZipObjectLikeReadOnlyInterface} from '../../../dist-BeforeSC2/JSZipLikeReadOnlyInterface';
import wasmUrl from './ImageInflate.wasm';

export const IMAGE_BATCH_SIZE = 64;
const ROW_FIELDS = 6;
const TABLE_BYTES = IMAGE_BATCH_SIZE * ROW_FIELDS * Uint32Array.BYTES_PER_ELEMENT;
const INPUT_BYTES = 2 * 1024 * 1024;
const OUTPUT_BYTES = 4 * 1024 * 1024;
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

function readDeflate(file: JSZipObjectLikeReadOnlyInterface): DeflateEntry | undefined {
    // JSZip keeps raw DEFLATE bytes here. Stored entries and ModPack use their own reader.
    const entry = (file as JSZipObjectLikeReadOnlyInterface & {_data?: DeflateEntry})._data;
    if (entry?.compression?.magic !== '\x08\x00' || !(entry.compressedContent instanceof Uint8Array)) return undefined;
    if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize <= 0 || entry.uncompressedSize > SMALL_IMAGE_BYTES) return undefined;
    if (!Number.isInteger(entry.crc32)) return undefined;
    return entry;
}

export class ImageInflater {
    private readonly table: Uint32Array;
    private readonly input: Uint8Array;
    private readonly output: Uint8Array;
    private readonly base: number;
    public decoded = 0;

    private constructor(private readonly wasm: InflateModule) {
        this.base = wasm.reserve(TABLE_BYTES + INPUT_BYTES + OUTPUT_BYTES);
        this.table = new Uint32Array(wasm.memory.buffer, this.base, IMAGE_BATCH_SIZE * ROW_FIELDS);
        this.input = new Uint8Array(wasm.memory.buffer, this.base + TABLE_BYTES, INPUT_BYTES);
        this.output = new Uint8Array(wasm.memory.buffer, this.base + TABLE_BYTES + INPUT_BYTES, OUTPUT_BYTES);
    }

    public static async load(): Promise<ImageInflater | undefined> {
        try {
            const encoded = wasmUrl.slice(wasmUrl.indexOf(',') + 1);
            const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
            const {instance} = await WebAssembly.instantiate(bytes);
            return new ImageInflater(instance.exports as unknown as InflateModule);
        } catch {
            // The HTML can also run in WebViews that restrict WebAssembly.
            return undefined;
        }
    }

    public decode(images: readonly {file: JSZipObjectLikeReadOnlyInterface; mime: string}[]): (Blob | undefined)[] {
        const blobs = new Array<Blob | undefined>(images.length);
        const indexes: number[] = [];
        let inputLength = 0;
        let outputLength = 0;
        for (let index = 0; index < images.length && indexes.length < IMAGE_BATCH_SIZE; index++) {
            const entry = readDeflate(images[index].file);
            if (!entry) continue;
            const size = entry.compressedContent.length;
            const length = entry.uncompressedSize;
            if (inputLength + size > INPUT_BYTES || outputLength + length > OUTPUT_BYTES) continue;
            this.input.set(entry.compressedContent, inputLength);
            this.table.set([inputLength, size, outputLength, length, entry.crc32, 0], indexes.length * ROW_FIELDS);
            indexes.push(index);
            inputLength += size;
            outputLength += length;
        }
        if (!indexes.length) return blobs;
        this.wasm.inflate_batch(this.base, indexes.length, this.input.byteOffset, inputLength, this.output.byteOffset, outputLength);
        indexes.forEach((index, row) => {
            const offset = row * ROW_FIELDS;
            if (this.table[offset + 5] !== 1) return;
            const start = this.table[offset + 2];
            const length = this.table[offset + 3];
            // Blob snapshots the bytes before the workspace is reused by the next batch.
            blobs[index] = new Blob([this.output.subarray(start, start + length)], {type: images[index].mime});
            this.decoded++;
        });
        return blobs;
    }
}
