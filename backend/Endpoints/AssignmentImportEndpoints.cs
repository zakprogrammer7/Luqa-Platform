using LujProj.Services;

namespace LujProj.Endpoints;

public static class AssignmentImportEndpoints
{
    public static IEndpointRouteBuilder MapAssignmentImportEndpoints(this IEndpointRouteBuilder endpoints)
    {
        endpoints.MapPost("/api/students/{studentId:int}/assignments/import", ImportAsync)
            .WithName("ImportStudentAssignments")
            .RequireAuthorization(AdminSession.StudentsOrProcedures)
            .WithSummary("Downloads Word assignments from Moodle and uploads them to matching OneDrive criterion folders.")
            .Produces<AssignmentImportResult>()
            .ProducesProblem(StatusCodes.Status400BadRequest)
            .ProducesProblem(StatusCodes.Status502BadGateway)
            .ProducesProblem(StatusCodes.Status503ServiceUnavailable);
        return endpoints;
    }

    private static async Task<IResult> ImportAsync(
        int studentId,
        AssignmentImportService importService,
        CancellationToken cancellationToken)
    {
        try
        {
            return TypedResults.Ok(await importService.ImportAsync(studentId, cancellationToken));
        }
        catch (AssignmentImportException exception)
        {
            return Results.Problem(
                statusCode: exception.StatusCode,
                title: "Assignment import could not be completed.",
                detail: exception.Message);
        }
    }
}
