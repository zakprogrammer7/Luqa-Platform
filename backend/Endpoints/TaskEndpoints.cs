using LujProj.Data;
using LujProj.Models;
using LujProj.Services;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Endpoints;

public static class TaskEndpoints
{
    public static IEndpointRouteBuilder MapTaskEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var tasks = endpoints.MapGroup("/api/tasks").WithTags("Tasks").RequireAuthorization(AdminSession.Students);
        tasks.MapGet("", GetAllAsync).WithName("GetTasks");
        tasks.MapGet("/{id:int}", GetByIdAsync).WithName("GetTask");
        tasks.MapPost("", CreateAsync).WithName("CreateTask");
        tasks.MapPut("/{id:int}", UpdateAsync).WithName("UpdateTask");
        tasks.MapDelete("/{id:int}", DeleteAsync).WithName("DeleteTask");
        return endpoints;
    }

    private static async Task<IResult> GetAllAsync(
        int? studentId,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var query = db.Tasks.AsNoTracking().AsQueryable();
        if (studentId.HasValue)
        {
            query = query.Where(task => task.StudentId == studentId.Value);
        }

        var tasks = await query.OrderByDescending(task => task.Id)
            .Select(task => new StudentTaskResponse(task.Id, task.StudentId, task.Type, task.Price, task.Note))
            .ToListAsync(cancellationToken);
        return TypedResults.Ok(tasks);
    }

    private static async Task<IResult> GetByIdAsync(
        int id,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var task = await db.Tasks.AsNoTracking().FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        return task is null
            ? TypedResults.NotFound()
            : TypedResults.Ok(StudentTaskResponse.From(task));
    }

    private static async Task<IResult> CreateAsync(
        SaveStudentTaskRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request);
        if (errors is not null)
        {
            return TypedResults.ValidationProblem(errors);
        }

        if (!await db.Students.AnyAsync(student => student.Id == request.StudentId, cancellationToken))
        {
            return TypedResults.NotFound(new { message = "The selected student does not exist." });
        }

        var task = new StudentTask
        {
            StudentId = request.StudentId,
            Type = request.Type.Trim(),
            Price = request.Price,
            Note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim(),
        };
        db.Tasks.Add(task);
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.Created($"/api/tasks/{task.Id}", StudentTaskResponse.From(task));
    }

    private static async Task<IResult> UpdateAsync(
        int id,
        SaveStudentTaskRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request);
        if (errors is not null)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var task = await db.Tasks.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (task is null)
        {
            return TypedResults.NotFound();
        }

        if (!await db.Students.AnyAsync(student => student.Id == request.StudentId, cancellationToken))
        {
            return TypedResults.NotFound(new { message = "The selected student does not exist." });
        }

        task.StudentId = request.StudentId;
        task.Type = request.Type.Trim();
        task.Price = request.Price;
        task.Note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.Ok(StudentTaskResponse.From(task));
    }

    private static async Task<IResult> DeleteAsync(
        int id,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var task = await db.Tasks.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (task is null)
        {
            return TypedResults.NotFound();
        }

        db.Tasks.Remove(task);
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.NoContent();
    }
}
