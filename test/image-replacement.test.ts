import {beforeEach, describe, expect, test} from 'bun:test';
import {NodeMutationObserver} from '../src/NodeMutationObserver';
import {BeautySelectorAddon, BeautySelectorAddonImgGetterIndexedDB} from '../src/BeautySelectorAddon';

const logger = {log() {}, error() {}};
class ElementFixture {
    readonly tagName = 'IMG';
    private attrs = new Map<string, string>();
    decoded: string | null = null;
    writes = 0;
    getAttribute(name: string) { return this.attrs.get(name) ?? null; }
    setAttribute(name: string, value: string) { this.writes++; this.attrs.set(name, value); }
    removeAttribute(name: string) { this.attrs.delete(name); }
    get src() { return this.getAttribute('src') ?? ''; }
    set src(value: string) { this.setAttribute('src', value); }
    async decode() { this.decoded = this.getAttribute('src'); }
}
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(r => { resolve = r; });
    return {promise, resolve};
}
const asElement = (value: ElementFixture) => value as unknown as HTMLElement;
beforeEach(() => {
    Object.assign(globalThis, {
        MutationObserver: class {},
        document: {createElement() {}},
        window: {Image: class {}},
    });
});
function setup() {
    const pending = new Map<string, ReturnType<typeof deferred<string | undefined>>>();
    const observer = new NodeMutationObserver(url => {
        const next = deferred<string | undefined>();
        pending.set(url, next);
        return next.promise;
    }, {getLogger: () => logger} as never, () => true);
    const element = new ElementFixture();
    element.src = 'old.png';
    return {observer, element, pending};
}

describe('latest image wins for parsed and intercepted elements', () => {
    for (const write of ['attribute', 'property', 'native'] as const) test(write, async () => {
        const {observer, element, pending} = setup();
        const old = observer.processNodeTag(asElement(element), 'src');
        await Promise.resolve();
        if (write === 'attribute') element.setAttribute('src', 'new.png');
        if (write === 'property') element.src = 'new.png';
        if (write === 'native') ElementFixture.prototype.setAttribute.call(element, 'src', 'new.png');
        const latest = observer.processNodeTag(asElement(element), 'src');
        await Promise.resolve();
        pending.get('new.png')!.resolve('data:NEW');
        await latest;
        pending.get('old.png')!.resolve('data:OLD');
        await old;
        expect(element.getAttribute('src')).toBe('data:NEW');
    });
    for (const replacement of ['data:DIRECT', 'blob:DIRECT', null]) test(`direct ${replacement}`, async () => {
        const {observer, element, pending} = setup();
        const old = observer.processNodeTag(asElement(element), 'src');
        await Promise.resolve();
        if (replacement === null) element.removeAttribute('src');
        else element.setAttribute('src', replacement);
        pending.get('old.png')!.resolve('data:OLD');
        await old;
        expect(element.getAttribute('src')).toBe(replacement);
    });
    test('native removal also cancels the pending result', async () => {
        const {observer, element, pending} = setup();
        const old = observer.processNodeTag(asElement(element), 'src');
        await Promise.resolve();
        ElementFixture.prototype.removeAttribute.call(element, 'src');
        pending.get('old.png')!.resolve('data:OLD');
        await old;
        expect(element.getAttribute('src')).toBeNull();
    });
    test('decode waits for the latest replacement and self notifications do not rewrite src', async () => {
        const {observer, element, pending} = setup();
        const old = observer.processNodeTag(asElement(element), 'src');
        await Promise.resolve();
        const decoded = element.decode();
        pending.get('old.png')!.resolve('data:OLD');
        await old;
        await decoded;
        expect(element.decoded).toBe('data:OLD');
        const writes = element.writes;
        await observer.processNodeTag(asElement(element), 'src');
        expect(element.writes).toBe(writes);
    });
});

test('unreadable preferred image falls back to another enabled pack', async () => {
    const addon = Object.create(BeautySelectorAddon.prototype) as BeautySelectorAddon;
    Object.assign(addon, {
        typeOrderUsed: [
            {imgListRef: new Map([['img.png', {getter: {getBase64Image: async () => undefined}}]])},
            {imgListRef: new Map([['img.png', {getter: {getBase64Image: async () => 'fallback'}}]])},
        ], sideHooker: [], logger,
    });
    expect(await addon.imageGetter('img.png')).toBe('fallback');
});

test('a transient IndexedDB failure does not permanently invalidate the getter', async () => {
    let calls = 0;
    const getter = new BeautySelectorAddonImgGetterIndexedDB('mod', 'hash', 'type', 'img.png', {
        async getImage() { if (++calls === 1) throw new Error('transient read error'); return 'recovered'; },
    } as never, logger as never);
    expect(await getter.getBase64Image()).toBeUndefined();
    expect(getter.invalid).toBe(false);
    expect(await getter.getBase64Image()).toBe('recovered');
});


test('reapplying an original path resolves the currently selected pack', async () => {
    let selected = 'data:PACK_A';
    const observer = new NodeMutationObserver(async () => selected, {getLogger: () => logger} as never, () => true);
    const element = new ElementFixture();
    element.src = 'img.png';
    await observer.processNodeTag(asElement(element), 'src');
    expect(element.getAttribute('src')).toBe('data:PACK_A');
    selected = 'data:PACK_B';
    element.src = 'img.png';
    await observer.processNodeTag(asElement(element), 'src');
    expect(element.getAttribute('src')).toBe('data:PACK_B');
});


class CreateElementObserver extends NodeMutationObserver {
    installCreateElementHook() { this.hookCreateElement(); }
}

function installFactory(factory: (...args: unknown[]) => unknown, namespaceFactory = () => ({})) {
    Object.assign(globalThis, {document: {createElement: factory, createElementNS: namespaceFactory}});
    const observer = new CreateElementObserver(async () => undefined, {getLogger: () => logger} as never);
    observer.installCreateElementHook();
    return document.createElement as (...args: unknown[]) => ElementFixture;
}

test('createElement forwards undefined and null without calling string methods on the input', () => {
    const calls: unknown[][] = [];
    const create = installFactory((...args) => {
        calls.push(args);
        return {tagName: String(args[0]).toUpperCase()};
    });
    expect(create(undefined).tagName).toBe('UNDEFINED');
    expect(create(null).tagName).toBe('NULL');
    expect(calls).toEqual([[undefined], [null]]);
});

test('createElement uses the native result and preserves a single DOMString coercion', () => {
    let conversions = 0;
    const tag = {toString() { conversions++; return 'IMG'; }};
    const element = new ElementFixture();
    const create = installFactory(value => {
        expect(String(value)).toBe('IMG');
        return element;
    });
    expect(create(tag)).toBe(element);
    expect(conversions).toBe(1);
});

test('createElement preserves native argument count, options and errors', () => {
    const expectedError = new TypeError('native argument error');
    const calls: unknown[][] = [];
    const create = installFactory((...args) => {
        calls.push(args);
        if (args.length === 0 || args[0] === 'invalid name') throw expectedError;
        return {tagName: 'DIV'};
    });
    expect(() => create()).toThrow(expectedError);
    expect(() => create('invalid name')).toThrow(expectedError);
    const options = {is: 'custom-element'};
    create('div', options);
    expect(calls).toEqual([[], ['invalid name'], ['div', options]]);
    expect(calls[2][1]).toBe(options);
});

test('the createElement hook leaves namespaced element creation with the native API', () => {
    const svg = {tagName: 'svg:image', namespaceURI: 'http://www.w3.org/2000/svg'};
    const namespaceFactory = (...args: unknown[]) => {
        expect(args).toEqual(['http://www.w3.org/2000/svg', 'svg:image']);
        return svg;
    };
    installFactory(() => ({tagName: 'DIV'}), namespaceFactory);
    expect(document.createElementNS).toBe(namespaceFactory);
    expect(document.createElementNS('http://www.w3.org/2000/svg', 'svg:image')).toBe(svg as never);
});
