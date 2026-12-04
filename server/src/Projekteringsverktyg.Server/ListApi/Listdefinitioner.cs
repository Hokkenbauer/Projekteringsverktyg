using Projekteringsverktyg.Server.Data;

namespace Projekteringsverktyg.Server.ListApi;

/// <summary>
/// En kolumn i en lista.
/// Typ: text, val (lista med alternativ), kryss, datum, komponent (läses från komponenten, ändras inte här),
/// lopnr (löpnummer räknat från ordningen).
/// </summary>
public sealed record KolumnDef(
    string Nyckel,
    string Rubrik,
    string Typ = "text",
    string[]? Val = null,
    string? KomponentFalt = null,
    string? Standard = null,
    bool Mono = false,
    int? Bredd = null,
    /// <summary>För kryss: fält som får dagens datum när rutan bockas i.</summary>
    string? SatterDatum = null,
    /// <summary>För kryss: fält som får användarens signatur när rutan bockas i.</summary>
    string? SatterSign = null,
    /// <summary>Kolumnen tar allt utrymme som blir över (t.ex. Anmärkning).</summary>
    bool Fyll = false,
    /// <summary>För typ produkt: kolumnerna som multipliceras (t.ex. sannolikhet × konsekvens).</summary>
    string[]? Faktorer = null,
    /// <summary>Förslag i textkolumnen från komponenternas värden i detta fält (t.ex. produkttyp).</summary>
    string? Forslag = null,
    /// <summary>För typ koppling: förslagen är komponenter vars signaltyp innehåller detta (t.ex. "modbus").</summary>
    string? KopplingSignaltyp = null,
    /// <summary>För kryss: kryssrutor som bockas ur när den här bockas i (bara ett val åt gången, t.ex. ÄTA-status).</summary>
    string[]? Utesluter = null)
{
    /// <summary>
    /// nummer = fast löpnummer som sätts när raden skapas (t.ex. Ä001) och aldrig ändras, även om rader tas bort.
    /// Formatet står i Standard ("Ä{0:000}").
    /// koppling = pekar på en komponent (värdet är komponentens Id; går ingen komponent att hitta sparas texten som den är).
    /// fran = visar ett fält från komponenten som kolumnen Faktorer[0] pekar på.
    /// </summary>
    public bool Redigerbar => Typ is "text" or "val" or "kryss" or "datum" or "koppling";

    /// <summary>
    /// Räknade kolumner i ordning: produkt (faktorerna multipliceras), antal (antal komponenter vars
    /// KomponentFalt är lika med värdet i kolumnen Faktorer[0]) och differens (Faktorer[0] − Faktorer[1]).
    /// Resultaten läggs i data så att en senare kolumn kan räkna vidare på dem.
    /// </summary>
    public static void BeraknaAlla(IEnumerable<KolumnDef> kolumner, Dictionary<string, string> data, IReadOnlyList<Komponent>? komponenter)
    {
        foreach (var k in kolumner)
        {
            if (k.Typ == "produkt") data[k.Nyckel] = k.Berakna(data);
            else if (k.Typ == "antal" && k.KomponentFalt is not null && k.Faktorer is [var kalla, ..])
            {
                var varde = data.GetValueOrDefault(kalla, "").Trim();
                data[k.Nyckel] = varde == "" || komponenter is null ? ""
                    : komponenter.Count(x => string.Equals(KomponentApi.KomponentFalt.Hamta(x, k.KomponentFalt).Trim(), varde, StringComparison.OrdinalIgnoreCase)).ToString();
            }
            else if (k.Typ == "fran" && k.KomponentFalt is not null && k.Faktorer is [var kopplad, ..])
            {
                var kp = HittaKoppling(data.GetValueOrDefault(kopplad, ""), komponenter);
                // Fält som börjar med _ räknas fram ur anslutningskedjan (gateway, port, inställning, via).
                data[k.Nyckel] = kp is null ? (k.KomponentFalt == "_gateway" ? data.GetValueOrDefault("slinga", "") : "")
                    : k.KomponentFalt.StartsWith('_')
                        ? KomponentApi.Gateways.Harledd(kp, k.KomponentFalt, komponenter!) is { Length: > 0 } h ? h
                            : k.KomponentFalt == "_gateway" ? data.GetValueOrDefault("slinga", "") : ""
                        : KomponentApi.KomponentFalt.Hamta(kp, k.KomponentFalt);
            }
            else if (k.KomponentFalt == "_ip" && k.Faktorer is [var enhet, ..]
                     && HittaKoppling(data.GetValueOrDefault(enhet, ""), komponenter) is { } gw && KomponentApi.Gateways.ArGateway(gw))
            {
                // IP-listan: en gateways IP-adress finns på gatewayen (en uppgift, ett ställe).
                data[k.Nyckel] = KomponentApi.Gateways.Las(gw).Ip;
            }
            else if (k.Typ == "differens" && k.Faktorer is [var a, var b])
            {
                data[k.Nyckel] = Tal(data.GetValueOrDefault(a, "")) is { } x && Tal(data.GetValueOrDefault(b, "")) is { } y
                    ? (x - y).ToString(System.Globalization.CultureInfo.InvariantCulture) : "";
            }
        }
    }

    /// <summary>Komponenten som ett kopplingsvärde pekar på, eller null.</summary>
    public static Komponent? HittaKoppling(string varde, IReadOnlyList<Komponent>? komponenter) =>
        komponenter is not null && Guid.TryParse(varde, out var id) ? komponenter.FirstOrDefault(x => x.Id == id) : null;

    /// <summary>Första talet i en fri text ("12 st" = 12), eller null.</summary>
    public static decimal? Tal(string text)
    {
        var m = System.Text.RegularExpressions.Regex.Match(text ?? "", @"-?\d+(?:[.,]\d+)?");
        return m.Success && decimal.TryParse(m.Value.Replace(',', '.'), System.Globalization.NumberStyles.Number,
            System.Globalization.CultureInfo.InvariantCulture, out var v) ? v : null;
    }

    /// <summary>Räknat värde för typ produkt; tomt om någon faktor saknas eller inte är ett tal.</summary>
    public string Berakna(IReadOnlyDictionary<string, string> data)
    {
        if (Typ != "produkt" || Faktorer is null) return "";
        var resultat = 1m;
        foreach (var f in Faktorer)
        {
            if (!decimal.TryParse(data.GetValueOrDefault(f, "").Replace(',', '.'), System.Globalization.NumberStyles.Number,
                    System.Globalization.CultureInfo.InvariantCulture, out var v)) return "";
            resultat *= v;
        }
        return resultat.ToString(System.Globalization.CultureInfo.InvariantCulture);
    }
}

/// <summary>
/// Beskrivning av en lista. Kopplad = en rad per komponent i Komponenter (eventuellt filtrerat på komponenttyp).
/// </summary>
public sealed record ListDef(
    string Id,
    string Namn,
    string Grupp,
    string Ingress,
    bool Kopplad,
    IReadOnlyList<KolumnDef> Kolumner,
    string[]? KomponenttypInnehaller = null,
    string[]? ExportKolumner = null,
    /// <summary>Visa och exportera komponentens fält med - i stället för _ (skyltar).</summary>
    bool Bindestreck = false,
    /// <summary>Fri lista som själv hämtar rader från Komponenter: "kraft" (laster i skåpet) eller "matare" (se AutoRader).</summary>
    string? Hamtar = null,
    /// <summary>Listan skrivs bara ut som helhet till PDF (ingen Excel- eller Word-export), t.ex. Kontaktlista.</summary>
    bool BaraPdf = false)
{
    public KolumnDef? Kolumn(string nyckel) => Kolumner.FirstOrDefault(k => k.Nyckel == nyckel);
}

public static class Listdefinitioner
{
    private static string[] Kat(string namn) => Grundkataloger.Hamta(namn);

    private static ListDef Risk(string id, string namn, string ingress) => new(id, namn, "Projektering", ingress,
        Kopplad: false,
        Kolumner:
        [
            new("pos", "Pos.", "lopnr"),
            new("arbetsmoment", "Arbetsmoment", Bredd: 180),
            new("risk", "Risk (förklaring)", Bredd: 320, Fyll: true),
            new("sannolikhet", "Sannolikhet", "val", ["1", "2", "3"], Bredd: 90),
            new("konsekvens", "Konsekvens", "val", ["1", "2", "3"], Bredd: 90),
            new("riskvarde", "Riskvärde", "produkt", Mono: true, Bredd: 96, Faktorer: ["sannolikhet", "konsekvens"]),
            new("atgard", "Åtgärd", Bredd: 260),
            new("ansvarig", "Ansvarig", "val", Kat("RiskbedomningAnsvarig")),
        ]);

    private static KolumnDef K(string falt, string rubrik, bool mono = false, int? bredd = null) =>
        new(falt, rubrik, "komponent", KomponentFalt: falt, Mono: mono, Bredd: bredd);

    public static readonly IReadOnlyList<ListDef> Alla =
    [
        // ---------------- Komponenter & Listor (kopplade till komponenterna) ----------------
        new("skyltlista", "Skyltlista", "Komponenter & Listor",
            "En rad per komponent, med två skyltar som standard (välj 1–4). Komponentnamn, typ och var den är ansluten hämtas från Komponenter. Exporten innehåller de tre skyltraderna och antalet.",
            Kopplad: true,
            Kolumner:
            [
                K("beteckning", "Komponentnamn", mono: true),
                K("komponenttyp", "Komponenttyp"),
                K("anslutsTill", "Ansluten från", mono: true),
                new("textfarg", "Textfärg", "val", Kat("SkyltlistaTextfarg"), Standard: "Svart"),
                new("skyltfarg", "Skyltfärg", "val", Kat("SkyltlistaSkyltfarg"), Standard: "Vit"),
                new("montage", "Montage", "val", Kat("SkyltlistaMontage"), Standard: "2 hål + tejp"),
                // Oftast en skylt på varje sida (t.ex. spjäll och apparatskåp): två som standard, 1–4 går att välja.
                new("antal", "Antal skyltar", "val", ["1", "2", "3", "4"], Standard: "2", Bredd: 90),
                new("ovrigt", "Övrigt"),
            ],
            ExportKolumner: ["beteckning", "komponenttyp", "anslutsTill", "antal"],
            Bindestreck: true),

        new("installationslista", "Installationslista", "Komponenter & Listor",
            "Kabel och installationsstatus per komponent. Bocka i Utdragen, Ansluten och Märkning så fylls datum och signatur i.",
            Kopplad: true,
            Kolumner:
            [
                K("beteckning", "Beteckning", mono: true),
                K("beskrivning", "Beskrivning", bredd: 180),
                K("signaltyp", "Signaltyp"),
                K("kabeltyp", "Kabeltyp"),
                new("langd", "Längd (m)", Mono: true),
                // Kabeltyp med två kablar ("A + B"): Längd gäller A och Längd 2 gäller B. Tomt = samma längd som A.
                new("langd2", "Längd 2 (m)", Mono: true, Bredd: 80),
                K("anslutsTill", "Från", mono: true),
                K("komponenttyp", "Till"),
                K("placering", "Placering"),
                new("information", "Övrig information", Bredd: 180),
                new("utdragen", "Utdragen", "kryss", SatterDatum: "utdragenDatum", SatterSign: "utdragenSign"),
                new("utdragenDatum", "Datum", "datum"),
                new("utdragenSign", "Sign.", Mono: true, Bredd: 52),
                new("ansluten", "Ansluten", "kryss", SatterDatum: "anslutenDatum", SatterSign: "anslutenSign"),
                new("anslutenDatum", "Datum", "datum"),
                new("anslutenSign", "Sign.", Mono: true, Bredd: 52),
                new("markning", "Märkning", "kryss", SatterDatum: "markningDatum", SatterSign: "markningSign"),
                new("markningDatum", "Datum", "datum"),
                new("markningSign", "Sign.", Mono: true, Bredd: 52),
            ]),

        new("signallista", "Signallista (I/O)", "Komponenter & Listor",
            "Summeras från Komponenter. Ändra signaltyp och anslutning i Komponenter.",
            Kopplad: true,
            Kolumner:
            [
                K("beteckning", "Beteckning", mono: true),
                K("komponenttyp", "Komponenttyp"),
                K("signaltyp", "Signaltyp"),
                K("anslutsTill", "Ansluts till", mono: true),
                K("beskrivning", "Beskrivning", bredd: 220),
            ]),

        new("brandspjall", "Brandspjällstabell", "Komponenter & Listor",
            "Visar komponenter vars komponenttyp innehåller \"brand\" (t.ex. Brandgasspjäll, Brandspjäll). Beteckning och placering hör till komponenten; ett ST7xx från ett driftkort får komponenttypen Brandgasspjäll.",
            Kopplad: true,
            KomponenttypInnehaller: ["brand"],
            Kolumner:
            [
                K("beteckning", "Beteckning", mono: true),
                K("placering", "Placering"),
                new("betjanar", "Betjänar"),
                new("lufttyp", "Lufttyp", "val", Kat("BrandspjallLufttyp")),
                new("funktion", "Funktion", "val", ["Stängs vid brandlarm", "Stängs vid rökdetektion", "Motioneras var 48:e timme"]),
                new("rokgasevak", "Rökgasevakuering", "kryss"),
                new("ovrigt", "Övrigt"),
            ]),

        // ---------------- Driftsättning ----------------
        new("egenkontroll", "Egenkontroll driftsättning", "Driftsättning",
            "En kontrollpunkt per komponent. Bocka i Kontrollerad så fylls datum och signatur i.",
            Kopplad: true,
            Kolumner:
            [
                K("beteckning", "Beteckning", mono: true),
                K("beskrivning", "Beskrivning", bredd: 180),
                K("komponenttyp", "Komponenttyp"),
                K("placering", "Placering"),
                new("kontrollerad", "Kontrollerad", "kryss", SatterDatum: "datum", SatterSign: "sign"),
                new("datum", "Datum", "datum"),
                new("sign", "Sign.", Mono: true, Bredd: 52),
                new("anmarkning", "Anmärkning", Bredd: 200),
                new("ansvarig", "Ansvarig", "val", Kat("EgenkontrollAnsvarig")),
            ]),

        new("anmarkningar", "Anmärkningsbilaga", "Driftsättning",
            "Fria anmärkningar, till exempel \"Dåligt målat i teknikrum\" eller \"Saknas filter i aggregat\". Nr räknas alltid sammanhängande.",
            Kopplad: false,
            Kolumner:
            [
                new("nr", "Nr", "lopnr"),
                new("anmarkning", "Anmärkning", Bredd: 420, Fyll: true),
                new("ansvarig", "Ansvarig entreprenör", "val", Kat("AnsvarigEntreprenor")),
                new("tillhor", "Tillhör"),
                new("atgardad", "Åtgärdad", "kryss", SatterDatum: "datum", SatterSign: "sign"),
                new("datum", "Datum för åtgärd", "datum"),
                new("sign", "Sign.", Mono: true, Bredd: 52),
            ]),

        new("iplista", "IP-lista", "Driftsättning",
            "Nätverksenheter i projektet. Projektets gateways läggs in automatiskt; deras IP-adress sparas på gatewayen och syns i Modbus RTU, Komponentinformation och Modbus-listan. Dubbla IP-adresser markeras i rött.",
            Kopplad: false,
            Hamtar: "gateways",
            Kolumner:
            [
                new("enhet", "Enhet", "koppling", Bredd: 180),
                new("mac", "MAC-adress", Mono: true),
                // För en gateway är IP-adressen gatewayens egen (Installningar.Ip), inte radens.
                new("ip", "IP-adress", Mono: true, KomponentFalt: "_ip", Faktorer: ["enhet"]),
                new("natmask", "Nätmask", Mono: true, Standard: "255.255.255.0"),
                new("gateway", "Gateway", Mono: true),
                new("dns1", "DNS 1", Mono: true),
                new("dns2", "DNS 2", Mono: true),
                new("portar", "Portar", Mono: true),
                new("lanport", "LAN-port"),
                new("ansluterTill", "Ansluter till"),
                new("ovrigt", "Övrigt"),
            ]),

        new("matplan", "Mätplan", "Driftsättning",
            "Projektets mätare och kontroll av dem. Mätare i Komponenter läggs in automatiskt: M-bus-punkter, beteckningar som slutar på ME, MQ eller MF (t.ex. LB01-MQ41) och komponenttyper med \"mätare\". Beskrivning och placering hämtas från komponenten.",
            Kopplad: false,
            Hamtar: "matare",
            Kolumner:
            [
                new("matare", "Beteckning", "koppling", Mono: true, Bredd: 150),
                new("betjanar", "Mätpunkt", Bredd: 170),
                new("beskrivning", "Beskrivning", "fran", KomponentFalt: "beskrivning", Faktorer: ["matare"]),
                new("fabrikat", "Fabrikat och modell", "val", Kat("FabrikatTyp")),
                new("medie", "Medie", "val", Kat("Medie")),
                new("enhet", "Enhet", "val", ["kWh / MWh", "kWh / MWh / m³/h / m³", "m³/h / m³", "MWh", "m³"], Bredd: 120),
                new("placering", "Placering", "fran", KomponentFalt: "placering", Faktorer: ["matare"]),
                new("kommunikation", "Kommunikation", "val", ["M-bus", "Trådlös M-bus", "Modbus RTU", "Modbus TCP", "Puls", "BACnet", "Ingen"]),
                new("levereras", "Levereras av", Bredd: 80),
                new("monteras", "Monteras av", Bredd: 80),
                new("kommunicerarMed", "Kommunicerar med", Bredd: 90),
                new("sekundarId", "Sekundär-ID", Mono: true),
                new("matarstallning", "Mätarställning vid kontroll", Mono: true),
                new("ovrigt", "Kommentar"),
                new("kontrollerad", "Kontrollerad", "kryss", SatterDatum: "datum", SatterSign: "sign"),
                new("datum", "Datum för kontroll", "datum"),
                new("sign", "Sign.", Mono: true, Bredd: 52),
            ]),

        // ---------------- Konstruktion ----------------
        new("modbus", "Modbus", "Konstruktion",
            "Alla komponenter med en Modbus-punkt läggs in automatiskt. Gateway och port räknas fram ur komponentens Ansluts till (direkt eller via t.ex. en RC), kommunikationsinställningen ärvs från gatewayporten och gatewayens IP-adress från IP-listan. Slavadressen sätts automatiskt per gateway: 10, 11, 12 … (varje gateway börjar om på 10). Samma slavadress två gånger på samma gateway och fler än 32 enheter per port markeras.",
            Kopplad: false,
            Hamtar: "modbus",
            Kolumner:
            [
                new("beteckning", "Beteckning", "koppling", Mono: true, Bredd: 160, KopplingSignaltyp: "modbus"),
                new("komponenttyp", "Komponenttyp", "fran", KomponentFalt: "komponenttyp", Faktorer: ["beteckning"]),
                new("protokoll", "Protokoll", "fran", KomponentFalt: "_protokoll", Faktorer: ["beteckning"], Bredd: 80),
                new("via", "Via", "fran", KomponentFalt: "_via", Faktorer: ["beteckning"], Mono: true, Bredd: 120),
                new("gateway", "Gateway / port", "fran", KomponentFalt: "_gateway", Faktorer: ["beteckning"], Mono: true, Bredd: 170),
                new("installning", "Inställning", "fran", KomponentFalt: "_installning", Faktorer: ["beteckning"], Mono: true, Bredd: 90),
                new("gatewayip", "Gateway-IP", "fran", KomponentFalt: "_gatewayip", Faktorer: ["beteckning"], Mono: true, Bredd: 110),
                new("id", "Slavadress", Mono: true, Bredd: 86),
                new("ip", "IP-adress (TCP)", Mono: true),
                new("ovrigt", "Övrigt"),
                new("kontrollerad", "Kontrollerad", "kryss", SatterDatum: "datum", SatterSign: "sign"),
                new("datum", "Datum", "datum"),
                new("sign", "Sign.", Mono: true, Bredd: 52),
            ]),

        new("modbusrtu", "Modbus RTU (äldre slingor)", "Konstruktion",
            "Slingor som skrivits in som fri text innan gateways blev komponenter. Nya gateways läggs upp som komponenter (Ny gateway).",
            Kopplad: false,
            Kolumner:
            [
                new("namn", "Gateway / slinga", Mono: true, Bredd: 170),
                new("fabrikat", "Fabrikat/typ", Bredd: 170, Forslag: "produkt"),
                new("placering", "Placering", Forslag: "placering"),
                new("betjanar", "Betjänar"),
                new("ip", "IP-adress", Mono: true),
                new("port", "Port", "val", Kat("ModbusPort")),
                new("baudrate", "Baudrate", "val", Kat("ModbusBaudrate"), Standard: "9600"),
                new("paritet", "Paritet", "val", Kat("ModbusParitet"), Standard: "Even"),
                new("stopbit", "Stopbit", "val", Kat("ModbusStopbit"), Standard: "1"),
                new("ovrigt", "Övrigt", Fyll: true),
            ]),

        // ---------------- Projektering ----------------
        new("kravstallning", "Listad kravställning", "Projektering",
            "Samla projektets kravställningar kortfattat. Bocka i Hanterad när kravet är omhändertaget.",
            Kopplad: false,
            Kolumner:
            [
                new("krav", "Kravställning", Bredd: 340),
                new("kalla", "Källa", "val", Kat("KravstallningKalla")),
                new("intern", "Intern info", Bredd: 200),
                new("hanterad", "Hanterad", "kryss", SatterDatum: "datum", SatterSign: "sign"),
                new("datum", "Datum", "datum"),
                new("sign", "Sign.", Mono: true, Bredd: 52),
            ]),

        // Beställningslistans egna rader: material som inte är komponenter (kablar, dosor, fästmaterial …).
        new("bestallning", "Egna produkter", "Konstruktion",
            "Material som inte är komponenter, t.ex. kopplingsdosor, skruv och fästmaterial. Raderna läggs till i beställningslistan. Skriv i Underlag hur antalet räknats, så går det att räkna om.",
            Kopplad: false,
            Kolumner:
            [
                new("artikel", "Beskrivning", Bredd: 240),
                new("produkt", "Produkt / artikelnr", Bredd: 240),
                new("antal", "Antal", Mono: true, Bredd: 80),
                new("enhet", "Enhet", "val", ["st", "m", "förp", "rulle"], Standard: "st", Bredd: 80),
                new("underlag", "Underlag", Fyll: true),
            ]),

        new("ata", "ÄTA-lista", "Projektering",
            "Ändrings- och tilläggsarbeten. Varje rad får ett fast nummer (Ä001, Ä002 …) som aldrig ändras. Skriv ut hela listan, eller styckvis: en färdig underrättelse om ÄTA-arbete per rad.",
            Kopplad: false,
            Kolumner:
            [
                new("nr", "ÄTA", "nummer", Standard: "Ä{0:000}", Mono: true, Bredd: 70),
                new("kommentar", "Kommentar", Bredd: 360, Fyll: true),
                new("ejBestalld", "Ej beställd", "kryss", Utesluter: ["bestalld", "utreds"]),
                new("bestalld", "Beställd", "kryss", Utesluter: ["ejBestalld", "utreds"]),
                new("utreds", "Utreds", "kryss", Utesluter: ["ejBestalld", "bestalld"]),
                new("atgard", "Förslag på åtgärd", Bredd: 260),
                new("kostnad", "Kostnad (kr exkl. moms)", Mono: true, Bredd: 110),
                new("svarSenast", "Svar senast", "datum"),
                new("datum", "Datum", "datum"),
            ]),

        // Fråga/Svar (Stöd/Övrigt): frågor till och från andra parter i projektet, med svar. Ersätter externa
        // fråga/svar-dokument. Exporteras till Excel och skrivs ut till PDF som övriga listor.
        new("fragasvar", "Fråga/Svar", "Projektering",
            "Frågor till och från andra parter i projektet (beställare, TE, VE, RE, EE m.fl.) och svaren på dem. Bara frågor till andra discipliner – interna frågor hör hemma i Att göra → Lista. Varje fråga får ett fast nummer (FS001, FS002 …) som aldrig ändras. Med Visa väljer du vilka statusar som syns (Öppen, Under utredning, Besvarad, Stängd); utskriften tar med det som visas. Klicka på en kolumnrubrik för att sortera.",
            Kopplad: false,
            Kolumner:
            [
                new("nr", "Nr", "nummer", Standard: "FS{0:000}", Mono: true, Bredd: 70),
                new("datum", "Datum", "datum"),
                new("fran", "Från", Bredd: 140),
                new("till", "Till", Bredd: 140),
                new("referens", "Referens (handling)", Bredd: 150),
                new("fraga", "Fråga", Bredd: 320, Fyll: true),
                new("svarSenast", "Svar senast", "datum"),
                new("svar", "Svar", Bredd: 320),
                new("besvaradAv", "Besvarad av", Bredd: 130),
                new("svarsdatum", "Svarsdatum", "datum"),
                new("status", "Status", "val", ["Öppen", "Under utredning", "Besvarad", "Stängd"], Standard: "Öppen", Bredd: 120),
            ]),

        // Kontaktlista (Stöd/Övrigt): personer man behöver nå i projektet. Skrivs bara ut som helhet, som PDF.
        new("kontaktlista", "Kontaktlista", "Projektering",
            "Personer du behöver ha kontakt med i projektet. Fyll i namn, telefon, e-post, företag och ansvarsområde. Listan skrivs ut som helhet till PDF.",
            Kopplad: false,
            BaraPdf: true,
            Kolumner:
            [
                new("namn", "Namn", Bredd: 180),
                new("telefon", "Telefon", Mono: true, Bredd: 130),
                new("epost", "E-post", Bredd: 220),
                new("foretag", "Företag", Bredd: 170),
                new("ansvar", "Ansvarsområde", Bredd: 260, Fyll: true),
            ]),

        // Hinder (Stöd/Övrigt): en rad per dokument. Fliken Hinder visar raderna som formulär och skriver ut dem.
        new("forhinder", "Förhindersanmälan", "Projektering",
            "Anmälan om förhinder: information till beställaren om att ett hinder kan komma att föreligga. Inte en formell underrättelse om hinder.",
            Kopplad: false,
            Kolumner:
            [
                new("nr", "Nr", "nummer", Standard: "F{0:00}", Mono: true, Bredd: 60),
                new("rubrik", "Rubrik", Bredd: 260),
                new("datum", "Datum", "datum"),
                new("totalentreprenor", "Totalentreprenör"),
                new("bestallare", "Beställare"),
                new("hinderSenast", "Formellt hinder senast", "datum"),
                new("hinder", "Eventuella hinder", Bredd: 320, Fyll: true),
                new("losning", "Föreslagen lösning", Bredd: 320),
                new("svarSenast", "Svar senast", "datum"),
                new("avsandare", "Avsändare"),
                new("skickad", "Skickad", "kryss", SatterDatum: "skickadDatum"),
                new("skickadDatum", "Skickad datum", "datum"),
            ]),

        new("hinder", "Underrättelse om hinder", "Projektering",
            "Underrättelse om hinder enligt AB 04/ABT 06 kap 4 § 3.",
            Kopplad: false,
            Kolumner:
            [
                new("nr", "Nr", "nummer", Standard: "H{0:00}", Mono: true, Bredd: 60),
                new("rubrik", "Rubrik", Bredd: 260),
                new("datum", "Datum", "datum"),
                new("ort", "Ort"),
                new("bestallare", "Beställare"),
                new("bestallareEpost", "Beställarens kontakt (e-post)"),
                new("bestallareAdress", "Beställarens postadress"),
                new("entreprenor", "Entreprenör"),
                new("entreprenadform", "Entreprenadform/standardavtal"),
                new("platschef", "Entreprenörens platschef"),
                new("omstandighet", "Omständighet", Bredd: 320),
                new("seBilaga", "Se bilaga", "kryss"),
                new("innebar", "Omständigheten innebär", Bredd: 320, Fyll: true),
                new("atgard", "Förslag på åtgärd", Bredd: 320),
                new("svarBestalls", "Arbetet beställs", "kryss", Utesluter: ["svarPm", "svarAnbud", "svarAnnat"]),
                new("svarPm", "Svar lämnas i PM", "kryss", Utesluter: ["svarBestalls", "svarAnbud", "svarAnnat"]),
                new("svarAnbud", "Anbud ska lämnas", "kryss", Utesluter: ["svarBestalls", "svarPm", "svarAnnat"]),
                new("svarAnnat", "Annat", "kryss", Utesluter: ["svarBestalls", "svarPm", "svarAnbud"]),
                new("svarText", "Beställarens svar"),
                new("svarDatum", "Svar datum", "datum"),
                new("skickad", "Skickad", "kryss", SatterDatum: "skickadDatum"),
                new("skickadDatum", "Skickad datum", "datum"),
            ]),

        new("kalkylmangder", "Kalkylmängder", "Projektering",
            "Jämför kalkylerad mängd per produkttyp med hur många komponenter som finns i Komponenter. Röd differens = fler komponenter än kalkylerat, grön = stämmer.",
            Kopplad: false,
            Kolumner:
            [
                new("produkt", "Produkttyp", Bredd: 260, Forslag: "produkttyp"),
                new("mangd", "Kalkylerad mängd", Mono: true, Bredd: 130),
                new("antal", "Antal i komponentlistan", "antal", KomponentFalt: "produkttyp", Mono: true, Bredd: 170, Faktorer: ["produkt"]),
                new("differens", "Differens", "differens", Mono: true, Bredd: 100, Faktorer: ["antal", "mangd"]),
                new("ovrigt", "Övrigt", Fyll: true),
            ]),

        new("byggvarubedomning", "Byggvarubedömning", "Projektering",
            "Byggvaror som används i projektet. Hämta dem från byggvarudatabasen eller skriv in dem direkt.",
            Kopplad: false,
            Kolumner:
            [
                new("beskrivning", "Beskrivning", Bredd: 200),
                new("komponent", "Komponent", Bredd: 160),
                new("artikelnamn", "Artikelnamn", Bredd: 200),
                new("artikelnummer", "Artikelnr / E-nr", Mono: true),
                new("fabrikat", "Fabrikat/Tillverkare"),
                new("leverantor", "Leverantör"),
                new("ovrigt", "Övrigt", Fyll: true),
            ]),

        new("sundahus", "Sunda Hus", "Projektering",
            "Produkter och deras bedömning i Sunda Hus. Importera en export från Sunda Hus (Excel) eller hämta varor från byggvarudatabasen.",
            Kopplad: false,
            Kolumner:
            [
                new("artikelnamn", "Artikelnamn", Bredd: 220),
                new("artikelnummer", "Artikelnr / E-nr", Mono: true),
                new("fabrikat", "Fabrikat/Tillverkare"),
                new("leverantor", "Leverantör"),
                new("bedomning", "Bedömning", Bredd: 140),
                new("anvandning", "Används till", Bredd: 180),
                new("kommentar", "Kommentar", Fyll: true),
            ]),

        Risk("risk-projektering", "Riskanalys projektering",
            "Risker i projekteringen. Riskvärde = sannolikhet × konsekvens (1–3). 1–2 låg, 3–4 medel, 6–9 hög."),
        Risk("risk-produktion", "Riskanalys produktion",
            "Risker i produktionen, t.ex. lyft, arbete på stege eller nära spänning. Riskvärde = sannolikhet × konsekvens (1–3)."),

        // ---------------- Dokumentation ----------------
        new("signaturlista", "Signaturlista", "Dokumentation",
            "Personer som är delaktiga i projektet. Skriv ut listan, signera för hand och spara den inskannade versionen under Projektfiler → Signerade dokument.",
            Kopplad: false,
            Kolumner:
            [
                new("signatur", "Signatur", Mono: true),
                new("fornamn", "Förnamn"),
                new("efternamn", "Efternamn"),
                new("roll", "Roll"),
                new("foretag", "Företag"),
                new("epost", "E-post"),
                new("telefon", "Telefon", Mono: true),
                new("underskrift", "Underskrift", Bredd: 200),
            ]),

        new("anlaggningsinstallningar", "Anläggningsinställningar", "Dokumentation",
            "Använd denna flik då du ska påverka en driftsatt anläggning och måste spara undan befintliga inställningar.",
            Kopplad: false,
            Kolumner:
            [
                new("komponent", "Komponent/Beteckning", Mono: true),
                new("typ", "Typ av inställning", "val", Kat("TypAvInstallning")),
                new("installning", "Inställning", Mono: true),
                new("beskrivning", "Beskrivning", Bredd: 220),
                new("ovrigt", "Övrigt"),
            ]),

        // ---------------- Service ----------------
        new("planerade", "Planerade tillfällen", "Service",
            "Planerade servicebesök.",
            Kopplad: false,
            Kolumner:
            [
                new("nr", "Besök nr", "lopnr"),
                new("vecka", "Vecka", Mono: true),
                new("datum", "Datum", "datum"),
                new("gjord", "Gjord", "kryss"),
            ]),
    ];

    /// <summary>Mall för kontroller (Projektspecifika kontroller, Projekteringsegenkontroll, Kontroller under Service).
    /// Varje kontroll i ett projekt är en egen lista med id "kontroll-{Guid}".</summary>
    public static readonly ListDef Kontroll = new("kontroll", "Kontroll", "Kontroller",
        "Bocka i Kontrollerad så fylls datum och signatur i.",
        Kopplad: false,
        Kolumner:
        [
            new("avsnitt", "Avsnitt", Bredd: 140),
            new("kontrollpunkt", "Kontrollpunkt", Bredd: 420, Fyll: true),
            new("kontrollerad", "Kontrollerad", "kryss", SatterDatum: "datum", SatterSign: "sign", Utesluter: ["komplettering", "ejAktuell"]),
            new("komplettering", "Komplettering krävs", "kryss", SatterDatum: "datum", SatterSign: "sign", Utesluter: ["kontrollerad", "ejAktuell"]),
            new("ejAktuell", "Ej aktuell", "kryss", SatterDatum: "datum", SatterSign: "sign", Utesluter: ["kontrollerad", "komplettering"]),
            new("datum", "Datum", "datum"),
            new("sign", "Sign.", Mono: true, Bredd: 52),
            new("ovrigt", "Övrigt", Bredd: 220),
        ]);

    public const string KontrollPrefix = "kontroll-";

    /// <summary>Kraftberäkning per apparatskåp (lista "kraft-{skåpets Id}").</summary>
    public static readonly ListDef Kraft = new("kraft", "Kraftberäkning", "Konstruktion",
        "Strömmen per fas för det som matas från skåpet. Pumpar och fläktar i Komponenter som är anslutna till skåpet (P01, PU01, PV601, TF01, FF01 m.fl. eller komponenttyp pump/fläkt) läggs in automatiskt. Summan per fas räknas ut längst ned.",
        Kopplad: false,
        Hamtar: "kraft",
        Kolumner:
        [
            new("beteckning", "Beteckning", "koppling", Mono: true, Bredd: 150),
            new("komponenttyp", "Komponenttyp", "fran", KomponentFalt: "komponenttyp", Faktorer: ["beteckning"]),
            new("komponent", "Benämning", Bredd: 160),
            new("l1", "L1 (A)", Mono: true, Bredd: 80),
            new("l2", "L2 (A)", Mono: true, Bredd: 80),
            new("l3", "L3 (A)", Mono: true, Bredd: 80),
            new("information", "Information", Bredd: 260, Fyll: true),
        ]);

    public const string KraftPrefix = "kraft-";

    public static ListDef? Hitta(string id)
    {
        if (id.StartsWith(KontrollPrefix, StringComparison.Ordinal) && Guid.TryParse(id[KontrollPrefix.Length..], out _))
            return Kontroll with { Id = id };
        if (id.StartsWith(KraftPrefix, StringComparison.Ordinal) && Guid.TryParse(id[KraftPrefix.Length..], out _))
            return Kraft with { Id = id };
        return Alla.FirstOrDefault(d => d.Id == id);
    }

    /// <summary>Om en komponent hör till listan (för listor som bara visar vissa komponenttyper).</summary>
    public static bool Omfattar(ListDef def, string komponenttyp) =>
        def.KomponenttypInnehaller is null
        || def.KomponenttypInnehaller.All(o => komponenttyp.Contains(o, StringComparison.OrdinalIgnoreCase));
}
