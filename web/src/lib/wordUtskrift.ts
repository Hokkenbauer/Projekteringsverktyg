import { hamtaBinar } from "./api";

/**
 * Skriver ut (eller sparar som PDF) en Word-fil från servern så att den ser ut som i Word: sidstorlek, marginaler,
 * spalter, tabeller och sidfot hämtas ur Word-filen. Används för driftkort och funktionstexter, som annars bara finns
 * som Word. Word-filen ritas upp med docx-preview i ett nytt fönster, en sektion per sida (driftkortens sidbrytningar).
 */
export async function skrivUtWord(sokvagar: string | string[], titel: string): Promise<void> {
  const lista = Array.isArray(sokvagar) ? sokvagar : [sokvagar];
  const f = window.open("", "_blank");
  if (!f) {
    alert("Webbläsaren stoppade utskriftsfönstret. Tillåt popup-fönster för sidan och försök igen.");
    return;
  }
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  f.document.write(`<!doctype html><html lang="sv"><head><meta charset="utf-8"><title>${esc(titel)}</title>
<style>
  body { font-family: Arial, sans-serif; margin: 0; background: #fff; }
  .vanta { padding: 24px; font-size: 14px; color: #444; }
  @media screen { .docx-wrapper { background: #888 !important; padding: 16px !important; } .docx-wrapper > section.docx { margin: 0 auto 16px !important; } }
</style></head><body><div class="vanta">Förbereder utskrift…</div><div id="dok"></div></body></html>`);
  f.document.close();
  try {
    const docx = await import("docx-preview");
    const dok = f.document.getElementById("dok")!;
    const vanta = f.document.querySelector(".vanta");
    // Varje Word-fil för sig (egen sidfot med sitt nummer och sin rubrik), i ordning.
    for (const [i, sokvag] of lista.entries()) {
      if (vanta && lista.length > 1) vanta.textContent = `Förbereder utskrift… ${i + 1} av ${lista.length}`;
      const ruta = f.document.createElement("div");
      dok.appendChild(ruta);
      await docx.renderAsync(await hamtaBinar(sokvag), ruta, f.document.head, {
        inWrapper: true, breakPages: true, renderHeaders: true, renderFooters: true,
        ignoreLastRenderedPageBreak: true, useBase64URL: true, experimental: true,
      });
    }
    // Styckets storlek = textens storlek (docx-preview lämnar styckena på 12 pt, vilket ger för stora radavstånd
    // och tomma rader). Ett tomt stycke får föregående stycketexts storlek.
    let senaste = "";
    for (const p of dok.querySelectorAll<HTMLElement>("section.docx p")) {
      const span = p.querySelector<HTMLElement>("span[style*='font-size']");
      const storlek = span?.style.fontSize || senaste;
      if (storlek) { p.style.fontSize = storlek; senaste = storlek; }
    }
    const stil = f.document.createElement("style");
    // Utskrift: en Word-sektion = en sida, ingen ram eller skugga. Brödtextens tomma rader och radavstånd som i Word
    // (storleken sätts ovan). Spaltavdelaren (w:sep) ritas som linje.
    const sida = dok.querySelector<HTMLElement>("section.docx");
    const liggande = sida ? sida.offsetWidth > sida.offsetHeight : false;
    stil.textContent = `
      @page { size: A4 ${liggande ? "landscape" : "portrait"}; margin: 0; }
      section.docx p { line-height: 1.15; }
      section.docx p:empty { min-height: 1.15em; }
      section.docx > article[style*="column-count"] { column-rule: 0.75pt solid #000; }
      @media print {
        .docx-wrapper { display: block !important; padding: 0 !important; background: #fff !important; }
        .docx-wrapper > section.docx { margin: 0 !important; box-shadow: none !important; break-after: page; overflow: visible !important; }
      }`;
    f.document.head.appendChild(stil);
    paginera(f.document);
    f.document.querySelector(".vanta")?.remove();
    f.document.title = titel;
    // Låt bilderna (loggor) laddas innan utskriftsdialogen öppnas.
    await Promise.all([...f.document.images].map((im) => im.complete ? null : new Promise((ok) => { im.onload = im.onerror = () => ok(null); })));
    f.focus();
    f.print();
  } catch (e) {
    const v = f.document.querySelector(".vanta");
    if (v) v.textContent = `Utskriften kunde inte skapas: ${(e as Error).message}`;
  }
}

/**
 * Word flyttar text som inte får plats till nästa sida, med samma sidfot. docx-preview gör inte det (bara vid
 * sidbrytningar i filen), så en sektion som blivit högre än sidan delas: block (stycken, tabeller – en tabell rad för
 * rad) flyttas från slutet till en ny sektion med samma sidhuvud och sidfot tills sidan räcker.
 */
function paginera(doc: Document) {
  const sektioner = [...doc.querySelectorAll<HTMLElement>("section.docx")];
  for (let i = 0; i < sektioner.length; i++) {
    const s = sektioner[i];
    const hojd = s.getBoundingClientRect().height;
    const sida = parseFloat(getComputedStyle(s).minHeight) || hojd;
    if (hojd <= sida + 0.5) continue;
    const art = s.querySelector<HTMLElement>(":scope > article");
    if (!art) continue;
    const ny = s.cloneNode(false) as HTMLElement;
    for (const barn of s.children) ny.appendChild(barn === art ? art.cloneNode(false) : barn.cloneNode(true));
    const nyArt = ny.querySelector<HTMLElement>(":scope > article")!;
    s.after(ny);
    while (s.getBoundingClientRect().height > sida + 0.5 && art.childElementCount > 0) {
      const sista = art.lastElementChild as HTMLElement;
      const rader = sista.tagName === "TABLE" ? sista.querySelectorAll<HTMLElement>(":scope > tbody > tr, :scope > tr") : null;
      if (rader && rader.length > 1) {
        // Dela tabellen: sista raden till en kopia av tabellen överst på nästa sida.
        let kopia = nyArt.firstElementChild as HTMLElement | null;
        if (!kopia || kopia.dataset.delad !== "1") {
          kopia = sista.cloneNode(false) as HTMLElement;
          kopia.dataset.delad = "1";
          const kropp = sista.querySelector(":scope > tbody");
          if (kropp) kopia.appendChild(kropp.cloneNode(false));
          nyArt.prepend(kopia);
        }
        (kopia.querySelector(":scope > tbody") ?? kopia).prepend(rader[rader.length - 1]);
      } else {
        nyArt.prepend(sista);
      }
    }
    if (nyArt.childElementCount === 0) { ny.remove(); continue; }
    sektioner.splice(i + 1, 0, ny);
  }
}
