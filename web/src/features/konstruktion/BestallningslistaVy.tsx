import { useMemo, type ReactNode } from "react";
import { DataGrid, type Kolumn } from "../../grid/DataGrid";
import { skrivExcel } from "../../lib/excelFil";
import type { Komponent, ListRad, Projekt, Skap } from "../../lib/typer";
import { skrivUtBlock, type BlockDokument } from "../../lib/dokumentBlock";
import { utskriftDokument } from "../../lib/utskrift";
import type { Blad } from "../../lib/excelFil";
import { arGateway, lasGateway } from "../../lib/gateway";
import { levererasAvSoe } from "../../lib/leverans";

/** Komponenttyper i Apparatskåp som ska beställas när de är ibockade (samma som dagens program). */
const SKAP_BESTALLS = ["Dupline", "DIN-PC", "M-busgateway", "SIOX-Axccess", "Panel-PC / HMI i front"];

type Rad = { id: string; kalla: string; beskrivning: string; fabrikat: string; antal: string; enhet: string };

const tal = (v: string | undefined) => {
  const n = parseFloat((v ?? "").replace(",", ".").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Kabelmeter per kabeltyp ur Installationslistan. Kabeltypen hämtas från komponenten (samma Id).
 * "A + B" är två kablar: Längd gäller A och Längd 2 gäller B (tom Längd 2 = samma väg som A, t.ex. 24 V-ring bredvid bussen).
 * Text inom parentes är förklaring och tas bort. Kablar som "dras av EE" räknas inte.
 */
export function kabelRader(komponenter: Komponent[], installation: ListRad[] | undefined): { rader: Rad[]; utanLangd: number; andra: number } {
  const perId = new Map(komponenter.map((k) => [k.id, k]));
  const m = new Map<string, { typ: string; meter: number; antal: number }>();
  let utanLangd = 0, andra = 0;
  for (const r of installation ?? []) {
    const k = r.komponentId ? perId.get(r.komponentId) : undefined;
    const kabeltyp = (k?.kabeltyp ?? "").trim();
    if (!kabeltyp) continue;
    if (/dras av (EE|el|annan)/i.test(kabeltyp)) { andra++; continue; }
    const langd = tal(r.data.langd), langd2 = tal(r.data.langd2);
    if (!langd && !langd2) { utanLangd++; continue; }
    kabeltyp.replace(/\([^)]*\)/g, "").split(/\s\+\s/).map((t) => t.trim().replace(/\s+/g, " ")).filter(Boolean).forEach((typ, i) => {
      const meter = i === 1 && langd2 ? langd2 : langd;
      const nyckel = typ.toLowerCase();
      const x = m.get(nyckel) ?? { typ, meter: 0, antal: 0 };
      x.meter += meter; x.antal++;
      m.set(nyckel, x);
    });
  }
  const rader = [...m.values()].sort((a, b) => a.typ.localeCompare(b.typ, "sv"))
    .map((x, i) => ({ id: `kabel-${i}`, kalla: "Kablar (installationslista)", beskrivning: x.typ, fabrikat: `${x.antal} sträckor`, antal: String(Math.ceil(x.meter)), enhet: "m" }));
  return { rader, utanLangd, andra };
}

/** Egna produkter (listan "bestallning"): dosor, skruv, fästmaterial m.m. som inte är komponenter. */
export function egnaRader(egna: ListRad[] | undefined): Rad[] {
  return (egna ?? []).filter((r) => (r.data.artikel ?? "").trim() || (r.data.produkt ?? "").trim())
    .map((r) => ({ id: `egen-${r.id}`, kalla: "Egna produkter", beskrivning: (r.data.artikel ?? "").trim(), fabrikat: (r.data.produkt ?? "").trim(), antal: (r.data.antal ?? "").trim(), enhet: (r.data.enhet ?? "st").trim() }));
}

type Props = {
  grupp: string;
  rubrik: string;
  projekt: Projekt | null;
  komponenter: Komponent[];
  skap: Skap[] | null;
  gateways: ListRad[] | undefined;
  installation: ListRad[] | undefined;
  egna: ListRad[] | undefined;
  /** Listan Egna produkter (listmotorn), visas under beställningslistan. */
  egnaLista?: ReactNode;
  visaMeddelande: (t: string) => void;
};

/**
 * Beställningslistans rader: räknas fram ur Komponenter (per produkttyp och fabrikat), Modulbeläggning (I/O-kort),
 * gatewaykomponenterna, äldre Modbus RTU-slingor och Apparatskåp (vissa ibockade komponenter).
 */
export function bestallningsRader(komponenter: Komponent[], skap: Skap[] | null, gateways: ListRad[] | undefined,
  installation?: ListRad[], egnaListan?: ListRad[]): { rader: Rad[]; utanProdukttyp: number; andraLevererar: number; kablarUtanLangd: number; kablarAndra: number } {
    const ut: Rad[] = [];
    const rakna = (kalla: string, nycklar: [string, string][]) => {
      const m = new Map<string, { beskrivning: string; fabrikat: string; antal: number }>();
      for (const [b, f] of nycklar) {
        const k = `${b.toLowerCase()}|${f.toLowerCase()}`;
        const x = m.get(k) ?? { beskrivning: b, fabrikat: f, antal: 0 };
        x.antal++;
        m.set(k, x);
      }
      [...m.values()].sort((a, b) => a.beskrivning.localeCompare(b.beskrivning, "sv") || a.fabrikat.localeCompare(b.fabrikat, "sv"))
        .forEach((x, i) => ut.push({ id: `${kalla}-${i}`, kalla, beskrivning: x.beskrivning, fabrikat: x.fabrikat, antal: String(x.antal), enhet: "st" }));
    };

    // Produkt (fabrikat och modell) per komponenttyp. Äldre komponenter med bara Fabrikat räknas på det.
    const produkt = (k: Komponent) => (k.produkttyp || k.produkt).trim();
    // Bara det SÖE levererar (fältet Levereras av i Komponentinformation). VE:s spjäll, prefab-delar m.m. räknas inte.
    const egna = komponenter.filter(levererasAvSoe);
    const medTyp = egna.filter((k) => produkt(k) && !arGateway(k));
    rakna("Komponenter", medTyp.map((k) => [k.komponenttyp.trim() || "Övrigt", produkt(k)]));
    rakna("Gateways", komponenter.filter(arGateway).map((k) => [`Gateway ${lasGateway(k).typ} (${lasGateway(k).portar.length} portar)`, produkt(k)]));

    const kort: [string, string][] = [];
    const skapKomp: [string, string][] = [];
    for (const s of skap ?? []) {
      try {
        const m = JSON.parse(s.moduler || "{}") as { kort?: { beskrivning?: string }[] };
        for (const k of m.kort ?? []) if (k.beskrivning?.trim()) kort.push([k.beskrivning.trim(), ""]);
      } catch { /* trasig modulbeläggning hoppas över */ }
      try {
        const d = JSON.parse(s.data || "{}") as { komponenter?: Record<string, { vald?: boolean; info?: string }> };
        for (const n of SKAP_BESTALLS) if (d.komponenter?.[n]?.vald) skapKomp.push([n, d.komponenter[n]!.info?.trim() ?? ""]);
      } catch { /* trasigt formulär hoppas över */ }
    }
    rakna("Modulbeläggning", kort);
    rakna("Modbus RTU (äldre slingor)", (gateways ?? []).filter((g) => (g.data.namn ?? g.data.fabrikat ?? "").trim())
      .map((g) => [(g.data.fabrikat || "Modbus RTU-gateway").trim(), ""]));
    rakna("Apparatskåp", skapKomp);
    const kablar = kabelRader(komponenter, installation);
    ut.push(...kablar.rader, ...egnaRader(egnaListan));
    return { rader: ut, utanProdukttyp: egna.filter((k) => !arGateway(k)).length - medTyp.length, andraLevererar: komponenter.length - egna.length,
      kablarUtanLangd: kablar.utanLangd, kablarAndra: kablar.andra };
}

const KOLUMNER = ["Nr", "Källa", "Beskrivning", "Produkt / information", "Antal", "Enhet"];

export function bestallningDokument(rubrik: string, projekt: Projekt | null, rader: Rad[]): BlockDokument {
  return utskriftDokument(rubrik, projekt, { typ: "tabell", kolumner: KOLUMNER, bredder: [5, 19, 36, 27, 7, 6], centrera: [4, 5],
    rader: rader.map((r, i) => [String(i + 1), r.kalla, r.beskrivning, r.fabrikat, r.antal, r.enhet]) });
}

export function bestallningBlad(rader: Rad[]): Blad[] {
  return [{ namn: "Beställningslista", bredder: [6, 18, 50, 36, 8, 8],
    rader: [KOLUMNER, ...rader.map((r, i) => [i + 1, r.kalla, r.beskrivning, r.fabrikat, tal(r.antal) || r.antal, r.enhet])] }];
}

/**
 * Beställningslista: räknas fram ur Komponenter (per produkttyp och fabrikat), Modulbeläggning (I/O-kort),
 * Modbus RTU (gateways) och Apparatskåp (vissa ibockade komponenter). Inget sparas här.
 */
export function BestallningslistaVy(p: Props) {
  const { rader, utanProdukttyp, andraLevererar, kablarUtanLangd, kablarAndra } = useMemo(
    () => bestallningsRader(p.komponenter, p.skap, p.gateways, p.installation, p.egna), [p.komponenter, p.skap, p.gateways, p.installation, p.egna]);

  const kolumner: Kolumn<Rad>[] = [
    { nyckel: "kalla", rubrik: "Källa", typ: "ro", bredd: 150 },
    { nyckel: "beskrivning", rubrik: "Beskrivning", typ: "ro", fyll: true },
    { nyckel: "fabrikat", rubrik: "Produkt / information", typ: "ro", bredd: 260 },
    { nyckel: "antal", rubrik: "Antal", typ: "ro", mono: true, bredd: 80 },
    { nyckel: "enhet", rubrik: "Enhet", typ: "ro", bredd: 70 },
  ];

  const excel = () => void skrivExcel(`Beställningslista ${p.projekt?.nummer ?? ""}`.trim(), bestallningBlad(rader))
    .catch((e) => p.visaMeddelande((e as Error).message));

  return (
    <>
      <div className="brodsmula">{p.grupp}</div>
      <div className="rubrikrad">
        <h1>{p.rubrik}</h1>
        <div className="knappar">
          <button className="knapp" onClick={excel}>Exportera till Excel</button>
          <button className="knapp" onClick={() => skrivUtBlock(bestallningDokument(p.rubrik, p.projekt, rader))}>Skriv ut / PDF</button>
        </div>
      </div>
      <p className="ingress">
        Räknas fram ur Komponenter (per komponenttyp och produkt), gatewaykomponenterna, I/O-korten i Modulbeläggning och
        ibockade {SKAP_BESTALLS.join(", ")} i Apparatskåp, kabelmeter per kabeltyp ur Installationslistan och raderna i Egna produkter nedan.
        Ändra i de flikarna, så uppdateras listan. Kabeltyp med två kablar (A + B): Längd gäller A och Längd 2 gäller B (tom = samma längd).
        {kablarUtanLangd > 0 && ` ${kablarUtanLangd} kablar i Installationslistan saknar längd och är inte med.`}
        {kablarAndra > 0 && ` ${kablarAndra} kablar dras av andra och är inte med.`}
        {utanProdukttyp > 0 && ` ${utanProdukttyp} komponenter saknar produkt och är inte med.`}
        {andraLevererar > 0 && ` ${andraLevererar} komponenter levereras av andra (Levereras av) och är inte med.`}
      </p>
      {p.skap === null ? <p className="dampad">Hämtar…</p> : (
        <DataGrid rader={rader} kolumner={kolumner} sokPlatshallare="Sök i beställningslistan" onAndra={() => undefined} lasläge tomText="Inget att beställa än." />
      )}
      {p.egnaLista && (
        <section className="bestallning-egna">
          <h2>Egna produkter</h2>
          {p.egnaLista}
        </section>
      )}
    </>
  );
}
