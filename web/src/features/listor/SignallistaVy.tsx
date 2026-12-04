import { useMemo, useState } from "react";
import { DataGrid, type Blink, type Kolumn } from "../../grid/DataGrid";
import { FUNKTIONER, TYPER, arPrefab, sammanfatta, signalnamn, type Signal } from "../../lib/signaler";
import type { Komponent, Projekt } from "../../lib/typer";
import { skrivUtBlock, type BlockDokument } from "../../lib/dokumentBlock";
import { utskriftDokument } from "../../lib/utskrift";

type Rad = {
  id: string; komponentId: string; signalId: string;
  signalnamn: string; typ: string; funktion: string; beskrivning: string;
  system: string; beteckning: string; komponenttyp: string; anslutsTill: string;
};

/** En rad per I/O-punkt, sorterad på signalnamn. */
export function signalRader(komponenter: Komponent[]): Rad[] {
  return komponenter.flatMap((k) => k.signaler.map((s) => ({
    id: `${k.id}:${s.id}`, komponentId: k.id, signalId: s.id,
    signalnamn: signalnamn(k.beteckning, s), typ: s.typ, funktion: s.funktion, beskrivning: s.beskrivning,
    system: k.system, beteckning: k.beteckning, komponenttyp: k.komponenttyp, anslutsTill: k.anslutsTill,
  }))).sort((a, b) => a.signalnamn.localeCompare(b.signalnamn, "sv", { numeric: true }));
}

/** Vilka signaler som visas: alla, bara de som kopplas till vårt skåp, eller bara Prefab. */
export type SignalUrval = "alla" | "skap" | "prefab";

const URVAL: [SignalUrval, string][] = [["alla", "Alla signaler"], ["skap", "Utan Prefab"], ["prefab", "Bara Prefab"]];
const URVAL_NYCKEL = "pv.signallista.urval";

const iUrval = (urval: SignalUrval) => (r: { typ: string }) =>
  urval === "alla" || (urval === "prefab" ? arPrefab(r) : !arPrefab(r));

/**
 * "120 signaler: 40×DI, 30×DU … + 12 Prefab (i prefabricerad utrustning, inte kopplade till vårt skåp)".
 * Prefab räknas för sig så att antalet till skåpet syns direkt.
 */
export function signalSummering(rader: { id: string; typ: string }[]): string {
  const skap = rader.filter((r) => !arPrefab(r));
  const prefab = rader.length - skap.length;
  const delar: string[] = [];
  if (skap.length) delar.push(`${skap.length} signaler till skåpet: ${sammanfatta(skap.map((r) => ({ id: r.id, typ: r.typ, funktion: "", beskrivning: "" })))}`);
  if (prefab) delar.push(`${prefab} Prefab (i prefabricerad utrustning, inte kopplade till vårt skåp)`);
  return delar.join(". ");
}

export function signallistaDokument(komponenter: Komponent[], projekt: Projekt | null, urval: SignalUrval = "alla"): BlockDokument {
  const rader = signalRader(komponenter).filter(iUrval(urval));
  return utskriftDokument("Signallista (I/O)", projekt, {
    typ: "tabell", sammanfattning: signalSummering(rader),
    kolumner: ["Nr", "Signalnamn", "Typ", "Beskrivning", "Komponenttyp", "Ansluts till"],
    bredder: [5, 26, 8, 30, 17, 14],
    rader: rader.map((r, i) => [String(i + 1), r.signalnamn, r.typ, r.beskrivning, r.komponenttyp, r.anslutsTill]),
  });
}

type Props = {
  komponenter: Komponent[];
  projekt: Projekt | null;
  blinkar: Blink[];
  lasläge: boolean;
  onAndra: (k: Komponent, falt: keyof Komponent & string, varde: string) => void;
  onExcel: () => void;
  onInfo: (komponentId: string) => void;
  fokusId?: string | null;
};

/**
 * Signallistan: en rad per I/O-punkt, hämtad från komponenternas I/O. Typ, funktion och beskrivning kan ändras
 * här och sparas på komponenten; övriga uppgifter ändras i Komponenter.
 */
export function SignallistaVy({ komponenter, projekt, blinkar, lasläge, onAndra, onExcel, onInfo, fokusId }: Props) {
  const rader: Rad[] = useMemo(() => signalRader(komponenter), [komponenter]);
  const [urval, setUrvalState] = useState<SignalUrval>(() => {
    try { const v = localStorage.getItem(URVAL_NYCKEL); if (v === "skap" || v === "prefab") return v; } catch { /* */ }
    return "alla";
  });
  const setUrval = (v: SignalUrval) => { setUrvalState(v); try { localStorage.setItem(URVAL_NYCKEL, v); } catch { /* */ } };
  const filtrera = useMemo(() => (urval === "alla" ? undefined : iUrval(urval)), [urval]);
  const antalPrefab = rader.filter(arPrefab).length;

  const alla = [...new Set(Object.values(FUNKTIONER).flat())];
  const kolumner: Kolumn<Rad>[] = [
    { nyckel: "signalnamn", rubrik: "Signalnamn", typ: "ro", mono: true, bredd: 190 },
    { nyckel: "typ", rubrik: "Typ", typ: "val", val: TYPER, bredd: 120 },
    { nyckel: "funktion", rubrik: "Funktion", typ: "text", forslag: alla, bredd: 130 },
    { nyckel: "beskrivning", rubrik: "Beskrivning", typ: "text", bredd: 240 },
    { nyckel: "beteckning", rubrik: "Komponent", typ: "ro", mono: true, bredd: 140 },
    { nyckel: "komponenttyp", rubrik: "Komponenttyp", typ: "ro", bredd: 140 },
    { nyckel: "anslutsTill", rubrik: "Ansluts till", typ: "ro", mono: true },
  ];

  const andra = (r: Rad, falt: keyof Rad & string, varde: string) => {
    const k = komponenter.find((x) => x.id === r.komponentId);
    if (!k || !(falt === "typ" || falt === "funktion" || falt === "beskrivning")) return;
    const lista: Signal[] = k.signaler.map((s) => (s.id === r.signalId ? { ...s, [falt]: falt === "funktion" ? varde.toUpperCase() : varde } : s));
    onAndra(k, "signaler", JSON.stringify(lista));
  };

  const summering = signalSummering(rader);
  const skriv = () => skrivUtBlock(signallistaDokument(komponenter, projekt, urval));

  return (
    <>
      <div className="brodsmula">Komponenter &amp; Listor</div>
      <div className="rubrikrad">
        <h1>Signallista (I/O)</h1>
        <div className="knappar">
          <label className="dampad">Visa{" "}
            <select value={urval} onChange={(e) => setUrval(e.target.value as SignalUrval)} aria-label="Visa signaler">
              {URVAL.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </select>
          </label>
          <button className="knapp" onClick={skriv}>Skriv ut / PDF</button>
          <button className="knapp" onClick={onExcel}>Exportera till Excel</button>
        </div>
      </div>
      <p className="ingress">
        En rad per I/O-punkt från Komponenter. Signalnamnet är komponentens beteckning och funktionen. Typ, funktion och beskrivning
        kan ändras här; lägg till eller ta bort I/O i kolumnen I/O i Komponenter. Typ <b>Prefab</b> är signaler i prefabricerad
        utrustning (t.ex. aggregatets egen styr) som inte kopplas till vårt skåp – de räknas för sig och tar inte plats i modulbeläggningen.
        {rader.length > 0 && <> <b>{summering}.</b></>}
        {urval !== "alla" && antalPrefab > 0 && <> Utskriften följer valet i Visa.</>}
      </p>
      <DataGrid
        rader={rader}
        kolumner={kolumner}
        sokPlatshallare="Sök signal, komponent eller typ"
        onAndra={andra}
        filtrera={filtrera}
        blinkar={blinkar.map((b) => ({ ...b, radId: rader.find((r) => r.komponentId === b.radId)?.id ?? b.radId }))}
        lasläge={lasläge}
        onInfo={(r) => onInfo(r.komponentId)}
        fokusId={fokusId ? rader.find((r) => r.komponentId === fokusId)?.id ?? null : null}
        tomText="Inga signaler än. Lägg till I/O på komponenterna i Komponenter (kolumnen I/O)."
      />
    </>
  );
}
