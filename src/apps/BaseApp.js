import { AudioController } from '../core/AudioController.js';
import { eventBus } from '../core/EventBus.js';
import { TemplateLoader } from '../services/TemplateLoader.js';

const BASE_APP_TEMPLATE_PATH = 'templates/base-app.html';

export class BaseApp {
    constructor(id, title, width = 800, height = 500, windowManager) {
        this.id = id;
        this.title = title;
        this.width = width;
        this.height = height;
        this.windowManager = windowManager;
        this.element = null;
        this.isOpen = false;
        this.isMinimized = false;
        this.isMaximized = false;
        this.minWidth = 360;
        this.minHeight = 280;
        this._isClosing = false;
    }

    _wm() {
        return this.windowManager?.wm || null;
    }

    _workspace() {
        return document.getElementById('workspace');
    }

    render() {
        if (this.element) return this.element;
        this.element = document.createElement('div');
        this.element.className = 'os-window';
        this.element.id = `window-${this.id}`;
        this.element.dataset.appId = this.id;
        const template = TemplateLoader.getSync(BASE_APP_TEMPLATE_PATH);
        this.element.innerHTML = template.replaceAll('{{title}}', this.title);
        this.element.setAttribute('tabindex', '-1');
        this._bindEvents();
        return this.element;
    }

    _bindEvents() {
        const dockBtn = this.element.querySelector('.win-btn.dock');
        if (dockBtn) {
            dockBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                this.toggleDock();
            });
        }
        this.element.addEventListener('focusin', () => {
            if (this.windowManager) this.windowManager.bringToFront(this.id);
        });
        this.element.addEventListener('keydown', (e) => {
            if (e.key !== 'Escape') return;
            const active = document.activeElement;
            const isComposing = active && (active.tagName === 'TEXTAREA' || active.isContentEditable);
            if (isComposing) return;
            e.stopPropagation();
            this.close();
        });
    }

    _initialBounds(workspace) {
        const rect = workspace.getBoundingClientRect();
        const vw = Math.max(320, rect.width || window.innerWidth);
        const vh = Math.max(240, rect.height || window.innerHeight);
        const saved = this.windowManager?.geometry?.get(this.id);
        let width, height, x, y;

        if (saved && [saved.x, saved.y, saved.width, saved.height].every(Number.isFinite)) {
            width = Math.min(saved.width, vw);
            height = Math.min(saved.height, vh);
            x = saved.x;
            y = saved.y;
        } else {
            width = Math.min(this.width, Math.max(this.minWidth, vw - 16));
            height = Math.min(this.height, Math.max(this.minHeight, vh - 16));
            const count = this.windowManager?.activeApps?.size || 0;
            const offset = (count % 6) * 28;
            x = Math.round((vw - width) / 2) + offset - 60;
            y = Math.round((vh - height) / 2) + offset - 60;
        }

        x = Math.max(0, Math.min(x, Math.max(0, vw - width)));
        y = Math.max(0, Math.min(y, Math.max(0, vh - height)));
        return { x, y, width, height };
    }

    _syncFromWmWindow(win) {
        if (!win) return;
        this.isMinimized = win.stage === 'minimized';
        this.isMaximized = win.stage === 'maximized';
        if (!this.element) return;
        this.element.classList.toggle('is-minimized', this.isMinimized);
        this.element.classList.toggle('is-maximized', this.isMaximized);
        this.element.classList.toggle('is-docked', this.element.hasAttribute('data-wm-docked'));
    }

    _syncWmWindow(win) {
        if (!win || win.id !== this.id) return;
        this._syncFromWmWindow(win);
        eventBus.emit('APP_STATE_CHANGED', {
            appId: this.id,
            isOpen: this.isOpen,
            isMinimized: this.isMinimized,
        });
    }

    _onWmClosed() {
        if (!this.isOpen && !this.element) return;
        this._isClosing = true;
        try {
            this._onClose();
        } catch (err) {
            console.error(err);
        }
        if (this.element) {
            this.element.remove();
            this.element = null;
        }
        this.isOpen = false;
        this.isMinimized = false;
        this.isMaximized = false;
        this.windowManager?.unregisterApp(this.id);
        AudioController.windowClose ? AudioController.windowClose() : AudioController.click();
        eventBus.emit('APP_STATE_CHANGED', { appId: this.id, isOpen: false, isMinimized: false });
        this._isClosing = false;
    }

    _onOpen() {}
    _onClose() {}
    _onResize() {}

    _focusOnOpen() {
        requestAnimationFrame(() => {
            if (!this.element || !this.isOpen || this.isMinimized) return;
            const focusable = this.element.querySelector(
                '.window-content [tabindex]:not([tabindex="-1"]), .window-content button, .window-content input, .window-content textarea, .window-content select, .window-content a[href]'
            );
            (focusable || this.element).focus({ preventScroll: true });
        });
    }

    open() {
        const wm = this.windowManager?.ensureWorkspace(this._workspace());
        if (!wm) return;

        if (this.isOpen) {
            const existing = wm.get(this.id);
            if (existing) {
                if (existing.stage === 'minimized') wm.restore(this.id);
                wm.focus(this.id);
                this._syncFromWmWindow(wm.get(this.id));
                eventBus.emit('APP_STATE_CHANGED', { appId: this.id, isOpen: true, isMinimized: this.isMinimized });
                this._onOpen();
                this._focusOnOpen();
                return;
            }
            this.isOpen = false;
        }

        const workspace = this._workspace();
        const bounds = this._initialBounds(workspace);
        try {
            wm.open({
                id: this.id,
                title: this.title,
                x: bounds.x,
                y: bounds.y,
                width: bounds.width,
                height: bounds.height,
                minWidth: this.minWidth,
                minHeight: this.minHeight,
                meta: { appId: this.id },
            });
        } catch (err) {
            console.error(`[HER STORY] Failed to open window "${this.id}":`, err);
            return;
        }

        const el = this.render();
        workspace.appendChild(el);
        this.windowManager.desktop.attachWindow(this.id, el, { removeOnClose: false });

        this.isOpen = true;
        this.isMinimized = false;
        this.isMaximized = false;
        this.element.classList.add('is-open');
        void this.element.offsetWidth;
        AudioController.windowOpen ? AudioController.windowOpen() : AudioController.click();
        this._syncFromWmWindow(wm.get(this.id));
        eventBus.emit('APP_STATE_CHANGED', { appId: this.id, isOpen: true, isMinimized: false });
        this.windowManager.refreshChrome?.();
        this._onOpen();
        this._focusOnOpen();
        requestAnimationFrame(() => this._onResize());
    }

    minimize() {
        if (!this.isOpen || this.isMinimized) return;
        AudioController.click();
        const wm = this._wm();
        if (wm && wm.get(this.id)) {
            wm.minimize(this.id);
            return;
        }
        this.element?.classList.add('is-minimized');
        this.isMinimized = true;
        eventBus.emit('APP_STATE_CHANGED', { appId: this.id, isOpen: true, isMinimized: true });
    }

    toggleMaximize() {
        const wm = this._wm();
        if (wm && wm.get(this.id)) {
            wm.toggleMaximize(this.id);
            if (typeof AudioController !== 'undefined' && AudioController.click) AudioController.click();
            return;
        }
        this.isMaximized = !this.isMaximized;
        this.element?.classList.toggle('is-maximized', this.isMaximized);
    }

    toggleDock() {
        const wm = this._wm();
        const dock = this.windowManager?.dock;
        if (!wm || !dock || !wm.get(this.id)) return;
        if (typeof AudioController !== 'undefined' && AudioController.click) AudioController.click();
        if (this.element?.hasAttribute('data-wm-docked')) {
            dock.undock(this.id);
        } else {
            dock.dock(this.id, { side: 'right' });
        }
    }

    close() {
        if (!this.isOpen || this._isClosing) return;
        const wm = this._wm();
        if (wm && wm.get(this.id)) {
            wm.close(this.id);
            return;
        }
        this._onWmClosed();
    }

    _renderListItem({ active, locked = false, borderColor = 'var(--accent-blue)', innerHtml, onClick }) {
        const item = document.createElement('div');
        item.style.cssText = `padding: 12px; margin-bottom: 5px; border-left: 3px solid ${active ? borderColor : 'transparent'}; cursor: ${locked ? 'not-allowed' : 'pointer'}; background: ${active ? 'rgba(0,0,0,0.4)' : 'rgba(0,0,0,0.2)'}; opacity: ${locked ? '0.5' : '1'}; transition: all 0.2s;`;
        item.innerHTML = innerHtml;
        if (!locked) {
            item.addEventListener('mouseenter', () => { if (!active) item.style.borderLeft = '3px solid var(--border-subtle)'; });
            item.addEventListener('mouseleave', () => { if (!active) item.style.borderLeft = '3px solid transparent'; });
            if (onClick) {
                item.addEventListener('click', () => {
                    if (typeof AudioController !== 'undefined' && AudioController.click) AudioController.click();
                    onClick();
                });
            }
        }
        return item;
    }

    _createSidebarBtn(cssClass, dataAttr, dataValue, label, padding = '12px 15px') {
        return `<div class="${cssClass}" data-${dataAttr}="${dataValue}" style="padding: ${padding}; cursor: pointer; border-left: 3px solid transparent; color: var(--text-primary); font-size: 12px; transition: all 0.2s;">${label}</div>`;
    }
}
