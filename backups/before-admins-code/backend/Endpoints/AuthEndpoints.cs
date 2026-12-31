using System.Security.Claims;
using LujProj.Data;
using LujProj.Models;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Authentication.Cookies;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace LujProj.Endpoints;

public static class AuthEndpoints
{
    public const string SignInLimit = "sign-in";
    private static readonly PasswordHasher<Admin> Hasher = new();

    // Checked when the username does not exist, so both failures take the same time.
    private static readonly Admin Nobody = new()
    {
        Username = "",
        Password = Hasher.HashPassword(null!, Guid.NewGuid().ToString()),
    };

    public static IEndpointRouteBuilder MapAuthEndpoints(this IEndpointRouteBuilder endpoints)
    {
        var auth = endpoints.MapGroup("/api/auth").WithTags("Auth").AllowAnonymous();
        auth.MapGet("/state", StateAsync);
        auth.MapPost("/first-admin", CreateFirstAdminAsync).RequireRateLimiting(SignInLimit);
        auth.MapPost("/login", LoginAsync).RequireRateLimiting(SignInLimit);
        auth.MapPost("/logout", async (HttpContext http) =>
        {
            await http.SignOutAsync(CookieAuthenticationDefaults.AuthenticationScheme);
            return TypedResults.NoContent();
        });
        return endpoints;
    }

    private static async Task<IResult> StateAsync(HttpContext http, LujProjDbContext db, CancellationToken cancellationToken)
    {
        if (http.User.Identity?.IsAuthenticated == true)
        {
            return TypedResults.Ok(new { state = "signed-in", username = http.User.Identity.Name });
        }

        var hasAdmin = await db.Admins.AnyAsync(cancellationToken);
        return TypedResults.Ok(new { state = hasAdmin ? "login" : "first-admin", username = (string?)null });
    }

    /// <summary>Works only while there is no admin at all.</summary>
    private static async Task<IResult> CreateFirstAdminAsync(
        CreateFirstAdminRequest request,
        HttpContext http,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        if (ApiValidation.Validate(request) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        // Two requests at once must not both see an empty table.
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE \"Admins\" IN EXCLUSIVE MODE", cancellationToken);
        if (await db.Admins.AnyAsync(cancellationToken))
        {
            return TypedResults.Conflict(new { message = "The first admin already exists. Sign in instead." });
        }

        var admin = new Admin { Username = request.Username.Trim(), Password = "" };
        admin.Password = Hasher.HashPassword(admin, request.Password);
        db.Admins.Add(admin);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return await SignInAsync(http, admin);
    }

    private static async Task<IResult> LoginAsync(
        SignInRequest request,
        HttpContext http,
        LujProjDbContext db,
        CancellationToken cancellationToken)
    {
        if (ApiValidation.Validate(request) is { } errors)
        {
            return TypedResults.ValidationProblem(errors);
        }

        var username = request.Username.Trim();
        var admin = await db.Admins.FirstOrDefaultAsync(item => item.Username == username, cancellationToken);
        var checkedAdmin = admin ?? Nobody;
        var result = Hasher.VerifyHashedPassword(checkedAdmin, checkedAdmin.Password, request.Password);
        if (admin is null || result == PasswordVerificationResult.Failed)
        {
            return TypedResults.BadRequest(new { message = "The username or password is not correct." });
        }

        if (result == PasswordVerificationResult.SuccessRehashNeeded)
        {
            admin.Password = Hasher.HashPassword(admin, request.Password);
            await db.SaveChangesAsync(cancellationToken);
        }

        return await SignInAsync(http, admin);
    }

    private static async Task<IResult> SignInAsync(HttpContext http, Admin admin)
    {
        var identity = new ClaimsIdentity(
            [new Claim(ClaimTypes.NameIdentifier, admin.Id.ToString()), new Claim(ClaimTypes.Name, admin.Username)],
            CookieAuthenticationDefaults.AuthenticationScheme);
        await http.SignInAsync(CookieAuthenticationDefaults.AuthenticationScheme, new ClaimsPrincipal(identity));
        return TypedResults.Ok(new { state = "signed-in", username = admin.Username });
    }
}
