import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SignallistaVy } from "../listor/SignallistaVy";
import { sammanfatta, type Signal } from "../../lib/signaler";
import type { Blink } from "../../grid/DataGrid";
import { api, ApiFel, laddaNer, skicka } from "../../lib/api";
import { anslutTillProjekt } from "../../lib/synk";
import type { Anteckningar, AttGora, Kataloger, Skap, Komponent, KomponentHandelse, ListaHandelse, ListDef, ListRad, Logg, Mig, Narvarande, Projekt, Rattigheter } from "../../lib/typer";
import { skrivUt } from "../../lib/utskrift";
import { NAVIGERING, hittaFlik, type Flik } from "../../shell/navigering";
import { KommentarerVy } from "../att-gora/KommentarerVy";
import { AnteckningarVy } from "../att-gora/AnteckningarVy";
import { AttGoraVy, type AttGoraFalt } from "../att-gora/AttGoraVy";
import { FlytandeFonster } from "../../shell/FlytandeFonster";
import { AnslutningsVy } from "../driftsattning/AnslutningsVy";
import { ProjektfilerVy } from "../filer/ProjektfilerVy";
import { ServicerapportVy } from "../service/ServicerapportVy";
import { ResursplaneringVy } from "../verktyg/ResursplaneringVy";
import { SupportVy } from "../verktyg/SupportVy";
import { VerktygVy } from "../verktyg/VerktygVy";
import { ListVy, type VisadRad } from "../listor/ListVy";
import { PlaceringsritningVy } from "../ritning/PlaceringsritningVy";
import { RitbordVy } from "../ritning/RitbordVy";
import { ApparatskapVy } from "../konstruktion/ApparatskapVy";
import { KraftSumma } from "../konstruktion/KraftSumma";
import { BestallningslistaVy } from "../konstruktion/BestallningslistaVy";
import { GatewayVy } from "../konstruktion/GatewayVy";
import { anslutForslag } from "../../lib/gateway";
import { produktNamn, useProduktregister } from "../../lib/produkter";
import { ProduktregisterVy } from "../verktyg/ProduktregisterVy";
import { ModulbelaggningVy } from "../konstruktion/ModulbelaggningVy";
import { SkapValjare } from "../konstruktion/SkapValjare";
import { KomponenterVy } from "../komponenter/KomponenterVy";
import { KomponentInfo } from "../komponenter/KomponentInfo";
import { KontrollerVy, type Kontroll } from "../kontroller/KontrollerVy";
import { ProjekteringsegenkontrollVy } from "../kontroller/ProjekteringsegenkontrollVy";
import { HinderVy } from "../projektering/HinderVy";
import { ByggvaruKnappar } from "../projektering/Byggvaror";
import { ProjekteringsintygVy } from "../projektering/ProjekteringsintygVy";
import { EgenkontrollplanVy } from "../kontroller/EgenkontrollplanVy";
import { TekniskBeskrivningVy } from "../projektering/TekniskBeskrivningVy";
import { TextKatalogVy } from "../projektering/TextKatalogVy";
import { RiskVy } from "../risk/RiskVy";
import { ProjektStatusVy } from "../status/ProjektStatusVy";
import { DokumentUppgifter, laddaDokumentUppgifter } from "./DokumentUppgifter";
import { huvudUppgifter } from "../../lib/dokumenttema";
import { MedlemmarVy } from "./MedlemmarVy";
import { LoggVy, Oversikt } from "./Oversikt";

/** Delar gruppens flikar i följd: mappar (undergrupp) samlas där mappens första flik står, övriga flikar som de är. */
function delaUpp(flikar: Flik[]): { mapp?: string; flikar: Flik[] }[] {
  const ut: { mapp?: string; flikar: Flik[] }[] = [];
  for (const f of flikar) {
    const finns = f.undergrupp ? ut.find((d) => d.mapp === f.undergrupp) : undefined;
    if (finns) finns.flikar.push(f);
    else if (f.undergrupp) ut.push({ mapp: f.undergrupp, flikar: [f] });
    else ut.push({ flikar: [f] });
  }
  return ut;
}

const FARGER = ["#2B6CB0", "#B7791F", "#2F855A", "#9B2C6E", "#6B46C1", "#C05621", "#2C7A7B"];
export const fargFor = (id: string) => FARGER[[...id].reduce((s, c) => s + c.charCodeAt(0), 0) % FARGER.length];
export const initialer = (namn: string) =>
  namn.split(/\s+/).filter(Boolean).slice(0, 2).map((d) => d[0]!.toUpperCase()).join("") || "?";

type Props = {
  projektId: string;
  flik: string;
  mig: Mig;
  hamtaToken: () => Promise<string>;
  onFlik: (flik: string) => void;
  onTillbaka: () => void;
  visaMeddelande: (text: string) => void;
};

type PopFlik = "lista" | "anteckningar" | "kommentarer";

export function Arbetsyta({ projektId, flik, mig, hamtaToken, onFlik, onTillbaka, visaMeddelande }: Props) {
  const [projekt, setProjekt] = useState<Projekt | null>(null);
  const [komponenter, setKomponenter] = useState<Komponent[]>([]);
  /** Komponenterna är hämtade från servern. Ritningen får inte öppnas förr: en tom lista skulle tolkas som att allt tagits bort. */
  const [komponenterHamtade, setKomponenterHamtade] = useState(false);
  const [logg, setLogg] = useState<Logg[]>([]);
  const [loggVersion, setLoggVersion] = useState(0);
  const [statusVersion, setStatusVersion] = useState(0);
  const [attGora, setAttGora] = useState<AttGora[]>([]);
  const [anteckningar, setAnteckningar] = useState<Anteckningar | null>(null);
  const [listdefinitioner, setListdefinitioner] = useState<ListDef[]>([]);
  // Rättigheter i det här projektet (projektrollen) ovanpå rättigheterna i hela verktyget.
  const [projektRatt, setProjektRatt] = useState<Partial<Rattigheter> & { projektRoll?: string | null }>({});
  useEffect(() => {
    setProjektRatt({});
    api<Partial<Rattigheter> & { projektRoll?: string | null }>(`/api/projekt/${projektId}/min-roll`).then(setProjektRatt).catch(() => setProjektRatt({}));
  }, [projektId]);
  const ratt: Rattigheter = { ...mig.rattigheter, ...projektRatt };
  const [kataloger, setKataloger] = useState<Kataloger>({});
  const [listor, setListor] = useState<Record<string, ListRad[]>>({});
  const [texter, setTexter] = useState<Record<string, Anteckningar>>({});
  const [filVersion, setFilVersion] = useState(0);
  const [ritningVersion, setRitningVersion] = useState(0);
  const [kontrollVersion, setKontrollVersion] = useState(0);
  const [ritbordVersion, setRitbordVersion] = useState(0);
  const [dokumentVersion, setDokumentVersion] = useState<Record<string, number>>({});
  const [skapLista, setSkapLista] = useState<Skap[] | null>(null);
  const [valtSkap, setValtSkap] = useState<string | null>(null);
  const [infoId, setInfoId] = useState<string | null>(null);
  const [fokus, setFokus] = useState<{ flik: string; id: string } | null>(null);
  const [ritningFokus, setRitningFokus] = useState<string | null>(null);
  const [kommentarFokus, setKommentarFokus] = useState<string | null>(null);
  /** Räknas upp vid varje sparning av ritningen, även egna (för Placeringskommentarer). */
  const [ritningSparad, setRitningSparad] = useState(0);
  const [valdKontroll, setValdKontroll] = useState<Record<string, Kontroll | null>>({});
  // Vilka listor och texter som är hämtade, så att livesynken vet vad som ska uppdateras.
  const hamtadeListor = useRef<Set<string>>(new Set());
  const hamtadeTexter = useRef<Set<string>>(new Set());
  const [narvaro, setNarvaro] = useState<Narvarande[]>([]);
  const [status, setStatus] = useState<"ansluten" | "ateransluter" | "frankopplad">("ateransluter");
  const [blinkar, setBlinkar] = useState<Blink[]>([]);
  const [fel, setFel] = useState<string | null>(null);
  /** Flikmenyn som utfällbar panel (mobil och padda stående). */
  const [menyOppen, setMenyOppen] = useState(false);
  useEffect(() => setMenyOppen(false), [flik]);
  const listorRef = useRef(listor);
  listorRef.current = listor;
  const [oppnaGrupper, setOppnaGrupper] = useState<Set<string>>(
    () => new Set(["Projekt", "Status", hittaFlik(flik)?.grupp.namn ?? "Komponenter & Listor"]),
  );

  const hamtaAllt = useCallback(async () => {
    try {
      const [p, k, a, t, d] = await Promise.all([
        api<Projekt>(`/api/projekt/${projektId}`),
        api<Komponent[]>(`/api/projekt/${projektId}/komponenter`),
        api<AttGora[]>(`/api/projekt/${projektId}/att-gora`),
        api<Anteckningar>(`/api/projekt/${projektId}/anteckningar`),
        api<ListDef[]>(`/api/listdefinitioner`),
      ]);
      setProjekt(p);
      setKomponenter(k);
      setKomponenterHamtade(true);
      setAttGora(a);
      setAnteckningar(t);
      setListdefinitioner(d);
      setFel(null);
      api<Kataloger>(`/api/kataloger`).then(setKataloger).catch(() => { /* bara förslag */ });
      // Översikten visar egenkontroller och anmärkningar, så de hämtas alltid. Övriga listor hämtas när de öppnas.
      const listIds = new Set(["egenkontroll", "anmarkningar", ...hamtadeListor.current]);
      const listSvar = await Promise.all([...listIds].map(async (id) => [id, await api<ListRad[]>(`/api/projekt/${projektId}/listor/${id}`)] as const));
      setListor(Object.fromEntries(listSvar));
      listIds.forEach((id) => hamtadeListor.current.add(id));
      const textSvar = await Promise.all([...hamtadeTexter.current].map(async (n) => [n, await api<Anteckningar>(`/api/projekt/${projektId}/texter/${n}`)] as const));
      if (textSvar.length) setTexter(Object.fromEntries(textSvar));
    } catch (e) {
      setFel((e as Error).message);
    }
  }, [projektId]);

  // Efter en komplettering från fil kan allt i projektet ha ändrats: hämta om allt och be öppna vyer läsa om sitt.
  const uppdateraEfterKomplettering = useCallback(() => {
    void hamtaAllt();
    setRitningVersion((v) => v + 1);
    setKontrollVersion((v) => v + 1);
    setRitbordVersion((v) => v + 1);
    setFilVersion((v) => v + 1);
    setStatusVersion((v) => v + 1);
    setDokumentVersion((v) => Object.fromEntries([...new Set([...Object.keys(v), "funktionstext", "driftkort"])].map((k) => [k, (v[k] ?? 0) + 1])));
    void hamtaSkapRef.current();
  }, [hamtaAllt]);
  const uppdateraEfterKompletteringRef = useRef(uppdateraEfterKomplettering);
  uppdateraEfterKompletteringRef.current = uppdateraEfterKomplettering;

  const hamtaLogg = useCallback(async () => {
    try {
      setLogg(await api<Logg[]>(`/api/projekt/${projektId}/andringslogg?antal=20`));
      setLoggVersion((v) => v + 1);
    } catch {
      /* loggen är inte kritisk */
    }
  }, [projektId]);

  // Loggen hämtas om en kort stund efter en ändring, så att flera ändringar ger en hämtning.
  const loggTimer = useRef<number | undefined>(undefined);
  const hamtaLoggSnart = useCallback(() => {
    window.clearTimeout(loggTimer.current);
    loggTimer.current = window.setTimeout(hamtaLogg, 400);
  }, [hamtaLogg]);

  const blinka = useCallback((radId: string, nyckel: string, farg: string) => {
    const b: Blink = { radId, nyckel, farg, tid: Date.now() };
    setBlinkar((lista) => [...lista.filter((x) => !(x.radId === radId && x.nyckel === nyckel)), b]);
    window.setTimeout(() => setBlinkar((lista) => lista.filter((x) => x !== b)), 1800);
  }, []);

  const lagg = useCallback((k: Komponent) => {
    setKomponenter((lista) => {
      const i = lista.findIndex((x) => x.id === k.id);
      if (i === -1) return [...lista, k];
      if (lista[i]!.version > k.version) return lista;
      const kopia = [...lista];
      kopia[i] = k;
      return kopia;
    });
  }, []);

  const laggAttGora = useCallback((a: AttGora) => {
    setAttGora((lista) => {
      const i = lista.findIndex((x) => x.id === a.id);
      if (i === -1) return [...lista, a];
      if (lista[i]!.version > a.version) return lista;
      const kopia = [...lista];
      kopia[i] = a;
      return kopia;
    });
  }, []);

  const laggListRad = useCallback((lista: string, rad: ListRad): ListRad | null => {
    let fore: ListRad | null = null;
    setListor((alla) => {
      const nuvarande = alla[lista];
      if (!nuvarande) return alla;
      const i = nuvarande.findIndex((x) => x.id === rad.id || (rad.komponentId !== null && x.komponentId === rad.komponentId));
      if (i === -1) return { ...alla, [lista]: [...nuvarande, rad] };
      fore = nuvarande[i]!;
      if (fore.version > rad.version) return alla;
      const kopia = [...nuvarande];
      kopia[i] = rad;
      return { ...alla, [lista]: kopia };
    });
    return fore;
  }, []);

  const listaAndrad = useCallback((h: ListaHandelse) => {
    // Projektets namn, nummer eller kund har ändrats (eller projektet arkiverats) av någon.
    if (h.lista === "projekt") { const p = h.rad as Projekt; setProjekt((f) => (f ? { ...f, ...p } : p)); return; }
    if (h.lista.startsWith("lista:")) {
      const id = h.lista.slice(6);
      if (id.startsWith("kontroll-")) setKontrollVersion((v) => v + 1);
      const rad = h.rad as ListRad;
      if (h.typ === "borttagen") setListor((alla) => (alla[id] ? { ...alla, [id]: alla[id]!.filter((x) => x.id !== rad.id) } : alla));
      else if (hamtadeListor.current.has(id)) {
        const fore = listorRef.current[id]?.find((x) => x.id === rad.id || (rad.komponentId !== null && x.komponentId === rad.komponentId));
        laggListRad(id, rad);
        if (h.avId !== mig.id) {
          const radId = rad.komponentId ?? rad.id;
          for (const nyckel of Object.keys(rad.data)) {
            if ((fore?.data[nyckel] ?? "") !== rad.data[nyckel]) blinka(radId, nyckel, fargFor(h.avId));
          }
        }
      }
    } else if (h.lista.startsWith("text:")) {
      const nyckel = h.lista.slice(5);
      if (h.avId !== mig.id) setTexter((t) => ({ ...t, [nyckel]: h.rad as Anteckningar }));
    } else if (h.lista.startsWith("dokument:")) {
      const typ = h.lista.slice(9);
      if (h.avId !== mig.id) setDokumentVersion((v) => ({ ...v, [typ]: (v[typ] ?? 0) + 1 }));
    } else if (h.lista === "kontroller") {
      if (h.avId !== mig.id) setKontrollVersion((v) => v + 1);
    } else if (h.lista === "skap") {
      void hamtaSkapRef.current();
    } else if (h.lista === "ritbord") {
      if (h.avId !== mig.id) setRitbordVersion((v) => v + 1);
    } else if (h.lista === "ritning") {
      if (h.avId !== mig.id) setRitningVersion((v) => v + 1);
      setRitningSparad((v) => v + 1);
    } else if (h.lista === "filer") {
      if (h.avId !== mig.id) setFilVersion((v) => v + 1);
    } else if (h.lista === "attGora") {
      const rad = h.rad as AttGora;
      if (h.typ === "borttagen") setAttGora((l) => l.filter((x) => x.id !== rad.id));
      else {
        laggAttGora(rad);
        if (h.typ === "andrad" && h.avId !== mig.id) blinka(rad.id, "text", fargFor(h.avId));
      }
    } else if (h.lista === "anteckningar" && h.avId !== mig.id) {
      setAnteckningar(h.rad as Anteckningar);
    } else if (h.lista === "projektStatus" && h.avId !== mig.id) {
      setStatusVersion((v) => v + 1);
    } else if (h.lista === "komplettering") {
      uppdateraEfterKompletteringRef.current();
    }
    hamtaLoggSnart();
  }, [laggAttGora, laggListRad, blinka, hamtaLoggSnart, mig.id]);

  useEffect(() => {
    void hamtaAllt();
    void hamtaLogg();
    const koppla = anslutTillProjekt(projektId, hamtaToken, {
      komponentSkapad: (h: KomponentHandelse) => { lagg(h.komponent); hamtaLoggSnart(); },
      komponentAndrad: (h: KomponentHandelse) => {
        lagg(h.komponent);
        if (h.avId !== mig.id && h.falt) blinka(h.komponent.id, h.falt, fargFor(h.avId));
        hamtaLoggSnart();
      },
      komponentBorttagen: (h: KomponentHandelse) => {
        setKomponenter((lista) => lista.filter((x) => x.id !== h.komponent.id));
        hamtaLoggSnart();
      },
      narvaro: setNarvaro,
      listaAndrad,
      ateransluten: () => { void hamtaAllt(); void hamtaLogg(); },
      status: setStatus,
    });
    return () => { koppla(); window.clearTimeout(loggTimer.current); };
  }, [projektId, hamtaToken, mig.id, hamtaAllt, hamtaLogg, hamtaLoggSnart, lagg, blinka, listaAndrad]);

  // ---- Att göra ----
  const [attGoraUte, setAttGoraUte] = useState(() => { try { return localStorage.getItem("pv.attGoraUte") === "1"; } catch { return false; } });
  useEffect(() => { try { localStorage.setItem("pv.attGoraUte", attGoraUte ? "1" : "0"); } catch { /* bara bekvämlighet */ } }, [attGoraUte]);
  const [popFlik, setPopFlik] = useState<PopFlik>(() => { try { const v = localStorage.getItem("pv.popFlik"); return v === "anteckningar" || v === "kommentarer" ? v : "lista"; } catch { return "lista"; } });
  const oppnaPopUt = (f: PopFlik) => { setPopFlik(f); setAttGoraUte(true); try { localStorage.setItem("pv.popFlik", f); } catch { /* */ } };
  const andraAttGora = async (rad: AttGora, falt: AttGoraFalt, varde: string) => {
    const fore = rad;
    const bool = varde === "true";
    laggAttGora(falt === "text" ? { ...rad, text: varde } : falt === "kommentar" ? { ...rad, kommentar: varde } : falt === "klar" ? { ...rad, klar: bool, pagaende: bool ? false : rad.pagaende } : { ...rad, pagaende: bool });
    try {
      laggAttGora(await api<AttGora>(`/api/projekt/${projektId}/att-gora/${rad.id}`, {
        method: "PATCH", body: skicka({ falt, varde, version: rad.version }),
      }));
    } catch (e) {
      setAttGora((l) => l.map((x) => (x.id === fore.id ? fore : x)));
      visaMeddelande(e instanceof ApiFel && e.status === 409
        ? "Någon annan ändrade raden samtidigt. Gör om din ändring."
        : `Ändringen kunde inte sparas: ${(e as Error).message}`);
      if (e instanceof ApiFel && e.status === 409) void hamtaAllt();
    }
  };
  const nyAttGora = async () => {
    try {
      laggAttGora(await api<AttGora>(`/api/projekt/${projektId}/att-gora`, { method: "POST", body: skicka({ text: "" }) }));
    } catch (e) {
      visaMeddelande(`Raden kunde inte skapas: ${(e as Error).message}`);
    }
  };
  /** Fria listor (t.ex. Kraftberäkning): ny ordning på raderna. */
  const flyttaLista = async (listaId: string, ids: string[]) => {
    const fore = listor[listaId];
    setListor((alla) => alla[listaId] ? { ...alla, [listaId]: alla[listaId]!.map((x) => ({ ...x, ordning: ids.indexOf(x.id) + 1 || x.ordning })) } : alla);
    try {
      const svar = await api<ListRad[]>(`/api/projekt/${projektId}/listor/${listaId}/ordning`, { method: "PUT", body: skicka({ ids }) });
      setListor((alla) => ({ ...alla, [listaId]: svar }));
    } catch (e) {
      if (fore) setListor((alla) => ({ ...alla, [listaId]: fore }));
      visaMeddelande(`Ordningen kunde inte sparas: ${(e as Error).message}`);
    }
  };
  const flyttaAttGora = async (ids: string[]) => {
    const fore = attGora;
    setAttGora((l) => l.map((x) => ({ ...x, ordning: ids.indexOf(x.id) + 1 || x.ordning })));
    try {
      const svar = await api<AttGora[]>(`/api/projekt/${projektId}/att-gora/ordning`, { method: "PUT", body: skicka({ ids }) });
      setAttGora(svar);
    } catch (e) {
      setAttGora(fore);
      visaMeddelande(`Ordningen kunde inte sparas: ${(e as Error).message}`);
    }
  };
  const taBortAttGora = async (ids: string[]) => {
    const res = await Promise.allSettled(ids.map((id) => api(`/api/projekt/${projektId}/att-gora/${id}`, { method: "DELETE" })));
    setAttGora((l) => l.filter((x) => !ids.includes(x.id)));
    if (res.some((r) => r.status === "rejected")) { visaMeddelande("Några rader kunde inte tas bort."); void hamtaAllt(); }
  };

  // ---- Listor från den gemensamma listmotorn ----
  const vald = hittaFlik(flik);
  const kontrollTyp = vald?.flik.kontroll;
  const aktivKontroll = kontrollTyp ? valdKontroll[kontrollTyp] ?? null : null;
  // ---- Apparatskåp (delas av Apparatskåp, Kraftberäkning och Modulbeläggning) ----
  const arSkapFlik = flik === "apparatskap" || flik === "kraftberakning" || flik === "modulbelaggning";
  const hamtaSkap = async (): Promise<Skap[]> => {
    try {
      const lista = await api<Skap[]>(`/api/projekt/${projektId}/skap`);
      setSkapLista(lista);
      setValtSkap((v) => (v && lista.some((x) => x.id === v) ? v : lista[0]?.id ?? null));
      return lista;
    } catch (e) {
      visaMeddelande(`Skåpen kunde inte hämtas: ${(e as Error).message}`);
      return [];
    }
  };
  const hamtaSkapRef = useRef(hamtaSkap);
  hamtaSkapRef.current = hamtaSkap;
  // Skåpen behövs också som snabbval i Ansluts till (Komponenter och placeringsritningen).
  const behoverSkap = arSkapFlik || flik === "bestallningslista" || flik === "komponenter" || flik === "placeringsritningar";
  useEffect(() => { if (behoverSkap && skapLista === null) void hamtaSkap(); }, [behoverSkap]);
  const aktivtSkap = skapLista?.find((x) => x.id === valtSkap) ?? null;
  // Produktregistret: dess aktiva produkter är förslagen i fältet Produkt (Komponenter och placeringsritningen).
  const produktregister = useProduktregister();
  const produktKataloger = useMemo(() => {
    const aktiva = (produktregister.data?.produkter ?? []).filter((x) => !x.utgatt).map(produktNamn).filter(Boolean);
    return aktiva.length ? { ...kataloger, produkttyp: aktiva } : kataloger;
  }, [kataloger, produktregister.data]);
  const anslutsTillForslag = useMemo(() => anslutForslag(komponenter,
    (skapLista ?? []).map((s) => (s.beteckning || s.namn || "").trim()).filter(Boolean)), [komponenter, skapLista]);
  const uppdateraSkap = (s: Skap) => setSkapLista((l) => l?.map((x) => (x.id === s.id ? s : x)) ?? l);

  const riskVariant = vald?.flik.risk;
  const listId = vald?.flik.lista ?? (riskVariant ? `risk-${riskVariant}`
    : aktivKontroll ? `kontroll-${aktivKontroll.id}`
    : flik === "kraftberakning" && valtSkap ? `kraft-${valtSkap}`
    // Beställningslistans egna produkter visas i listmotorn under den uträknade listan.
    : flik === "bestallningslista" ? "bestallning" : undefined);
  const textNyckel = vald?.flik.text ?? (vald?.flik.risk ? `risk-${vald.flik.risk}`
    : flik === "teknisk-beskrivning" || flik === "projekteringsintyg" || flik === "egenkontrollplan" ? flik
    // Projekteringsegenkontrollen visar projekteringsledare och projektör från projekteringsintyget.
    : flik === "projekteringsegenkontroll" ? "projekteringsintyg" : undefined);

  // Listor som fliken behöver hämtas första gången de används. Ritningen visar egenkontroll och kabellängd.
  const behovdaListor = listId === "modbus" || listId === "modbusrtu" ? "modbus,modbusrtu"
    : listId ? listId
    : flik === "placeringsritningar" ? "egenkontroll,installationslista"
    : flik === "hinder" ? "forhinder,hinder"
    : flik === "bestallningslista" ? "modbusrtu,installationslista,bestallning" : "";
  useEffect(() => {
    for (const id of behovdaListor.split(",").filter(Boolean)) {
      if (hamtadeListor.current.has(id)) continue;
      hamtadeListor.current.add(id);
      api<ListRad[]>(`/api/projekt/${projektId}/listor/${id}`)
        .then((rader) => setListor((alla) => ({ ...alla, [id]: rader })))
        .catch((e) => { hamtadeListor.current.delete(id); visaMeddelande(`Listan kunde inte hämtas: ${(e as Error).message}`); });
    }
  }, [behovdaListor, projektId, visaMeddelande]);

  // Utskrifternas huvud och fot: projektets dokumentuppgifter, status och datum.
  const dokVersion = (dokumentVersion.dokumenthuvud ?? 0) + (dokumentVersion.driftkortsidfot ?? 0);
  /** Räknas upp när dokumentuppgifterna är lästa, så att ritningshuvudet (nytt utseende) visar dem. */
  const [huvudLast, setHuvudLast] = useState(0);
  useEffect(() => {
    void laddaDokumentUppgifter(projektId, projekt).then(() => setHuvudLast((v) => v + 1)).catch(() => undefined);
  }, [projektId, projekt, dokVersion]);
  const huvud = useMemo(() => huvudUppgifter({ titel: "", projekt }), [projekt, huvudLast]);

  // Kraftberäkning och Mätplan: laster/mätare i Komponenter som saknas läggs till varje gång listan öppnas.
  const hamtarFran = listId ? (listId.startsWith("kraft-") ? "kraft" : listdefinitioner.find((d) => d.id === listId)?.hamtar ?? null) : null;
  const listanLaddad = !!(listId && listor[listId]);
  useEffect(() => {
    if (!listId || !hamtarFran || !listanLaddad || !ratt.skriva) return;
    api<ListRad[]>(`/api/projekt/${projektId}/listor/${listId}/hamta-komponenter`, { method: "POST" })
      .then((nya) => {
        for (const r of nya) laggListRad(listId, r);
        if (nya.length) visaMeddelande(`${nya.length} ${hamtarFran === "kraft" ? "laster" : hamtarFran === "modbus" ? "Modbus-enheter" : hamtarFran === "gateways" ? "gateways" : "mätare"} hämtades från Komponenter.`);
      })
      .catch(() => { /* listan fungerar ändå */ });
  }, [listId, hamtarFran, listanLaddad, projektId]);

  useEffect(() => {
    if (!textNyckel || hamtadeTexter.current.has(textNyckel)) return;
    hamtadeTexter.current.add(textNyckel);
    api<Anteckningar>(`/api/projekt/${projektId}/texter/${textNyckel}`)
      .then((t) => setTexter((alla) => ({ ...alla, [textNyckel]: t })))
      .catch((e) => { hamtadeTexter.current.delete(textNyckel); visaMeddelande(`Texten kunde inte hämtas: ${(e as Error).message}`); });
  }, [textNyckel, projektId, visaMeddelande]);

  const hamtaLista = async (id: string) => {
    try {
      const rader = await api<ListRad[]>(`/api/projekt/${projektId}/listor/${id}`);
      setListor((alla) => ({ ...alla, [id]: rader }));
    } catch { /* nästa ändring hämtar igen */ }
  };

  const andraLista = async (def: ListDef, visad: VisadRad, falt: string, varde: string) => {
    const rader = listor[def.id] ?? [];
    const befintlig = def.kopplad ? rader.find((r) => r.komponentId === visad.id) : rader.find((r) => r.id === visad.id);
    if (!def.kopplad && !befintlig) return;
    const url = def.kopplad
      ? `/api/projekt/${projektId}/listor/${def.id}/komponent/${visad.id}`
      : `/api/projekt/${projektId}/listor/${def.id}/${visad.id}`;
    if (befintlig) laggListRad(def.id, { ...befintlig, data: { ...befintlig.data, [falt]: varde } });
    try {
      laggListRad(def.id, await api<ListRad>(url, { method: "PATCH", body: skicka({ falt, varde, version: befintlig?.version ?? 0 }) }));
    } catch (e) {
      visaMeddelande(e instanceof ApiFel && e.status === 409
        ? "Någon annan ändrade raden samtidigt. Raden är uppdaterad, gör om din ändring."
        : `Ändringen kunde inte sparas: ${(e as Error).message}`);
      void hamtaLista(def.id);
    }
  };

  /** Ändrar ett fält på en rad i en fri lista med radens egen version, och returnerar den sparade raden. */
  const andraRad = async (lista: string, rad: ListRad, falt: string, varde: string): Promise<ListRad | null> => {
    laggListRad(lista, { ...rad, data: { ...rad.data, [falt]: varde } });
    try {
      const ny = await api<ListRad>(`/api/projekt/${projektId}/listor/${lista}/${rad.id}`, { method: "PATCH", body: skicka({ falt, varde, version: rad.version }) });
      laggListRad(lista, ny);
      return ny;
    } catch (e) {
      visaMeddelande(e instanceof ApiFel && e.status === 409
        ? "Någon annan ändrade raden samtidigt. Raden är uppdaterad, gör om din ändring."
        : `Ändringen kunde inte sparas: ${(e as Error).message}`);
      void hamtaLista(lista);
      return null;
    }
  };

  /** Nya rader med ifyllda fält (t.ex. kontrollpunkter i ett avsnitt). */
  const nyaRader = async (lista: string, nya: Record<string, string>[]): Promise<ListRad[]> => {
    try {
      const svar = await api<ListRad[]>(`/api/projekt/${projektId}/listor/${lista}/flera`, { method: "POST", body: skicka(nya) });
      for (const r of svar) laggListRad(lista, r);
      return svar;
    } catch (e) {
      visaMeddelande(`Raden kunde inte skapas: ${(e as Error).message}`);
      return [];
    }
  };

  const nyListRad = async (def: ListDef) => {
    try {
      laggListRad(def.id, await api<ListRad>(`/api/projekt/${projektId}/listor/${def.id}`, { method: "POST" }));
    } catch (e) {
      visaMeddelande(`Raden kunde inte skapas: ${(e as Error).message}`);
    }
  };

  const taBortListRader = async (def: ListDef, ids: string[]) => {
    const res = await Promise.allSettled(ids.map((id) => api(`/api/projekt/${projektId}/listor/${def.id}/${id}`, { method: "DELETE" })));
    setListor((alla) => ({ ...alla, [def.id]: (alla[def.id] ?? []).filter((x) => !ids.includes(x.id)) }));
    if (res.some((r) => r.status === "rejected")) { visaMeddelande("Några rader kunde inte tas bort."); void hamtaLista(def.id); }
  };

  /** Lägger till rader i Modbus för komponenter med signaltyp Modbus som inte redan finns där. */
  const hamtaModbusKomponenter = async () => {
    const finns = new Set((listor.modbus ?? []).map((r) => r.data.beteckning ?? ""));
    const nya = komponenter.filter((k) => k.signaltyp.toLowerCase().includes("modbus") && !finns.has(k.id))
      .sort((a, b) => a.beteckning.localeCompare(b.beteckning, "sv", { numeric: true }));
    if (!nya.length) { visaMeddelande("Alla komponenter med signaltyp Modbus finns redan i listan."); return; }
    try {
      await api(`/api/projekt/${projektId}/listor/modbus/flera`, { method: "POST", body: skicka(nya.map((k) => ({ beteckning: k.id }))) });
      visaMeddelande(`${nya.length} komponenter tillagda.`);
    } catch (e) { visaMeddelande(`Komponenterna kunde inte läggas till: ${(e as Error).message}`); }
  };

  /** Modbus: alla RTU-enheter får nya slavadresser per gateway (10, 11, 12 …). Ändringarna kommer via livesynken. */
  const numreraSlavadresser = async () => {
    if (!window.confirm("Numrera om alla slavadresser?\n\nVarje gateway börjar på 10 och räknar uppåt (10, 11, 12 …), port för port i beteckningsordning. Enheter utan adress får annars automatiskt nästa lediga när listan öppnas.\n\nEnheter som redan är inställda på plats måste ställas om om deras adress ändras.")) return;
    try {
      const svar = await api<{ andrade: number }>(`/api/projekt/${projektId}/listor/modbus/slavadresser`, { method: "POST" });
      visaMeddelande(svar.andrade ? `${svar.andrade} slavadresser ändrades.` : "Alla slavadresser var redan i ordning.");
    } catch (e) { visaMeddelande(`Slavadresserna kunde inte numreras: ${(e as Error).message}`); }
  };

  const sparaText = async (nyckel: string, text: string) => {
    const t = await api<Anteckningar>(`/api/projekt/${projektId}/texter/${nyckel}`, { method: "PUT", body: skicka({ text }) });
    setTexter((alla) => ({ ...alla, [nyckel]: t }));
  };

  // ---- Anteckningar ----
  const sparaAnteckningar = async (text: string) => {
    setAnteckningar(await api<Anteckningar>(`/api/projekt/${projektId}/anteckningar`, { method: "PUT", body: skicka({ text }) }));
  };

  const andra = async (k: Komponent, falt: keyof Komponent & string, varde: string) => {
    const fore = k;
    if (falt === "signaler") {
      // I/O-punkterna skickas som JSON; visa dem direkt med ny sammanfattning.
      const lista = JSON.parse(varde) as Signal[];
      lagg({ ...k, signaler: lista, signaltyp: sammanfatta(lista) });
    } else lagg({ ...k, [falt]: varde });
    try {
      const svar = await api<Komponent>(`/api/projekt/${projektId}/komponenter/${k.id}`, {
        method: "PATCH",
        body: skicka({ falt, varde, version: k.version }),
      });
      lagg(svar);
    } catch (e) {
      if (e instanceof ApiFel && e.status === 409) {
        const aktuell = (e.data as { komponent?: Komponent })?.komponent;
        if (aktuell) setKomponenter((l) => l.map((x) => (x.id === aktuell.id ? aktuell : x)));
        visaMeddelande("Någon annan ändrade raden samtidigt. Raden är uppdaterad, gör om din ändring.");
      } else {
        setKomponenter((l) => l.map((x) => (x.id === fore.id ? fore : x)));
        visaMeddelande(`Ändringen kunde inte sparas: ${(e as Error).message}`);
      }
    }
  };

  const ny = async () => {
    try {
      const k = await api<Komponent>(`/api/projekt/${projektId}/komponenter`, { method: "POST", body: skicka({}) });
      lagg(k);
    } catch (e) {
      visaMeddelande(`Raden kunde inte skapas: ${(e as Error).message}`);
    }
  };

  /** Skapar komponenter med ifyllda fält (t.ex. gateways). */
  const skapaKomponenter = async (lista: Partial<Record<keyof Komponent, string>>[]) => {
    let fel = 0;
    for (const data of lista) {
      try { lagg(await api<Komponent>(`/api/projekt/${projektId}/komponenter`, { method: "POST", body: skicka(data) })); }
      catch { fel++; }
    }
    visaMeddelande(fel ? `${fel} komponenter kunde inte skapas.` : lista.length === 1 ? `${lista[0]!.beteckning ?? "Komponenten"} är skapad.` : `${lista.length} komponenter skapade.`);
  };

  const taBort = async (ids: string[]) => {
    const resultat = await Promise.allSettled(
      ids.map((id) => api(`/api/projekt/${projektId}/komponenter/${id}`, { method: "DELETE" })),
    );
    setKomponenter((l) => l.filter((x) => !ids.includes(x.id)));
    const misslyckade = resultat.filter((r) => r.status === "rejected").length;
    visaMeddelande(misslyckade ? `${misslyckade} rader kunde inte tas bort.` : `${ids.length} rader borttagna.`);
    if (misslyckade) void hamtaAllt();
  };

  const kontrollDef = listdefinitioner.find((d) => d.id === "kontroll");
  const kraftDef = listdefinitioner.find((d) => d.id === "kraft");
  const listDef = !listId ? undefined
    : aktivKontroll && kontrollDef
      ? { ...kontrollDef, id: listId, namn: aktivKontroll.namn, ingress: aktivKontroll.beskrivning || kontrollDef.ingress }
      : flik === "kraftberakning" && kraftDef && aktivtSkap
        ? { ...kraftDef, id: listId, namn: `Kraftberäkning ${aktivtSkap.namn}` }
        : listdefinitioner.find((d) => d.id === listId);
  /** Från Komponentinformation: gå till fliken och visa komponentens rad. */
  const gaTill = (malFlik: string, komponentId: string) => {
    const grupp = hittaFlik(malFlik)?.grupp.namn;
    if (grupp) setOppnaGrupper((g) => new Set(g).add(grupp));
    setFokus({ flik: malFlik, id: komponentId });
    window.setTimeout(() => setFokus((f) => (f?.id === komponentId ? null : f)), 3500);
    if (malFlik === "placeringsritningar") setRitningFokus(komponentId);
    onFlik(malFlik);
  };
  const fokusHar = fokus && fokus.flik === flik ? fokus.id : null;
  /** Från Placeringskommentarer: öppna placeringsritningen och visa kommentaren. */
  const visaKommentar = (id: string) => {
    const grupp = hittaFlik("placeringsritningar")?.grupp.namn;
    if (grupp) setOppnaGrupper((g) => new Set(g).add(grupp));
    setKommentarFokus(id);
    onFlik("placeringsritningar");
  };

  const listVy = (inbaddad: boolean) => listDef && vald ? (
    <ListVy
      key={listDef.id}
      def={listDef}
      grupp={vald.grupp.namn}
      rader={listor[listDef.id]}
      komponenter={komponenter}
      projekt={projekt}
      blinkar={blinkar}
      lasläge={!skrivbar}
      onAndra={(r, falt, v) => void andraLista(listDef, r, falt, v)}
      onNy={() => void nyListRad(listDef)}
      onTaBort={(ids) => void taBortListRader(listDef, ids)}
      onFlytta={(ids) => void flyttaLista(listDef.id, ids)}
      onAndraKomponent={(k, f, v) => void andra(k, f, v)}
      onExcel={() => void laddaNer(`/api/projekt/${projektId}/listor/${listDef.id}/excel`, `${listDef.namn}.xlsx`).catch((e) => visaMeddelande((e as Error).message))}
      onFlik={onFlik}
      inbaddad={inbaddad}
      utanUtskrift={!!riskVariant}
      kataloger={kataloger}
      forslagExtra={listDef.id === "modbus" ? { slinga: (listor.modbusrtu ?? []).map((g) => (g.data.namn ?? "").trim()).filter(Boolean) } : undefined}
      extraKnappar={listDef.id === "modbus" && skrivbar ? (
        <>
          <button className="knapp" onClick={() => void hamtaModbusKomponenter()}>Hämta Modbus-komponenter</button>
          <button className="knapp" title="Alla Modbus RTU-enheter får nya slavadresser: 10, 11, 12 … per gateway, port för port i beteckningsordning"
            onClick={() => void numreraSlavadresser()}>Numrera om slavadresser…</button>
        </>
      ) : listDef.id === "byggvarubedomning" || listDef.id === "sundahus" ? (
        <ByggvaruKnappar
          lista={listDef.id} projektId={projektId} rader={listor[listDef.id]} lasläge={!skrivbar}
          kanRedigeraKatalog={!!ratt.hanteraMallar} visaMeddelande={visaMeddelande}
        />
      ) : undefined}
      onInfo={setInfoId}
      fokusId={fokusHar}
    />
  ) : <p className="dampad">Hämtar…</p>;
  const skrivbar = ratt.skriva;

  return (
    <div className="arbetsyta">
      {menyOppen && <div className="menyskugga" onClick={() => setMenyOppen(false)} aria-hidden="true" />}
      <nav className={`sidnav${menyOppen ? " oppen" : ""}`} aria-label="Flikar"
        onClick={(e) => { if ((e.target as Element).closest(".flik, .tillbaka")) setMenyOppen(false); }}>
        <button className="tillbaka" onClick={onTillbaka}>← Alla projekt</button>
        {NAVIGERING.map((g) => {
          const oppen = oppnaGrupper.has(g.namn);
          return (
            <div key={g.namn} className={`grupp ${oppen ? "oppen" : ""}`}>
              <button
                className="grupp-knapp" aria-expanded={oppen}
                onClick={() => setOppnaGrupper((s) => { const n = new Set(s); if (n.has(g.namn)) n.delete(g.namn); else n.add(g.namn); return n; })}
              >
                <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                {g.namn}
              </button>
              {oppen && (
                <div className="flikar">
                  {delaUpp(g.flikar).map((del) => {
                    const flikKnapp = (f: Flik) => (
                      <button key={f.id} className={`flik ${del.mapp ? "i-mapp" : ""} ${f.klar ? "" : "planerad"} ${flik === f.id ? "aktiv" : ""}`} onClick={() => onFlik(f.id)}>
                        {f.namn}
                        {!f.klar && <span className="fas">Fas {f.fas}</span>}
                      </button>
                    );
                    if (!del.mapp) return del.flikar.map(flikKnapp);
                    const nyckel = `${g.namn}/${del.mapp}`;
                    const mappOppen = oppnaGrupper.has(nyckel) || del.flikar.some((f) => f.id === flik);
                    return (
                      <div key={nyckel} className={`undergrupp ${mappOppen ? "oppen" : ""}`}>
                        <button
                          className="undergrupp-knapp" aria-expanded={mappOppen}
                          onClick={() => setOppnaGrupper((s) => { const n = new Set(s); if (mappOppen) n.delete(nyckel); else n.add(nyckel); return n; })}
                        >
                          <svg className="chevron" viewBox="0 0 10 10" aria-hidden="true"><path d="M3 1l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>
                          {del.mapp}
                        </button>
                        {mappOppen && del.flikar.map(flikKnapp)}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>

      <main className="huvudyta">
        <div className="projekthuvud">
          <button className="menyknapp" aria-label="Meny: alla flikar" aria-expanded={menyOppen} onClick={() => setMenyOppen(true)}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
            <span>Meny</span>
          </button>
          <div className="projektnamn">
            <b>{projekt?.namn ?? "…"}</b>
            <span>{[projekt?.nummer, projekt?.kund].filter(Boolean).join(" · ")}</span>
          </div>
          {/* Ritningshuvud som på utskrifterna. Visas bara i det nya utseendet (stil.css). */}
          <dl className="ritningshuvud" aria-label="Handlingsuppgifter">
            <div><dt>Ansvarig</dt><dd>{huvud.ansvarig || "–"}</dd></div>
            <div><dt>Datum</dt><dd>{huvud.datum || "–"}</dd></div>
            <div><dt>Senast reviderad</dt><dd>{huvud.revidering || "–"}</dd></div>
            {huvud.status && <div className="rh-statusruta"><dd>{huvud.status}</dd></div>}
          </dl>
          <div className="narvaro" aria-label="I projektet nu">
            {narvaro.map((n) => (
              <span key={n.id} className="avatar" style={{ background: fargFor(n.id) }} title={`${n.namn}${n.id === mig.id ? " (du)" : ""}`}>
                {initialer(n.namn)}
              </span>
            ))}
            <span className={`synkstatus ${status}`}>
              {status === "ansluten" ? "Livesynk på" : status === "ateransluter" ? "Ansluter…" : "Frånkopplad"}
            </span>
          </div>
        </div>

        {fel && <p className="felruta">Projektet kunde inte hämtas: {fel}</p>}

        {flik === "komponenter" && (
          <KomponenterVy
            projektId={projektId} kanHanteraMallar={!!ratt.hanteraMallar} onUppdatera={() => void hamtaAllt()} visaMeddelande={visaMeddelande}
            onInfo={(k) => setInfoId(k.id)} fokusId={fokusHar}
            komponenter={komponenter} kataloger={produktKataloger} blinkar={blinkar} onAndra={andra} onNy={ny} onTaBort={taBort} lasläge={!ratt.skriva}
            anslutForslag={anslutsTillForslag} />
        )}
        {flik === "oversikt" && projekt && (
          <Oversikt
            projekt={projekt} komponenter={komponenter} attGora={attGora} anteckningar={anteckningar} logg={logg} narvaro={narvaro} onFlik={onFlik}
            egenkontroll={listor.egenkontroll} anmarkningar={listor.anmarkningar}
            kanKomplettera={!!ratt.hanteraMedlemmar} onKompletterat={uppdateraEfterKomplettering}
          />
        )}
        {flik === "andringslogg" && <LoggVy projektId={projektId} komponenter={komponenter} uppdaterad={loggVersion} />}
        {flik === "att-gora" && <AttGoraVy rader={attGora} blinkar={blinkar} onAndra={andraAttGora} onNy={nyAttGora} onTaBort={taBortAttGora} onFlytta={(ids) => void flyttaAttGora(ids)} lasläge={!ratt.skriva} onPopUt={() => oppnaPopUt("lista")} />}
        {flik === "projektstatus" && <ProjektStatusVy projektId={projektId} rattigheter={ratt} uppdaterad={statusVersion} visaMeddelande={visaMeddelande} />}
        {flik === "medlemmar" && <MedlemmarVy projektId={projektId} rattigheter={ratt} visaMeddelande={visaMeddelande} />}
        {flik === "anteckningar" && anteckningar && <AnteckningarVy key={projektId} anteckningar={anteckningar} onSpara={sparaAnteckningar} lasläge={!ratt.skriva} onPopUt={() => oppnaPopUt("anteckningar")} />}
        {flik === "placeringskommentarer" && <KommentarerVy projektId={projektId} projekt={projekt} uppdaterad={ritningSparad} onVisa={visaKommentar} onPopUt={() => oppnaPopUt("kommentarer")} lasläge={!skrivbar} visaMeddelande={visaMeddelande} />}
        {vald?.flik.lista && flik !== "signallista" && flik !== "modbus-rtu" && listVy(false)}
        {flik === "signallista" && (
          <SignallistaVy
            komponenter={komponenter} projekt={projekt} blinkar={blinkar} lasläge={!skrivbar} onAndra={andra}
            onExcel={() => void laddaNer(`/api/projekt/${projektId}/komponenter/signaler/excel`, "Signallista.xlsx").catch((e) => visaMeddelande((e as Error).message))}
            onInfo={setInfoId} fokusId={fokusHar}
          />
        )}
        {flik === "modbus-rtu" && vald && (
          <GatewayVy
            grupp={vald.grupp.namn} rubrik={vald.flik.namn} komponenter={komponenter} kataloger={kataloger}
            modbus={listor.modbus} lasläge={!skrivbar} onAndra={(k, f, v) => void andra(k, f, v)}
            onSkapa={skapaKomponenter} onInfo={setInfoId} onFlik={onFlik}
            aldre={listor.modbusrtu?.length ? (
              <section className="gw-aldre">
                <h2>Äldre slingor (fritext)</h2>
                <p className="dampad">Slingor som skrevs in innan gateways blev komponenter. De används bara där en enhet inte når någon gateway via Ansluts till. Skapa gateways (knappen ovan eller Ny gateway) och ta sedan bort raderna här.</p>
                {listVy(true)}
              </section>
            ) : undefined}
          />
        )}
        {flik === "bestallningslista" && vald && (
          <BestallningslistaVy
            grupp={vald.grupp.namn} rubrik={vald.flik.namn} projekt={projekt} komponenter={komponenter}
            skap={skapLista} gateways={listor.modbusrtu} installation={listor.installationslista} egna={listor.bestallning}
            egnaLista={listVy(true)} visaMeddelande={visaMeddelande}
          />
        )}
        {kontrollTyp && vald && (
          <KontrollerVy
            key={kontrollTyp}
            projektId={projektId}
            typ={kontrollTyp}
            grupp={vald.grupp.namn}
            rubrik={vald.flik.namn}
            valdId={aktivKontroll?.id ?? null}
            onVald={(_, k) => setValdKontroll((alla) => ({ ...alla, [kontrollTyp]: k }))}
            uppdaterad={kontrollVersion}
            skriva={skrivbar}
            hanteraMallar={!!ratt.hanteraMallar}
            visaMeddelande={visaMeddelande}
          >
            {kontrollTyp === "projektering" && aktivKontroll && listId ? (
              <ProjekteringsegenkontrollVy
                projekt={projekt}
                kontroll={aktivKontroll}
                rader={listor[listId]}
                lasläge={!skrivbar}
                intyg={texter.projekteringsintyg}
                onSparaIntyg={(t) => sparaText("projekteringsintyg", t)}
                onAndra={(rad, falt, varde) => andraRad(listId, rad, falt, varde)}
                onNyaPunkter={async (punkter) => { await nyaRader(listId, punkter); }}
                onTaBort={(ids) => { if (listDef) void taBortListRader(listDef, ids); }}
                onFlik={onFlik}
                visaMeddelande={visaMeddelande}
              />
            ) : listVy(true)}
          </KontrollerVy>
        )}
        {riskVariant && vald && (
          <RiskVy
            key={riskVariant}
            projektId={projektId}
            projekt={projekt}
            variant={riskVariant}
            grupp={vald.grupp.namn}
            rubrik={vald.flik.namn}
            text={texter[`risk-${riskVariant}`]}
            onSparaText={(t) => sparaText(`risk-${riskVariant}`, t)}
            def={listDef}
            rader={listId ? listor[listId] : undefined}
            lasläge={!skrivbar}
            visaMeddelande={visaMeddelande}
          >
            {listVy(true)}
          </RiskVy>
        )}
        {vald?.flik.text && textNyckel && (texter[textNyckel] ? (
          <AnteckningarVy
            key={`${projektId}-${textNyckel}`}
            anteckningar={texter[textNyckel]!}
            onSpara={(t) => sparaText(textNyckel, t)}
            lasläge={!skrivbar}
            grupp={vald.grupp.namn}
            rubrik={vald.flik.namn}
            ingress={textNyckel === "serviceinformation"
              ? "Information som serviceteknikern behöver: åtkomst, kontaktpersoner, larmhantering, särskilda förutsättningar. Sparas automatiskt."
              : "Övergripande information om projektet: omfattning, förutsättningar, kontaktpersoner och viktiga beslut. Sparas automatiskt."}
            onSkrivUt={(t) => skrivUt(vald.flik.namn, projekt, { typ: "text", text: t })}
            fore={textNyckel === "projektinformation" ? (
              <DokumentUppgifter projektId={projektId} projekt={projekt} lasläge={!skrivbar}
                uppdaterad={dokVersion} visaMeddelande={visaMeddelande} />
            ) : undefined}
          />
        ) : <p className="dampad">Hämtar…</p>)}
        {flik === "placeringsritningar" && !komponenterHamtade && <p className="dampad">Hämtar komponenter…</p>}
        {flik === "placeringsritningar" && komponenterHamtade && (
          <PlaceringsritningVy
            projektId={projektId}
            projekt={projekt}
            komponenter={komponenter}
            egenkontroll={listor.egenkontroll}
            installationslista={listor.installationslista}
            kataloger={produktKataloger}
            anslutForslag={anslutsTillForslag}
            uppdaterad={ritningVersion}
            fokusKomponent={ritningFokus}
            onFokusVisad={() => setRitningFokus(null)}
            fokusKommentar={kommentarFokus}
            onKommentarVisad={() => setKommentarFokus(null)}
            onVisaKomponent={setInfoId}
            lasläge={!skrivbar}
            laggKomponent={lagg}
            taBortKomponentLokalt={(id) => setKomponenter((l) => l.filter((x) => x.id !== id))}
            andraLista={async (lista, komponentId, falt, varde) => {
              const def = listdefinitioner.find((d) => d.id === lista);
              if (def) await andraLista(def, { id: komponentId } as VisadRad, falt, varde);
            }}
            visaMeddelande={visaMeddelande}
          />
        )}
        {arSkapFlik && vald && (
          <>
            <div className="brodsmula">{vald.grupp.namn}</div>
            <h1>{vald.flik.namn}</h1>
            <p className="ingress">
              {flik === "apparatskap" && "Grundinformation, ledningsfärger, komponenter i skåpet och specifikation per skåp. Sparas automatiskt."}
              {flik === "kraftberakning" && "Strömmen per fas för det som matas från skåpet. Summan per fas visas längst ned."}
              {flik === "modulbelaggning" && "CPU1 och I/O-kort per skåp. Dra signaler från listan till vänster till en kanal. Grön = kopplad, röd = samma komponent kopplad på flera ställen. Markera en kanal och tryck Delete för att koppla loss."}
              {" "}Skåpen är desamma i Apparatskåp, Kraftberäkning och Modulbeläggning.
            </p>
            <SkapValjare
              projektId={projektId} skap={skapLista} valtId={valtSkap} onVal={setValtSkap}
              onUppdatera={hamtaSkap} lasläge={!skrivbar} visaMeddelande={visaMeddelande}
            />
            {skapLista === null ? <p className="dampad">Hämtar…</p> : !aktivtSkap ? (
              <p className="tomruta">Inga apparatskåp i projektet än. {skrivbar && "Klicka på Nytt skåp för att börja."}</p>
            ) : flik === "apparatskap" ? (
              <ApparatskapVy
                key={aktivtSkap.id} projektId={projektId} projekt={projekt} skap={aktivtSkap} komponenter={komponenter}
                lasläge={!skrivbar} onSparat={uppdateraSkap} onKonflikt={() => void hamtaSkap()} visaMeddelande={visaMeddelande}
              />
            ) : flik === "modulbelaggning" ? (
              <ModulbelaggningVy
                key={aktivtSkap.id} projektId={projektId} projekt={projekt} skap={aktivtSkap} allaSkap={skapLista}
                komponenter={komponenter} lasläge={!skrivbar} onSparat={uppdateraSkap} onKonflikt={() => void hamtaSkap()}
                visaMeddelande={visaMeddelande}
              />
            ) : (
              <>
                {listVy(true)}
                <KraftSumma rader={listId ? listor[listId] : undefined} />
              </>
            )}
          </>
        )}
        {flik === "ritbord" && (
          <RitbordVy
            projektId={projektId} projekt={projekt} lasläge={!skrivbar}
            kanInstallningar={!!ratt.hanteraMallar}
            uppdaterad={ritbordVersion} visaMeddelande={visaMeddelande}
          />
        )}
        {(flik === "funktionstexter" || flik === "projekteringsstod") && vald && (
          <TextKatalogVy
            key={flik} lage={flik === "funktionstexter" ? "funktionstexter" : "projekteringsstod"}
            projektId={projektId} projekt={projekt} grupp={vald.grupp.namn} rubrik={vald.flik.namn}
            lasläge={!skrivbar} kanRedigeraKatalog={!!ratt.hanteraMallar}
            uppdaterad={dokumentVersion.funktionstext ?? 0} visaMeddelande={visaMeddelande}
            komponenter={komponenter} onNyKomponent={lagg}
          />
        )}
        {flik === "teknisk-beskrivning" && vald && (texter["teknisk-beskrivning"] ? (
          <TekniskBeskrivningVy
            projekt={projekt} grupp={vald.grupp.namn} rubrik={vald.flik.namn}
            text={texter["teknisk-beskrivning"]} onSparaText={(t) => sparaText("teknisk-beskrivning", t)}
            lasläge={!skrivbar} kanRedigeraKatalog={!!ratt.hanteraMallar} visaMeddelande={visaMeddelande}
          />
        ) : <p className="dampad">Hämtar…</p>)}
        {flik === "projekteringsintyg" && vald && (texter.projekteringsintyg && projekt ? (
          <ProjekteringsintygVy
            key={projektId} projektId={projektId} projekt={projekt} grupp={vald.grupp.namn} rubrik={vald.flik.namn}
            text={texter.projekteringsintyg} onSparaText={(t) => sparaText("projekteringsintyg", t)}
            lasläge={!skrivbar} visaMeddelande={visaMeddelande}
          />
        ) : <p className="dampad">Hämtar…</p>)}
        {flik === "egenkontrollplan" && vald && (texter.egenkontrollplan ? (
          <EgenkontrollplanVy
            key={projektId} projektId={projektId} projekt={projekt} grupp={vald.grupp.namn} rubrik={vald.flik.namn}
            text={texter.egenkontrollplan} onSparaText={(t) => sparaText("egenkontrollplan", t)}
            lasläge={!skrivbar} visaMeddelande={visaMeddelande}
          />
        ) : <p className="dampad">Hämtar…</p>)}
        {flik === "hinder" && vald && (
          <HinderVy
            grupp={vald.grupp.namn} rubrik={vald.flik.namn} projekt={projekt}
            forhinder={listor.forhinder} hinder={listor.hinder} minNamn={mig.namn} lasläge={!skrivbar}
            onAndra={(lista, rad, falt, varde) => andraRad(lista, rad, falt, varde)}
            onNy={async (lista, data) => (await nyaRader(lista, [data]))[0] ?? null}
            onTaBort={(lista, ids) => { const def = listdefinitioner.find((d) => d.id === lista); if (def) void taBortListRader(def, ids); }}
            visaMeddelande={visaMeddelande}
          />
        )}
        {flik === "servicerapport" && vald && (
          <ServicerapportVy
            projektId={projektId} projekt={projekt} minNamn={mig.namn} grupp={vald.grupp.namn} rubrik={vald.flik.namn}
            lasläge={!skrivbar} uppdaterad={dokumentVersion.servicerapport ?? 0} visaMeddelande={visaMeddelande}
          />
        )}
        {flik === "anslutningsinformation" && vald && (
          <AnslutningsVy
            projektId={projektId} grupp={vald.grupp.namn} rubrik={vald.flik.namn} far={!!ratt.seAnslutningsinformation}
            lasläge={!skrivbar} uppdaterad={dokumentVersion.anslutning ?? 0} visaMeddelande={visaMeddelande}
          />
        )}
        {flik === "resursplanering" && <ResursplaneringVy kanSpara={!!ratt.hanteraMallar} />}
        {flik === "produktregister" && <ProduktregisterVy kanHantera={!!ratt.hanteraMallar} visaMeddelande={visaMeddelande} />}
        {flik === "html-verktyg" && <VerktygVy kanHantera={!!ratt.hanteraMallar} visaMeddelande={visaMeddelande} />}
        {flik === "support" && <SupportVy kanHantera={!!ratt.hanteraMallar} visaMeddelande={visaMeddelande} />}
        {flik === "projektfiler" && <ProjektfilerVy projektId={projektId} lasläge={!skrivbar} uppdaterad={filVersion} visaMeddelande={visaMeddelande} />}
        {vald && !vald.flik.klar && (
          <>
            <div className="brodsmula">{vald.grupp.namn}</div>
            <h1>{vald.flik.namn}</h1>
            <div className="planerad-ruta">
              <span className="fasmarke">Fas {vald.flik.fas}</span>
              <p>Den här fliken flyttas över från dagens program i fas {vald.flik.fas}.</p>
              <p className="dampad">Beskriv gärna hur du vill ha den i flikdokumentet innan den byggs.</p>
            </div>
          </>
        )}
      </main>
      {attGoraUte && (
        <FlytandeFonster nyckel="attGora" titel={`Att göra – ${projekt?.namn ?? ""}`} onStang={() => setAttGoraUte(false)}>
          <div className="popflikar" role="tablist">
            {(["lista", "anteckningar", "kommentarer"] as const).map((f) => (
              <button key={f} role="tab" aria-selected={popFlik === f} className={popFlik === f ? "aktiv" : ""}
                onClick={() => { setPopFlik(f); try { localStorage.setItem("pv.popFlik", f); } catch { /* */ } }}>
                {f === "lista" ? `Lista (${attGora.filter((a) => !a.klar).length})` : f === "anteckningar" ? "Anteckningar" : "Placeringskommentarer"}
              </button>
            ))}
          </div>
          {popFlik === "kommentarer" ? <KommentarerVy projektId={projektId} projekt={projekt} uppdaterad={ritningSparad} onVisa={visaKommentar} lasläge={!skrivbar} visaMeddelande={visaMeddelande} />
            : popFlik === "lista"
            ? <AttGoraVy rader={attGora} blinkar={blinkar} onAndra={andraAttGora} onNy={nyAttGora} onTaBort={taBortAttGora} onFlytta={(ids) => void flyttaAttGora(ids)} lasläge={!ratt.skriva} />
            : anteckningar && <AnteckningarVy key={`${projektId}-pop`} anteckningar={anteckningar} onSpara={sparaAnteckningar} lasläge={!ratt.skriva} />}
        </FlytandeFonster>
      )}
      {infoId && (
        <KomponentInfo
          projektId={projektId}
          komponent={komponenter.find((k) => k.id === infoId)}
          listdefinitioner={listdefinitioner}
          onStang={() => setInfoId(null)}
          onGaTill={(f, id) => { gaTill(f, id); if (window.innerWidth < 1300) setInfoId(null); }}
          onVisaPaRitning={(id) => { gaTill("placeringsritningar", id); setInfoId(null); }}
          uppdaterad={loggVersion}
          komponenter={komponenter}
          onVisaKomponent={setInfoId}
          onAndra={(k, f, v) => void andra(k, f, v)}
          produkter={produktregister.data?.produkter ?? []}
          lasläge={!skrivbar}
        />
      )}
    </div>
  );
}
