// @ts-check

/**
 * Crea un elemento. Los hijos de tipo string se insertan SIEMPRE como texto (nunca como HTML),
 * y no hay forma de pasar HTML: así el contenido de usuario no puede inyectar elementos (XSS).
 * @param {string} tag
 * @param {Record<string, any> | null} [props] atributos; `onXxx` registra un listener
 * @param {...(Node | string | null | undefined | false)} children
 * @returns {HTMLElement}
 */
export function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'className') {
      el.className = String(value);
    } else if (value === true) {
      el.setAttribute(key, '');
    } else {
      el.setAttribute(key, String(value));
    }
  }
  for (const child of children) {
    if (child === undefined || child === null || child === false) continue;
    el.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}
