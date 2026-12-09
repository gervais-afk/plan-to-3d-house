/**
 * RENDU MARKDOWN SÛR DE L'ASSISTANT — affiche le texte du modèle (js/aiAssistant.js).
 *
 * Le texte vient d'un modèle de langage : il peut contenir des balises, des liens « javascript: » ou des attributs
 * d'événement. Le rendu ne passe donc jamais par innerHTML : il construit le DOM nœud par nœud et n'écrit le texte
 * que par createTextNode / textContent. Rien n'est interprété comme HTML, aucun lien n'est créé.
 *
 * Markdown reconnu (volontairement réduit) :
 *   - paragraphes, une ligne vide coupe une liste ;
 *   - puces « - », « * », « • » et listes numérotées « 1. » (rendues en <ul>) ;
 *   - titres « # » à « #### » (rendus en paragraphe gras, sans les ** que le modèle y ajoute souvent) ;
 *   - **gras** et `code` en ligne (le code est affiché tel quel, sans interpréter son contenu).
 * toPlainText donne le même texte sans aucune marque, pour la lecture à voix haute.
 * Les balises d'action [[ACTION:…]] sont retirées en amont (AssistantActions.parseActionTags).
 */
const AssistantMarkdown = (() => {
  const BULLET = /^(?:[-•*]|\d+\.)\s+(.*)$/;
  const HEADING = /^#{1,4}\s+/;
  // `code` d'abord : ce qu'il contient n'est jamais relu comme du gras.
  const INLINE = /`([^`\n]+)`|\*\*([^*]+)\*\*/g;

  /** Découpe une ligne en morceaux { text, bold } ; le code en ligne porte en plus code: true. */
  function inline(text) {
    const parts = [];
    let last = 0, m;
    INLINE.lastIndex = 0;
    while ((m = INLINE.exec(text)) !== null) {
      if (m.index > last) parts.push({ text: text.slice(last, m.index), bold: false });
      parts.push(m[1] !== undefined ? { text: m[1], bold: false, code: true } : { text: m[2], bold: true });
      last = INLINE.lastIndex;
    }
    if (last < text.length) parts.push({ text: text.slice(last), bold: false });
    return parts;
  }

  /**
   * Structure du texte, sans DOM : [{ type: 'list', items: [parts…] } | { type: 'heading', text } | { type: 'paragraph', parts }].
   */
  function parse(text) {
    const blocks = [];
    let list = null;
    for (const raw of String(text ?? '').replace(/\r\n/g, '\n').split('\n')) {
      const line = raw.trim();
      if (!line) { list = null; continue; }
      const bullet = BULLET.exec(line);
      if (bullet) {
        if (!list) { list = { type: 'list', items: [] }; blocks.push(list); }
        list.items.push(inline(bullet[1]));
        continue;
      }
      list = null;
      const heading = line.replace(HEADING, '');
      blocks.push(heading !== line ? { type: 'heading', text: plain(inline(heading)) } : { type: 'paragraph', parts: inline(line) });
    }
    return blocks;
  }

  const plain = parts => parts.map(part => part.text).join('');

  /** Texte sans marques Markdown, une ligne par bloc ou par élément de liste (lecture à voix haute). */
  function toPlainText(text) {
    return parse(text)
      .flatMap(block => block.type === 'list' ? block.items.map(plain) : [block.type === 'heading' ? block.text : plain(block.parts)])
      .join('\n');
  }

  function appendParts(doc, parent, parts) {
    for (const part of parts) {
      if (!part.bold && !part.code) { parent.append(doc.createTextNode(part.text)); continue; }
      const el = doc.createElement(part.code ? 'code' : 'strong');
      el.textContent = part.text;
      parent.append(el);
    }
  }

  /**
   * Remplace le contenu de container par le rendu de text. Avec streaming, ajoute le curseur clignotant
   * à la fin du dernier bloc.
   */
  function render(container, text, { streaming = false, doc = typeof document !== 'undefined' ? document : null } = {}) {
    container.replaceChildren();
    for (const block of parse(text)) {
      if (block.type === 'list') {
        const ul = doc.createElement('ul');
        for (const parts of block.items) {
          const li = doc.createElement('li');
          appendParts(doc, li, parts);
          ul.append(li);
        }
        container.append(ul);
      } else {
        const p = doc.createElement('p');
        if (block.type === 'heading') {
          const strong = doc.createElement('strong');
          strong.textContent = block.text;
          p.append(strong);
        } else appendParts(doc, p, block.parts);
        container.append(p);
      }
    }
    if (streaming) {
      const cursor = doc.createElement('span');
      cursor.className = 'ai-chat-cursor';
      cursor.setAttribute('aria-hidden', 'true');
      (container.lastElementChild || container).append(cursor);
    }
  }

  return { parse, render, toPlainText };
})();

if (typeof window !== 'undefined') window.AssistantMarkdown = AssistantMarkdown;
if (typeof module !== 'undefined') module.exports = AssistantMarkdown;
