using System.Text.Json;
using LujProj.Data;
using LujProj.Services;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Endpoints;

public static class StudentWorkEndpoints
{
    private static readonly string[] WorkCodes = ["article", "audit", "organize", "review", "presentation", "delivery", "payments"];

    public static void MapStudentWorkEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/students/{studentId:int}/work/{procedureId:int}")
            .RequireAuthorization(AdminSession.Procedures);
        group.MapGet("", ReadAsync);
        group.MapPut("", SaveAsync);
        group.MapPost("/document", GenerateAsync);
    }

    private static async Task<IResult> ReadAsync(int studentId, int procedureId, LujProjDbContext db, CancellationToken ct)
    {
        if (await FindWorkAsync(studentId, procedureId, db, ct) is null)
            return TypedResults.NotFound();

        var record = await db.Database.SqlQuery<WorkRecord>($"""
            SELECT "Data"::text AS "Data", "Revision" FROM "StudentWork"
            WHERE "StudentId" = {studentId} AND "ProcedureId" = {procedureId}
            """).SingleOrDefaultAsync(ct);
        using var document = JsonDocument.Parse(record?.Data ?? "{}");
        return TypedResults.Ok(new { data = document.RootElement.Clone(), revision = record?.Revision ?? 0 });
    }

    private static async Task<IResult> SaveAsync(
        int studentId, int procedureId, SaveWorkRequest request, LujProjDbContext db, CancellationToken ct)
    {
        if (await FindWorkAsync(studentId, procedureId, db, ct) is null)
            return TypedResults.NotFound();

        if (request.Revision < 0 || request.Revision == int.MaxValue ||
            request.Data.ValueKind is not JsonValueKind.Object || request.Data.GetRawText().Length > 750_000)
            return TypedResults.BadRequest(new { message = "بيانات الإجراء غير صالحة أو كبيرة جدًا." });

        var data = request.Data.GetRawText();
        int changed;
        if (request.Revision == 0)
        {
            changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                INSERT INTO "StudentWork" ("StudentId", "ProcedureId", "Data", "Revision")
                VALUES ({studentId}, {procedureId}, CAST({data} AS jsonb), 1)
                ON CONFLICT ("StudentId", "ProcedureId") DO NOTHING
                """, ct);
        }
        else
        {
            changed = await db.Database.ExecuteSqlInterpolatedAsync($"""
                UPDATE "StudentWork" SET "Data" = CAST({data} AS jsonb), "Revision" = "Revision" + 1
                WHERE "StudentId" = {studentId} AND "ProcedureId" = {procedureId} AND "Revision" = {request.Revision}
                """, ct);
        }

        return changed == 1
            ? TypedResults.Ok(new { revision = request.Revision + 1 })
            : TypedResults.Conflict(new { message = "تم تعديل الإجراء في مكان آخر. انسخ تغييراتك وحدّث الصفحة قبل الحفظ." });
    }

    private static async Task<IResult> GenerateAsync(
        int studentId, int procedureId, WorkDocumentRequest request, LujProjDbContext db, CancellationToken ct)
    {
        var work = await FindWorkAsync(studentId, procedureId, db, ct);
        if (work is null || work.Code is not ("article" or "presentation"))
            return TypedResults.NotFound();

        if (string.IsNullOrWhiteSpace(request.Title) || request.Title.Length > 200 ||
            request.Sections is not { Length: > 0 and <= 16 } ||
            request.Sections.Any(section => section is null || string.IsNullOrWhiteSpace(section.Heading) ||
                section.Heading.Length > 100 || section.Body is null ||
                section.Body.Length > (work.Code == "article" ? 160000 : 480)) ||
            !request.Sections.Any(section => !string.IsNullOrWhiteSpace(section.Body)))
            return TypedResults.BadRequest(new { message = "أدخل عنوانًا ومحتوى صالحًا. الحد لكل شريحة 480 حرفًا." });

        if (work.Code == "article")
            return TypedResults.File(WorkDocuments.Article(request, work.Name),
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "luqa-article.docx");

        return TypedResults.File(WorkDocuments.Presentation(request, work.Name),
            "application/vnd.openxmlformats-officedocument.presentationml.presentation", "luqa-presentation.pptx");
    }

    private static Task<WorkStudent?> FindWorkAsync(int studentId, int procedureId, LujProjDbContext db, CancellationToken ct) =>
        (from student in db.Students.AsNoTracking()
         from procedure in db.Procedures.AsNoTracking()
         where student.Id == studentId && procedure.Id == procedureId &&
               procedure.Code != null && WorkCodes.Contains(procedure.Code)
         select new WorkStudent(student.Name, procedure.Code)).SingleOrDefaultAsync(ct);

    private sealed record WorkStudent(string Name, string Code);
    public sealed record WorkRecord(string Data, int Revision);
    public sealed record SaveWorkRequest(int Revision, JsonElement Data);
    public sealed record WorkDocumentRequest(string Title, WorkSection[] Sections);
    public sealed record WorkSection(string Heading, string Body);
}
