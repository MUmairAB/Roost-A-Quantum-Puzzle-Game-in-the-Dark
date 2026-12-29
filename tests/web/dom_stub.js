// Minimal DOM/event stub for wiring checks. This is not a browser or layout test.
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../../app/index.html', import.meta.url), 'utf8');
const VOID_TAGS = new Set(['input', 'br', 'hr', 'img', 'meta', 'link', 'source']);

class StubElement {
  constructor(doc, tagName) {
    this.ownerDocument = doc;
    this.tagName = tagName.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.dataset = {};
    this.attributes = new Map();
    this.listeners = new Map();
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.className = '';
    this.ownText = '';
    this.markup = '';
    this.hidden = false;
    this.disabled = false;
    this.tabIndex = -1;
    this.value = '';
  }
  get classList() {
    return {
      contains: value => this.className.split(/\s+/).includes(value),
      add: value => { this.className = [...new Set([...this.className.split(/\s+/).filter(Boolean), value])].join(' '); },
      remove: value => { this.className = this.className.split(/\s+/).filter(name => name !== value).join(' '); },
    };
  }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.ownText = String(value); this.markup = ''; }
  set innerHTML(value) { this.replaceChildren(); this.markup = value; }
  get innerHTML() { return this.markup; }
  append(...children) { for (const child of children) { child.parentElement = this; this.children.push(child); } }
  replaceChildren(...children) { for (const child of this.children) child.parentElement = null; this.children = []; this.ownText = ''; this.markup = ''; this.append(...children); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(child => child !== this); this.parentElement = null; }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'class') this.className = value;
    if (name === 'id') { this.id = value; this.ownerDocument.ids.set(value, this); }
    if (name === 'value') this.value = value;
    if (name.startsWith('data-')) this.dataset[name.slice(5).replace(/-([a-z])/g, (_, char) => char.toUpperCase())] = String(value);
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  focus() { if (!this.disabled) this.ownerDocument.activeElement = this; }
  addEventListener(name, callback) { const list = this.listeners.get(name) ?? []; list.push(callback); this.listeners.set(name, list); }
  removeEventListener(name, callback) { this.listeners.set(name, (this.listeners.get(name) ?? []).filter(listener => listener !== callback)); }
  contains(element) { for (let item = element; item; item = item.parentElement) if (item === this) return true; return false; }
  matches(selector) {
    if (selector.includes(',')) return selector.split(',').some(part => this.matches(part.trim()));
    if (selector.startsWith('.')) return this.classList.contains(selector.slice(1));
    const attribute = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(selector);
    if (attribute) return attribute[2] === undefined ? this.attributes.has(attribute[1]) : this.getAttribute(attribute[1]) === attribute[2];
    return this.tagName.toLowerCase() === selector;
  }
  closest(selector) { for (let item = this; item; item = item.parentElement) if (item.matches(selector)) return item; return null; }
  querySelectorAll(selector) {
    const matched = [];
    const visit = node => { for (const child of node.children) { if (child.matches(selector)) matched.push(child); visit(child); } };
    visit(this);
    return matched;
  }
  click() { if (!this.disabled) this.ownerDocument.dispatch('click', this); }
}

export function createPage({ reduced = false, blockedHistory = false } = {}) {
  const doc = {
    ids: new Map(), listeners: new Map(), hidden: false,
    createElement(tag) { return new StubElement(this, tag); },
    getElementById(id) { return this.ids.get(id) ?? null; },
    addEventListener: StubElement.prototype.addEventListener,
    removeEventListener: StubElement.prototype.removeEventListener,
    dispatch(type, target, options = {}) {
      const event = { type, target, key: '', repeat: false, ctrlKey: false, metaKey: false, altKey: false, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...options };
      for (let node = target; node; node = node.parentElement) for (const listener of node.listeners.get(type) ?? []) listener(event);
      for (const listener of this.listeners.get(type) ?? []) listener(event);
      return event;
    },
  };
  doc.body = doc.createElement('body');
  doc.activeElement = doc.body;
  const stack = [doc.body];
  for (const match of html.matchAll(/<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>|[^<]+/g)) {
    const token = match[0];
    if (token.startsWith('<!--')) continue;
    if (token.startsWith('</')) { stack.pop(); continue; }
    if (token.startsWith('<')) {
      const tag = /^<([a-zA-Z0-9]+)/.exec(token)[1];
      const element = doc.createElement(tag);
      for (const [, name, quoted, single] of token.slice(tag.length + 1, -1).matchAll(/([\w:-]+)(?:="([^"]*)"|='([^']*)')?/g)) {
        element.setAttribute(name, quoted ?? single ?? '');
        if (name === 'hidden') element.hidden = true;
        if (name === 'disabled') element.disabled = true;
      }
      stack.at(-1).append(element);
      if (!VOID_TAGS.has(tag) && !token.endsWith('/>')) stack.push(element);
    } else stack.at(-1).ownText += token;
  }
  let time = 0;
  let sequence = 0;
  const timers = new Map();
  const media = { matches: reduced, listeners: new Map(), addEventListener: StubElement.prototype.addEventListener, removeEventListener: StubElement.prototype.removeEventListener };
  const downloads = [];
  const win = {
    listeners: new Map(),
    addEventListener: StubElement.prototype.addEventListener,
    removeEventListener: StubElement.prototype.removeEventListener,
    matchMedia: () => media,
    location: { hash: '' },
    history: { replaceState(_state, _title, hash) { if (blockedHistory) throw new Error('SecurityError'); win.location.hash = hash; } },
    setTimeout(callback, delay) { const id = ++sequence; timers.set(id, { callback, time: time + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
    Blob: class { constructor(parts, options) { this.content = parts.join(''); this.type = options.type; } },
    URL: { createObjectURL(blob) { downloads.push(blob); return 'blob:stub'; }, revokeObjectURL() {} },
    emit(type) { for (const listener of this.listeners.get(type) ?? []) listener({ type }); },
  };
  return {
    doc, win, downloads, media,
    byId: id => doc.getElementById(id),
    cells: () => doc.getElementById('grid').children.filter(child => child.classList.contains('cell')),
    click(id) { const element = typeof id === 'string' ? doc.getElementById(id) : id; element.focus(); element.click(); },
    key(key, target = doc.activeElement, options = {}) { return doc.dispatch('keydown', target, { key, ...options }); },
    flush() {
      let callbacks = 0;
      while (timers.size) {
        if (++callbacks > 1000) throw new Error('Runaway timers');
        const [id, timer] = [...timers.entries()].sort((a, b) => a[1].time - b[1].time)[0];
        timers.delete(id); time = timer.time; timer.callback();
      }
      return time;
    },
    reduceMotion(value) { media.matches = value; for (const listener of media.listeners.get('change') ?? []) listener({ matches: value }); },
  };
}
