using System.Security.Claims;
using LujProj.Data;
using LujProj.Models;
using LujProj.Services;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace LujProj.Endpoints;

/// <summary>Only the base admin can see, add, change, or delete admins.</summary>
public static class AdminEndpoints
{
    private static readonly PasswordHasher<Admin> Hasher = new();

    public static IEndpointRouteBuilder MapAdminEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var admins = endpoints.MapGroup("/api/admins").WithTags("Admins").RequireAuthorization(AdminSession.BaseAdmin);
        admins.MapGet("", async (LujProjDbContext db, CancellationToken cancellationToken) =>
            TypedResults.Ok((await db.Admins.AsNoTracking().OrderBy(admin => admin.Id).ToListAsync(cancellationToken))
                .Select(AdminResponse.From)));
        admins.MapPost("", CreateAsync);
        admins.MapPut("/{id:int}", UpdateAsync);
        admins.MapDelete("/{id:int}", DeleteAsync);
        return endpoints;
    }

    private static async Task<IResult> CreateAsync(SaveAdminRequest request, LujProjDbContext db, CancellationToken cancellationToken)
    {
        var errors = Check(request);
        if (string.IsNullOrEmpty(request.Password))
        {
            errors[nameof(request.Password)] = ["Enter a password of at least 8 characters."];
        }

        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var admin = new Admin { Username = request.Username.Trim(), Password = "", Pages = request.Pages.Distinct().ToArray() };
        admin.Password = Hasher.HashPassword(admin, request.Password!);
        db.Admins.Add(admin);
        return await SaveAsync(db, cancellationToken)
            ?? TypedResults.Created($"/api/admins/{admin.Id}", AdminResponse.From(admin));
    }

    private static async Task<IResult> UpdateAsync(
        int id,
        SaveAdminRequest request,
        HttpContext http,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        var errors = Check(request);
        if (errors.Count > 0)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var admin = await db.Admins.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (admin is null)
        {
            return TypedResults.NotFound(new { message = "This admin no longer exists." });
        }

        admin.Username = request.Username.Trim();
        if (!admin.IsBase)
        {
            // The base admin always opens every page.
            admin.Pages = request.Pages.Distinct().ToArray();
        }

        if (!string.IsNullOrEmpty(request.Password))
        {
            admin.Password = Hasher.HashPassword(admin, request.Password);
        }

        if (await SaveAsync(db, cancellationToken) is { } problem)
        {
            return problem;
        }

        if (http.User.FindFirstValue(ClaimTypes.NameIdentifier) == admin.Id.ToString())
        {
            // A new password ends the old sessions; this one goes on.
            await AdminSession.SignInAsync(http, admin);
        }

        return TypedResults.Ok(AdminResponse.From(admin));
    }

    private static async Task<IResult> DeleteAsync(int id, LujProjDbContext db, CancellationToken cancellationToken)
    {
        var admin = await db.Admins.FirstOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (admin is null)
        {
            return TypedResults.NotFound(new { message = "This admin no longer exists." });
        }

        if (admin.IsBase)
        {
            return TypedResults.Conflict(new { message = "The base admin cannot be deleted." });
        }

        db.Admins.Remove(admin);
        await db.SaveChangesAsync(cancellationToken);
        return TypedResults.NoContent();
    }

    private static Dictionary<string, string[]> Check(SaveAdminRequest request)
    {
        var errors = ApiValidation.Validate(request) ?? new Dictionary<string, string[]>(StringComparer.Ordinal);
        if (request.Pages?.Except(AdminPages.All).Any() == true)
        {
            errors[nameof(request.Pages)] = ["One of the pages is not known."];
        }

        return errors;
    }

    private static async Task<IResult?> SaveAsync(LujProjDbContext db, CancellationToken cancellationToken)
    {
        try
        {
            await db.SaveChangesAsync(cancellationToken);
            return null;
        }
        catch (DbUpdateException exception) when (exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation })
        {
            return TypedResults.Conflict(new { message = "An admin with this username already exists." });
        }
    }
}
