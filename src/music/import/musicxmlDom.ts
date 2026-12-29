/** Anything with DOMParser's parseFromString shape (browser DOMParser or test shim). */
export interface XmlParser {
  parseFromString(source: string, mimeType: string): Document;
}

export function localName(node: Node): string {
  const element = node as Element;
  const raw = element.localName || element.nodeName || '';
  const colon = raw.indexOf(':');
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

export function elementChildren(node: Node): Element[] {
  const result: Element[] = [];
  const list = node.childNodes;
  for (let i = 0; i < list.length; i += 1) {
    const child = list.item(i);
    if (child && child.nodeType === 1) result.push(child as Element);
  }
  return result;
}

export function childrenNamed(node: Node, name: string): Element[] {
  return elementChildren(node).filter((child) => localName(child) === name);
}

export function firstChildNamed(node: Node, name: string): Element | undefined {
  return elementChildren(node).find((child) => localName(child) === name);
}

export function textOf(node: Node | undefined | null): string {
  return (node?.textContent ?? '').trim();
}

export function attr(element: Element | undefined | null, name: string): string {
  const value = element?.getAttribute(name);
  return value == null ? '' : value.trim();
}

export function firstDescendant(node: Node, name: string): Element | undefined {
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const current = stack.pop() as Node;
    for (const child of elementChildren(current)) {
      if (localName(child) === name) return child;
    }
    const children = elementChildren(current);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
  }
  return undefined;
}

export function allDescendants(node: Node, name: string): Element[] {
  const result: Element[] = [];
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const current = stack.pop() as Node;
    const children = elementChildren(current);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
    for (const child of children) {
      if (localName(child) === name) result.push(child);
    }
  }
  return result;
}

export function baseName(fileName: string): string {
  const file = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
  return file || 'Imported score';
}
