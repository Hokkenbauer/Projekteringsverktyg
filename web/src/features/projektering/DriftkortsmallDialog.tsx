import { useEffect, useRef, useState } from "react";
import { api, skicka } from "../../lib/api";
import type { ProjektDokument } from "../../lib/typer";
import { Dialog } from "../../shell/Dialog";

/**
 * Projektets gemensamma Word-mall för driftkort. Används när en funktionstext saknar egen Word-fil, så att
 * Word-exporten ändå får driftkortets layout (liggande sida, spalter, sidfot med loggor). Mallen syns inte i
 * Projektfiler. I mallens sidfot fylls {Nummer} ("S81-8-006"), {Dokument} (textens namn, "S81-8-006 LA02") och
 * {Rubrik} (textens rubrik) i vid exporten.
 * Sparas som projektdokument av typen "driftkortsmall" (JSON med filnamn och Word-filen i base64).
 */
const TYP = "driftkortsmall";
type Mall = { namn: string; data: string };

export async function hamtaDriftkortsmall(projektId: string): Promise<{ dok: ProjektDokument | null; mall: Mall | null }> {
  const lista = await api<ProjektDokument[]>(`/api/projekt/${projektId}/dokument?typ=${TYP}`);
  const dok = lista[0] ?? null;
  let mall: Mall | null = null;
  try { if (dok?.data) mall = JSON.parse(dok.data) as Mall; } catch { /* trasig data */ }
  return { dok, mall };
}

function lasBase64(f: File): Promise<string> {
  return new Promise((ok, fel) => {
    const r = new FileReader();
    r.onerror = () => fel(new Error(`${f.name} kunde inte läsas. Är den öppen i Word?`));
    r.onload = () => { const url = String(r.result); ok(url.slice(url.indexOf(",") + 1)); };
    r.readAsDataURL(f);
  });
}

type Props = {
  projektId: string;
  oppen: boolean;
  lasläge: boolean;
  onStang: () => void;
  visaMeddelande: (t: string) => void;
};

export function DriftkortsmallDialog({ projektId, oppen, lasläge, onStang, visaMeddelande }: Props) {
  const [dok, setDok] = useState<ProjektDokument | null>(null);
  const [mall, setMall] = useState<Mall | null>(null);
  const [arbetar, setArbetar] = useState(false);
  const fil = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!oppen) return;
    void hamtaDriftkortsmall(projektId).then((r) => { setDok(r.dok); setMall(r.mall); })
      .catch((e) => visaMeddelande(`Driftkortsmallen kunde inte hämtas: ${(e as Error).message}`));
  }, [oppen, projektId]);

  const ladda = async (f: File | undefined) => {
    if (!f) return;
    if (!/\.docx$/i.test(f.name)) { visaMeddelande("Mallen ska vara en Word-fil (.docx)."); return; }
    setArbetar(true);
    try {
      const data = JSON.stringify({ namn: f.name, data: await lasBase64(f) });
      const ny = dok
        ? await api<ProjektDokument>(`/api/projekt/${projektId}/dokument/${dok.id}`, { method: "PUT", body: skicka({ data, version: dok.version }) })
        : await api<ProjektDokument>(`/api/projekt/${projektId}/dokument`, { method: "POST", body: skicka({ typ: TYP, namn: "Driftkortsmall", data }) });
      setDok(ny); setMall(JSON.parse(ny.data) as Mall);
      visaMeddelande(`Driftkortsmallen är ${f.name}.`);
    } catch (e) { visaMeddelande(`Mallen kunde inte sparas: ${(e as Error).message}`); }
    finally { setArbetar(false); }
  };

  const taBort = async () => {
    if (!dok || !window.confirm("Ta bort driftkortsmallen? Texter utan egen Word-fil skrivs då ut med verktygets enkla standardmall.")) return;
    try {
      await api(`/api/projekt/${projektId}/dokument/${dok.id}`, { method: "DELETE" });
      setDok(null); setMall(null);
      visaMeddelande("Driftkortsmallen är borttagen.");
    } catch (e) { visaMeddelande(`Mallen kunde inte tas bort: ${(e as Error).message}`); }
  };

  const laddaNer = () => {
    if (!mall) return;
    const bin = atob(mall.data);
    const b = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    const url = URL.createObjectURL(new Blob([b], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    const a = document.createElement("a"); a.href = url; a.download = mall.namn || "Driftkortsmall.docx"; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <Dialog titel="Driftkortsmall" oppen={oppen} onStang={onStang}
      fot={<button className="knapp" onClick={onStang}>Stäng</button>}>
      <p style={{ marginTop: 0 }}>
        Mallen ger Word-utskriften driftkortets layout (liggande sida, spalter och sidfot) för texter som inte har en egen
        Word-fil. Mallen syns inte under Projektfiler. Skriv <b>{"{Nummer}  {Rubrik}"}</b> i mallens sidfot där driftkortets nummer
        och rubrik ska stå. {"{Nummer}"} är första delen av textens namn (S81-8-006), {"{Dokument}"} hela namnet och {"{Rubrik}"} textens
        rubrik (fältet Rubrik i sidfot). Status, datum och loggor fylls i från
        Sidfot för driftkort som vanligt.
      </p>
      <p>
        {mall
          ? <>Nuvarande mall: <b>{mall.namn}</b>{dok ? <span className="dampad"> · ändrad {new Date(dok.andrad).toLocaleDateString("sv-SE")} av {dok.andradAv}</span> : null}</>
          : <span className="dampad">Ingen driftkortsmall. Texter utan egen Word-fil skrivs ut med verktygets enkla standardmall.</span>}
      </p>
      <div className="knappar">
        {!lasläge && <button className="knapp primar" disabled={arbetar} onClick={() => fil.current?.click()}>{arbetar ? "Sparar…" : mall ? "Byt mall…" : "Ladda upp mall…"}</button>}
        {mall && <button className="knapp" onClick={laddaNer}>Ladda ner</button>}
        {mall && !lasläge && <button className="knapp fara" onClick={() => void taBort()}>Ta bort</button>}
      </div>
      <input ref={fil} type="file" hidden accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void ladda(f); }} />
    </Dialog>
  );
}
