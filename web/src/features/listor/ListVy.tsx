import { useMemo, useState, type ReactNode } from "react";
import { DataGrid, type Blink, type Kolumn } from "../../grid/DataGrid";
import type { Kataloger, Komponent, ListDef, ListRad, Projekt } from "../../lib/typer";
import { skrivUtBlock, type BlockDokument } from "../../lib/dokumentBlock";
import { utskriftDokument } from "../../lib/utskrift";
import { ataStyckvis } from "./AtaUtskrift";
import { Anslutningar, arGateway, lasGateway } from "../../lib/gateway";

/** En rad som tabellen visar: id + ett textvärde per kolumn. */
export type VisadRad = Record<string, string> & { id: string };

/** Om en komponent hör till listan (samma regel som serverns Listdefinitioner.Omfattar). */
export const omfattar = (def: ListDef, komponenttyp: string) =>
  !def.komponenttypInnehaller || def.komponenttypInnehaller.every((o) => komponenttyp.toLowerCase().includes(o.toLowerCase()));

/** Första talet i en fri text ("12 st" = 12), eller null. Samma regel som servern. */
export function tal(text: string): number | null {
  const m = /-?\d+(?:[.,]\d+)?/.exec(text ?? "");
  return m ? Number(m[0].replace(",", ".")) : null;
}

/**
 * Datum i utskrift och export: bara ett valt datum visas. Inget valt blir helt tomt (även "nolldatum" som 0001-01-01),
 * så att teknikern kan fylla i rutan för hand på papper.
 */
export function valtDatum(v: string | undefined): string {
  const t = (v ?? "").trim();
  const m = /^(\d{4})-\d{2}-\d{2}/.exec(t);
  if (!t) return "";
  return m ? (Number(m[1]) < 1900 ? "" : m[0]) : t;
}

/** Kolumnnyckeln i tabellens rader. "id" är upptaget av radens id, så kolumnen ID heter id_ i tabellen. */
export const vn = (n: string) => (n === "id" ? "id_" : n);

/** Bygger tabellens rader. Kopplade listor får en rad per komponent; komponentens fält läses direkt från komponenten. */
export function byggRader(def: ListDef, rader: ListRad[], komponenter: Komponent[]): VisadRad[] {
  const perId = new Map(komponenter.map((k) => [k.id, k]));
  // Härledda fält (_gateway, _via …) räknas ur anslutningskedjan. Byggs bara när listan behöver dem.
  const kedjor = def.kolumner.some((k) => k.komponentFalt?.startsWith("_")) ? new Anslutningar(komponenter) : null;
  const gatewayFor = (v: string) => { const g = perId.get(v); return g && arGateway(g) ? g : null; };
  const fyll = (data: Record<string, string>, k: Komponent | null, nr: number) => {
    const ut: Record<string, string> = {};
    for (const kol of def.kolumner) {
      if (kol.typ === "komponent" && kol.komponentFalt) {
        const v = k ? String(k[kol.komponentFalt as keyof Komponent] ?? "") : "";
        ut[vn(kol.nyckel)] = def.bindestreck ? v.replace(/_/g, "-") : v;
      }
      else if (kol.typ === "lopnr") ut[vn(kol.nyckel)] = String(nr);
      else if (kol.typ === "produkt") {
        const varden = (kol.faktorer ?? []).map((f) => (data[f] ?? "").trim());
        const talen = varden.map((v) => Number(v.replace(",", ".")));
        ut[vn(kol.nyckel)] = varden.length && varden.every((v) => v !== "") && talen.every((t) => !Number.isNaN(t))
          ? String(talen.reduce((x, y) => x * y, 1)) : "";
      }
      else if (kol.typ === "antal" && kol.komponentFalt && kol.faktorer?.[0]) {
        const v = (data[kol.faktorer[0]] ?? "").trim().toLowerCase();
        const falt = kol.komponentFalt;
        ut[vn(kol.nyckel)] = v ? String(komponenter.filter((x) => String(x[falt as keyof Komponent] ?? "").trim().toLowerCase() === v).length) : "";
      }
      else if (kol.typ === "koppling") {
        const v = data[kol.nyckel] ?? "";
        ut[vn(kol.nyckel)] = perId.get(v)?.beteckning ?? v;
      }
      else if (kol.typ === "fran" && kol.komponentFalt && kol.faktorer?.[0]) {
        const kp = perId.get(data[kol.faktorer[0]] ?? "");
        const falt = kol.komponentFalt;
        if (falt.startsWith("_")) {
          // Gateway/port: fritext från äldre listor (kolumnen slinga) visas om kedjan inte når en gateway.
          const h = kp && kedjor ? kedjor.harledd(kp, falt) : "";
          ut[vn(kol.nyckel)] = h || (falt === "_gateway" ? data.slinga ?? "" : "");
        }
        else ut[vn(kol.nyckel)] = kp ? String(kp[falt as keyof Komponent] ?? "") : "";
      }
      else if (kol.typ === "differens" && kol.faktorer?.length === 2) {
        const hamta = (n: string) => ut[vn(n)] ?? data[n] ?? "";
        const a = tal(hamta(kol.faktorer[0]!)), b = tal(hamta(kol.faktorer[1]!));
        ut[vn(kol.nyckel)] = a !== null && b !== null ? String(a - b) : "";
      }
      else if (kol.komponentFalt === "_ip" && kol.faktorer?.[0] && gatewayFor(data[kol.faktorer[0]] ?? "")) {
        // IP-listan: en gateways IP-adress finns på gatewayen (samma som i Modbus RTU och Komponentinformation).
        ut[vn(kol.nyckel)] = lasGateway(gatewayFor(data[kol.faktorer[0]] ?? "")!).ip;
      }
      else if (kol.typ === "nummer") ut[vn(kol.nyckel)] = data[kol.nyckel] ?? "";
      else ut[vn(kol.nyckel)] = data[kol.nyckel] ?? kol.standard ?? "";
    }
    return ut;
  };

  if (def.kopplad) {
    const perKomponent = new Map(rader.filter((r) => r.komponentId).map((r) => [r.komponentId!, r]));
    return komponenter
      .filter((k) => omfattar(def, k.komponenttyp))
      .sort((a, b) => a.system.localeCompare(b.system, "sv") || a.beteckning.localeCompare(b.beteckning, "sv", { numeric: true }))
      .map((k, i) => {
        const r = perKomponent.get(k.id) ?? null;
        return { ...fyll(r?.data ?? {}, k, i + 1), id: k.id };
      });
  }
  return [...rader]
    .sort((a, b) => a.ordning - b.ordning)
    .map((r, i) => ({ ...fyll(r.data, null, i + 1), id: r.id }));
}

/** Signallistans summering: antal per signaltyp. */
function perSignaltyp(visade: VisadRad[]) {
  const antal = new Map<string, number>();
  for (const r of visade) antal.set(r.signaltyp || "Ej angiven", (antal.get(r.signaltyp || "Ej angiven") ?? 0) + 1);
  return [...antal.entries()].sort((a, b) => a[0].localeCompare(b[0], "sv"));
}

/**
 * Listan som dokument (utskrift, PDF och Word). Raderna är de visade (byggRader), i visad ordning.
 * Anmärkningsbilagan skickar bara de rader som är valda för utskrift.
 */
export function listDokument(def: ListDef, rader: VisadRad[], projekt: Projekt | null, extra?: { efter?: string }): BlockDokument {
  const egetLopnr = def.kolumner.some((k) => k.typ === "lopnr");
  const anm = def.id === "anmarkningar";
  const ata = def.id === "ata";
  const titel = def.id === "iplista" && projekt?.namn ? `${def.namn} ${projekt.namn}` : def.namn;
  const kryss = def.kolumner.map((k, i) => (k.typ === "kryss" ? i + (egetLopnr ? 0 : 1) : -1)).filter((i) => i >= 0);
  const d = utskriftDokument(titel, projekt, {
    typ: "tabell",
    kolumner: [...(egetLopnr ? [] : ["Nr"]), ...def.kolumner.map((k) => k.rubrik)],
    rader: rader.map((r, i) => [...(egetLopnr ? [] : [String(i + 1)]), ...def.kolumner.map((k) => (k.typ === "kryss" ? (r[vn(k.nyckel)] === "true" ? "✔" : "")
      : k.typ === "datum" ? valtDatum(r[vn(k.nyckel)]) : r[vn(k.nyckel)] ?? ""))]),
    centrera: kryss,
    sammanfattning: def.id === "signallista" ? perSignaltyp(rader).map(([t, n]) => `${t}: ${n}`).join("   ·   ") : undefined,
  }, {
    liggande: anm || ata || undefined,
    kategori: anm ? "Anmärkningsbilaga" : ata ? "ÄTA-lista" : def.id === "egenkontroll" || def.id.startsWith("kontroll-") ? "Egenkontroll/checklista" : undefined,
  });
  if (ata) d.fastStatus = "PROJEKTÄTA"; // ÄTA-listan ärver inte projektets handlingsstatus
  if (extra?.efter) d.block.push({ typ: "text", text: extra.efter, fet: true });
  return d;
}

type Props = {
  def: ListDef;
  grupp: string;
  rader: ListRad[] | undefined;
  komponenter: Komponent[];
  projekt: Projekt | null;
  blinkar: Blink[];
  lasläge: boolean;
  onAndra: (rad: VisadRad, falt: string, varde: string) => void;
  onNy: () => void;
  onTaBort: (ids: string[]) => void;
  onExcel: () => void;
  onFlik: (flik: string) => void;
  /** Inbäddad i en annan vy (t.ex. Kontroller): mindre rubrik, ingen brödsmula. */
  inbaddad?: boolean;
  /** Dölj listans egen utskriftsknapp (när vyn runt omkring har en egen). */
  utanUtskrift?: boolean;
  /** Komponentinformation (bara listor som följer Komponenter). */
  onInfo?: (komponentId: string) => void;
  fokusId?: string | null;
  /** Förslagslistor till textkolumner med forslag. */
  kataloger?: Kataloger;
  /** Förslag per kolumn som vyn runt omkring vet om (t.ex. gateways till Modbus). */
  forslagExtra?: Record<string, string[]>;
  /** Extra knappar i rubrikraden (t.ex. Importera). */
  extraKnappar?: ReactNode;
  /** Ny ordning på raderna (fria listor): hela ordningen som rad-id:n. */
  onFlytta?: (ids: string[]) => void;
  /** Ändra ett fält på en komponent (t.ex. gatewayens IP-adress från IP-listan). */
  onAndraKomponent?: (k: Komponent, falt: keyof Komponent & string, varde: string) => void;
};

const FS_NYCKEL = "pv-fragasvar-filter";
/** Fråga/Svar: värdena är statusarna i listdefinitionen (Listdefinitioner.cs). */
const FS_FILTER: [string, string][] = [["ejStangda", "Ej stängda"], ["Öppen", "Öppna"], ["Under utredning", "Under utredning"], ["Besvarad", "Besvarade"], ["Stängd", "Stängda"], ["alla", "Alla"]];

export function ListVy({ def, grupp, rader, komponenter, projekt, blinkar, lasläge, onAndra, onNy, onTaBort, onExcel, onFlik, inbaddad, utanUtskrift, onInfo, fokusId, kataloger, forslagExtra, extraKnappar, onFlytta, onAndraKomponent }: Props) {
  const visade = useMemo(() => byggRader(def, rader ?? [], komponenter), [def, rader, komponenter]);
  // Anmärkningsbilagan: bara ikryssade rader skrivs ut (inga ikryssade = alla).
  const valForUtskrift = def.id === "anmarkningar";
  // ÄTA-listan: ikryssade rader (Styckvis) styr både hela listan och "Skriv ut styckvis" (inga ikryssade = alla).
  const ata = def.id === "ata";
  const [markerade, setMarkerade] = useState<string[]>([]);
  // Fråga/Svar: snabbfilter på Status (som Visa i Att göra). Valet sparas per webbläsare.
  const fragasvar = def.id === "fragasvar";
  const [fsFilter, setFsFilter] = useState<string>(() => { try { return localStorage.getItem(FS_NYCKEL) ?? "ejStangda"; } catch { return "ejStangda"; } });
  const valjFsFilter = (v: string) => { setFsFilter(v); try { localStorage.setItem(FS_NYCKEL, v); } catch { /* bara bekvämlighet */ } };
  const fsVisa = fragasvar && fsFilter !== "alla" ? (r: VisadRad) => fsFilter === "ejStangda" ? (r.status ?? "") !== "Stängd" : (r.status ?? "") === fsFilter : undefined;

  const kopplingsForslag = (signaltyp: string | null | undefined) => komponenter
    .filter((k) => !signaltyp || k.signaltyp.toLowerCase().includes(signaltyp.toLowerCase()))
    .map((k) => k.beteckning).filter(Boolean)
    .sort((a, b) => a.localeCompare(b, "sv", { numeric: true }));

  /** Kopplingskolumner sparar komponentens Id när texten är en komponents beteckning. */
  const andra = (r: VisadRad, visadNyckel: string, varde: string) => {
    const nyckel = visadNyckel === "id_" ? "id" : visadNyckel;
    const kol = def.kolumner.find((k) => k.nyckel === nyckel);
    // IP-adressen på en gateway-rad sparas på gatewayen, inte i listan (en uppgift, ett ställe).
    if (kol?.komponentFalt === "_ip" && kol.faktorer?.[0] && onAndraKomponent) {
      const kopplad = rader?.find((x) => x.id === r.id)?.data[kol.faktorer[0]] ?? "";
      const gw = komponenter.find((k) => k.id === kopplad);
      if (gw && arGateway(gw)) { onAndraKomponent(gw, "installningar", JSON.stringify({ ...lasGateway(gw), ip: varde.trim() })); return; }
    }
    if (kol?.typ === "koppling") {
      const t = varde.trim().toLowerCase();
      const kp = t ? komponenter.find((k) => k.beteckning.trim().toLowerCase() === t) : undefined;
      onAndra(r, nyckel, kp ? kp.id : varde);
      return;
    }
    onAndra(r, nyckel, varde);
  };

  const kolumner: Kolumn<VisadRad>[] = useMemo(
    () => def.kolumner.map((k) => ({
      nyckel: vn(k.nyckel),
      rubrik: k.rubrik,
      typ: k.redigerbar ? (k.typ as "text" | "val" | "kryss" | "datum") : "ro",
      val: k.val ?? undefined,
      mono: k.mono || k.typ === "lopnr",
      bredd: k.bredd ?? undefined,
      fyll: k.fyll,
      forslag: forslagExtra?.[k.nyckel]
        ?? (k.typ === "koppling" ? kopplingsForslag(k.kopplingSignaltyp) : k.forslag ? kataloger?.[k.forslag] : undefined),
    })),
    [def, kataloger, forslagExtra, komponenter],
  );

  // IP-listan: samma IP-adress på flera rader markeras.
  const dubblettIp = useMemo(() => {
    if (def.id !== "iplista") return null;
    const antal = new Map<string, number>();
    for (const r of visade) {
      const ip = r.ip?.trim();
      if (ip) antal.set(ip, (antal.get(ip) ?? 0) + 1);
    }
    return antal;
  }, [def.id, visade]);

  // Modbus: samma ID på samma slinga, och fler än 32 enheter per slinga.
  const modbusKontroll = useMemo(() => {
    if (def.id !== "modbus") return null;
    const perSlinga = new Map<string, number>();
    const idPerSlinga = new Map<string, number>();
    for (const r of visade) {
      // Bara RTU-enheter delar slinga; TCP-enheter har egen IP.
      if (r.protokoll === "TCP") continue;
      const s = r.gateway?.trim().toLowerCase();
      if (!s) continue;
      perSlinga.set(s, (perSlinga.get(s) ?? 0) + 1);
      const id = r.id_?.trim();
      if (id) idPerSlinga.set(`${s}|${id}`, (idPerSlinga.get(`${s}|${id}`) ?? 0) + 1);
    }
    return { perSlinga, idPerSlinga };
  }, [def.id, visade]);

  // Signallistan: antal per signaltyp.
  const summering = useMemo(() => {
    if (def.id !== "signallista") return null;
    const antal = new Map<string, number>();
    for (const r of visade) antal.set(r.signaltyp || "Ej angiven", (antal.get(r.signaltyp || "Ej angiven") ?? 0) + 1);
    return [...antal.entries()].sort((a, b) => a[0].localeCompare(b[0], "sv"));
  }, [def.id, visade]);

  // Alla listor har löpnummer. Har listan ett eget (t.ex. Pos.) visas inte DataGridens Nr.
  const egetLopnr = def.kolumner.some((k) => k.typ === "lopnr");
  const utskrift = () => skrivUtBlock(listDokument(def, (valForUtskrift || ata) && markerade.length ? visade.filter((r) => markerade.includes(r.id)) : fsVisa ? visade.filter(fsVisa) : visade, projekt));
  const tomText = def.kopplad
    ? komponenter.length === 0
      ? "Inga komponenter i projektet än. Lägg till dem under Komponenter."
      : "Inga komponenter av den här typen i Komponenter."
    : undefined;

  return (
    <>
      {!inbaddad && <div className="brodsmula">{grupp}</div>}
      <div className="rubrikrad">
        {inbaddad ? <h2>{def.namn}</h2> : <h1>{def.namn}</h1>}
        <div className="knappar">
          {extraKnappar}
          {def.kopplad && <button className="knapp" onClick={() => onFlik("komponenter")}>Till Komponenter</button>}
          {!def.baraPdf && <button className="knapp" onClick={onExcel}>Exportera till Excel</button>}
          {!utanUtskrift && <button className="knapp" onClick={utskrift}>{ata ? (markerade.length ? `Skriv ut listan (${markerade.length} ÄTA) / PDF` : "Skriv ut hela listan / PDF") : "Skriv ut / PDF"}</button>}
          {ata && <button className="knapp" disabled={visade.length === 0}
            title="En färdig underrättelse om ÄTA-arbete per rad (ikryssade rader, eller alla om inga är ikryssade)"
            onClick={() => ataStyckvis(markerade.length ? visade.filter((r) => markerade.includes(r.id)) : visade, projekt)}>Skriv ut styckvis / PDF</button>}
        </div>
      </div>
      <p className="ingress">{def.ingress}{valForUtskrift && " Bocka i rutan För utskrift på de rader som ska med i utskriften (inga ikryssade = alla). Utskriften blir liggande A4."}
        {ata && " Bocka i Styckvis på de ÄTA som ska med i utskriften – både i hela listan och som egna underrättelser (inga ikryssade = alla). Bara ett av Ej beställd, Beställd och Utreds kan vara ikryssat."}</p>
      {summering && summering.length > 0 && (
        <div className="summering" aria-label="Antal per signaltyp">
          <span className="chip">Totalt <b>{visade.length}</b></span>
          {summering.map(([t, n]) => <span key={t} className="chip">{t} <b>{n}</b></span>)}
        </div>
      )}
      {rader === undefined ? <p className="dampad">Hämtar…</p> : (
        <DataGrid
          rader={visade}
          kolumner={kolumner}
          sokPlatshallare={`Sök i ${def.namn.toLowerCase()}`}
          onAndra={(r, nyckel, v) => andra(r, nyckel, v)}
          onNy={def.kopplad ? undefined : onNy}
          onTaBort={def.kopplad ? undefined : onTaBort}
          onFlytta={def.kopplad ? undefined : onFlytta}
          utanLopnummer={egetLopnr}
          blinkar={blinkar}
          lasläge={lasläge}
          tomText={tomText}
          onInfo={def.kopplad && onInfo ? (r) => onInfo(r.id) : undefined}
          fokusId={fokusId}
          filtrera={fsVisa}
          verktyg={fragasvar ? (
            <label className="attgora-filter">
              <span>Visa</span>
              <select value={fsFilter} onChange={(e) => valjFsFilter(e.target.value)} aria-label="Visa frågor">
                {FS_FILTER.map(([v, namn]) => (
                  <option key={v} value={v}>{namn} ({visade.filter((r) => v === "alla" || (v === "ejStangda" ? (r.status ?? "") !== "Stängd" : (r.status ?? "") === v)).length})</option>
                ))}
              </select>
            </label>
          ) : undefined}
          markeraRubrik={valForUtskrift ? "För utskrift" : ata ? "Styckvis" : undefined}
          onMarkerade={valForUtskrift || ata ? setMarkerade : undefined}
          cellKlass={(r, nyckel) => {
            const kol = def.kolumner.find((k) => vn(k.nyckel) === nyckel);
            if (kol?.typ === "differens") {
              // Kalkylmängder: fler komponenter än kalkylerat är det man vill upptäcka.
              const d = tal(r[nyckel] ?? "");
              return d === null ? undefined : d > 0 ? "risk-hog" : d === 0 ? "risk-lag" : undefined;
            }
            if (kol?.typ !== "produkt" || !def.id.startsWith("risk-")) return undefined;
            const v = Number(r[nyckel]);
            return !r[nyckel] ? undefined : v >= 6 ? "risk-hog" : v >= 3 ? "risk-medel" : "risk-lag";
          }}
          cellVarning={dubblettIp ? (r, nyckel) => (nyckel === "ip" && r.ip?.trim() && (dubblettIp.get(r.ip.trim()) ?? 0) > 1 ? "IP-adressen finns på flera rader" : undefined)
            : modbusKontroll ? (r, nyckel) => {
              const s = r.gateway?.trim().toLowerCase();
              if (!s) return nyckel === "gateway" && r.protokoll !== "TCP" ? "Ingen gateway: ange komponentens Ansluts till (gatewayport eller RC)" : undefined;
              if (r.protokoll === "TCP") return undefined;
              if (nyckel === "id_" && r.id_?.trim() && (modbusKontroll.idPerSlinga.get(`${s}|${r.id_.trim()}`) ?? 0) > 1) return "Samma slavadress finns två gånger på porten";
              if (nyckel === "gateway" && (modbusKontroll.perSlinga.get(s) ?? 0) > 32) return "Fler än 32 enheter på porten";
              return undefined;
            } : undefined}
        />
      )}
    </>
  );
}
