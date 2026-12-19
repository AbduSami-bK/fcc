'use strict';
/*
 * A small stand-in for what plugin.js needs of a browser, so that `npm test`
 * can run the panel:
 *  - document.createElement and friends: elements with children, classes,
 *    listeners, inline style and dataset; click() and dispatch() fire events;
 *  - localStorage;
 *  - a clock behind setTimeout, clearTimeout and requestAnimationFrame, so
 *    that the waits of the plugin (250 ms, 500 ms) pass at once and in order.
 * Nothing is laid out: getBoundingClientRect() answers from `rect`.
 */

class BrowserEvent {
  constructor(type, target, props) {
    this.type = type;
    this.target = target;
    this.defaultPrevented = false;
    Object.assign(this, props || {});
  }

  preventDefault() {
    this.defaultPrevented = true;
  }
}

class BrowserNode {
  constructor(doc, isText) {
    this.ownerDocument = doc;
    this.isText = isText;
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = Object.create(null);
  }

  get children() {
    return this.childNodes.filter((child) => !child.isText);
  }

  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }

  append(...nodes) {
    for (const node of nodes) {
      this.appendChild(typeof node === 'string' ? new BrowserText(this.ownerDocument, node) : node);
    }
  }

  insertBefore(node, reference) {
    const index = this.childNodes.indexOf(reference);
    if (index < 0) throw new Error('insertBefore: the reference is not a child of this node');
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.splice(index, 0, node);
    return node;
  }

  removeChild(node) {
    const index = this.childNodes.indexOf(node);
    if (index < 0) throw new Error('removeChild: not a child of this node');
    this.childNodes.splice(index, 1);
    node.parentNode = null;
    return node;
  }

  get textContent() {
    return this.isText ? this.data : this.childNodes.map((child) => child.textContent).join('');
  }

  set textContent(value) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (value !== '' && value !== null && value !== undefined) this.append(String(value));
  }

  addEventListener(type, listener) {
    (this.listeners[type] || (this.listeners[type] = [])).push(listener);
  }

  removeEventListener(type, listener) {
    this.listeners[type] = (this.listeners[type] || []).filter((other) => other !== listener);
  }

  // Calls the listeners of the event `type`; `props` are fields of the event.
  dispatch(type, props) {
    const event = new BrowserEvent(type, this, props);
    for (const listener of this.listeners[type] || []) listener(event);
    return event;
  }
}

class BrowserText extends BrowserNode {
  constructor(doc, data) {
    super(doc, true);
    this.data = data;
  }
}

class BrowserElement extends BrowserNode {
  constructor(doc, tagName) {
    super(doc, false);
    this.tagName = tagName.toUpperCase();
    this.classes = new Set();
    this.style = {};
    this.dataset = {};
    this.rect = { left: 0, right: 1400, top: 0, bottom: 800 };
    this.scrolled = 0; // how often scrollIntoView() was asked for
  }

  get className() {
    return [...this.classes].join(' ');
  }

  set className(value) {
    this.classes = new Set(String(value).split(/\s+/).filter(Boolean));
  }

  get classList() {
    const classes = this.classes;
    const toggle = (name, force) => {
      const on = force === undefined ? !classes.has(name) : Boolean(force);
      if (on) classes.add(name);
      else classes.delete(name);
      return on;
    };
    return {
      add: (...names) => names.forEach((name) => classes.add(name)),
      remove: (...names) => names.forEach((name) => classes.delete(name)),
      contains: (name) => classes.has(name),
      toggle
    };
  }

  // A tag, an id, classes, or `*`: ".name", "tag", "tag.name", "#id".
  matches(selector) {
    if (selector === '*') return true;
    const match = /^(?:([a-z]+)|#([\w-]+))?((?:\.[\w-]+)*)$/i.exec(selector);
    if (!match) throw new Error('this stand-in does not know the selector ' + selector);
    if (match[1] && match[1].toUpperCase() !== this.tagName) return false;
    if (match[2] && this.id !== match[2]) return false;
    return match[3].split('.').filter(Boolean).every((name) => this.classes.has(name));
  }

  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (child.matches(selector)) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }

  click() {
    return this.dispatch('click');
  }

  getBoundingClientRect() {
    return { left: this.rect.left, right: this.rect.right, top: this.rect.top, bottom: this.rect.bottom,
      width: this.rect.right - this.rect.left };
  }

  scrollIntoView(options) {
    this.scrolled++;
    this.lastScrollOptions = options;
  }
}

class BrowserDocument extends BrowserElement {
  constructor() {
    super(null, 'html');
    this.ownerDocument = this;
    this.head = this.appendChild(new BrowserElement(this, 'head'));
    this.body = this.appendChild(new BrowserElement(this, 'body'));
  }

  createElement(tagName) {
    return new BrowserElement(this, tagName);
  }

  createTextNode(data) {
    return new BrowserText(this, data);
  }

  getElementById(id) {
    return this.querySelector('#' + id);
  }
}

// localStorage over a Map; dump() is for a test to look at.
function storage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
    dump: (key) => JSON.parse(map.get(key) || '{}')
  };
}

function clock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    setTimeout(fn, ms) {
      const id = next++;
      timers.set(id, { fn, at: now + (ms || 0) });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    requestAnimationFrame(fn) {
      fn();
      return 0;
    },
    // Moves the time forward by `ms`, running the timers in the order they fall due.
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    get pending() {
      return timers.size;
    }
  };
}

module.exports = { BrowserDocument, clock, storage };
