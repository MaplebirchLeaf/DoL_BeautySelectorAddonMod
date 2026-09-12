/** Coalesces image reads and bounds both conversion work and retained data URLs. */
export class ImageRequestCache {
    private readonly entries = new Map<string, {value: string; bytes: number}>();
    private readonly pending = new Map<string, Promise<string | undefined>>();
    private readonly waiting: Array<() => void> = [];
    private active = 0;
    private bytes = 0;
    private generation = 0;

    constructor(private readonly maxBytes: number, private readonly concurrency: number) {
        if (maxBytes < 0 || !Number.isFinite(maxBytes) || !Number.isInteger(concurrency) || concurrency < 1) {
            throw new Error('Invalid image cache budget');
        }
    }

    get(key: string, read: () => Promise<string | undefined>): Promise<string | undefined> {
        const cached = this.entries.get(key);
        if (cached) {
            this.entries.delete(key);
            this.entries.set(key, cached);
            return Promise.resolve(cached.value);
        }
        const pending = this.pending.get(key);
        if (pending) return pending;
        const generation = this.generation;
        const task = this.run(async () => {
            const value = await read();
            if (value && generation === this.generation) this.remember(key, value);
            return value;
        }).finally(() => {
            if (this.pending.get(key) === task) this.pending.delete(key);
        });
        this.pending.set(key, task);
        return task;
    }

    clear() {
        this.generation++;
        this.entries.clear();
        this.pending.clear();
        this.bytes = 0;
    }

    private remember(key: string, value: string) {
        // Use the conservative UTF-16 size; engines may store ASCII more compactly.
        const bytes = value.length * 2 + key.length * 2;
        if (bytes > this.maxBytes) return;
        while (this.bytes + bytes > this.maxBytes && this.entries.size) {
            const oldest = this.entries.keys().next().value!;
            this.bytes -= this.entries.get(oldest)!.bytes;
            this.entries.delete(oldest);
        }
        this.entries.set(key, {value, bytes});
        this.bytes += bytes;
    }

    private async run(read: () => Promise<string | undefined>) {
        if (this.active >= this.concurrency) await new Promise<void>(resolve => this.waiting.push(resolve));
        else this.active++;
        try {
            return await read();
        } finally {
            const next = this.waiting.shift();
            if (next) next();
            else this.active--;
        }
    }
}
