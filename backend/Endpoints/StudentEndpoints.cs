using LujProj.Data;
using LujProj.Models;
using LujProj.Services;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace LujProj.Endpoints;

public static class StudentEndpoints
{
    public static IEndpointRouteBuilder MapStudentEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var students = endpoints.MapGroup("/api/students").WithTags("Students").RequireAuthorization(AdminSession.StudentsOrProcedures);
        students.MapGet("", GetAllAsync).WithName("GetStudents");
        students.MapGet("/{id:int}", GetByIdAsync).WithName("GetStudent");
        students.MapGet("/{id:int}/pdf", GetPdfAsync).WithName("GetStudentPdf");
        students.MapPost("", CreateAsync).WithName("CreateStudent").RequireAuthorization(AdminSession.Students);
        students.MapPut("/{id:int}", UpdateAsync).WithName("UpdateStudent").RequireAuthorization(AdminSession.Students);
        students.MapPut("/{id:int}/files-folder", UpdateFilesFolderAsync).WithName("UpdateStudentFilesFolder");
        students.MapDelete("/{id:int}", DeleteAsync).WithName("DeleteStudent").RequireAuthorization(AdminSession.Students);
        return endpoints;
    }

    private static async Task<IResult> GetAllAsync(LujProjDbContext db, CancellationToken cancellationToken)
    {
        var students = await db.Students.AsNoTracking()
            .OrderBy(student => student.Name)
            .Select(student => new StudentResponse(
                student.Id,
                student.AcademicId,
                student.Name,
                student.Username,
                student.TeacherName,
                student.Notes,
                student.Balance,
                student.FilesFolderUrl,
                student.GoogleDriveUrl,
                student.Qualifications,
                student.Experiences,
                student.Courses,
                student.Email,
                student.Password,
                student.Procedures.Select(item => item.Id).OrderBy(id => id).ToList()))
            .ToListAsync(cancellationToken);

        return TypedResults.Ok(students);
    }

    private static async Task<IResult> GetByIdAsync(
        int id,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var student = await db.Students.AsNoTracking().Include(item => item.Procedures).FirstOrDefaultAsync(
            item => item.Id == id, cancellationToken);
        return student is null
            ? TypedResults.NotFound()
            : TypedResults.Ok(StudentResponse.From(student));
    }

    private static async Task<IResult> GetPdfAsync(
        int id,
        LujProjDbContext db,
        StudentPdfService pdf,
        CancellationToken cancellationToken)
    {
        var student = await db.Students.AsNoTracking().FirstOrDefaultAsync(
            item => item.Id == id, cancellationToken);
        return student is null
            ? TypedResults.NotFound()
            : TypedResults.File(pdf.Generate(student), "application/pdf", $"{student.Name}.pdf");
    }

    private static async Task<IResult> CreateAsync(
        CreateStudentRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request) ?? new Dictionary<string, string[]>(StringComparer.Ordinal);
        ApiValidation.AddHttpUrlError(errors, nameof(request.FilesFolderUrl), request.FilesFolderUrl, required: false);
        ApiValidation.AddHttpUrlError(errors, nameof(request.GoogleDriveUrl), request.GoogleDriveUrl, required: false);
        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var email = request.Email.Trim().ToLowerInvariant();
        if (await db.Students.AnyAsync(student => student.Email == email, cancellationToken))
        {
            return TypedResults.Conflict(new { message = "A student with this email already exists." });
        }

        var username = request.Username.Trim();
        if (await db.Students.AnyAsync(student => student.Username == username, cancellationToken))
        {
            return TypedResults.Conflict(new { message = "A student with this username already exists." });
        }

        var student = new Student
        {
            AcademicId = request.AcademicId.Trim(),
            Name = request.Name.Trim(),
            Username = username,
            Email = email,
            TeacherName = NormalizeOptional(request.TeacherName),
            Notes = NormalizeOptional(request.Notes),
            Balance = request.Balance,
            FilesFolderUrl = NormalizeOptional(request.FilesFolderUrl),
            GoogleDriveUrl = NormalizeOptional(request.GoogleDriveUrl),
            Qualifications = NormalizeOptional(request.Qualifications),
            Experiences = NormalizeOptional(request.Experiences),
            Courses = NormalizeOptional(request.Courses),
            Password = request.Password,
        };
        db.Students.Add(student);

        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsEmailUniqueViolation(exception))
        {
            return TypedResults.Conflict(new { message = "A student with this email already exists." });
        }

        return TypedResults.Created($"/api/students/{student.Id}", StudentResponse.From(student));
    }

    private static async Task<IResult> UpdateAsync(
        int id,
        UpdateStudentRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request) ?? new Dictionary<string, string[]>(StringComparer.Ordinal);
        ApiValidation.AddHttpUrlError(errors, nameof(request.FilesFolderUrl), request.FilesFolderUrl, required: false);
        ApiValidation.AddHttpUrlError(errors, nameof(request.GoogleDriveUrl), request.GoogleDriveUrl, required: false);
        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var student = await db.Students.Include(item => item.Procedures).FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (student is null)
        {
            return TypedResults.NotFound();
        }

        var email = request.Email.Trim().ToLowerInvariant();
        if (await db.Students.AnyAsync(item => item.Id != id && item.Email == email, cancellationToken))
        {
            return TypedResults.Conflict(new { message = "A student with this email already exists." });
        }

        var username = request.Username.Trim();
        if (await db.Students.AnyAsync(item => item.Id != id && item.Username == username, cancellationToken))
        {
            return TypedResults.Conflict(new { message = "A student with this username already exists." });
        }

        student.AcademicId = request.AcademicId.Trim();
        student.Name = request.Name.Trim();
        student.Username = username;
        student.Email = email;
        student.TeacherName = NormalizeOptional(request.TeacherName);
        student.Notes = NormalizeOptional(request.Notes);
        student.Balance = request.Balance;
        student.FilesFolderUrl = NormalizeOptional(request.FilesFolderUrl);
        if (request.GoogleDriveUrl is not null)
        {
            student.GoogleDriveUrl = NormalizeOptional(request.GoogleDriveUrl);
        }

        if (request.Qualifications is not null)
        {
            student.Qualifications = NormalizeOptional(request.Qualifications);
        }

        if (request.Experiences is not null)
        {
            student.Experiences = NormalizeOptional(request.Experiences);
        }

        if (request.Courses is not null)
        {
            student.Courses = NormalizeOptional(request.Courses);
        }

        if (!string.IsNullOrWhiteSpace(request.Password))
        {
            student.Password = request.Password;
        }

        if (request.ProcedureIds is { } procedureIds)
        {
            var chosen = await db.Procedures.Where(item => procedureIds.Contains(item.Id)).ToListAsync(cancellationToken);
            foreach (var procedure in student.Procedures.Except(chosen).ToList())
            {
                student.Procedures.Remove(procedure);
            }

            foreach (var procedure in chosen.Except(student.Procedures).ToList())
            {
                student.Procedures.Add(procedure);
            }
        }

        try
        {
            await db.SaveChangesAsync(cancellationToken);
        }
        catch (DbUpdateException exception) when (IsEmailUniqueViolation(exception))
        {
            return TypedResults.Conflict(new { message = "A student with this email already exists." });
        }

        return TypedResults.Ok(StudentResponse.From(student));
    }

    private static async Task<IResult> UpdateFilesFolderAsync(
        int id,
        UpdateFilesFolderRequest request,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = ApiValidation.Validate(request) ?? new Dictionary<string, string[]>(StringComparer.Ordinal);
        ApiValidation.AddHttpUrlError(errors, nameof(request.FilesFolderUrl), request.FilesFolderUrl, required: true);
        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var student = await db.Students.Include(item => item.Procedures).FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (student is null)
        {
            return TypedResults.NotFound();
        }

        student.FilesFolderUrl = request.FilesFolderUrl.Trim();
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.Ok(StudentResponse.From(student));
    }

    private static async Task<IResult> DeleteAsync(
        int id,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var student = await db.Students.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (student is null)
        {
            return TypedResults.NotFound();
        }

        db.Students.Remove(student);
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.NoContent();
    }

    private static string? NormalizeOptional(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();

    private static bool IsEmailUniqueViolation(DbUpdateException exception) =>
        exception.InnerException is PostgresException
        {
            SqlState: PostgresErrorCodes.UniqueViolation,
            ConstraintName: "IX_Students_Email",
        };
}
