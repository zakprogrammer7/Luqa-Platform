using LujProj.Data;
using LujProj.Models;
using LujProj.Services;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Endpoints;

public static class FileEndpoints
{
    public static IEndpointRouteBuilder MapFileEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var files = endpoints.MapGroup("/api/files").WithTags("Files").RequireAuthorization(AdminSession.Students);
        files.MapGet("", GetAllAsync).WithName("GetFiles");
        files.MapGet("/{id:int}", GetByIdAsync).WithName("GetFile");
        files.MapPost("", CreateAsync).WithName("CreateFile");
        files.MapPut("/{id:int}", UpdateAsync).WithName("UpdateFile");
        files.MapDelete("/{id:int}", DeleteAsync).WithName("DeleteFile");
        return endpoints;
    }

    private static async Task<IResult> GetAllAsync(
        int? studentId,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var query = db.Files.AsNoTracking().AsQueryable();
        if (studentId.HasValue)
        {
            query = query.Where(file => file.StudentId == studentId.Value);
        }

        var files = await query.OrderByDescending(file => file.Id)
            .Select(file => new StudentFileResponse(file.Id, file.StudentId, file.FolderUrl, file.DriveUrl, file.Name))
            .ToListAsync(cancellationToken);
        return TypedResults.Ok(files);
    }

    private static async Task<IResult> GetByIdAsync(
        int id,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var file = await db.Files.AsNoTracking().FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        return file is null
            ? TypedResults.NotFound()
            : TypedResults.Ok(StudentFileResponse.From(file));
    }

    private static async Task<IResult> CreateAsync(
        SaveStudentFileRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request) ?? new Dictionary<string, string[]>(StringComparer.Ordinal);
        ApiValidation.AddHttpUrlError(errors, nameof(request.DriveUrl), request.DriveUrl, required: true);
        ApiValidation.AddHttpUrlError(errors, nameof(request.FolderUrl), request.FolderUrl, required: false);
        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        if (!await db.Students.AnyAsync(student => student.Id == request.StudentId, cancellationToken))
        {
            return TypedResults.NotFound(new { message = "The selected student does not exist." });
        }

        var file = new StudentFile
        {
            StudentId = request.StudentId,
            FolderUrl = request.FolderUrl?.Trim() ?? string.Empty,
            DriveUrl = request.DriveUrl.Trim(),
            Name = request.Name.Trim(),
        };
        db.Files.Add(file);
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.Created($"/api/files/{file.Id}", StudentFileResponse.From(file));
    }

    private static async Task<IResult> UpdateAsync(
        int id,
        SaveStudentFileRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request) ?? new Dictionary<string, string[]>(StringComparer.Ordinal);
        ApiValidation.AddHttpUrlError(errors, nameof(request.DriveUrl), request.DriveUrl, required: true);
        ApiValidation.AddHttpUrlError(errors, nameof(request.FolderUrl), request.FolderUrl, required: false);
        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var file = await db.Files.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (file is null)
        {
            return TypedResults.NotFound();
        }

        if (!await db.Students.AnyAsync(student => student.Id == request.StudentId, cancellationToken))
        {
            return TypedResults.NotFound(new { message = "The selected student does not exist." });
        }

        file.StudentId = request.StudentId;
        file.FolderUrl = request.FolderUrl?.Trim() ?? string.Empty;
        file.DriveUrl = request.DriveUrl.Trim();
        file.Name = request.Name.Trim();
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.Ok(StudentFileResponse.From(file));
    }

    private static async Task<IResult> DeleteAsync(
        int id,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var file = await db.Files.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (file is null)
        {
            return TypedResults.NotFound();
        }

        db.Files.Remove(file);
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.NoContent();
    }

}
