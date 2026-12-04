using System.Security.Claims;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Projekteringsverktyg.Server.AttGoraApi;
using Projekteringsverktyg.Server.Auth;
using Projekteringsverktyg.Server.Data;
using Projekteringsverktyg.Server.DokumentApi;
using Projekteringsverktyg.Server.FilApi;
using Projekteringsverktyg.Server.ProjektApi;
using Projekteringsverktyg.Server.Synk;

namespace Projekteringsverktyg.Server.FunktionstextApi;

public sealed record ImportRapport(string Fil, string Namn, string? System, int Stycken, int Tabeller, string? Fel);

/// <summary>
/// Import av färdiga funktionstexter/driftkort (Word) till projektets funktionstexter, och Word-export av en text.
/// Originalfilen sparas i Projektfiler › Funktionstexter och används som mall när texten blir Word igen.
/// </summary>
public static partial class FunktionstextEndpoints
{
    public const string Mapp = "Funktionstexter";
    private const long MaxStorlek = 50L * 1024 * 1024;

    public static IEndpointRouteBuilder MapFunktionstextEndpoints(this IEndpointRouteBuilder app)
    {
        var g = app.MapGroup("/api/projekt/{projektId:guid}/funktionstexter").AddEndpointFilter<ProjektAtkomst>();

        g.MapPost("/import", async (Guid projektId, HttpRequest request, ClaimsPrincipal user, PvDbContext db, IFilLagring lagring,
            IHubContext<ProjektHub> hub, ILoggerFactory loggar, CancellationToken ct) =>
        {
            var log = loggar.CreateLogger("Funktionstextimport");
            if (!request.HasFormContentType) return Fel("Skicka filerna som formulär.");
            if (!await db.Projekt.AnyAsync(p => p.Id == projektId, ct)) return Results.NotFound();
            var form = await request.ReadFormAsync(ct);
            if (form.Files.Count == 0) return Fel("Ingen fil valdes.");
            var av = Anvandare.Fran(user);
            var rapport = new List<ImportRapport>();
            var skapade = new List<ProjektDokument>();
            var filer = new List<FilDto>();
            var max = await db.Dokument.Where(d => d.ProjektId == projektId && d.Typ == "funktionstext").MaxAsync(d => (int?)d.Ordning, ct) ?? 0;

            foreach (var f in form.Files)
            {
                var filnamn = FilEndpoints.RentNamn(f.FileName);
                if (!filnamn.EndsWith(".docx", StringComparison.OrdinalIgnoreCase))
                { rapport.Add(new(filnamn, "", null, 0, 0, "Bara Word-filer i formatet .docx kan importeras.")); continue; }
                if (f.Length > MaxStorlek) { rapport.Add(new(filnamn, "", null, 0, 0, "Filen är större än 50 MB.")); continue; }
                using var m = new MemoryStream();
                await f.CopyToAsync(m, ct);
                var bytes = m.ToArray();
                WordHtml.Import imp;
                try { imp = WordHtml.TillHtml(bytes); }
                catch (InvalidDataException e) { rapport.Add(new(filnamn, "", null, 0, 0, e.Message)); continue; }
                catch (Exception e)
                {
                    // Oväntad uppbyggnad i Word-filen: rapportera den här filen, de andra importeras ändå.
                    log.LogWarning(e, "Funktionstext {Fil} kunde inte läsas", filnamn);
                    rapport.Add(new(filnamn, "", null, 0, 0, $"Word-filen kunde inte läsas ({e.GetType().Name})."));
                    continue;
                }

                var original = await FilEndpoints.SparaVersionAsync(db, lagring, projektId, Mapp, filnamn, bytes, av, ct);
                filer.Add(original);
                var system = imp.System ?? SystemIFilnamn(filnamn);
                // Texten heter exakt som filen (utan sökväg), så att man känner igen den. Namnet kan ändras efteråt.
                var namn = Path.GetFileName(f.FileName.Replace('\\', '/')).Trim() is { Length: > 0 } exakt ? exakt : filnamn;
                var d = new ProjektDokument
                {
                    ProjektId = projektId, Typ = "funktionstext", Namn = namn, Ordning = ++max, AndradAv = av.Namn,
                    Data = WordHtml.MedMeta(imp.Html, new WordHtml.Meta(original.Id.ToString(), system)),
                };
                db.Dokument.Add(d);
                Andringslogg.Logga(db, projektId, av, "Dokument", d.Id, $"importerade funktionstexten {d.Namn} från {filnamn}");
                skapade.Add(d);
                rapport.Add(new(filnamn, namn, system, imp.Stycken, imp.Tabeller, null));
            }
            await db.SaveChangesAsync(ct);
            foreach (var d in skapade) await DokumentEndpoints.Skicka(hub, projektId, d, "skapad", av);
            foreach (var dto in filer)
                await hub.Clients.Group(ProjektHub.Grupp(projektId)).SendAsync("ListaAndrad", new ListaHandelse("filer", "skapad", dto, av.Id, av.Namn), ct);
            return Results.Ok(new { skapade = skapade.Select(DokumentEndpoints.Dto), rapport });
        }).DisableAntiforgery();

        // Texten som Word-fil, med originalfilen som mall om texten är importerad.
        g.MapGet("/{dokumentId:guid}/word", async (Guid projektId, Guid dokumentId, PvDbContext db, IFilLagring lagring, CancellationToken ct) =>
        {
            var d = await db.Dokument.AsNoTracking().FirstOrDefaultAsync(x => x.Id == dokumentId && x.ProjektId == projektId && x.Typ == "funktionstext", ct);
            if (d is null) return Results.NotFound();
            byte[] word;
            try { word = await TillWordAsync(db, lagring, projektId, d, ct); }
            catch (InvalidDataException e) { return Fel(e.Message); }
            word = await DriftkortApi.DriftkortSidfot.TillampaAsync(db, projektId, word, ct);
            return Results.File(word, "application/vnd.openxmlformats-officedocument.wordprocessingml.document", FilEndpoints.RentNamn(d.Namn.EndsWith(".docx", StringComparison.OrdinalIgnoreCase) ? d.Namn : $"{d.Namn}.docx"));
        });

        // Flera (eller alla) texter i en Word-fil, utan flödesbilder: varje text börjar på en ny sida.
        // Första textens Word-original används som mall (stilar, spalter, sidfot), sidfoten fylls i som för driftkort.
        // ids = kommaseparerade i önskad ordning; utan ids tas alla projektets texter.
        g.MapGet("/word", async (Guid projektId, string? ids, PvDbContext db, IFilLagring lagring, CancellationToken ct) =>
        {
            var alla = await db.Dokument.AsNoTracking().Where(x => x.ProjektId == projektId && x.Typ == "funktionstext")
                .OrderBy(x => x.Ordning).ThenBy(x => x.Skapad).ToListAsync(ct);
            var valda = alla;
            if (!string.IsNullOrWhiteSpace(ids))
            {
                var ordning = ids.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => Guid.TryParse(x.Trim(), out var g) ? g : Guid.Empty).ToList();
                valda = ordning.Select(id => alla.FirstOrDefault(d => d.Id == id)).Where(d => d is not null).Select(d => d!).ToList();
            }
            if (valda.Count == 0) return Fel("Inga funktionstexter att skriva ut.");
            var forsta = valda[0];
            var (meta0, _) = WordHtml.Dela(forsta.Data);
            var mall = await MallAsync(db, lagring, projektId, meta0, ct);
            var html = string.Join("<p><br data-w=\"page\"/></p>", valda.Select(d => WordHtml.Dela(d.Data).Html));
            byte[] word;
            try { word = WordHtml.TillWord(html, mall); }
            catch (InvalidDataException e) { return Fel(e.Message); }
            word = valda.Count == 1
                ? Platshallare(word, DokumentNamn(forsta.Namn), meta0.Rubrik)
                : Platshallare(word, "", "");
            word = await DriftkortApi.DriftkortSidfot.TillampaAsync(db, projektId, word, ct);
            var projekt = await db.Projekt.AsNoTracking().Where(p => p.Id == projektId).Select(p => new { p.Nummer, p.Namn }).FirstOrDefaultAsync(ct);
            var namn = valda.Count == 1 ? forsta.Namn : $"Funktionstexter {projekt?.Nummer} {projekt?.Namn}".Trim();
            return Results.File(word, "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                FilEndpoints.RentNamn(namn.EndsWith(".docx", StringComparison.OrdinalIgnoreCase) ? namn : $"{namn}.docx"));
        });

        return app;
    }

    /// <summary>Bygger Word-filen för en funktionstext (används också av driftkortet).</summary>
    public static async Task<byte[]> TillWordAsync(PvDbContext db, IFilLagring lagring, Guid projektId, ProjektDokument d, CancellationToken ct)
    {
        var (meta, html) = WordHtml.Dela(d.Data);
        var mall = await MallAsync(db, lagring, projektId, meta, ct);
        return Platshallare(WordHtml.TillWord(html, mall), DokumentNamn(d.Namn), meta.Rubrik);
    }

    /// <summary>Projektdokumentet med projektets gemensamma Word-mall för driftkort (JSON: namn och Word-filen i base64).</summary>
    public const string MallTyp = "driftkortsmall";
    public sealed record Driftkortsmall(string? Namn, string? Data);

    /// <summary>
    /// Mallen för en text: textens egen Word-fil (Kalla) om den finns, annars projektets gemensamma driftkortsmall,
    /// annars null (verktygets enkla standardmall).
    /// </summary>
    public static async Task<byte[]?> MallAsync(PvDbContext db, IFilLagring lagring, Guid projektId, WordHtml.Meta meta, CancellationToken ct)
    {
        if (Guid.TryParse(meta.Kalla, out var filId))
        {
            var fil = await db.Filer.AsNoTracking().FirstOrDefaultAsync(f => f.Id == filId && f.ProjektId == projektId, ct);
            if (fil is not null)
            {
                await using var s = await lagring.OppnaAsync(fil.BlobNamn, ct);
                if (s is not null)
                {
                    using var m = new MemoryStream();
                    await s.CopyToAsync(m, ct);
                    return m.ToArray();
                }
            }
        }
        var data = await db.Dokument.AsNoTracking().Where(x => x.ProjektId == projektId && x.Typ == MallTyp)
            .OrderBy(x => x.Skapad).Select(x => x.Data).FirstOrDefaultAsync(ct);
        return LasMall(data);
    }

    public static byte[]? LasMall(string? data)
    {
        if (string.IsNullOrWhiteSpace(data)) return null;
        try
        {
            var m = global::System.Text.Json.JsonSerializer.Deserialize<Driftkortsmall>(data, new global::System.Text.Json.JsonSerializerOptions(global::System.Text.Json.JsonSerializerDefaults.Web));
            return string.IsNullOrWhiteSpace(m?.Data) ? null : Convert.FromBase64String(m.Data);
        }
        catch (Exception e) when (e is global::System.Text.Json.JsonException or FormatException) { return null; }
    }

    /// <summary>"S81-8-006_LA02.docx" → "S81-8-006 LA02" (för {Dokument} i mallens sidfot).</summary>
    public static string DokumentNamn(string namn) =>
        Path.GetFileNameWithoutExtension(namn.Replace('\\', '/').Split('/')[^1]).Replace('_', ' ').Trim();

    /// <summary>
    /// Fyller i {Dokument} (textens namn, "S81-8-006 LA02"), {Nummer} (första delen, "S81-8-006") och {Rubrik} i Word-filens
    /// sidhuvuden och sidfötter (driftkortets nummer och rubrik när en gemensam mall används). Platshållaren ska stå i en och samma textbit i Word. Oförändrad fil om inget finns.
    /// </summary>
    public static byte[] Platshallare(byte[] docx, string? dokument, string? rubrik)
    {
        var nummer = (dokument ?? "").Split(' ', 2)[0];
        var varden = new Dictionary<string, string> { ["{Dokument}"] = dokument ?? "", ["{Nummer}"] = nummer, ["{Rubrik}"] = rubrik ?? "" };
        using var minne = new MemoryStream();
        minne.Write(docx);
        minne.Position = 0;
        var nagot = false;
        try
        {
            using var zip = new global::System.IO.Compression.ZipArchive(minne, global::System.IO.Compression.ZipArchiveMode.Update, leaveOpen: true);
            var delar = zip.Entries.Select(e => e.FullName)
                .Where(n => (n.StartsWith("word/footer", StringComparison.Ordinal) || n.StartsWith("word/header", StringComparison.Ordinal)) && n.EndsWith(".xml", StringComparison.Ordinal))
                .ToList();
            foreach (var namn in delar)
            {
                string xml;
                using (var st = new StreamReader(zip.GetEntry(namn)!.Open())) xml = st.ReadToEnd();
                if (!varden.Keys.Any(xml.Contains)) continue;
                // Utan rubrik blir raden textens namn ("{Nummer}  {Rubrik}" eller "{Dokument} – {Rubrik}").
                if (string.IsNullOrWhiteSpace(rubrik))
                    xml = xml.Replace("{Nummer}  {Rubrik}", "{Dokument}").Replace("{Dokument} – {Rubrik}", "{Dokument}");
                foreach (var (k, v) in varden) xml = xml.Replace(k, global::System.Security.SecurityElement.Escape(v));
                zip.GetEntry(namn)!.Delete();
                using var ut = new StreamWriter(zip.CreateEntry(namn, global::System.IO.Compression.CompressionLevel.Optimal).Open());
                ut.Write(xml);
                nagot = true;
            }
        }
        catch (InvalidDataException) { return docx; }
        return nagot ? minne.ToArray() : docx;
    }

    /// <summary>"VS01 Driftkort.docx" → VS01.</summary>
    public static string? SystemIFilnamn(string filnamn)
    {
        var m = SystemRegex().Match(Path.GetFileNameWithoutExtension(filnamn));
        return m.Success ? m.Value : null;
    }

    [GeneratedRegex(@"(?<![A-ZÅÄÖ0-9])[A-ZÅÄÖ]{2,4}\d{2,3}(?![0-9])")]
    private static partial Regex SystemRegex();

    private static IResult Fel(string text) =>
        Results.ValidationProblem(new Dictionary<string, string[]> { ["funktionstext"] = [text] });
}
