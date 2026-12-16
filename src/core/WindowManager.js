import { createWindowManager, attachDesktop } from '@surdeddd/wmkit';
import { createDock } from '@surdeddd/wmkit/dock';

export class WindowManager {
    constructor() {
        this.activeApps = new Map();
        this.geometry = new Map();
        this.wm = null;
        this.desktop = null;
        this.dock = null;
        this._workspaceEl = null;
        this._tabsSignature = '';
        this._resizeRaf = new Map();
    }

    ensureWorkspace(element) {
        if (this.wm) return this.wm;
        const workspace = element || document.getElementById('workspace');
        if (!workspace) return null;
        this._workspaceEl = workspace;

        const rect = workspace.getBoundingClientRect();
        this.wm = createWindowManager({
            viewport: {
                width: Math.max(1, rect.width || window.innerWidth),
                height: Math.max(1, rect.height || window.innerHeight),
            },
            keepInViewport: true,
            minVisible: 48,
            cascadeOffset: 26,
            cascadeOrigin: { x: 32, y: 28 },
            historyLimit: 50,
        });

        this.desktop = attachDesktop(this.wm, workspace, {
            snap: { threshold: 12, cornerSize: 64, preview: true, topEdge: 'maximize' },
            keyboard: { moveStep: 16, cycle: false, snapShortcuts: true, historyShortcuts: true, tabShortcuts: true },
            magnetism: { threshold: 8 },
            animation: { duration: 160 },
            stacking: { base: 100, gap: 16, isolate: false, deep: false },
            autoViewport: true,
        });

        this.dock = createDock(this.desktop, {
            minSize: { width: 260, height: 200 },
        });

        this.wm.subscribe(() => this._onStateChange());
        this.wm.on('close', ({ window: win }) => this._onWindowClosed(win));
        this.wm.on('move', ({ window: win }) => this._rememberBounds(win));
        this.wm.on('resize', ({ window: win }) => {
            this._rememberBounds(win);
            this._notifyResize(win);
        });
        this.wm.on('stage', ({ window: win }) => {
            this._rememberBounds(win);
            this._syncWindowState(win);
            this._notifyResize(win);
        });
        return this.wm;
    }

    _rememberBounds(win) {
        if (!win || win.stage !== 'normal') return;
        const b = win.bounds;
        if (![b.x, b.y, b.width, b.height].every(Number.isFinite)) return;
        this.geometry.set(win.id, { x: b.x, y: b.y, width: b.width, height: b.height });
    }

    _notifyResize(win) {
        const app = this.activeApps.get(win.id);
        if (!app || typeof app._onResize !== 'function') return;
        if (this._resizeRaf.has(win.id)) return;
        const raf = requestAnimationFrame(() => {
            this._resizeRaf.delete(win.id);
            if (this.activeApps.get(win.id) === app && app.isOpen) {
                try { app._onResize(); } catch (err) { console.error(err); }
            }
        });
        this._resizeRaf.set(win.id, raf);
    }

    _syncWindowState(win) {
        const app = this.activeApps.get(win.id);
        if (app && typeof app._syncWmWindow === 'function') app._syncWmWindow(win);
    }

    _onWindowClosed(win) {
        const app = this.activeApps.get(win.id);
        if (app && typeof app._onWmClosed === 'function') {
            app._onWmClosed();
        } else if (app) {
            this.unregisterApp(win.id);
        }
    }

    _onStateChange() {
        this._syncDockedState();
        this.refreshChrome();
    }

    _syncDockedState() {
        this.activeApps.forEach((app) => {
            if (!app.element) return;
            app.element.classList.toggle('is-docked', app.element.hasAttribute('data-wm-docked'));
        });
    }

    refreshChrome() {
        this._syncDockedState();
        this._renderTabs();
        this._updateDockButtons();
    }

    _renderTabs() {
        if (!this.wm) return;
        const state = this.wm.getState();
        const groups = Object.values(state.groups).filter((g) => g.members.length > 1);
        const attachedKey = Array.from(this.activeApps.entries())
            .filter(([, app]) => !!app.element)
            .map(([id]) => id)
            .join(',');
        const signature = groups
            .map((g) => `${g.id}:${g.activeId}:${g.members.join('.')}`)
            .join('|') + '#' + attachedKey;
        if (signature === this._tabsSignature) return;
        this._tabsSignature = signature;

        this.activeApps.forEach((app) => {
            if (!app.element) return;
            app.element.querySelector('.window-tabs')?.remove();
            app.element.classList.remove('has-tabs');
        });

        groups.forEach((group) => {
            const activeApp = this.activeApps.get(group.activeId);
            if (!activeApp || !activeApp.element) return;
            const header = activeApp.element.querySelector('.window-header');
            if (!header) return;
            const strip = document.createElement('div');
            strip.className = 'window-tabs';
            strip.setAttribute('role', 'tablist');
            strip.setAttribute('aria-label', 'Window tabs');
            group.members.forEach((memberId) => {
                const memberApp = this.activeApps.get(memberId);
                const memberWin = state.windows[memberId];
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'window-tab' + (memberId === group.activeId ? ' is-active' : '');
                btn.setAttribute('role', 'tab');
                btn.setAttribute('aria-selected', memberId === group.activeId ? 'true' : 'false');
                btn.textContent = memberWin?.title || memberApp?.title || memberId;
                btn.title = memberWin?.title || memberApp?.title || memberId;
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.wm?.activateTab(memberId);
                });
                strip.appendChild(btn);
            });
            header.insertBefore(strip, header.firstChild);
            activeApp.element.classList.add('has-tabs');
        });
    }

    _updateDockButtons() {
        this.activeApps.forEach((app) => {
            if (!app.element) return;
            const docked = app.element.hasAttribute('data-wm-docked');
            const btn = app.element.querySelector('.win-btn.dock');
            if (!btn) return;
            btn.classList.toggle('is-active', docked);
            btn.setAttribute('aria-label', docked ? 'Undock window' : 'Dock window');
            btn.setAttribute('aria-pressed', docked ? 'true' : 'false');
            btn.title = docked ? 'Undock' : 'Dock';
        });
    }

    bringToFront(appId) {
        if (this.wm && this.wm.get(appId)) {
            this.wm.focus(appId);
            return;
        }
        const app = this.activeApps.get(appId);
        if (app && app.element) app.element.style.zIndex = '100';
    }

    unregisterApp(appId) {
        this.activeApps.delete(appId);
    }
}
