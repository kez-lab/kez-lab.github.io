/**
 * Theme management class
 *
 * Persists explicit user theme override in localStorage while respecting
 * OS color-scheme changes when returning to the system preference.
 */
class Theme {
  static #modeKey = 'kez-theme-mode';
  static #legacyKey = 'mode';
  static #modeAttr = 'data-mode';
  static #darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
  static switchable = !document.documentElement.hasAttribute(this.#modeAttr);

  static get DARK() {
    return 'dark';
  }

  static get LIGHT() {
    return 'light';
  }

  static get ID() {
    return 'theme-mode';
  }

  static get visualState() {
    if (this.#hasMode) {
      return this.#mode;
    }
    return this.#sysDark ? this.DARK : this.LIGHT;
  }

  static #readStorage() {
    try {
      return (
        localStorage.getItem(this.#modeKey) ||
        sessionStorage.getItem(this.#legacyKey)
      );
    } catch {
      return null;
    }
  }

  static #writeStorage(val) {
    try {
      if (val === null) {
        localStorage.removeItem(this.#modeKey);
        sessionStorage.removeItem(this.#legacyKey);
      } else {
        localStorage.setItem(this.#modeKey, val);
        sessionStorage.removeItem(this.#legacyKey);
      }
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
  }

  static #syncMeta(scheme) {
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', scheme || 'light dark');
    }
  }

  static get #mode() {
    return (
      this.#readStorage() ||
      document.documentElement.getAttribute(this.#modeAttr)
    );
  }

  static get #isDarkMode() {
    return this.#mode === this.DARK;
  }

  static get #hasMode() {
    const m = this.#mode;
    return m === this.DARK || m === this.LIGHT;
  }

  static get #sysDark() {
    return this.#darkMedia.matches;
  }

  static getThemeMapper(light, dark) {
    return {
      [this.LIGHT]: light,
      [this.DARK]: dark
    };
  }

  static init() {
    if (!this.switchable) {
      return;
    }

    this.#darkMedia.addEventListener('change', () => {
      if (!this.#readStorage()) {
        this.#notify();
      }
    });

    window.addEventListener('storage', (event) => {
      if (event.key === this.#modeKey) {
        const next = event.newValue;
        if (next === this.DARK) {
          document.documentElement.setAttribute(this.#modeAttr, this.DARK);
          this.#syncMeta(this.DARK);
        } else if (next === this.LIGHT) {
          document.documentElement.setAttribute(this.#modeAttr, this.LIGHT);
          this.#syncMeta(this.LIGHT);
        } else {
          document.documentElement.removeAttribute(this.#modeAttr);
          this.#syncMeta('light dark');
        }
        this.#notify();
      }
    });

    if (!this.#hasMode) {
      this.#syncMeta('light dark');
      return;
    }

    if (this.#isDarkMode) {
      this.#applyMode(this.DARK, false);
    } else {
      this.#applyMode(this.LIGHT, false);
    }
  }

  static flip() {
    const target = this.visualState === this.DARK ? this.LIGHT : this.DARK;
    const sysMode = this.#sysDark ? this.DARK : this.LIGHT;

    if (target === sysMode) {
      this.#clearMode();
    } else {
      this.#applyMode(target, true);
    }
    this.#notify();
  }

  static #applyMode(mode, persist) {
    document.documentElement.setAttribute(this.#modeAttr, mode);
    this.#syncMeta(mode);
    if (persist) {
      this.#writeStorage(mode);
    }
  }

  static #clearMode() {
    document.documentElement.removeAttribute(this.#modeAttr);
    this.#syncMeta('light dark');
    this.#writeStorage(null);
  }

  static #notify() {
    window.postMessage({ id: this.ID }, '*');
  }
}

Theme.init();

export default Theme;
