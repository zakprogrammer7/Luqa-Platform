using System.ComponentModel.DataAnnotations;
using LujProj.Data;
using LujProj.Services;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Endpoints;

public static class DriveSettingsEndpoints
{
    public static void MapDriveSettingsEndpoints(this IEndpointRouteBuilder app)
    {
        app.MapGet("/api/settings/google-drive", async (LujProjDbContext db, CancellationToken ct) =>
            TypedResults.Ok(new { configured = await ReadKeyAsync(db, ct) is not null }))
            .RequireAuthorization(AdminSession.BaseAdmin);

        app.MapPut("/api/settings/google-drive", SaveKeyAsync)
            .RequireAuthorization(AdminSession.BaseAdmin);

        app.MapGet("/api/portfolio/drive-files", ListFilesAsync)
            .RequireAuthorization(AdminSession.Procedures);
    }

    private static Task<string?> ReadKeyAsync(LujProjDbContext db, CancellationToken ct) =>
        db.Database.SqlQuery<string>(
            $"""SELECT "ApiKey" AS "Value" FROM "DriveSettings" WHERE "Id" = 1""")
            .SingleOrDefaultAsync(ct);

    private static async Task<IResult> SaveKeyAsync(
        DriveKeyRequest request, LujProjDbContext db, CancellationToken ct)
    {
        if (ApiValidation.Validate(request) is { } errors)
            return TypedResults.ValidationProblem(errors);

        var key = request.ApiKey.Trim();
        if (key.Length == 0 || !key.All(IsDriveIdCharacter))
            return TypedResults.BadRequest(new { message = "أدخل مفتاح Google Drive API صالحًا." });

        await db.Database.ExecuteSqlInterpolatedAsync($"""
            INSERT INTO "DriveSettings" ("Id", "ApiKey") VALUES (1, {key})
            ON CONFLICT ("Id") DO UPDATE SET "ApiKey" = EXCLUDED."ApiKey"
            """, ct);
        return TypedResults.NoContent();
    }

    private static async Task<IResult> ListFilesAsync(
        string folderId, string? pageToken, LujProjDbContext db, IHttpClientFactory clients, CancellationToken ct)
    {
        if (folderId.Length is < 1 or > 256 || !folderId.All(IsDriveIdCharacter) || pageToken?.Length > 2048)
            return TypedResults.BadRequest(new { message = "رابط مجلد Google Drive غير صالح." });

        var key = await ReadKeyAsync(db, ct);
        if (key is null)
            return TypedResults.BadRequest(new { message = "اطلب من الأدمن الأساسي حفظ مفتاح Google Drive في الإعدادات." });

        var url = QueryHelpers.AddQueryString("https://www.googleapis.com/drive/v3/files", new Dictionary<string, string?>
        {
            ["q"] = $"'{folderId}' in parents and trashed = false",
            ["fields"] = "nextPageToken,files(id,name,mimeType,webViewLink)",
            ["pageSize"] = "100",
            ["pageToken"] = pageToken
        });
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Add("X-Goog-Api-Key", key);
        using var client = clients.CreateClient("PortfolioDrive");
        try
        {
            using var response = await client.SendAsync(request, ct);
            if (response.IsSuccessStatusCode)
                return Results.Content(await response.Content.ReadAsStringAsync(ct), "application/json");

            return TypedResults.BadRequest(new { message = "تعذّر جلب الملفات. تحقّق من المفتاح وإمكانية عرض المجلد." });
        }
        catch (HttpRequestException)
        {
            return TypedResults.Problem("تعذّر الاتصال بخدمة Google Drive.", statusCode: 502);
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return TypedResults.Problem("انتهت مهلة الاتصال بخدمة Google Drive.", statusCode: 504);
        }
    }

    private static bool IsDriveIdCharacter(char value) =>
        char.IsAsciiLetterOrDigit(value) || value is '-' or '_';

    public sealed record DriveKeyRequest([property: Required, StringLength(256)] string ApiKey);
}
