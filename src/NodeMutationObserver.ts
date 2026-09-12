import type {LogWrapper} from "../../../dist-BeforeSC2/ModLoadController";
import type {ModUtils} from "../../../dist-BeforeSC2/Utils";

interface AttributeMethods {
    get: (name: string) => string | null;
    set: (name: string, value: string) => void;
    remove: (name: string) => void;
}

interface AttributeRequest {
    url: string;
    expectedValue: string | null;
    task: Promise<void>;
}

export class NodeMutationObserver {
    protected logger: LogWrapper;
    protected observer: MutationObserver;
    protected originalCreateElement: typeof document.createElement;
    protected originalImage: typeof window.Image;
    private readonly attributeMethods = new WeakMap<HTMLElement, AttributeMethods>();
    private readonly requests = new WeakMap<HTMLElement, Map<string, AttributeRequest>>();
    private generation = 0;
    protected isStarted = false;

    protected readonly TARGET_TAGS = new Map<string, string[]>([
        ['img', ['src']],
        ['image', ['src', 'href', 'xlink:href']],
        ['video', ['src', 'poster']],
        ['audio', ['src']],
        ['source', ['src']],
    ]);
    private readonly selector = [...this.TARGET_TAGS.keys()].join(',');
    protected readonly AttributeFilter = ['src', 'href', 'xlink:href', 'poster'];

    constructor(
        public replaceUrlAsync: (url: string) => Promise<string | undefined>,
        public gModUtils: ModUtils,
        public checkUrlExist?: (url: string) => boolean | undefined,
    ) {
        this.logger = this.gModUtils.getLogger();
        this.observer = new MutationObserver(this.observerCallback);
        this.originalCreateElement = document.createElement.bind(document);
        this.originalImage = window.Image;
    }

    public start() {
        if (this.isStarted) return;
        this.isStarted = true;
        this.observer.observe(document.documentElement, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: this.AttributeFilter,
        });
        this.hookCreateElement();
        this.hookImageConstructor();
        this.replaceAllOnce();
        this.logger.log('[NodeMutationObserver] Started.');
    }

    public stop() {
        if (!this.isStarted) return;
        this.isStarted = false;
        this.generation++;
        this.observer.disconnect();
        document.createElement = this.originalCreateElement;
        window.Image = this.originalImage;
        this.logger.log('[NodeMutationObserver] Stopped.');
    }

    public async processNode(node: HTMLElement, noLog?: boolean) {
        const attrs = this.TARGET_TAGS.get(node.tagName?.toLowerCase());
        if (attrs) await Promise.allSettled(attrs.map(attr => this.processNodeTag(node, attr, noLog)));
    }

    public async processNodeTag(node: HTMLElement, attrName: string, noLog?: boolean) {
        const tagName = node.tagName?.toLowerCase();
        const lowerName = attrName.toLowerCase();
        if (!this.TARGET_TAGS.get(tagName)?.includes(lowerName)) return;
        this.injectInterceptors(node, tagName);
        const methods = this.attributeMethods.get(node)!;
        const value = methods.get(lowerName);
        const pending = this.requests.get(node)?.get(lowerName);
        // Observer notifications for the previous image must not replace a newer setter request.
        if (pending && value === pending.expectedValue) return pending.task;
        return this.replaceAttribute(node, lowerName, value, noLog);
    }

    private replaceAttribute(node: HTMLElement, name: string, value: string | null, noLog?: boolean): Promise<void> {
        const methods = this.attributeMethods.get(node)!;
        let pending = this.requests.get(node);
        if (!pending) this.requests.set(node, pending = new Map());
        const previous = pending.get(name);
        const flagAttr = `ml-${name}`;
        const replacedAttr = `ml-replaced-${name}`;
        const lowerValue = value?.trim().toLowerCase();
        const pass = !lowerValue || lowerValue === 'null' || /^(data:|blob:|#|about:|javascript:)/.test(lowerValue);
        const write = (url: string | null) => {
            if (methods.get(name) !== url) url === null ? methods.remove(name) : methods.set(name, url);
        };
        if (value && value === methods.get(replacedAttr)) {
            pending.delete(name);
            write(value);
            return Promise.resolve();
        }

        if (pass || this.checkUrlExist?.(value!) === false) {
            pending.delete(name);
            methods.remove(flagAttr);
            methods.remove(replacedAttr);
            write(value);
            return Promise.resolve();
        }
        if (previous?.url === value) return previous.task;
        const original = methods.get(flagAttr);
        const replaced = methods.get(replacedAttr);
        if (replaced && (value === original || value === replaced)) {
            pending.delete(name);
            write(replaced);
            return Promise.resolve();
        }

        const generation = this.generation;
        const request: AttributeRequest = {
            url: value!,
            expectedValue: methods.get(name),
            task: Promise.resolve(),
        };
        pending.set(name, request);
        const isCurrent = () => this.generation === generation && pending!.get(name) === request;
        request.task = Promise.resolve().then(() => isCurrent() ? this.replaceUrlAsync(request.url) : undefined)
            .then(newUrl => {
                if (!isCurrent()) return;
                // Also protect against writes through native DOM methods that bypass the interceptor.
                if (methods.get(name) !== request.expectedValue) {
                    pending!.delete(name);
                    return this.replaceAttribute(node, name, methods.get(name), noLog);
                }
                if (newUrl) {
                    methods.set(flagAttr, request.url);
                    methods.set(replacedAttr, newUrl);
                } else {
                    methods.remove(flagAttr);
                    methods.remove(replacedAttr);
                }
                write(newUrl || request.url);
            })
            .catch(error => {
                if (!isCurrent() || methods.get(name) !== request.expectedValue) return;
                if (!noLog) this.logger.error(`[NodeMutationObserver] Image replacement failed: ${request.url}: ${String(error)}`);
                // A transient failure must remain retryable on the next request.
                methods.remove(flagAttr);
                methods.remove(replacedAttr);
                write(request.url);
            })
            .finally(() => {
                if (pending!.get(name) === request) pending!.delete(name);
            });
        return request.task;
    }

    public replaceAllOnce() {
        document.querySelectorAll(this.selector).forEach(node => { void this.processNode(node as HTMLElement); });
    }

    protected observerCallback: MutationCallback = (mutationsList: MutationRecord[]) => {
        const nodes = new Map<HTMLElement, Set<string>>();
        const add = (node: HTMLElement, attr?: string) => {
            const attrs = this.TARGET_TAGS.get(node.tagName?.toLowerCase());
            if (!attrs) return;
            let selected = nodes.get(node);
            if (!selected) nodes.set(node, selected = new Set());
            for (const name of attr ? [attr] : attrs) if (attrs.includes(name)) selected.add(name);
        };
        for (const mutation of mutationsList) {
            if (mutation.type === 'childList') {
                mutation.addedNodes.forEach(node => {
                    if (node.nodeType !== Node.ELEMENT_NODE) return;
                    const element = node as HTMLElement;
                    add(element);
                    element.querySelectorAll(this.selector).forEach(child => add(child as HTMLElement));
                });
            } else if (mutation.attributeName && mutation.target.nodeType === Node.ELEMENT_NODE) {
                add(mutation.target as HTMLElement, mutation.attributeName.toLowerCase());
            }
        }
        for (const [node, attrs] of nodes) for (const attr of attrs) void this.processNodeTag(node, attr);
    };

    protected injectInterceptors(element: HTMLElement, tagName: string) {
        const targetAttrs = this.TARGET_TAGS.get(tagName?.toLowerCase());
        if (!targetAttrs || this.attributeMethods.has(element)) return;
        const methods: AttributeMethods = {
            get: element.getAttribute.bind(element),
            set: element.setAttribute.bind(element),
            remove: element.removeAttribute.bind(element),
        };
        this.attributeMethods.set(element, methods);
        element.setAttribute = (name, value) => {
            if (targetAttrs.includes(name.toLowerCase())) void this.replaceAttribute(element, name.toLowerCase(), String(value));
            else methods.set(name, String(value));
        };
        element.removeAttribute = name => {
            if (targetAttrs.includes(name.toLowerCase())) void this.replaceAttribute(element, name.toLowerCase(), null);
            else methods.remove(name);
        };
        const owner = this;
        for (const attr of targetAttrs) {
            if (!/^[A-Za-z_$][\w$]*$/.test(attr)) continue;
            let descriptor: PropertyDescriptor | undefined;
            let prototype: object | null = element;
            while (prototype && !descriptor) {
                descriptor = Object.getOwnPropertyDescriptor(prototype, attr);
                prototype = Object.getPrototypeOf(prototype);
            }
            if (!descriptor || descriptor.configurable === false) continue;
            const getter = descriptor.get;
            Object.defineProperty(element, attr, {
                configurable: true,
                enumerable: descriptor.enumerable ?? true,
                get() {
                    return owner.requests.get(element)?.get(attr)?.url ?? (getter ? getter.call(element) : methods.get(attr) ?? '');
                },
                set(value: string) { element.setAttribute(attr, String(value)); },
            });
        }
        if (tagName === 'img') {
            const image = element as HTMLImageElement;
            const decode = image.decode?.bind(image);
            if (decode) image.decode = async () => {
                let pending: AttributeRequest | undefined;
                while ((pending = this.requests.get(element)?.get('src'))) await pending.task;
                return decode();
            };
        }
    }

    protected hookCreateElement() {
        document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
            const element = this.originalCreateElement(tagName, options);
            this.injectInterceptors(element, tagName.toLowerCase());
            return element;
        }) as typeof document.createElement;
    }

    protected hookImageConstructor() {
        const owner = this;
        const OriginalImage = this.originalImage;
        window.Image = class extends OriginalImage {
            constructor(width?: number, height?: number) {
                super(width, height);
                owner.injectInterceptors(this, 'img');
            }
        };
    }
}
