using LujProj.Data;
using LujProj.Models;
using LujProj.Services;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace LujProj.Endpoints;

public static class ProcedureEndpoints
{
    public static IEndpointRouteBuilder MapProcedureEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapGet("/api/procedures", GetAllAsync).WithTags("Procedures").RequireAuthorization(AdminSession.StudentsOrProcedures);
        endpoints.MapPost("/api/procedures", CreateAsync).WithTags("Procedures").RequireAuthorization(AdminSession.Procedures);
        endpoints.MapPut("/api/students/{studentId:int}/procedures/{procedureId:int}", MarkDoneAsync).WithTags("Procedures").RequireAuthorization(AdminSession.StudentsOrProcedures);
        return endpoints;
    }

    private static async Task<IResult> GetAllAsync(LujProjDbContext db, CancellationToken cancellationToken) =>
        TypedResults.Ok(await db.Procedures.AsNoTracking()
            .OrderBy(item => item.Id)
            .Select(item => new ProcedureResponse(item.Id, item.Name, item.Code))
            .ToListAsync(cancellationToken));

    private static async Task<IResult> CreateAsync(
        CreateProcedureRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        if (ApiValidation.Validate(request) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var procedure = new Procedure { Name = request.Name.Trim() };
        db.Procedures.Add(procedure);
        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return TypedResults.Conflict(new { message = "A procedure with this name already exists." });
        }

        return TypedResults.Created($"/api/procedures/{procedure.Id}", new ProcedureResponse(procedure.Id, procedure.Name, procedure.Code));
    }

    /// <summary>Marks a procedure as done for a student; doing it twice changes nothing.</summary>
    private static async Task<IResult> MarkDoneAsync(
        int studentId,
        int procedureId,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var student = await db.Students.Include(item => item.Procedures)
            .FirstOrDefaultAsync(item => item.Id == studentId, cancellationToken);
        var procedure = await db.Procedures.FirstOrDefaultAsync(item => item.Id == procedureId, cancellationToken);
        if (student is null || procedure is null)
        {
            return TypedResults.NotFound(new { message = "The student or the procedure does not exist." });
        }

        if (!student.Procedures.Contains(procedure))
        {
            student.Procedures.Add(procedure);
            await db.SaveChangesAsync(cancellationToken);
        }

        return TypedResults.Ok(StudentResponse.From(student));
    }
}
