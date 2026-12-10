/**
 * Protección contra «insertBefore/removeChild: el nodo no es hijo de este nodo».
 *
 * La traducción automática del navegador (Google Translate, Edge) y algunas extensiones
 * (correctores, traductores) reemplazan los nodos de texto que React controla. Cuando React
 * intenta después mover o quitar esos nodos, el navegador lanza una excepción y la página
 * entera cae en «Algo salió mal». Es un problema conocido de React (facebook/react#11538).
 *
 * Primero se pide al navegador no traducir (index.html: translate="no" y meta notranslate).
 * Si aun así otro programa altera la página, estas dos operaciones se vuelven tolerantes:
 * en vez de romper la aplicación, se ignora la operación sobre un nodo que ya no está ahí.
 */
export function installDomGuard() {
  if (typeof Node !== "function" || !Node.prototype) return;
  const proto = Node.prototype as Node & { __comickluGuard?: boolean };
  if (proto.__comickluGuard) return;
  proto.__comickluGuard = true;

  const removeChild = proto.removeChild;
  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) {
      console.warn("[dom] removeChild ignorado: el nodo fue modificado por otro programa (¿traductor o extensión?)");
      return child;
    }
    return removeChild.call(this, child) as T;
  };

  const insertBefore = proto.insertBefore;
  proto.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    if (ref && ref.parentNode !== this) {
      console.warn("[dom] insertBefore sin referencia válida: se agrega al final (¿traductor o extensión?)");
      return insertBefore.call(this, node, null) as T;
    }
    return insertBefore.call(this, node, ref) as T;
  };
}
