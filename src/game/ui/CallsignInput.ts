import { MAX_CALLSIGN_LEN, sanitizeCallsign } from '../net/protocol';

/**
 * Gerencia um `<input type="text">` DOM temporário posicionado sobre o canvas.
 * Necessário para teclado virtual em mobile e entrada de callsign `[A-Za-z0-9]{1,15}`.
 */
export class CallsignInput {
    private el: HTMLInputElement | null = null;
    private readonly onChange: (sanitized: string) => void;

    constructor(onChange: (sanitized: string) => void) {
        this.onChange = onChange;
    }

    public show(initialValue: string, leftPx: number, topPx: number, widthPx: number, heightPx: number): void {
        if (!this.el) {
            const input = document.createElement('input');
            input.type = 'text';
            input.id = 'uboat-callsign';
            input.name = 'callsign';
            input.maxLength = MAX_CALLSIGN_LEN;
            input.autocomplete = 'off';
            input.autocapitalize = 'off';
            input.spellcheck = false;
            input.inputMode = 'text';
            input.enterKeyHint = 'done';
            input.placeholder = 'Callsign';
            input.style.position = 'fixed';
            input.style.zIndex = '9999';
            input.style.fontFamily = 'monospace';
            input.style.fontSize = '15px';
            input.style.fontWeight = 'bold';
            input.style.color = '#f2f7fa';
            input.style.background = '#091520';
            input.style.border = '1px solid #5c8aa8';
            input.style.borderRadius = '6px';
            input.style.padding = '0 10px';
            input.style.outline = 'none';
            input.style.boxSizing = 'border-box';
            input.style.touchAction = 'manipulation';
            input.style.userSelect = 'text';
            input.style.webkitUserSelect = 'text';
            const stop = (ev: Event) => ev.stopPropagation();
            input.addEventListener('keydown', stop);
            input.addEventListener('keyup', stop);
            input.addEventListener('keypress', stop);
            input.addEventListener('pointerdown', stop);
            input.addEventListener('mousedown', stop);
            input.addEventListener('touchstart', stop);
            input.addEventListener('input', () => {
                const clean = sanitizeCallsign(input.value);
                if (input.value !== clean) input.value = clean;
                this.onChange(clean);
            });
            document.body.appendChild(input);
            this.el = input;
        }
        this.el.value = sanitizeCallsign(initialValue);
        this.position(leftPx, topPx, widthPx, heightPx);
        this.el.style.display = 'block';
    }

    public position(leftPx: number, topPx: number, widthPx: number, heightPx: number): void {
        if (!this.el) return;
        this.el.style.left = `${Math.round(leftPx)}px`;
        this.el.style.top = `${Math.round(topPx)}px`;
        this.el.style.width = `${Math.round(widthPx)}px`;
        this.el.style.height = `${Math.round(heightPx)}px`;
    }

    public getValue(): string {
        return this.el ? sanitizeCallsign(this.el.value) : '';
    }

    public hide(): void {
        if (this.el) {
            this.el.style.display = 'none';
        }
    }

    public destroy(): void {
        if (this.el && this.el.parentElement) {
            this.el.parentElement.removeChild(this.el);
        }
        this.el = null;
    }
}
